-- 00103_character_likes.sql
-- Like system for UGC characters.
-- Mirrors character_follows pattern: user action table + denormalized count + sync trigger.

-- Denormalized likes_count on characters table
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS likes_count INT NOT NULL DEFAULT 0;

-- Likes table
CREATE TABLE IF NOT EXISTS public.character_likes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, character_id)
);

ALTER TABLE public.character_likes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own likes"
  ON public.character_likes FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can like characters"
  ON public.character_likes FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can unlike characters"
  ON public.character_likes FOR DELETE
  USING (auth.uid() = user_id);

-- Index for fast count lookups per character
CREATE INDEX IF NOT EXISTS idx_character_likes_character_id
  ON public.character_likes (character_id);

-- Sync denormalized likes_count on characters table
CREATE OR REPLACE FUNCTION public.sync_likes_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.characters
    SET likes_count = likes_count + 1
    WHERE id = NEW.character_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.characters
    SET likes_count = GREATEST(likes_count - 1, 0)
    WHERE id = OLD.character_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_sync_likes_count
  AFTER INSERT OR DELETE ON public.character_likes
  FOR EACH ROW EXECUTE FUNCTION public.sync_likes_count();

-- Toggle-like RPC: insert if not exists, delete if exists. Returns new state.
CREATE OR REPLACE FUNCTION public.toggle_character_like(p_character_id TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_exists BOOLEAN;
  v_new_count INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.character_likes
    WHERE user_id = v_user_id AND character_id = p_character_id
  ) INTO v_exists;

  IF v_exists THEN
    DELETE FROM public.character_likes
    WHERE user_id = v_user_id AND character_id = p_character_id;
  ELSE
    INSERT INTO public.character_likes (user_id, character_id)
    VALUES (v_user_id, p_character_id);
  END IF;

  SELECT likes_count INTO v_new_count
  FROM public.characters WHERE id = p_character_id;

  RETURN json_build_object(
    'is_liked', NOT v_exists,
    'likes_count', v_new_count
  );
END;
$$;

-- Update daily popularity recalibration to include likes (weight: 0.5 per like)
-- Drop and recreate the cron job with updated query
SELECT cron.unschedule('ugc-popularity-recalibrate-daily');

SELECT cron.schedule(
  'ugc-popularity-recalibrate-daily',
  '30 3 * * *',
  $$UPDATE public.characters c
    SET popularity_score = sub.score
    FROM (
      SELECT
        conv.character_id,
        COALESCE(COUNT(DISTINCT m.id) * 0.1, 0)
          + COALESCE(f.follow_score, 0)
          + COALESCE(l.like_score, 0) AS score
      FROM public.conversations conv
      JOIN public.messages m ON m.conversation_id = conv.id
      LEFT JOIN (
        SELECT character_id, COUNT(*) * 2.0 AS follow_score
        FROM public.character_follows
        GROUP BY character_id
      ) f ON f.character_id = conv.character_id
      LEFT JOIN (
        SELECT character_id, COUNT(*) * 0.5 AS like_score
        FROM public.character_likes
        GROUP BY character_id
      ) l ON l.character_id = conv.character_id
      WHERE m.role = 'user'
        AND m.created_at > NOW() - INTERVAL '7 days'
      GROUP BY conv.character_id, f.follow_score, l.like_score
    ) sub
    WHERE c.id = sub.character_id
      AND c.source = 'ugc'$$
);
