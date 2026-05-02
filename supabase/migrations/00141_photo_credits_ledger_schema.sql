-- 00141_photo_credits_ledger_schema.sql
--
-- Photo credits ledger (sub-spec B). Replaces monthly_image_usage and
-- image_boosters with a single signed-delta ledger.
-- Spec: docs/superpowers/specs/2026-05-02-photo-credits-design.md.
-- Reward catalog (sub-spec A) lives at migrations 00138-00139.

-- ─────────────────────────────────────────────────────────────────
-- photo_credits_ledger table
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.photo_credits_ledger (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  delta         integer NOT NULL,
  reason        text NOT NULL,
  reference_id  text NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT photo_credits_ledger_reason_check
    CHECK (reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack', 'photo_spend', 'admin'))
);

CREATE INDEX IF NOT EXISTS idx_photo_credits_ledger_user_created
  ON photo_credits_ledger (user_id, created_at DESC);

-- Idempotency: grant reasons cannot be double-inserted with same reference.
-- photo_spend and admin are not in this index — duplicates allowed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_photo_credits_ledger_grants_unique
  ON photo_credits_ledger (user_id, reason, reference_id)
  WHERE reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack');

ALTER TABLE photo_credits_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own ledger" ON photo_credits_ledger;
CREATE POLICY "Users read own ledger"
  ON photo_credits_ledger FOR SELECT
  USING (auth.uid() = user_id);
-- INSERT path is RPC-only (SECURITY DEFINER); no client-side INSERT policy.

-- ─────────────────────────────────────────────────────────────────
-- get_photo_credits_balance: read API
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_photo_credits_balance(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(delta), 0)::int
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.get_photo_credits_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_photo_credits_balance(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────
-- grant_photo_credits: single write RPC for grants and spends.
--
-- Idempotent for grant reasons via the partial unique index above.
-- photo_spend and admin reasons always insert (no uniqueness).
-- Returns the user's new balance after the insert (0 on no-op for
-- callers that need to gate UI on result).
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.grant_photo_credits(
  p_user_id      uuid,
  p_delta        integer,
  p_reason       text,
  p_reference_id text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance int;
BEGIN
  INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id)
  VALUES (p_user_id, p_delta, p_reason, p_reference_id)
  ON CONFLICT DO NOTHING;

  SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;

  RETURN v_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────
-- run_monthly_photo_credit_grant: cron entry point.
--
-- Rule Y: balance := max(balance, tier_limit). Plus = 100, Pro = 250.
-- Tier limits mirror IMAGE_LIMITS in supabase/functions/_shared/config.ts.
-- The partial unique index makes re-runs in the same month no-op.
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.run_monthly_photo_credit_grant()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count int := 0;
  v_user record;
  v_tier_limit int;
  v_balance int;
  v_topup int;
  v_month text := to_char(now(), 'YYYY-MM');
BEGIN
  FOR v_user IN
    SELECT id, subscription_tier
    FROM profiles
    WHERE subscription_tier IN ('plus', 'unlimited')
  LOOP
    v_tier_limit := CASE v_user.subscription_tier
      WHEN 'plus' THEN 100
      WHEN 'unlimited' THEN 250
      ELSE 0
    END;

    SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
    FROM photo_credits_ledger
    WHERE user_id = v_user.id;

    v_topup := v_tier_limit - v_balance;

    IF v_topup > 0 THEN
      INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id)
      VALUES (v_user.id, v_topup, 'monthly_grant', v_month)
      ON CONFLICT DO NOTHING;

      IF FOUND THEN
        v_count := v_count + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.run_monthly_photo_credit_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_monthly_photo_credit_grant() TO service_role;

-- ─────────────────────────────────────────────────────────────────
-- pg_cron: 1st of every month at 00:00 UTC.
-- DO block makes this idempotent — schedule only if not already present.
-- ─────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'photo_credits_monthly_grant'
  ) THEN
    PERFORM cron.schedule(
      'photo_credits_monthly_grant',
      '0 0 1 * *',
      $cron$ SELECT public.run_monthly_photo_credit_grant() $cron$
    );
  END IF;
END
$$;
