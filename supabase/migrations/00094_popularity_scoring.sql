-- 00094_popularity_scoring.sql
-- Popularity scoring for UGC characters.
-- Trigger: increment on user messages (via conversations JOIN).
-- Cron: hourly decay + daily recalibration.

-- Increment popularity when a user sends a message to a UGC character.
-- messages table doesn't have character_id — JOIN through conversations.
-- Single UPDATE with subquery — avoids two separate SELECTs per message.
CREATE OR REPLACE FUNCTION public.increment_character_popularity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Only count user messages, not assistant/system
  IF NEW.role <> 'user' THEN
    RETURN NEW;
  END IF;

  -- Resolve character_id via conversations and increment in one step.
  -- Only UGC characters get popularity tracking.
  UPDATE public.characters
  SET popularity_score = popularity_score + 0.1
  WHERE id = (
    SELECT conv.character_id
    FROM public.conversations conv
    WHERE conv.id = NEW.conversation_id
  )
  AND source = 'ugc';

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_popularity_on_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.increment_character_popularity();

-- Hourly time decay: popularity_score *= 0.97 for public UGC characters
SELECT cron.schedule(
  'ugc-popularity-decay-hourly',
  '0 * * * *',
  $$UPDATE public.characters
    SET popularity_score = popularity_score * 0.97
    WHERE source = 'ugc' AND is_public = true AND popularity_score > 0.01$$
);

-- Daily recalibration at 03:30 UTC: recalculate from actual 7-day activity
SELECT cron.schedule(
  'ugc-popularity-recalibrate-daily',
  '30 3 * * *',
  $$UPDATE public.characters c
    SET popularity_score = sub.score
    FROM (
      SELECT
        conv.character_id,
        COALESCE(COUNT(m.id) * 0.1, 0) + COALESCE(f.follow_score, 0) AS score
      FROM public.conversations conv
      JOIN public.messages m ON m.conversation_id = conv.id
      LEFT JOIN (
        SELECT character_id, COUNT(*) * 2.0 AS follow_score
        FROM public.character_follows
        GROUP BY character_id
      ) f ON f.character_id = conv.character_id
      WHERE m.role = 'user'
        AND m.created_at > NOW() - INTERVAL '7 days'
      GROUP BY conv.character_id, f.follow_score
    ) sub
    WHERE c.id = sub.character_id
      AND c.source = 'ugc'$$
);
