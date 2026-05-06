-- rewards_catalog.accent_color — dominant chromatic note from preview_image.
--
-- Single hex color string (#RRGGBB) extracted once per JPEG by
-- characters/scripts/extract_reward_accents.py from the file at
-- preview_image_url. Pulse function returns this on FeedItem; client
-- tints the card background gradient at alpha ~0.2-0.3 so the card's
-- color matches its preview image instead of the hash-based fallback
-- palette in pulse_preview_gradients.dart.
--
-- Null for rows without a preview (drip/milestone/ritual) or before
-- the extraction script has run. Client falls back to the old
-- hash-based pulsePreviewGradient when null.

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS accent_color text NULL;
