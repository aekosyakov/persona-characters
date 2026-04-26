-- Home redesign: add cta_text and mood_categories columns to characters
ALTER TABLE characters ADD COLUMN IF NOT EXISTS cta_text TEXT;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS mood_categories TEXT[] DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_characters_mood_categories ON characters USING GIN (mood_categories);
