-- 00112_photo_monetization.sql
-- Photo monetization: analytics, packs, share support.

-- 1. Photo generation log — track every generation for analytics
CREATE TABLE photo_generation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL,
  photo_type TEXT NOT NULL,       -- 'selfie', 'pov', 'pet', 'atmosphere', 'workspace'
  trigger TEXT NOT NULL,          -- 'user_request', 'proactive', 'gallery_unlock'
  tier TEXT NOT NULL,             -- user's subscription tier at generation time
  quota_remaining INT,            -- photos remaining after this generation
  conversation_id UUID,
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_photo_log_user ON photo_generation_log(user_id, generated_at DESC);
CREATE INDEX idx_photo_log_daily ON photo_generation_log(generated_at);

ALTER TABLE photo_generation_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role manages photo log" ON photo_generation_log
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 2. Extend image_boosters for photo packs (count-based, not just time-based)
ALTER TABLE image_boosters
  ADD COLUMN IF NOT EXISTS remaining_count INT,
  ADD COLUMN IF NOT EXISTS pack_type TEXT;  -- 'starter', 'explorer', 'creator', 'time_based'

-- 3. RPC to claim a photo from a count-based pack
CREATE OR REPLACE FUNCTION claim_pack_photo(p_user_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_booster_id UUID;
BEGIN
  -- Find active count-based booster with remaining photos
  SELECT id INTO v_booster_id
  FROM image_boosters
  WHERE user_id = p_user_id
  AND remaining_count > 0
  AND (expires_at IS NULL OR expires_at > NOW())
  ORDER BY created_at ASC  -- use oldest pack first
  LIMIT 1
  FOR UPDATE;

  IF v_booster_id IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE image_boosters
  SET remaining_count = remaining_count - 1
  WHERE id = v_booster_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. Photo stats RPC for dashboard/analytics
CREATE OR REPLACE FUNCTION get_photo_stats(p_days INT DEFAULT 7)
RETURNS TABLE (
  day DATE,
  total_generated BIGINT,
  unique_users BIGINT,
  avg_per_user NUMERIC,
  by_type JSONB,
  by_tier JSONB,
  hit_limit_count BIGINT
) AS $$
  SELECT
    generated_at::date as day,
    COUNT(*) as total_generated,
    COUNT(DISTINCT user_id) as unique_users,
    ROUND(COUNT(*)::numeric / GREATEST(COUNT(DISTINCT user_id), 1), 1) as avg_per_user,
    jsonb_object_agg(
      COALESCE(photo_type, 'unknown'),
      type_count
    ) as by_type,
    jsonb_object_agg(
      COALESCE(tier, 'unknown'),
      tier_count
    ) as by_tier,
    COUNT(*) FILTER (WHERE quota_remaining = 0) as hit_limit_count
  FROM (
    SELECT
      generated_at,
      user_id,
      photo_type,
      tier,
      quota_remaining,
      COUNT(*) OVER (PARTITION BY generated_at::date, photo_type) as type_count,
      COUNT(*) OVER (PARTITION BY generated_at::date, tier) as tier_count
    FROM photo_generation_log
    WHERE generated_at > CURRENT_DATE - p_days * INTERVAL '1 day'
  ) sub
  GROUP BY generated_at::date
  ORDER BY day DESC;
$$ LANGUAGE sql STABLE;
