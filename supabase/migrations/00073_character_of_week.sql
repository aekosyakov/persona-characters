-- Add is_character_of_week column (only one should be true at a time)
ALTER TABLE characters ADD COLUMN IF NOT EXISTS is_character_of_week boolean NOT NULL DEFAULT false;
