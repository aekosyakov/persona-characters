-- Mode-density parity 2026-05-09: supportive had 2 modes (therapist, poetic);
-- everyone else had 4-5. Brings supportive to 5, provocative to 5.
--
-- Strategy:
--   1. Share `mode_mentor`     — int → [int, supportive]   (wise + caring guide)
--   2. Share `mode_royalty`    — prov → [prov, supportive] (gracious)
--   3. Promote `mode_anime` from "metadata only" to a real reward at L29
--      with tags [supportive, provocative]. Anime mode already exists in
--      `mode_metadata` (display_name "Anime Mode", icon "✨") — it just
--      had no level entry in rewards_catalog so it never unlocked. The L29
--      slot is empty for both sup and prov in their current schedules.
--
-- Final mode count per type:
--   supportive   = 5  (therapist L13, poetic L17, anime L29, mentor L42, royalty L43)
--   mysterious   = 5  (unchanged)
--   intellectual = 5  (unchanged)
--   provocative  = 5  (charmer L13, vampire L24, anime L29, rockstar L34, royalty L43)

-- 1 + 2: tag broadening
UPDATE public.rewards_catalog
   SET personality_tags = ARRAY['intellectual','supportive']
 WHERE id = 'mode_mentor';

UPDATE public.rewards_catalog
   SET personality_tags = ARRAY['provocative','supportive']
 WHERE id = 'mode_royalty';

-- 3: new reward row for an existing mode_metadata entry
INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order, personality_tags, accent_color, preview_image_url)
VALUES
  ('mode_anime', 29, 'free', 'voice', 'mode_unlock',
   jsonb_build_object('mode_id', 'anime'),
   'mode_anime', 0,
   ARRAY['supportive','provocative'],
   '#F472B6',
   'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/mode_anime.jpg?v=20260509');
