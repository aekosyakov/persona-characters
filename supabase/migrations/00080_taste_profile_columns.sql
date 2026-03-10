-- Add taste profile columns for character profile card redesign
-- See feature-character-profile.md for UI spec

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS bio_short TEXT,
  ADD COLUMN IF NOT EXISTS interests JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS favorites JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS personality_traits JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS accent_color TEXT,
  ADD COLUMN IF NOT EXISTS chip_palette JSONB DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.characters.bio_short IS '2-sentence bio for profile card About tab';
COMMENT ON COLUMN public.characters.interests IS 'Array of 6 interest chip strings';
COMMENT ON COLUMN public.characters.favorites IS 'Object: music, film_or_show, book, podcast_or_youtube, game, comfort_drink, comfort_food, place';
COMMENT ON COLUMN public.characters.personality_traits IS 'Array of {trait, value} for personality bars';
COMMENT ON COLUMN public.characters.accent_color IS 'Hex color for profile accent (tagline, tabs, bars)';
COMMENT ON COLUMN public.characters.chip_palette IS 'Array of 6 hex colors for interest chips';
