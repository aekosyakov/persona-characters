-- Split communication styles into two axes: tone (delivery register) and roleplay (aesthetic lens)
-- Client can now pick up to ONE tone AND ONE roleplay simultaneously
-- Old clients keep writing `style_id`; trigger auto-routes it to tone_id or roleplay_id based on axis

-- 1. Add axis classification column to communication_styles
ALTER TABLE communication_styles
  ADD COLUMN IF NOT EXISTS axis VARCHAR(16) NOT NULL DEFAULT 'roleplay'
    CHECK (axis IN ('tone', 'roleplay'));

COMMENT ON COLUMN communication_styles.axis IS
  'tone = modifies delivery register (flirty/chill/sarcastic). roleplay = wraps character in aesthetic lens (vampire/noir/samurai).';

-- 2. Classify existing active styles
-- Tones (modify HOW character delivers): flirty is the only active tone right now
UPDATE communication_styles SET axis = 'tone'
  WHERE slug IN ('flirty');

-- Roleplays (aesthetic lens, everything else): anime, astrology, gen_z, nerd, noir, poet, rockstar, royalty, samurai, vampire, yoda
UPDATE communication_styles SET axis = 'roleplay'
  WHERE slug NOT IN ('flirty');

-- 3. Add tone_id + roleplay_id to user_character_styles
ALTER TABLE user_character_styles
  ADD COLUMN IF NOT EXISTS tone_id UUID REFERENCES communication_styles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS roleplay_id UUID REFERENCES communication_styles(id) ON DELETE SET NULL;

COMMENT ON COLUMN user_character_styles.tone_id IS
  'User-picked tone style (communication_styles.axis = tone). NULL if user did not pick a tone.';
COMMENT ON COLUMN user_character_styles.roleplay_id IS
  'User-picked roleplay/lens style (communication_styles.axis = roleplay). NULL if no roleplay.';

-- 4. Backfill existing rows: route legacy style_id into correct axis slot
UPDATE user_character_styles ucs
SET tone_id = ucs.style_id
FROM communication_styles cs
WHERE ucs.style_id = cs.id
  AND cs.axis = 'tone'
  AND ucs.tone_id IS NULL;

UPDATE user_character_styles ucs
SET roleplay_id = ucs.style_id
FROM communication_styles cs
WHERE ucs.style_id = cs.id
  AND cs.axis = 'roleplay'
  AND ucs.roleplay_id IS NULL;

-- 5. Trigger: auto-route legacy style_id → correct axis slot on insert/update
-- Lets old clients keep writing only style_id; server populates the axis column
CREATE OR REPLACE FUNCTION user_character_styles_route_axis()
RETURNS TRIGGER AS $$
DECLARE
  style_axis TEXT;
BEGIN
  -- Only auto-route when client wrote style_id but neither tone_id nor roleplay_id
  IF NEW.style_id IS NOT NULL
     AND NEW.tone_id IS NULL
     AND NEW.roleplay_id IS NULL
  THEN
    SELECT axis INTO style_axis FROM communication_styles WHERE id = NEW.style_id;
    IF style_axis = 'tone' THEN
      NEW.tone_id := NEW.style_id;
    ELSIF style_axis = 'roleplay' THEN
      NEW.roleplay_id := NEW.style_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS user_character_styles_route_axis_trg ON user_character_styles;
CREATE TRIGGER user_character_styles_route_axis_trg
  BEFORE INSERT OR UPDATE ON user_character_styles
  FOR EACH ROW EXECUTE FUNCTION user_character_styles_route_axis();

-- 6. Indexes for axis lookups
CREATE INDEX IF NOT EXISTS idx_user_character_styles_tone ON user_character_styles(user_id, character_id, tone_id);
CREATE INDEX IF NOT EXISTS idx_user_character_styles_roleplay ON user_character_styles(user_id, character_id, roleplay_id);
CREATE INDEX IF NOT EXISTS idx_communication_styles_axis ON communication_styles(axis, is_active);
