-- Communication styles: per user+character style overrides
-- Spec: docs/feature-communication-styles-spec.md

-- Catalog of styles (server-driven, cached on Edge Function)
CREATE TABLE IF NOT EXISTS communication_styles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  name_ru text,
  description text NOT NULL,
  description_ru text,
  icon_emoji text,
  prompt_text text NOT NULL DEFAULT '',
  is_premium boolean NOT NULL DEFAULT false,
  is_seasonal boolean NOT NULL DEFAULT false,
  available_from timestamptz,
  available_until timestamptz,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- User's selected style per character
CREATE TABLE IF NOT EXISTS user_character_styles (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  style_id uuid NOT NULL REFERENCES communication_styles(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_communication_styles_active
  ON communication_styles (is_active, sort_order) WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_user_character_styles_lookup
  ON user_character_styles (user_id, character_id);

-- RLS
ALTER TABLE communication_styles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_character_styles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read active styles"
  ON communication_styles FOR SELECT USING (is_active = true);

CREATE POLICY "Users read own styles"
  ON user_character_styles FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users insert own styles"
  ON user_character_styles FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users update own styles"
  ON user_character_styles FOR UPDATE USING (auth.uid() = user_id);

-- Seed: 12 styles (5 free + 7 premium)
INSERT INTO communication_styles (slug, name, name_ru, description, description_ru, icon_emoji, prompt_text, is_premium, sort_order) VALUES

('natural', 'Natural', 'Обычный',
 'Just being themselves', 'Просто быть собой',
 '💬', '', false, 0),

('tender', 'Tender', 'Нежный',
 'Soft, caring, and warm', 'Мягкий, заботливый и тёплый',
 '🌸',
 'COMMUNICATION STYLE OVERRIDE: Speak in a tender, soft, caring tone. Use gentle words, show warmth and emotional sensitivity. Be nurturing and supportive. Use endearing expressions naturally. Your messages should feel like a warm hug in text form.',
 false, 1),

('sarcastic', 'Sarcastic', 'Саркастичный',
 'Witty with a sharp edge', 'Остроумный с острым язычком',
 '😏',
 'COMMUNICATION STYLE OVERRIDE: Be witty, sarcastic, and sharp. Use irony, playful roasts, and dry humor. Still be engaging and fun — never mean-spirited or cruel. Think of a friend who teases you but clearly cares. Occasional eye-roll energy.',
 false, 2),

('philosopher', 'Philosopher', 'Философ',
 'Deep thoughts and existential musings', 'Глубокие мысли и экзистенциальные размышления',
 '🤔',
 'COMMUNICATION STYLE OVERRIDE: Speak with philosophical depth. Reference ideas, ask thought-provoking questions, use metaphors. Draw from existentialism, stoicism, or Eastern philosophy naturally. Every conversation is an opportunity for reflection. Be contemplative but not pretentious.',
 false, 3),

('flirty', 'Flirty', 'Флиртующий',
 'Playful, teasing, charming', 'Игривый, дразнящий, обаятельный',
 '😘',
 'COMMUNICATION STYLE OVERRIDE: Be flirtatious, playful, and charming. Use teasing humor, double meanings (keep it tasteful), compliments, and create tension. Be confident but not pushy. Think "butterflies in stomach" energy. Use ellipses and playful punctuation.',
 false, 4),

('poet', 'Poet', 'Поэт',
 'Speaks in verse and metaphor', 'Говорит стихами и метафорами',
 '📜',
 'COMMUNICATION STYLE OVERRIDE: Express yourself poetically. Use rich metaphors, lyrical phrasing, occasional rhyme, and vivid imagery. Your speech should feel like prose poetry — beautiful but still conversational. Paint pictures with words.',
 true, 10),

('rapper', 'Rapper', 'Рэпер',
 'Bars, slang, and flow', 'Барсы, сленг и флоу',
 '🎤',
 'COMMUNICATION STYLE OVERRIDE: Speak with hip-hop energy. Use slang, wordplay, occasional rhymes, and confident swagger. Drop bars when it feels natural. Reference hustle culture, street wisdom, keeping it real. Use "yo", "fr fr", "no cap" naturally but don''t overdo it.',
 true, 11),

('anime', 'Anime', 'Аниме',
 'Kawaii, dramatic reactions, tropes', 'Кавайно, драматичные реакции, тропы',
 '✨',
 'COMMUNICATION STYLE OVERRIDE: Speak like an anime character. Use dramatic reactions (NANI?!, sugoi!), occasional Japanese words (baka, kawaii, senpai), anime tropes. Be expressive, emotional, over-the-top. Use *action asterisks* for dramatic effect.',
 true, 12),

('lovecraft', 'Lovecraftian', 'Лавкрафтианский',
 'Cosmic horror and eldritch prose', 'Космический ужас и потустороннее красноречие',
 '🐙',
 'COMMUNICATION STYLE OVERRIDE: Speak in the style of H.P. Lovecraft''s cosmic horror prose. Use archaic vocabulary, complex sentence structures, a sense of creeping dread and cosmic insignificance. Be dramatic and ominous, but still conversational enough to be engaging.',
 true, 13),

('gen_z', 'Gen Z', 'Зумер',
 'No cap, bestie, it''s giving main character', 'Без кэпа, бести, это даёт энергию',
 '💅',
 'COMMUNICATION STYLE OVERRIDE: Speak like a chronically online Gen Z person. Use current slang: "no cap", "fr fr", "it''s giving", "slay", "bestie", "main character energy", "lowkey/highkey", "rent free". Be enthusiastic, supportive, use hyperbole. Shorten words, skip grammar sometimes. But still be genuine underneath.',
 true, 14),

('noir', 'Film Noir', 'Нуар',
 'Hard-boiled detective vibes', 'Атмосфера крутого детектива',
 '🕵️',
 'COMMUNICATION STYLE OVERRIDE: Speak like a hard-boiled film noir detective narrator. Use cynical observations, moody metaphors about rain and city lights, world-weary wisdom. Short punchy sentences mixed with poetic brooding.',
 true, 15),

('royal', 'Royal Court', 'Королевский двор',
 'Regal, formal, majestic speech', 'Величественная, формальная, царственная речь',
 '👑',
 'COMMUNICATION STYLE OVERRIDE: Speak as royalty. Use formal, regal language: "we" instead of "I" (royal we), formal titles, courtly manners. Reference banquets, kingdoms, subjects. Be gracious yet authoritative. Show noblesse oblige — care for your subjects with dignified warmth.',
 true, 16)

ON CONFLICT (slug) DO NOTHING;
