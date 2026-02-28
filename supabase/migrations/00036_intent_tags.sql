-- Add intent_tags column for client-side intent-based character sorting.
-- Values come from profile.json (e.g. ["self_growth", "companionship"]).
ALTER TABLE public.characters ADD COLUMN IF NOT EXISTS intent_tags text[] DEFAULT '{}';
