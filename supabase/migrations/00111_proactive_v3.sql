-- 00111_proactive_v3.sql
-- Proactive Messages v3: reason-driven budget system replaces fixed time slots.

-- 1. Daily proactive plan — budget + random send times per user per day
CREATE TABLE IF NOT EXISTS daily_proactive_plan (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_date DATE NOT NULL,
  budget INT NOT NULL CHECK (budget BETWEEN 0 AND 2),
  send_times TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  sent_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, plan_date)
);

ALTER TABLE daily_proactive_plan ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages daily plans"
  ON daily_proactive_plan FOR ALL
  TO service_role USING (true) WITH CHECK (true);

CREATE INDEX idx_daily_plan_date ON daily_proactive_plan(plan_date);

-- 2. Engagement score on profiles (0.0-1.0, default 0.7 for new users)
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS engagement_score NUMERIC(3,2) DEFAULT 0.70;

-- 3. Widen proactive_message_log for new reason types
ALTER TABLE proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;

ALTER TABLE proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'youtube', 'spontaneous', 'reminder', 'random', 'reaction', 'event',
    'weather', 'music_pattern', 'youtube_topic', 'discovery', 'twitch',
    'memory', 'curiosity', 'slice_of_life', 'recommendation', 'follow_up'
  ]));

-- 4. Cleanup function for old plans
CREATE OR REPLACE FUNCTION cleanup_daily_plans()
RETURNS void AS $$
  DELETE FROM daily_proactive_plan
  WHERE plan_date < CURRENT_DATE - INTERVAL '30 days';
$$ LANGUAGE sql SECURITY DEFINER;
