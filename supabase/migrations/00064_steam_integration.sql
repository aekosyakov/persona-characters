-- Steam Integration: connection mapping + context cache.
-- No OAuth — uses app-level API key + per-user Steam ID.

CREATE TABLE steam_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  steam_id TEXT NOT NULL,
  steam_username TEXT,
  profile_url TEXT,
  avatar_url TEXT,
  is_public BOOLEAN DEFAULT true,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id)
);

ALTER TABLE steam_connections ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own connections"
  ON steam_connections FOR ALL
  USING (auth.uid() = user_id);

CREATE INDEX idx_steam_connections_user
  ON steam_connections(user_id) WHERE is_active = true;


CREATE TABLE steam_context_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  context_json JSONB NOT NULL DEFAULT '{}',
  fetched_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id)
);

ALTER TABLE steam_context_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role only"
  ON steam_context_cache FOR ALL
  USING (false)
  WITH CHECK (false);
