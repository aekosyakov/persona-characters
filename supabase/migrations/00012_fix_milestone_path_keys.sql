-- Fix milestone and gallery_manifest jsonb keys to match relationship_type values.
-- Seed data used "romance"/"friendship" but relationship_type stores "romantic"/"friend".
-- This caused milestone behavior injection to silently fail for 2 of 3 paths.

-- Rename milestones keys: "romance" → "romantic", "friendship" → "friend"
UPDATE public.characters
SET milestones = (
  milestones
  - 'romance'
  - 'friendship'
  || jsonb_build_object(
    'romantic', COALESCE(milestones->'romance', '[]'::jsonb),
    'friend', COALESCE(milestones->'friendship', '[]'::jsonb)
  )
)
WHERE milestones ? 'romance' OR milestones ? 'friendship';

-- Rename gallery_manifest keys: "romance" → "romantic", "friendship" → "friend"
UPDATE public.characters
SET gallery_manifest = (
  gallery_manifest
  - 'romance'
  - 'friendship'
  || jsonb_build_object(
    'romantic', COALESCE(gallery_manifest->'romance', '{}'::jsonb),
    'friend', COALESCE(gallery_manifest->'friendship', '{}'::jsonb)
  )
)
WHERE gallery_manifest ? 'romance' OR gallery_manifest ? 'friendship';
