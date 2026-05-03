-- 00151_rename_unlimited_to_pro.sql
--
-- Sub-spec D: rename top-tier value 'unlimited' → 'pro' across the schema.
-- The bible/spec calls this tier "Pro"; the DB has historically used
-- 'unlimited'. This migration aligns DB to product naming.
--
-- DEPLOY ORDER: edge functions MUST be deployed BEFORE this migration
-- applies. New edge code uses normalizeTier() shim that maps old
-- 'unlimited' values to 'pro' so the deploy window is safe. After this
-- migration, normalizeTier() becomes a no-op for in-flight tier values
-- but stays in code as defensive cushion until 30-day cleanup pass.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.11

BEGIN;

-- ─── 1. profiles.subscription_tier ──────────────────────────────────────
-- DROP old CHECK first so the UPDATE can rewrite values without the old
-- constraint (which still lists 'unlimited', not 'pro') rejecting them.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check;

UPDATE public.profiles
SET subscription_tier = 'pro'
WHERE subscription_tier = 'unlimited';

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_tier_check
  CHECK (subscription_tier IN ('free', 'plus', 'pro'));

-- ─── 2. rewards_catalog.tier_required ───────────────────────────────────
ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_tier_check;

UPDATE public.rewards_catalog
SET tier_required = 'pro'
WHERE tier_required = 'unlimited';

ALTER TABLE public.rewards_catalog
  ADD CONSTRAINT rewards_catalog_tier_check
  CHECK (tier_required IN ('free', 'plus', 'pro'));

-- ─── 3. photo_frequency_config.subscription_tier ────────────────────────
-- This table is keyed by subscription_tier (PK). Renaming the value via
-- UPDATE is straightforward since there are no FKs into this table.
ALTER TABLE public.photo_frequency_config
  DROP CONSTRAINT IF EXISTS photo_frequency_config_subscription_tier_check;

UPDATE public.photo_frequency_config
SET subscription_tier = 'pro'
WHERE subscription_tier = 'unlimited';

ALTER TABLE public.photo_frequency_config
  ADD CONSTRAINT photo_frequency_config_subscription_tier_check
  CHECK (subscription_tier IN ('free', 'plus', 'pro'));

-- ─── 4. run_monthly_photo_credit_grant() ────────────────────────────────
-- Recreate with 'pro' replacing 'unlimited'. Body otherwise identical to
-- migration 00141.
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
    WHERE subscription_tier IN ('plus', 'pro')
  LOOP
    v_tier_limit := CASE v_user.subscription_tier
      WHEN 'plus' THEN 100
      WHEN 'pro' THEN 250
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

COMMIT;
