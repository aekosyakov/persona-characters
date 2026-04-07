-- 00115_integration_insights.sql
-- Claude-generated insights for integration popups.
-- Each insight is a JSON blob rendered directly by Flutter UI.

-- ── 1. Insights cache table ──────────────────────────────

CREATE TABLE IF NOT EXISTS integration_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id UUID NOT NULL,
  integration_type TEXT NOT NULL,

  insights_json JSONB NOT NULL,          -- full JSON for UI render (take, cards, whisper, stats)
  data_hash TEXT,                        -- SHA-256 of raw data, skip regeneration if unchanged
  version INT NOT NULL DEFAULT 1,        -- increments each generation
  previous_insights_json JSONB,          -- passed to prompt so Claude doesn't repeat

  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours',

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(user_id, character_id, integration_type)
);

CREATE INDEX IF NOT EXISTS idx_insights_user_type
  ON integration_insights(user_id, integration_type);

ALTER TABLE integration_insights ENABLE ROW LEVEL SECURITY;

-- Users read own insights
CREATE POLICY "Users read own insights"
  ON integration_insights FOR SELECT
  USING (auth.uid() = user_id);

-- Service role full access (server writes)
CREATE POLICY "Service role manages insights"
  ON integration_insights FOR ALL
  USING (auth.role() = 'service_role');

-- ── 2. Feedback table ────────────────────────────────────

CREATE TABLE IF NOT EXISTS integration_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  insight_id UUID NOT NULL REFERENCES integration_insights(id) ON DELETE CASCADE,

  reaction TEXT NOT NULL CHECK (reaction IN ('hit', 'miss')),
  insight_title TEXT,                    -- which specific card (for analytics)

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feedback_user
  ON integration_feedback(user_id);

ALTER TABLE integration_feedback ENABLE ROW LEVEL SECURITY;

-- Users manage own feedback
CREATE POLICY "Users manage own feedback"
  ON integration_feedback FOR ALL
  USING (auth.uid() = user_id);

-- Service role full access
CREATE POLICY "Service role manages feedback"
  ON integration_feedback FOR ALL
  USING (auth.role() = 'service_role');
