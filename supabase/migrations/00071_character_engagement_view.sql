-- Character engagement materialized view
-- Aggregates per-character metrics for Studio analytics dashboard
-- Refresh daily via pg_cron (or manually: REFRESH MATERIALIZED VIEW CONCURRENTLY character_engagement)

CREATE MATERIALIZED VIEW IF NOT EXISTS character_engagement AS
SELECT
  c.id AS character_id,
  c.name,
  c.category AS categories,

  -- Acquisition: impressions and first chat starts
  COALESCE(imp.total_views, 0) AS total_views,
  COALESCE(conv.total_starts, 0) AS total_starts,
  CASE WHEN COALESCE(imp.total_views, 0) > 0
    THEN ROUND(COALESCE(conv.total_starts, 0)::numeric / imp.total_views, 3)
    ELSE 0 END AS start_rate,

  -- Retention: active users in last 7 days
  COALESCE(active7.active_7d, 0) AS active_7d,

  -- Depth: average relationship level
  COALESCE(rl_agg.avg_level, 0) AS avg_level,

  -- Primary companion count
  COALESCE(prim.primary_count, 0) AS primary_count,

  -- Conversation depth
  COALESCE(msg_agg.avg_messages_per_user, 0) AS avg_messages_per_user,

  NOW() AS refreshed_at

FROM characters c

-- Total impressions (last 30 days)
LEFT JOIN LATERAL (
  SELECT COUNT(DISTINCT user_id) AS total_views
  FROM character_impressions ci
  WHERE ci.character_id = c.id
    AND ci.created_at > NOW() - INTERVAL '30 days'
) imp ON true

-- Total conversation starts (distinct users who started a chat)
LEFT JOIN LATERAL (
  SELECT COUNT(DISTINCT user_id) AS total_starts
  FROM conversations cv
  WHERE cv.character_id = c.id
) conv ON true

-- Active in last 7 days (users who sent a message)
LEFT JOIN LATERAL (
  SELECT COUNT(DISTINCT cv.user_id) AS active_7d
  FROM conversations cv
  JOIN messages m ON m.conversation_id = cv.id
  WHERE cv.character_id = c.id
    AND m.role = 'user'
    AND m.created_at > NOW() - INTERVAL '7 days'
) active7 ON true

-- Average relationship level
LEFT JOIN LATERAL (
  SELECT ROUND(AVG(level)::numeric, 1) AS avg_level
  FROM relationship_levels rl
  WHERE rl.character_id = c.id
) rl_agg ON true

-- Primary companion count
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS primary_count
  FROM profiles p
  WHERE p.primary_character_id = c.id
) prim ON true

-- Average messages per user
LEFT JOIN LATERAL (
  SELECT ROUND(AVG(cv.message_count)::numeric, 0) AS avg_messages_per_user
  FROM conversations cv
  WHERE cv.character_id = c.id
    AND cv.message_count > 0
) msg_agg ON true

WHERE c.visible = true;

-- Unique index for CONCURRENTLY refresh
CREATE UNIQUE INDEX IF NOT EXISTS idx_character_engagement_id
  ON character_engagement(character_id);

-- Schedule daily refresh (requires pg_cron extension)
-- Run this manually if pg_cron is not available:
-- SELECT cron.schedule('refresh-character-engagement', '0 4 * * *', 'REFRESH MATERIALIZED VIEW CONCURRENTLY character_engagement');
