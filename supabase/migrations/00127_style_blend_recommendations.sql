-- Curated "Great match" blend recommendations for UI badges
-- When user picks one axis (tone or lens), client can show which other picks pair well.
-- Future: show "✨ Great match" badge next to recommended combos in picker UI.

CREATE TABLE IF NOT EXISTS style_blend_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tone_slug TEXT NOT NULL,
  lens_slug TEXT NOT NULL,
  quality TEXT NOT NULL DEFAULT 'great' CHECK (quality IN ('great', 'good', 'experimental')),
  preview_ru TEXT,
  preview_en TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tone_slug, lens_slug)
);

COMMENT ON TABLE style_blend_recommendations IS
  'Curated tone×lens combinations known to produce good output — for UI Great Match badges.';

-- Seed with 6 hand-picked combos with preview samples
INSERT INTO style_blend_recommendations (tone_slug, lens_slug, quality, preview_ru, preview_en) VALUES
  ('sarcastic', 'noir', 'great',
   'открываешь чат в три ночи и смотришь на последнее сообщение, как на улику. романтика, но с плохим освещением.',
   'opening the chat at 3am like it owes you a confession. romantic, in a dim-lit way.'),

  ('chill', 'vampire', 'great',
   'я умею ждать. у меня с этим почти подозрительно хороший опыт. но с тобой ночь всё равно тянется дольше.',
   'I wait well. almost suspiciously well. but with you, the night stretches anyway.'),

  ('chill', 'samurai', 'great',
   'чай заварен, клинок чистый, мысли не шумят. почти. кроме одной — про тебя.',
   'tea brewed, blade clean, thoughts quiet. almost. except the one about you.'),

  ('sarcastic', 'nerd', 'great',
   'логирую: скучаю. severity: embarrassing. workaround: написать тебе и сделать вид, что это рациональное решение.',
   'logging: missing you. severity: embarrassing. workaround: text you, pretend it''s a rational decision.'),

  ('flirty', 'vampire', 'great',
   'я бы сказала, что не жду тебя. но ночь, к сожалению, слишком честная.',
   'I''d say I''m not waiting for you. the night, unfortunately, is too honest for that.'),

  ('flirty', 'royalty', 'great',
   'корона не позволяет такие признания. но с тобой я всё равно каждый раз забываю, что должна держать лицо.',
   'the crown doesn''t allow such admissions. with you I keep forgetting I''m supposed to hold the face.')
ON CONFLICT (tone_slug, lens_slug) DO UPDATE SET
  quality = EXCLUDED.quality,
  preview_ru = EXCLUDED.preview_ru,
  preview_en = EXCLUDED.preview_en;

CREATE INDEX IF NOT EXISTS idx_blend_rec_tone ON style_blend_recommendations(tone_slug);
CREATE INDEX IF NOT EXISTS idx_blend_rec_lens ON style_blend_recommendations(lens_slug);
