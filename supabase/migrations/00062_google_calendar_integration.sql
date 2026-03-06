-- Google Calendar Integration: OAuth tokens + calendar context cache
-- Enables server-side Google Calendar API access for AI companion context.

-- ============================================================
-- 1. google_tokens: stores Google OAuth2 refresh + access tokens
-- ============================================================
CREATE TABLE google_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  token_expires_at TIMESTAMPTZ NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  google_email TEXT,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id)
);

ALTER TABLE google_tokens ENABLE ROW LEVEL SECURITY;

-- Users can read their own token status (for connection checks).
-- Writes are done by Edge Functions using service_role.
CREATE POLICY "Users can read own tokens"
  ON google_tokens FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own tokens"
  ON google_tokens FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX idx_google_tokens_user ON google_tokens(user_id) WHERE is_active = true;


-- ============================================================
-- 2. calendar_context_cache: caches formatted calendar context
-- ============================================================
CREATE TABLE calendar_context_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  context_date DATE NOT NULL,
  events_json JSONB NOT NULL DEFAULT '[]',
  fetched_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, context_date)
);

ALTER TABLE calendar_context_cache ENABLE ROW LEVEL SECURITY;

-- Only Edge Functions (service_role) read/write this table.
-- No user-facing RLS policies needed.
CREATE POLICY "Service role only"
  ON calendar_context_cache FOR ALL
  USING (false)
  WITH CHECK (false);

CREATE INDEX idx_calendar_cache_user_date
  ON calendar_context_cache(user_id, context_date);
