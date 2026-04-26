-- 00092_character_follows.sql
-- Follow system: users follow characters (not other users).
-- Denormalized followers_count on characters is kept in sync via trigger.

CREATE TABLE IF NOT EXISTS public.character_follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, character_id)
);

ALTER TABLE public.character_follows ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own follows"
  ON public.character_follows FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can follow characters"
  ON public.character_follows FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can unfollow characters"
  ON public.character_follows FOR DELETE
  USING (auth.uid() = user_id);

-- Sync denormalized followers_count on characters table
CREATE OR REPLACE FUNCTION public.sync_followers_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.characters
    SET followers_count = followers_count + 1
    WHERE id = NEW.character_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.characters
    SET followers_count = GREATEST(followers_count - 1, 0)
    WHERE id = OLD.character_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_sync_followers_count
  AFTER INSERT OR DELETE ON public.character_follows
  FOR EACH ROW EXECUTE FUNCTION public.sync_followers_count();
