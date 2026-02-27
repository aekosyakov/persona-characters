-- V3 Redesign: Netflix-style layout, multi-category, memory categories
-- Drop V2 card_size column (card format is now driven by category)
ALTER TABLE characters DROP COLUMN IF EXISTS card_size;

-- Convert category from TEXT to TEXT[] (drop old, add new)
ALTER TABLE characters DROP COLUMN IF EXISTS category;
ALTER TABLE characters ADD COLUMN category TEXT[] DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_characters_category ON characters USING GIN (category);

-- New columns for V3
ALTER TABLE characters ADD COLUMN IF NOT EXISTS scene TEXT;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS display_order INTEGER DEFAULT 0;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS img_portrait TEXT;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS img_landscape TEXT;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS img_square TEXT;

-- Populate categories for existing characters
UPDATE characters SET category = '{romance,comfort}' WHERE id = 'sofia';
UPDATE characters SET category = '{comfort,intellectual}' WHERE id = 'maya';
UPDATE characters SET category = '{intellectual,fun}' WHERE id = 'lena';
UPDATE characters SET category = '{adventure,romance}' WHERE id = 'nadia';
UPDATE characters SET category = '{mentor,comfort}' WHERE id = 'marcus';
UPDATE characters SET category = '{fun,adventure}' WHERE id = 'kai';

-- Memory category classification
ALTER TABLE character_memories
  ADD COLUMN IF NOT EXISTS category TEXT DEFAULT 'fact';

-- Add check constraint separately (IF NOT EXISTS not supported for constraints)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'character_memories_category_check'
  ) THEN
    ALTER TABLE character_memories
      ADD CONSTRAINT character_memories_category_check
      CHECK (category IN ('fact', 'preference', 'emotion', 'moment'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_memories_category
  ON character_memories (user_id, character_id, category);
