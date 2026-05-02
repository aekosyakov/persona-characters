-- 00142_photo_credits_data_migration.sql
--
-- One-shot data migration from image_boosters → photo_credits_ledger.
-- Test users only (per project state); idempotent via the partial
-- unique index on (user_id, reason='iap_pack', reference_id).
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-credits-design.md § 8.

-- ─────────────────────────────────────────────────────────────────
-- Convert count-based packs into ledger grants.
-- Each row's remaining_count becomes a single positive ledger entry
-- with reason='iap_pack' and reference_id = booster row id.
-- ─────────────────────────────────────────────────────────────────
INSERT INTO public.photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id,
       remaining_count,
       'iap_pack',
       id::text,
       created_at
FROM public.image_boosters
WHERE remaining_count IS NOT NULL
  AND remaining_count > 0
ON CONFLICT DO NOTHING;

-- ─────────────────────────────────────────────────────────────────
-- Convert active time-based packs (unlimited-for-X-days) to a flat
-- +50 credits. The exact value is pragmatic — test users only, no
-- prior business rule was preserved across the model change.
-- reference_id prefixed 'time_based_' to distinguish from count-based
-- conversions in case the same booster id ever exists in both columns.
-- ─────────────────────────────────────────────────────────────────
INSERT INTO public.photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id,
       50,
       'iap_pack',
       'time_based_' || id::text,
       created_at
FROM public.image_boosters
WHERE remaining_count IS NULL
  AND (expires_at IS NULL OR expires_at > now())
ON CONFLICT DO NOTHING;

-- ─────────────────────────────────────────────────────────────────
-- Bootstrap monthly grants for existing Plus/Pro users so they have
-- credit balance starting today (rather than waiting for the next
-- 1st-of-month cron). Idempotent on re-runs via the same partial
-- unique index used by the cron.
-- ─────────────────────────────────────────────────────────────────
SELECT public.run_monthly_photo_credit_grant();
