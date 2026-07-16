-- 20260716000000_prelaunch_rpc_hardening.sql
--
-- Pre-release security hardening of the SECURITY DEFINER RPC surface.
-- See docs plan "Persona AI — Pre-Release Server Review". Three problems:
--
--   BL-1  Economy/state RPCs were GRANTed to `authenticated` and trust a
--         caller-supplied p_user_id with no ownership check, so any logged-in
--         user could POST /rest/v1/rpc/<name> and mint credits / grant rewards
--         / tamper with another user's memories.
--   BL-4  Photo-credit spend was a non-atomic read-then-insert with no balance
--         guard — burst requests spent past the balance (free paid photos).
--   HI-1  pin_memory's tier cap still checked 'unlimited' after the
--         unlimited→pro rename (00151), so Pro users silently got 3 pin slots
--         instead of 30.
--
-- Strategy:
--   * RPCs that ONLY edge functions call (via the service-role client) are
--     REVOKEd from `authenticated` entirely — clean, zero client impact.
--   * RPCs the Flutter client calls directly keep their `authenticated` grant
--     but gain a NULL-aware ownership guard: when auth.uid() is non-null
--     (a real end-user JWT) it must equal p_user_id; when it is NULL (the
--     service-role client, where auth.uid() is always NULL) the guard is a
--     no-op so edge callers keep working. This mirrors the p_user_id
--     convention documented in 00134/00135.
--
-- Idempotent: all statements are CREATE OR REPLACE / REVOKE / GRANT / DROP..IF.

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════
-- BL-1a. Edge-only economy/state RPCs → revoke from authenticated.
-- Callers: grant_photo_credits (photo_gen_job, xp_engine),
--          record_level_up_event (xp_engine),
--          bump_memory_usage (chat_core) — all use the service-role client.
-- ═══════════════════════════════════════════════════════════════════════
-- Revoke from PUBLIC too, not just the explicit `authenticated` grant: on
-- function creation PUBLIC gets EXECUTE by default, and `authenticated`
-- inherits it. Revoking only the named grant would leave the PUBLIC path open
-- if any recreate ever dropped the original REVOKE..FROM PUBLIC. Belt and
-- suspenders — service_role keeps its explicit grant below.
REVOKE ALL ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.bump_memory_usage(uuid, uuid[]) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.bump_memory_usage(uuid, uuid[]) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- BL-1b. Client-direct read RPC → keep authenticated, add ownership guard.
-- get_photo_credits_balance was LANGUAGE sql; convert to plpgsql so we can
-- enforce that an end-user may only read their own balance.
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.get_photo_credits_balance(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- NULL-aware ownership guard: end-users (auth.uid() non-null) may only
  -- read their own balance; the service-role client (auth.uid() NULL) is
  -- unrestricted.
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT COALESCE(SUM(delta), 0)::int
    FROM photo_credits_ledger
    WHERE user_id = p_user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_photo_credits_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_photo_credits_balance(uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- BL-4. Atomic photo-credit spend.
--
-- Single check-and-debit serialized per user via a transaction-scoped
-- advisory lock, so N concurrent spends for the same user cannot each read a
-- stale positive balance and overspend. Idempotent on retry via the partial
-- unique index added below (same messageId → no double charge). Returns the
-- new balance on success, or -1 when the balance is insufficient (caller must
-- not have generated). service_role only — never client-callable.
-- ═══════════════════════════════════════════════════════════════════════

-- Idempotency for spends (photo_spend was excluded from the grants index).
CREATE UNIQUE INDEX IF NOT EXISTS idx_photo_credits_ledger_spend_unique
  ON photo_credits_ledger (user_id, reference_id)
  WHERE reason = 'photo_spend';

CREATE OR REPLACE FUNCTION public.spend_photo_credit(
  p_user_id      uuid,
  p_reference_id text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance int;
BEGIN
  IF p_reference_id IS NULL THEN
    RAISE EXCEPTION 'reference_id_required' USING ERRCODE = 'P0001';
  END IF;

  -- Serialize concurrent spends for this user within their transactions so
  -- the balance read + debit below is effectively atomic.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;

  IF v_balance < 1 THEN
    RETURN -1;  -- insufficient — caller should surface the paywall
  END IF;

  INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id)
  VALUES (p_user_id, -1, 'photo_spend', p_reference_id)
  ON CONFLICT DO NOTHING;  -- idempotent retry on same reference_id

  SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;

  RETURN v_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.spend_photo_credit(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.spend_photo_credit(uuid, text) TO service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- BL-1c + HI-1. Client-direct memory / level-up RPCs → keep authenticated,
-- add the NULL-aware ownership guard. pin_memory additionally fixes the
-- stale 'unlimited' tier literal (HI-1): after 00151 the value is 'pro'.
-- Bodies are otherwise identical to 00135 / 00140 / 00138.
-- ═══════════════════════════════════════════════════════════════════════

-- ── pin_memory (guard + tier fix) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.pin_memory(
  p_user_id    uuid,
  p_memory_id  uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_character_id  text;
  v_archived_at   timestamptz;
  v_already       boolean;
  v_tier          text;
  v_cap           int;
  v_count         int;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT character_id, archived_at, pinned
    INTO v_character_id, v_archived_at, v_already
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'memory_archived' USING ERRCODE = 'P0001';
  END IF;

  IF v_already THEN
    RETURN;
  END IF;

  SELECT subscription_tier INTO v_tier
  FROM profiles
  WHERE id = p_user_id;

  -- HI-1: 'pro' is the post-00151 top-tier value; 'unlimited' kept as a
  -- defensive alias for any in-flight legacy rows.
  v_cap := CASE COALESCE(v_tier, 'free')
    WHEN 'plus'      THEN 10
    WHEN 'pro'       THEN 30
    WHEN 'unlimited' THEN 30
    ELSE 3
  END;

  SELECT COUNT(*) INTO v_count
  FROM character_memories
  WHERE user_id = p_user_id
    AND character_id = v_character_id
    AND pinned = true
    AND archived_at IS NULL;

  IF v_count >= v_cap THEN
    RAISE EXCEPTION 'pin_slots_exceeded' USING ERRCODE = 'P0001';
  END IF;

  UPDATE character_memories
  SET pinned = true
  WHERE id = p_memory_id;
END;
$$;

REVOKE ALL ON FUNCTION public.pin_memory(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pin_memory(uuid, uuid) TO authenticated, service_role;

-- ── unpin_memory (guard) ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.unpin_memory(
  p_user_id    uuid,
  p_memory_id  uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  UPDATE character_memories
  SET pinned = false
  WHERE id = p_memory_id;
END;
$$;

REVOKE ALL ON FUNCTION public.unpin_memory(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unpin_memory(uuid, uuid) TO authenticated, service_role;

-- ── restore_archived_memory (guard) ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.restore_archived_memory(
  p_user_id    uuid,
  p_memory_id  uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_character_id  text;
  v_archived_at   timestamptz;
  v_active_count  int;
  v_victim_id     uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT character_id, archived_at
    INTO v_character_id, v_archived_at
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_archived_at IS NULL THEN
    RAISE EXCEPTION 'memory_not_archived' USING ERRCODE = 'P0001';
  END IF;

  SELECT COUNT(*) INTO v_active_count
  FROM character_memories
  WHERE user_id = p_user_id
    AND character_id = v_character_id
    AND archived_at IS NULL;

  IF v_active_count >= 50 THEN  -- mirrors MEMORY_CAP in _shared/config.ts
    SELECT id INTO v_victim_id
    FROM character_memories
    WHERE user_id = p_user_id
      AND character_id = v_character_id
      AND archived_at IS NULL
      AND pinned = false
    ORDER BY public._memory_score(importance, created_at, used_count, last_used_at) ASC,
             id ASC
    LIMIT 1;

    IF v_victim_id IS NOT NULL THEN
      UPDATE character_memories
      SET archived_at = now()
      WHERE id = v_victim_id;
    END IF;
  END IF;

  UPDATE character_memories
  SET archived_at = NULL
  WHERE id = p_memory_id;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_archived_memory(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.restore_archived_memory(uuid, uuid) TO authenticated, service_role;

-- ── archive_memory (guard) ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.archive_memory(
  p_user_id    uuid,
  p_memory_id  uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_archived_at  timestamptz;
  v_pinned       boolean;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT archived_at, pinned
    INTO v_archived_at, v_pinned
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'memory_already_archived' USING ERRCODE = 'P0001';
  END IF;

  IF v_pinned THEN
    RAISE EXCEPTION 'memory_pinned' USING ERRCODE = 'P0001';
  END IF;

  UPDATE character_memories
  SET archived_at = now()
  WHERE id = p_memory_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_memory(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_memory(uuid, uuid) TO authenticated, service_role;

-- ── mark_level_up_event_notified (guard) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.mark_level_up_event_notified(
  p_user_id  uuid,
  p_event_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE user_level_up_events
  SET notified_at = now()
  WHERE id = p_event_id
    AND user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- MED. Close the NULL-reference_id idempotency bypass on grant reasons.
-- Postgres treats NULLs as distinct in unique indexes, so a grant with
-- reference_id = NULL escaped de-dup. Recreate the grants index NULLS NOT
-- DISTINCT (PG15+). Internal callers already pass non-null refs, so this is
-- defense-in-depth.
-- ═══════════════════════════════════════════════════════════════════════
DROP INDEX IF EXISTS idx_photo_credits_ledger_grants_unique;
CREATE UNIQUE INDEX idx_photo_credits_ledger_grants_unique
  ON photo_credits_ledger (user_id, reason, reference_id) NULLS NOT DISTINCT
  WHERE reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack');

COMMIT;
