-- Fix axis classification: sarcastic and chill are tones, not roleplays.
-- Migration 00126 only set 'flirty' as tone (despite its own comment naming
-- chill/sarcastic as tone examples), so they defaulted to 'roleplay' and showed
-- up under "Roleplay / Aesthetic lens" in the picker instead of "Tone".

UPDATE communication_styles
  SET axis = 'tone'
  WHERE slug IN ('sarcastic', 'chill');

-- Re-route existing user_character_styles rows that landed in roleplay_id
-- because the trigger routed by the (wrong) axis at write time.
-- Case A: tone_id is free → move roleplay_id → tone_id.
WITH affected AS (
  SELECT id FROM communication_styles WHERE slug IN ('sarcastic', 'chill')
)
UPDATE user_character_styles ucs
   SET tone_id = ucs.roleplay_id,
       roleplay_id = NULL
  FROM affected
 WHERE ucs.roleplay_id = affected.id
   AND ucs.tone_id IS NULL;

-- Case B: tone_id already set (or equal to the same style) → just clear
-- the misplaced roleplay_id; user's existing tone pick is preserved.
WITH affected AS (
  SELECT id FROM communication_styles WHERE slug IN ('sarcastic', 'chill')
)
UPDATE user_character_styles ucs
   SET roleplay_id = NULL
  FROM affected
 WHERE ucs.roleplay_id = affected.id;
