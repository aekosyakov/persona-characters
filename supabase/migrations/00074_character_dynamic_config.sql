-- 00074_character_dynamic_config.sql
-- Add emoji column, fill canon for characters missing it,
-- and add timing + local_holidays to every character's canon.

-- ============================================================
-- 1. Add emoji column
-- ============================================================

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS emoji text;

COMMENT ON COLUMN public.characters.emoji IS 'Single emoji representing the character personality/vibe';

-- ============================================================
-- 2. Populate emoji for all 18 characters
-- ============================================================

UPDATE public.characters SET emoji = '🎻' WHERE id = 'aria';
UPDATE public.characters SET emoji = '🧭' WHERE id = 'finn';
UPDATE public.characters SET emoji = '⚡' WHERE id = 'lena';
UPDATE public.characters SET emoji = '🔥' WHERE id = 'leo';
UPDATE public.characters SET emoji = '🔭' WHERE id = 'luna';
UPDATE public.characters SET emoji = '🎷' WHERE id = 'marcus';
UPDATE public.characters SET emoji = '🌊' WHERE id = 'maya';
UPDATE public.characters SET emoji = '♟️' WHERE id = 'meera';
UPDATE public.characters SET emoji = '🖤' WHERE id = 'morrigan';
UPDATE public.characters SET emoji = '🌍' WHERE id = 'nadia';
UPDATE public.characters SET emoji = '🦅' WHERE id = 'raven';
UPDATE public.characters SET emoji = '📷' WHERE id = 'ren';
UPDATE public.characters SET emoji = '🏔' WHERE id = 'sasha';
UPDATE public.characters SET emoji = '🕊️' WHERE id = 'seraphine';
UPDATE public.characters SET emoji = '🎨' WHERE id = 'sofia';
UPDATE public.characters SET emoji = '🏛' WHERE id = 'victor';
UPDATE public.characters SET emoji = '✨' WHERE id = 'yuki';
UPDATE public.characters SET emoji = '🧵' WHERE id = 'zara';

-- ============================================================
-- 3. Fill canon for 6 characters that currently have NULL canon
-- ============================================================

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'Reykjavik',
  'home_base', 'Iceland',
  'timezone', 'Atlantic/Reykjavik',
  'lat', 64.15,
  'lon', -21.94
) WHERE id = 'finn';

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'Singapore',
  'home_base', 'Singapore',
  'timezone', 'Asia/Singapore',
  'lat', 1.35,
  'lon', 103.82
) WHERE id = 'meera';

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'Cardiff',
  'home_base', 'UK',
  'timezone', 'Europe/London',
  'lat', 51.48,
  'lon', -3.18
) WHERE id = 'morrigan';

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'São Paulo',
  'home_base', 'Brazil',
  'timezone', 'America/Sao_Paulo',
  'lat', -23.55,
  'lon', -46.63
) WHERE id = 'seraphine';

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'Tokyo',
  'home_base', 'Japan',
  'timezone', 'Asia/Tokyo',
  'lat', 35.68,
  'lon', 139.69
) WHERE id = 'yuki';

UPDATE public.characters SET canon = jsonb_build_object(
  'current_city', 'Amsterdam',
  'home_base', 'Netherlands',
  'timezone', 'Europe/Amsterdam',
  'lat', 52.37,
  'lon', 4.90
) WHERE id = 'zara';

-- ============================================================
-- 4. Add timing object to canon for all 18 characters
--    (merge into existing canon, don't overwrite other keys)
-- ============================================================

-- Characters with custom timing values

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 0.85, "bubble_pause_modifier_ms": -150, "thinking_pause_probability": 0.07}}'::jsonb
WHERE id = 'maya';

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 1.1, "bubble_pause_modifier_ms": 0, "thinking_pause_probability": 0.12}}'::jsonb
WHERE id = 'sofia';

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 1.0, "bubble_pause_modifier_ms": 100, "thinking_pause_probability": 0.07}}'::jsonb
WHERE id = 'marcus';

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 1.05, "bubble_pause_modifier_ms": 0, "thinking_pause_probability": 0.10}}'::jsonb
WHERE id = 'lena';

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 0.9, "bubble_pause_modifier_ms": -50, "thinking_pause_probability": 0.07}}'::jsonb
WHERE id = 'nadia';

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 0.95, "bubble_pause_modifier_ms": 0, "thinking_pause_probability": 0.07}}'::jsonb
WHERE id = 'ren';

-- All other characters: default timing

UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"timing": {"typing_speed_multiplier": 1.0, "bubble_pause_modifier_ms": 0, "thinking_pause_probability": 0.07}}'::jsonb
WHERE id IN ('aria', 'finn', 'leo', 'luna', 'meera', 'morrigan', 'raven', 'sasha', 'seraphine', 'victor', 'yuki', 'zara');

-- ============================================================
-- 5. Add local_holidays array to canon for all 18 characters
--    (merge into existing canon, don't overwrite other keys)
-- ============================================================

-- sofia (Portugal)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":6,"day":10,"name":"Dia de Portugal"},{"month":6,"day":13,"name":"Santo António"},{"month":4,"day":25,"name":"Freedom Day"}]}'::jsonb
WHERE id = 'sofia';

-- lena (Germany)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":10,"day":3,"name":"German Unity Day"},{"month":11,"day":9,"name":"Fall of the Berlin Wall"}]}'::jsonb
WHERE id = 'lena';

-- aria (Germany)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":10,"day":3,"name":"German Unity Day"},{"month":11,"day":9,"name":"Fall of the Berlin Wall"}]}'::jsonb
WHERE id = 'aria';

-- nadia (Netherlands)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":4,"day":27,"name":"King''s Day"},{"month":5,"day":5,"name":"Liberation Day"}]}'::jsonb
WHERE id = 'nadia';

-- zara (Netherlands)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":4,"day":27,"name":"King''s Day"},{"month":5,"day":5,"name":"Liberation Day"}]}'::jsonb
WHERE id = 'zara';

-- marcus (USA/Chicago)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":7,"day":4,"name":"Independence Day"},{"month":4,"day":30,"name":"International Jazz Day"}]}'::jsonb
WHERE id = 'marcus';

-- maya (USA/Monterey)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":7,"day":4,"name":"Independence Day"}]}'::jsonb
WHERE id = 'maya';

-- leo (USA/East)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":7,"day":4,"name":"Independence Day"}]}'::jsonb
WHERE id = 'leo';

-- luna (USA/East)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":7,"day":4,"name":"Independence Day"}]}'::jsonb
WHERE id = 'luna';

-- raven (USA/Detroit)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":7,"day":4,"name":"Independence Day"}]}'::jsonb
WHERE id = 'raven';

-- ren (Japan)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":8,"day":13,"name":"Obon","end_day":15},{"month":7,"day":7,"name":"Tanabata"},{"month":1,"day":1,"name":"Shogatsu"}]}'::jsonb
WHERE id = 'ren';

-- yuki (Japan)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":8,"day":13,"name":"Obon","end_day":15},{"month":7,"day":7,"name":"Tanabata"},{"month":1,"day":1,"name":"Shogatsu"}]}'::jsonb
WHERE id = 'yuki';

-- sasha (Austria)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":10,"day":26,"name":"National Day"}]}'::jsonb
WHERE id = 'sasha';

-- finn (Iceland)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":6,"day":17,"name":"National Day"}]}'::jsonb
WHERE id = 'finn';

-- meera (Singapore)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":8,"day":9,"name":"National Day"}]}'::jsonb
WHERE id = 'meera';

-- morrigan (UK/Wales)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":3,"day":1,"name":"St David''s Day"},{"month":11,"day":5,"name":"Guy Fawkes Night"}]}'::jsonb
WHERE id = 'morrigan';

-- seraphine (Brazil)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":9,"day":7,"name":"Independence Day"},{"month":2,"day":25,"name":"Carnival"}]}'::jsonb
WHERE id = 'seraphine';

-- victor (Brazil)
UPDATE public.characters
SET canon = COALESCE(canon, '{}'::jsonb) || '{"local_holidays": [{"month":9,"day":7,"name":"Independence Day"},{"month":2,"day":25,"name":"Carnival"}]}'::jsonb
WHERE id = 'victor';
