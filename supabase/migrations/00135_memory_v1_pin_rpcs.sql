-- Memory System V1: pin / unpin / restore SECURITY DEFINER RPCs.
--
-- These three RPCs are callable from the Flutter client (Memory tab UI) and
-- from edge functions. They follow the same `p_user_id` convention used by
-- migrations 00007 / 00008 / 00134: the caller passes the user id explicitly
-- because chat_core (and other callers) use the service-role client where
-- `auth.uid()` is NULL — we cannot rely on it as the ownership guard.
--
-- Tier-aware pin slot limits mirror PINNED_SLOTS in
-- supabase/functions/_shared/config.ts:
--   free:3, plus:10, unlimited:30
-- The cap is per (user, character_id) — each relationship has its own pin
-- budget, so a free user can independently pin 3 memories per character.
--
-- Active-memory cap (50 across all tiers) mirrors MEMORY_CAP in config.ts.

-- ─────────────────────────────────────────────────────────────────────────
-- _memory_score (internal helper)
--
-- SQL port of memory_recall.ts:scoreMemory. Keep in sync with that TS module.
-- Weights / decay periods documented in docs/memory-system-v1-spec.md § 5:
--   score = 0.4 * (importance / 10)
--         + 0.4 * exp(-daysSince(created_at) / 30)
--         + 0.2 * usage_term
-- 2592000 = 30 * 24 * 3600 (recency τ in seconds)
-- 1209600 = 14 * 24 * 3600 (usage decay τ in seconds)
--
-- STABLE (not IMMUTABLE) because it calls now() — within a single transaction
-- now() is fixed, so the function is a pure projection of its inputs in that
-- context, but it isn't immutable across transactions.
-- ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._memory_score(
  p_importance   integer,
  p_created_at   timestamptz,
  p_used_count   integer,
  p_last_used_at timestamptz
) RETURNS double precision
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
  SELECT
      0.4 * (p_importance::numeric / 10)
    + 0.4 * exp(-extract(epoch FROM (now() - p_created_at)) / 2592000.0)
    + 0.2 * CASE
              WHEN p_last_used_at IS NULL THEN 0
              ELSE LEAST(p_used_count::numeric / 10, 1)
                 * exp(-extract(epoch FROM (now() - p_last_used_at)) / 1209600.0)
            END
$$;

REVOKE ALL ON FUNCTION public._memory_score(integer, timestamptz, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._memory_score(integer, timestamptz, integer, timestamptz) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- Error contract — RAISE EXCEPTION with ERRCODE 'P0001'. Clients pattern-match
-- on the message text:
--   'memory_not_found'         — id doesn't exist OR is owned by another user
--                                 (no existence leak)
--   'memory_archived'          — pin_memory called on an archived row
--   'pin_slots_exceeded'       — pin_memory at tier cap
--   'memory_not_archived'      — restore_archived_memory called on an active row
--
-- Idempotency:
--   pin_memory:    re-pinning an already-pinned row is a no-op (no error,
--                  no extra slot consumed). The cap check still runs first
--                  so the user gets a clean error if they're at limit and
--                  the row is archived (which forces them down a different
--                  path anyway).
--   unpin_memory:  unpinning an already-unpinned row is a no-op.
--   restore_archived_memory: only valid on archived rows; otherwise raises.
-- ─────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────
-- pin_memory
--
-- Verifies ownership; refuses to pin archived rows (user must restore first);
-- enforces tier-aware pin slot cap; sets pinned=true.
--
-- Tier-aware cap is **per (user, character_id)** — each relationship has its
-- own pin budget. A free user with 3 pinned for character X can still pin 3
-- more for character Y.
--
-- Params:
--   p_user_id    — the user the caller has authenticated as
--   p_memory_id  — the memory row to pin
-- Returns: void
-- Raises: 'memory_not_found' | 'memory_archived' | 'pin_slots_exceeded'
-- ─────────────────────────────────────────────────────────────────────────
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
  -- Ownership check + load fields we need below. A single SELECT that
  -- filters by both id and user_id avoids leaking row existence to a
  -- caller who doesn't own the memory.
  SELECT character_id, archived_at, pinned
    INTO v_character_id, v_archived_at, v_already
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Pinning an archived memory is disallowed — the user must call
  -- restore_archived_memory first (which has its own overflow handling).
  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'memory_archived' USING ERRCODE = 'P0001';
  END IF;

  -- Idempotent: already pinned → no-op, no slot consumed, no error.
  IF v_already THEN
    RETURN;
  END IF;

  -- Resolve tier-aware pin cap. Default to 'free' if a row is somehow
  -- missing or has an unrecognised tier; that's the safest fallback
  -- because it caps lowest.
  SELECT subscription_tier INTO v_tier
  FROM profiles
  WHERE id = p_user_id;

  v_cap := CASE COALESCE(v_tier, 'free')
    WHEN 'plus'      THEN 10
    WHEN 'unlimited' THEN 30
    ELSE 3
  END;

  -- Count current pinned-and-active rows for this (user, character).
  SELECT COUNT(*) INTO v_count
  FROM character_memories
  WHERE user_id = p_user_id
    AND character_id = v_character_id
    AND pinned = true
    AND archived_at IS NULL;

  -- Known limitation: cap check + UPDATE are not atomic. Two concurrent pin
  -- calls from the same user could both pass the check and exceed the cap by
  -- one. Acceptable for V1 — single-device user, low blast radius. Mitigation
  -- if needed later: SELECT FOR UPDATE on profiles or a per-user advisory lock.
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

-- ─────────────────────────────────────────────────────────────────────────
-- unpin_memory
--
-- Verifies ownership; sets pinned=false. Idempotent: unpinning an already-
-- unpinned row is a no-op (no error). Allowed even on archived rows so the
-- user can clean up pin state without restoring first.
--
-- Params:
--   p_user_id    — the user the caller has authenticated as
--   p_memory_id  — the memory row to unpin
-- Returns: void
-- Raises: 'memory_not_found'
-- ─────────────────────────────────────────────────────────────────────────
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
  -- Ownership check via PERFORM so FOUND reflects whether the row exists
  -- AND belongs to the caller. No row read into a variable since unpin
  -- doesn't need any of the column values.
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

-- ─────────────────────────────────────────────────────────────────────────
-- restore_archived_memory
--
-- Verifies ownership; refuses to operate on rows that aren't archived; if
-- restoring would push the (user, character) active count over 50, archives
-- the lowest-scored non-pinned active memory first to make room. Pinned
-- memories are never archived by this path. Then sets archived_at = NULL on
-- the target row.
--
-- Victim selection uses public._memory_score (defined at top of this file —
-- single source of truth, kept in sync with memory_recall.ts:scoreMemory).
--
-- Params:
--   p_user_id    — the user the caller has authenticated as
--   p_memory_id  — the archived memory row to restore
-- Returns: void
-- Raises: 'memory_not_found' | 'memory_not_archived'
-- ─────────────────────────────────────────────────────────────────────────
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
  -- Ownership + load needed fields in one query (no existence leak).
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

  -- Count currently-active memories for this (user, character).
  SELECT COUNT(*) INTO v_active_count
  FROM character_memories
  WHERE user_id = p_user_id
    AND character_id = v_character_id
    AND archived_at IS NULL;

  -- If at the 50-cap, archive the lowest-scored non-pinned active memory
  -- to make room. Pinned rows are excluded from victim selection. Tie-break
  -- on id ASC (deterministic).
  --
  -- Known limitation: same TOCTOU as pin_memory above. Two concurrent restores
  -- could each pick the same victim or each skip the victim-archive branch,
  -- transiently leaving active count at 50+1 or 50+2. Not corrected until
  -- next archive sweep. Accepted for V1.
  IF v_active_count >= 50 THEN  -- mirrors MEMORY_CAP in supabase/functions/_shared/config.ts
    SELECT id INTO v_victim_id
    FROM character_memories
    WHERE user_id = p_user_id
      AND character_id = v_character_id
      AND archived_at IS NULL
      AND pinned = false
    ORDER BY public._memory_score(importance, created_at, used_count, last_used_at) ASC,
             id ASC
    LIMIT 1;

    -- If every active row is pinned, there's no victim to archive. The
    -- restore would push the active count to cap+1; we accept that rather
    -- than refusing the user's restore. Pinned rows must be unpinned by
    -- the user before they free up archive headroom — this matches the
    -- "pinned never gets evicted" spec rule.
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
