-- 00106_spoiler_city.sql
-- 1. TV Spoiler state machine: per-show state tracking for safe episode discussion.
-- 2. User city in profiles for weather context.

-- ── Spoiler state on user_watchlist ──

ALTER TABLE user_watchlist
  ADD COLUMN IF NOT EXISTS spoiler_state TEXT NOT NULL DEFAULT 'released'
    CHECK (spoiler_state IN ('released', 'likely_watched', 'confirmed', 'discussed')),
  ADD COLUMN IF NOT EXISTS spoiler_state_at TIMESTAMPTZ;

-- ── User city in profiles ──

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS city_lat NUMERIC,
  ADD COLUMN IF NOT EXISTS city_lon NUMERIC,
  ADD COLUMN IF NOT EXISTS city_asked BOOLEAN NOT NULL DEFAULT false;
