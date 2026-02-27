-- Add memory nudge tracking to relationship_levels
ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS last_memory_nudge_at timestamptz;
