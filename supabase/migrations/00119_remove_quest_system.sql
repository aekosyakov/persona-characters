-- Remove quest system: table, columns, and feature unlock entry
-- Quests replaced by hints-only guidance (generate-guidance still provides conversation hints)

-- Drop the quests table
DROP TABLE IF EXISTS public.character_quests;

-- Drop quest-related columns from relationship_levels
ALTER TABLE public.relationship_levels
  DROP COLUMN IF EXISTS last_completed_quest_level,
  DROP COLUMN IF EXISTS current_quest_hint;

-- Drop quest_skips from daily_usage
ALTER TABLE public.daily_usage
  DROP COLUMN IF EXISTS quest_skips;

-- Remove quest from feature_unlock_levels
DELETE FROM public.feature_unlock_levels WHERE feature = 'quest';
