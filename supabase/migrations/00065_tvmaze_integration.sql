-- TVMaze TV series tracking integration
-- User-curated watchlist with episode caching and spoiler management

-- User's tracked shows
CREATE TABLE user_watchlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tvmaze_show_id INT NOT NULL,
  show_name TEXT NOT NULL,
  show_image TEXT,
  show_status TEXT,                -- 'Running', 'Ended', 'To Be Determined'
  genres TEXT[] DEFAULT '{}',
  network TEXT,                    -- 'HBO', 'Apple TV+', 'Netflix'
  current_season INT,              -- user's viewing progress (optional)
  current_episode INT,             -- user's viewing progress (optional)
  spoiler_level TEXT DEFAULT 'none' CHECK (spoiler_level IN ('none', 'light', 'full')),
  is_active BOOLEAN DEFAULT true,
  added_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, tvmaze_show_id)
);

ALTER TABLE user_watchlist ENABLE ROW LEVEL SECURITY;

-- Users can read/write their own watchlist
CREATE POLICY "Users manage own watchlist"
  ON user_watchlist FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Service role can read all (for context building in edge functions)
CREATE POLICY "Service role full access on user_watchlist"
  ON user_watchlist FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Shared episode cache (one row per show, not per user)
CREATE TABLE show_episodes_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tvmaze_show_id INT NOT NULL,
  show_data JSONB NOT NULL DEFAULT '{}',     -- show metadata (name, genres, network, status, rating)
  episodes_json JSONB NOT NULL DEFAULT '[]', -- full episode list
  next_episode_date DATE,                     -- pre-computed for fast lookup
  last_episode_date DATE,                     -- most recent aired episode
  fetched_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(tvmaze_show_id)
);

ALTER TABLE show_episodes_cache ENABLE ROW LEVEL SECURITY;

-- Only service role writes cache
CREATE POLICY "Service role manages episode cache"
  ON show_episodes_cache FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Authenticated users can read cache (for Flutter UI episode display)
CREATE POLICY "Authenticated users read episode cache"
  ON show_episodes_cache FOR SELECT
  TO authenticated
  USING (true);

-- Enable tvmaze integration type in user_integrations
-- (uses existing table from migration 00047)

-- Indexes
CREATE INDEX idx_user_watchlist_user ON user_watchlist(user_id) WHERE is_active = true;
CREATE INDEX idx_user_watchlist_show ON user_watchlist(tvmaze_show_id);
CREATE INDEX idx_show_episodes_cache_show ON show_episodes_cache(tvmaze_show_id);
CREATE INDEX idx_show_episodes_cache_next_ep ON show_episodes_cache(next_episode_date) WHERE next_episode_date IS NOT NULL;
