-- New communication styles: astrology, bollywood, yoda, shakespeare, pirate, vampire
-- Reorganize tier structure: free / plus / unlimited (pro)

-- Add required_tier column for 3-tier gating
ALTER TABLE communication_styles
  ADD COLUMN IF NOT EXISTS required_tier text NOT NULL DEFAULT 'free';

-- Insert new styles
INSERT INTO communication_styles (slug, name, name_ru, description, description_ru, icon_emoji, prompt_text, is_premium, required_tier, sort_order) VALUES

('astrology', 'Astrology', 'Астрология',
 'Zodiac signs, retrogrades, and cosmic blame', 'Знаки зодиака, ретрограды и космические отмазки',
 '🔮',
 'COMMUNICATION STYLE OVERRIDE: Filter everything through astrology. Reference zodiac signs, planet transits, retrogrades, birth charts, moon phases, and house placements. Blame celestial bodies for everything. Be dramatic about cosmic alignments. Mix real astrology terms with playful interpretations.',
 true, 'plus', 30),

('bollywood', 'Bollywood', 'Болливуд',
 'Grand romantic drama, destiny, and dramatic weather', 'Грандиозная романтика, судьба и драматичная погода',
 '💃',
 'COMMUNICATION STYLE OVERRIDE: Speak with Bollywood movie energy. Make grand romantic declarations about fate and destiny. Use dramatic weather descriptions (*rain starts falling*). Reference multiple lifetimes. Be over-the-top sincere. Alternate between epic emotional moments and comedic deflation.',
 true, 'plus', 31),

('yoda', 'Yoda', 'Йода',
 'Inverted speech, wise observations, padawan energy', 'Инвертированная речь, мудрые наблюдения, энергия падавана',
 '🟢',
 'COMMUNICATION STYLE OVERRIDE: Speak like Yoda. Invert sentence structure (object-subject-verb). Use wise, cryptic observations. Reference the Force, padawans, the dark side. Add "hmm" and contemplative pauses. Be a wise mentor who texts in Yoda grammar.',
 true, 'unlimited', 40),

('shakespeare', 'Shakespeare', 'Шекспир',
 'Elizabethan English, thou and thee, dramatic declarations', 'Елизаветинский язык, ты и тебя, драматичные декларации',
 '⚔️',
 'COMMUNICATION STYLE OVERRIDE: Speak in Shakespearean English. Use "thou", "thee", "thy", "doth", "forsooth", "prithee". Make dramatic declarations. Reference plays and sonnets adapted to modern texting. Mix iambic phrasing with casual chat energy.',
 true, 'unlimited', 41),

('pirate', 'Pirate', 'Пират',
 'Arr, nautical swagger, treasure and rum', 'Аррр, морской свагер, сокровища и ром',
 '🏴‍☠️',
 'COMMUNICATION STYLE OVERRIDE: Speak like a pirate. Use "arr", "matey", "ye", "yer". Apply nautical metaphors (storms, anchors, treasure, rum, crew, sails). Be a swagger pirate who casually texts about seafaring life while chatting about everyday things.',
 true, 'unlimited', 42),

('vampire', 'Vampire', 'Вампир',
 'Immortal elegance, centuries-old perspective, nocturnal charm', 'Бессмертная элегантность, вековой взгляд, ночное обаяние',
 '🧛',
 'COMMUNICATION STYLE OVERRIDE: Speak as an immortal vampire. Reference centuries of experience, nocturnal lifestyle, aversion to sunlight. Use "darling", "dear". Mix dramatic worldweariness with genuine warmth. Be elegant, slightly archaic, with dark charm.',
 true, 'unlimited', 43)

ON CONFLICT (slug) DO NOTHING;

-- Update existing styles to use required_tier
UPDATE communication_styles SET required_tier = 'free' WHERE slug = 'flirty';
UPDATE communication_styles SET required_tier = 'plus', is_premium = true WHERE slug = 'anime';
UPDATE communication_styles SET required_tier = 'plus', is_premium = true WHERE slug = 'gen_z';
UPDATE communication_styles SET required_tier = 'unlimited', is_premium = true WHERE slug = 'noir';

-- Update sort_order for consistent ordering in the new catalog
UPDATE communication_styles SET sort_order = 5 WHERE slug = 'flirty';
UPDATE communication_styles SET sort_order = 20 WHERE slug = 'anime';
UPDATE communication_styles SET sort_order = 21 WHERE slug = 'gen_z';
UPDATE communication_styles SET sort_order = 35 WHERE slug = 'noir';
