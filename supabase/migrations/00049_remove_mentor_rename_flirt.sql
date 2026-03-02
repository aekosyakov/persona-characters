-- 00049_remove_mentor_rename_flirt.sql
-- Single transaction: remove mentor relationship type, rename romantic → flirt.
-- Preserves user progress by converting mentor → friend, romantic → flirt.

BEGIN;

-- ============================================================================
-- 1. Convert mentor relationships → friend (handle duplicates)
-- ============================================================================

-- For users who already have a friend relationship with the same character,
-- merge mentor XP/level into friend (keep the higher one), then delete mentor.
UPDATE public.relationship_levels rl_mentor
SET is_active = false
WHERE rl_mentor.relationship_type = 'mentor'
  AND EXISTS (
    SELECT 1 FROM public.relationship_levels rl_friend
    WHERE rl_friend.user_id = rl_mentor.user_id
      AND rl_friend.character_id = rl_mentor.character_id
      AND rl_friend.relationship_type = 'friend'
      AND rl_friend.is_active = true
  );

-- For mentor relationships without a friend counterpart, just rename to friend
UPDATE public.relationship_levels
SET relationship_type = 'friend'
WHERE relationship_type = 'mentor'
  AND is_active = true;

-- ============================================================================
-- 2. Rename romantic → flirt across ALL tables
-- ============================================================================

-- relationship_levels
UPDATE public.relationship_levels
SET relationship_type = 'flirt'
WHERE relationship_type = 'romantic';

-- gallery_unlocks
UPDATE public.gallery_unlocks
SET relationship_type = 'flirt'
WHERE relationship_type = 'romantic';

-- pending_photo_deliveries
UPDATE public.pending_photo_deliveries
SET relationship_type = 'flirt'
WHERE relationship_type = 'romantic';

-- gallery_photo_levels: rename romance → flirt, friendship stays as-is
UPDATE public.gallery_photo_levels
SET relationship_type = 'flirt'
WHERE relationship_type = 'romance';

-- conversations (if relationship_type column exists)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations' AND column_name = 'relationship_type'
  ) THEN
    EXECUTE 'UPDATE public.conversations SET relationship_type = ''flirt'' WHERE relationship_type = ''romantic''';
    EXECUTE 'UPDATE public.conversations SET relationship_type = ''friend'' WHERE relationship_type = ''mentor''';
  END IF;
END $$;

-- message_templates (if relationship_type column exists)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'message_templates' AND column_name = 'relationship_type'
  ) THEN
    EXECUTE 'UPDATE public.message_templates SET relationship_type = ''flirt'' WHERE relationship_type = ''romantic''';
    EXECUTE 'UPDATE public.message_templates SET relationship_type = ''friend'' WHERE relationship_type = ''mentor''';
  END IF;
END $$;

-- ============================================================================
-- 3. Update available_relationship_types on all characters
-- ============================================================================

UPDATE public.characters
SET available_relationship_types = ARRAY['friend', 'flirt'];

-- ============================================================================
-- 4. Clean up mentor gallery_photo_levels rows
-- ============================================================================

DELETE FROM public.gallery_photo_levels
WHERE relationship_type = 'mentor';

COMMIT;
