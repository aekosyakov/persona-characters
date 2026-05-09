-- Milestone scheme overhaul 2026-05-09: every 10 levels, amount = level / 2.
--
--   L10 → +5  · L20 → +10 · L30 → +15 · L40 → +20 · L50 → +25
--
-- Replaces the prior 25/50 scheme. The xp_engine credits-drip path treats
-- milestone_credits as preempting the silent drip at that level — so users
-- now hit a visible "+X 📸" toast every 10 levels instead of getting silent
-- 1-3 credit drips on every "empty" level around them.
--
-- All milestones are universal (personality_tags = null). Payload follows
-- the existing { amount: N } contract that grant_photo_credits consumes.
--
-- Side-effect: mode_royalty was at L40 [provocative]; now milestone_lv40
-- sits there universally → provocative would get two rewards on the same
-- level. Royalty moves to L43 (free in every personality's schedule).

-- ─── Drop the old single milestone (and its flavor rows) ─────────────────
DELETE FROM public.character_rewards_flavor WHERE flavor_key = 'milestone_lv25';
DELETE FROM public.rewards_catalog          WHERE id          = 'milestone_lv25';

-- ─── Update milestone_lv50: 30 → 25 (half of 50) ─────────────────────────
UPDATE public.rewards_catalog
   SET payload = jsonb_build_object('amount', 25)
 WHERE id = 'milestone_lv50';

-- ─── Insert 4 new milestones (L10/20/30/40) ──────────────────────────────
-- accent_color follows a warm gold gradient (light → deeper) by level so the
-- celebration toasts visually escalate. preview_image_url uses the stable
-- pattern; assets at character-images/_shared/reward_previews/{id}.jpg.
INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order, personality_tags, accent_color, preview_image_url)
VALUES
  ('milestone_lv10', 10, 'free', 'photo', 'milestone_credits',
   jsonb_build_object('amount', 5),  'milestone_lv10', 0, NULL,
   '#FED7AA',
   'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv10.jpg?v=20260509'),
  ('milestone_lv20', 20, 'free', 'photo', 'milestone_credits',
   jsonb_build_object('amount', 10), 'milestone_lv20', 0, NULL,
   '#FBBF24',
   'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv20.jpg?v=20260509'),
  ('milestone_lv30', 30, 'free', 'photo', 'milestone_credits',
   jsonb_build_object('amount', 15), 'milestone_lv30', 0, NULL,
   '#F59E0B',
   'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv30.jpg?v=20260509'),
  ('milestone_lv40', 40, 'free', 'photo', 'milestone_credits',
   jsonb_build_object('amount', 20), 'milestone_lv40', 0, NULL,
   '#D97706',
   'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/milestone_lv40.jpg?v=20260509');

-- ─── Move mode_royalty off L40 to dodge milestone_lv40 conflict ──────────
UPDATE public.rewards_catalog SET level = 43 WHERE id = 'mode_royalty';
