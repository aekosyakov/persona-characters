-- Chatters count: unique users who have chatted with each character (level > 1)
-- Updated periodically by refresh_chatters_count() called from health-check

ALTER TABLE public.characters ADD COLUMN IF NOT EXISTS chatters_count int NOT NULL DEFAULT 0;

-- Fill from actual data
UPDATE characters c SET chatters_count = coalesce(sub.cnt, 0)
FROM (
  SELECT character_id, count(*) as cnt
  FROM relationship_levels WHERE level > 1
  GROUP BY character_id
) sub
WHERE c.id = sub.character_id;

-- Function to refresh (called periodically)
CREATE OR REPLACE FUNCTION public.refresh_chatters_count()
RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE characters c SET chatters_count = coalesce(sub.cnt, 0)
  FROM (
    SELECT character_id, count(*) as cnt
    FROM relationship_levels WHERE level > 1
    GROUP BY character_id
  ) sub
  WHERE c.id = sub.character_id AND c.chatters_count IS DISTINCT FROM sub.cnt;
$$;
