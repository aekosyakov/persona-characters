-- 00108_shared_context.sql
-- Shared topic context for multi-character topic intercept.
-- When primary sends a proactive message about a topic,
-- secondary characters can reference it 24h-7d later.

CREATE TABLE shared_topic_context (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  source_character_id TEXT NOT NULL,
  integration_type TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_shared_topic_user
  ON shared_topic_context(user_id, created_at DESC);

ALTER TABLE shared_topic_context ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages shared context"
  ON shared_topic_context FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Auto-cleanup: keep only last 30 days
CREATE OR REPLACE FUNCTION cleanup_shared_topics()
RETURNS void AS $$
  DELETE FROM shared_topic_context
  WHERE created_at < NOW() - INTERVAL '30 days';
$$ LANGUAGE sql;
