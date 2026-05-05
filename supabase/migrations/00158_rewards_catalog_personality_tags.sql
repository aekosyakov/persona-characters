-- rewards_catalog.personality_tags — affinity tags for personality-line UX.
--
-- Each row carries 0..N tags from the character personality_type whitelist
-- ('intellectual' | 'mysterious' | 'provocative' | 'supportive'). NULL or
-- empty array means "universal" — every personality sees this row.
--
-- Pulse "Что впереди" filters the feed by character.personality_type so each
-- character sees their own progression line. See
-- docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md
-- and the 4-line brainstorm in conversation history.

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS personality_tags text[] NULL;

CREATE INDEX IF NOT EXISTS rewards_catalog_personality_tags_idx
  ON public.rewards_catalog USING GIN (personality_tags);
