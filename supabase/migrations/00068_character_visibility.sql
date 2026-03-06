-- Add visible column to characters table for hide-from-feed functionality
ALTER TABLE characters ADD COLUMN IF NOT EXISTS visible BOOLEAN NOT NULL DEFAULT true;

-- Index for quick filtering of visible characters
CREATE INDEX IF NOT EXISTS idx_characters_visible ON characters(visible) WHERE visible = true;
