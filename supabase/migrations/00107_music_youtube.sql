-- 00107_music_youtube.sql
-- 1. Music listening history for L3 pattern detection (7-day mood trends).
-- 2. YouTube derived interests for hidden-interest proactive messages.

-- ── Music listening history ──

CREATE TABLE music_listening_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  track_title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT,
  mood_tags TEXT[] DEFAULT '{}',   -- populated by analysis: 'melancholic', 'energetic', etc.
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_music_history_user_time
  ON music_listening_history(user_id, recorded_at DESC);

ALTER TABLE music_listening_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages music history"
  ON music_listening_history FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ── YouTube derived interests ──

CREATE TABLE youtube_derived_interests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  topic_en TEXT,                    -- English version for logging
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  video_count INT NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMPTZ DEFAULT NOW(),
  last_updated_at TIMESTAMPTZ DEFAULT NOW(),
  cooldown_until TIMESTAMPTZ,      -- set when user ignores this topic
  times_used INT NOT NULL DEFAULT 0,
  UNIQUE(user_id, topic)
);

CREATE INDEX idx_yt_interests_user
  ON youtube_derived_interests(user_id);

ALTER TABLE youtube_derived_interests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages youtube interests"
  ON youtube_derived_interests FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
