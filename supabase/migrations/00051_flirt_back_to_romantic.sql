-- 00051_flirt_back_to_romantic.sql
-- Revert "flirt" → "romantic" in DB for Flutter app compatibility.
-- The app was built with "romantic"/"romance" naming and doesn't know about "flirt".
-- Local files keep "flirt" terminology; the pipeline maps flirt→romantic when seeding.

BEGIN;

-- relationship_levels
UPDATE public.relationship_levels
SET relationship_type = 'romantic'
WHERE relationship_type = 'flirt';

-- gallery_unlocks
UPDATE public.gallery_unlocks
SET relationship_type = 'romantic'
WHERE relationship_type = 'flirt';

-- pending_photo_deliveries
UPDATE public.pending_photo_deliveries
SET relationship_type = 'romantic'
WHERE relationship_type = 'flirt';

-- gallery_photo_levels: flirt → romance (this table uses "romance" not "romantic")
UPDATE public.gallery_photo_levels
SET relationship_type = 'romance'
WHERE relationship_type = 'flirt';

-- conversations
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'relationship_type'
  ) THEN
    EXECUTE 'UPDATE public.conversations SET relationship_type = ''romantic'' WHERE relationship_type = ''flirt''';
  END IF;
END $$;

-- message_templates
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'message_templates' AND column_name = 'relationship_type'
  ) THEN
    EXECUTE 'UPDATE public.message_templates SET relationship_type = ''romantic'' WHERE relationship_type = ''flirt''';
  END IF;
END $$;

-- available_relationship_types
UPDATE public.characters
SET available_relationship_types = ARRAY['friend', 'romantic'];

COMMIT;
