-- 00104_integration_discovery.sql
-- Track discovery suggestion state per user per integration.
-- Used for exponential backoff cooldowns when users ignore discovery bubbles.

CREATE TABLE integration_discovery_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  integration_type TEXT NOT NULL,  -- 'apple_music', 'google_calendar', 'tvmaze', 'youtube'
  last_shown_at TIMESTAMPTZ,
  ignore_count INT NOT NULL DEFAULT 0,  -- exponential backoff: cooldown = 2^ignore_count days
  last_interacted_at TIMESTAMPTZ,       -- reset cooldown when user engages with topic
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, integration_type)
);

ALTER TABLE integration_discovery_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role manages discovery state"
  ON integration_discovery_state FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE INDEX idx_discovery_state_user
  ON integration_discovery_state(user_id);
