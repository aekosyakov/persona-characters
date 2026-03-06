-- Character card impressions for analytics (funnel tracking)
CREATE TABLE IF NOT EXISTS character_impressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  character_id TEXT NOT NULL,
  source TEXT NOT NULL,  -- 'home_flirt', 'home_deep', 'home_warm', 'home_featured', 'home_new', 'search', 'see_all'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for per-character monthly aggregation
CREATE INDEX IF NOT EXISTS idx_impressions_char_month
  ON character_impressions(character_id, created_at);

-- Index for per-user dedup queries
CREATE INDEX IF NOT EXISTS idx_impressions_user_char
  ON character_impressions(user_id, character_id, created_at);

-- RPC for batch inserting impressions from client
CREATE OR REPLACE FUNCTION record_impressions(
  p_user_id UUID,
  p_impressions JSONB  -- array of {"character_id": "...", "source": "..."}
) RETURNS void AS $$
BEGIN
  INSERT INTO character_impressions (user_id, character_id, source)
  SELECT p_user_id, elem->>'character_id', elem->>'source'
  FROM jsonb_array_elements(p_impressions) AS elem;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
