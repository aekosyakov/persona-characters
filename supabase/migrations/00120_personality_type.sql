-- Add personality_type column for unified type badges
-- Values: supportive, intellectual, mysterious, chaotic, provocative, chill
ALTER TABLE public.characters ADD COLUMN IF NOT EXISTS personality_type text;
