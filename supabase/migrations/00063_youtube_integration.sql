-- YouTube Integration: context cache for subscriptions + liked videos.
-- Reuses google_tokens table (shared OAuth with Calendar).
-- youtube.readonly scope stored in google_tokens.scopes[].

CREATE TABLE youtube_context_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  context_json JSONB NOT NULL DEFAULT '{}',
  fetched_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id)
);

ALTER TABLE youtube_context_cache ENABLE ROW LEVEL SECURITY;

-- Only Edge Functions (service_role) read/write this table.
CREATE POLICY "Service role only"
  ON youtube_context_cache FOR ALL
  USING (false)
  WITH CHECK (false);

CREATE INDEX idx_youtube_cache_user ON youtube_context_cache(user_id);
