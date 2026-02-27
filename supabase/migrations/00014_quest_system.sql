-- Quest system columns on relationship_levels
ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS last_completed_quest_level int DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_quest_hint text;
