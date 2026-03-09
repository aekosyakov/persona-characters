-- 00077_backfill_secret_unlocks.sql
-- Backfill secret_unlocks for users who already reached the required level
-- but never got unlock rows (because the secrets feature was deployed after
-- they leveled up, or the level-up event was missed).

INSERT INTO public.secret_unlocks (user_id, character_id, secret_number, unlocked_at)
SELECT
  rl.user_id,
  cs.character_id,
  cs.secret_number,
  now()
FROM public.character_secrets cs
JOIN public.relationship_levels rl
  ON rl.character_id = cs.character_id
  AND rl.level >= cs.unlock_level
WHERE NOT EXISTS (
  SELECT 1 FROM public.secret_unlocks su
  WHERE su.user_id = rl.user_id
    AND su.character_id = cs.character_id
    AND su.secret_number = cs.secret_number
);
