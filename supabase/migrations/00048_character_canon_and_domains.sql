-- 00048_character_canon_and_domains.sql
-- Add canon (location/origin/profession) and domains_of_comfort to characters table.

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS canon jsonb,
  ADD COLUMN IF NOT EXISTS domains_of_comfort jsonb DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.characters.canon IS 'Character canonical facts: origin_city, current_city, timezone, lat/lon, languages, profession';
COMMENT ON COLUMN public.characters.domains_of_comfort IS 'Topics where character speaks with special depth and passion';
