-- Add new_badge_until column for "New" badge on home screen.
-- Default: 7 days after creation, so newly seeded characters auto-get a badge.
ALTER TABLE characters ADD COLUMN IF NOT EXISTS new_badge_until timestamptz
  DEFAULT (now() + interval '7 days');

-- Backfill existing characters based on their creation date.
UPDATE characters SET new_badge_until = created_at + interval '7 days';
