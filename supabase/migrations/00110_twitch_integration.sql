-- 00110_twitch_integration.sql
-- Twitch integration: OAuth tokens + context cache.

CREATE TABLE twitch_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  token_expires_at TIMESTAMPTZ NOT NULL,
  twitch_user_id TEXT,          -- Twitch numeric user ID
  twitch_username TEXT,         -- Twitch display name
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE twitch_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own twitch tokens" ON twitch_tokens
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users delete own twitch tokens" ON twitch_tokens
  FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Service role manages twitch tokens" ON twitch_tokens
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX idx_twitch_tokens_user ON twitch_tokens(user_id) WHERE is_active = true;

-- Context cache (24h TTL, same as YouTube)
CREATE TABLE twitch_context_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  context_json JSONB NOT NULL DEFAULT '{}',
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE twitch_context_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role manages twitch cache" ON twitch_context_cache
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Add twitch to proactive_message_log allowed types
ALTER TABLE proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;
ALTER TABLE proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'youtube', 'spontaneous', 'reminder', 'random', 'reaction', 'event',
    'weather', 'music_pattern', 'youtube_topic', 'discovery', 'twitch'
  ]));
