-- Re-apply quest columns (00014 was tracked but never executed on remote)
ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS last_completed_quest_level int DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_quest_hint text;
