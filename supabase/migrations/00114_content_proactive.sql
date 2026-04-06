-- 00114_content_proactive.sql
-- Adds content proactive message infrastructure:
-- - Split budget (social + content) in daily_proactive_plan
-- - Content delivery log for fine-grained dedup
-- - message_category on proactive_message_log

-- ── 1. Extend daily_proactive_plan with content budget ──────────

ALTER TABLE daily_proactive_plan
  ADD COLUMN IF NOT EXISTS content_budget INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS content_send_times TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS content_sent_count INT NOT NULL DEFAULT 0;

-- ── 2. Add message_category to proactive_message_log ────────────

ALTER TABLE proactive_message_log
  ADD COLUMN IF NOT EXISTS message_category TEXT NOT NULL DEFAULT 'social';

-- ── 3. Content delivery log (fine-grained dedup per content type) ─

CREATE TABLE IF NOT EXISTS content_delivery_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  dedup_key TEXT NOT NULL,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_delivery_user_type
  ON content_delivery_log(user_id, content_type, delivered_at DESC);

ALTER TABLE content_delivery_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access on content_delivery_log"
  ON content_delivery_log FOR ALL
  USING (auth.role() = 'service_role');
