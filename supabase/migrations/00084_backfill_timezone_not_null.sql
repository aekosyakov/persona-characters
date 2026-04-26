-- 00084_backfill_timezone_not_null.sql
--
-- Fix: 3 users have NULL timezone because migration 00038's
-- ADD COLUMN IF NOT EXISTS was a no-op (column already existed from 00024
-- without a default). The Flutter app's upsert_fcm_token() uses
-- COALESCE(p_timezone, timezone), so NULL stays NULL if the client
-- never passes a timezone.
--
-- 1. Backfill existing NULLs → 'UTC'
-- 2. Set column DEFAULT to 'UTC'
-- 3. Add NOT NULL constraint to prevent future NULLs

-- ── 1. Backfill ──────────────────────────────────────────────────────────────

UPDATE public.profiles
  SET timezone = 'UTC'
  WHERE timezone IS NULL;

-- ── 2. Default + NOT NULL ────────────────────────────────────────────────────

ALTER TABLE public.profiles
  ALTER COLUMN timezone SET DEFAULT 'UTC';

ALTER TABLE public.profiles
  ALTER COLUMN timezone SET NOT NULL;
