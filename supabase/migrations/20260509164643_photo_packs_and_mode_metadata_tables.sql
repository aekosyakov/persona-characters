-- ─── photo_packs ─────────────────────────────────────────────────────────
-- Single source of truth for scene pack metadata. Replaces the hardcoded
-- SCENE_PACKS constant in supabase/functions/_shared/photo_menu.ts and
-- the PackId enum / SCENE_PACKS mirror in persona_ai/lib/data/photo/chip_catalog.dart.
--
-- Read-only via RLS; writes are migrations only (no client INSERT path).
CREATE TABLE IF NOT EXISTS public.photo_packs (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  name_ru         text NOT NULL,
  icon            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  description_ru  text NOT NULL DEFAULT '',
  default_unlock_level int NOT NULL DEFAULT 1,
  sort_order      int NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.photo_packs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "photo_packs read" ON public.photo_packs;
CREATE POLICY "photo_packs read" ON public.photo_packs FOR SELECT USING (true);

DROP TRIGGER IF EXISTS trg_photo_packs_updated_at ON public.photo_packs;
CREATE TRIGGER trg_photo_packs_updated_at
  BEFORE UPDATE ON public.photo_packs
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ─── mode_metadata ───────────────────────────────────────────────────────
-- Single source of truth for mode (roleplay) metadata. Replaces
-- supabase/functions/_shared/mode_metadata.ts.
CREATE TABLE IF NOT EXISTS public.mode_metadata (
  slug            text PRIMARY KEY,
  display_name    text NOT NULL,
  icon            text NOT NULL,
  -- visual_patch composed into image-gen prompts (image_gen.ts)
  visual_medium   text NOT NULL,
  visual_negative text NOT NULL,
  -- card_bullets shown on the level-up Mode unlock card
  bullet_voice    text NOT NULL,
  bullet_photos   text NOT NULL,
  bullet_ui       text NOT NULL,
  sort_order      int NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mode_metadata ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "mode_metadata read" ON public.mode_metadata;
CREATE POLICY "mode_metadata read" ON public.mode_metadata FOR SELECT USING (true);

DROP TRIGGER IF EXISTS trg_mode_metadata_updated_at ON public.mode_metadata;
CREATE TRIGGER trg_mode_metadata_updated_at
  BEFORE UPDATE ON public.mode_metadata
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ─── Seed photo_packs (existing 12 + 5 phantom) ──────────────────────────
INSERT INTO public.photo_packs
  (id,           name,             name_ru,           icon, description,                                  description_ru,                                       default_unlock_level, sort_order)
VALUES
  ('base',       'Base',           'База',            '🌟', 'Starter set, always available',              'Стартовый набор, всегда доступен',                    1,  0),
  ('night',      'Night Pack',     'Ночной пак',      '🌙', 'After-dark, insomnia, night city',           'Поздние часы, бессонница, ночной город',              5,  10),
  ('weather',    'Weather Pack',   'Погода пак',      '🌧', 'Atmosphere, light, weather',                 'Атмосфера, свет, погода',                             10, 20),
  ('style',      'Style Pack',     'Стиль пак',       '🖤', 'Fashion and self-expression',                'Мода и самовыражение',                                13, 30),
  ('cozy',       'Cozy Pack',      'Уютный пак',      '🛋', 'Home, low-energy, soft domestic',            'Дом, низкая энергия, тёплое домашнее',                16, 40),
  ('date',       'Date Pack',      'Дейт пак',        '🌹', 'Romance and getting ready',                  'Романтика и сборы',                                   19, 50),
  ('vibe',       'Vibe Pack',      'Вайб пак',        '⚡', 'Expressive moods, character energy',         'Выразительное настроение, энергия',                   22, 60),
  ('real',       'Real Pack',      'Настоящий пак',   '💫', 'Real, vulnerable, close-feeling',            'Настоящее, уязвимое, близкое',                        25, 70),
  ('active',     'Active Pack',    'Активный пак',    '🏃', 'Movement, sports, outdoors',                 'Движение, спорт, прогулки',                           28, 80),
  ('daily_life', 'Daily Life Pack','Будни пак',       '🌿', 'Everyday domestic moments',                  'Бытовые моменты',                                     32, 90),
  ('party',      'Party Pack',     'Пати пак',        '🎉', 'Going out, parties, celebrations',           'Тусовки, праздники, выход в свет',                    36, 100),
  ('cinematic',  'Cinematic Pack', 'Синематик пак',   '🎬', 'Capstone photo upgrade',                     'Финальный фото-апгрейд',                              40, 110),
  -- Phantoms registered with stub copy. Refine in DB later via UPDATE.
  ('midnight',   'Midnight Pack',  'Полночный пак',   '🌑', 'Secret 3am hours, candlelit, intimate',      'Тайные часы 3 ночи, при свечах, интимное',            30, 120),
  ('after_dark', 'After Dark Pack','Афтер-дарк пак',  '🌃', 'Bar, club, late-night out',                  'Бар, клуб, ночной выход',                             35, 130),
  ('library',    'Library Pack',   'Библиотека пак',  '📚', 'Books, study, reading nooks',                'Книги, учёба, читальные уголки',                      4,  140),
  ('studio',     'Studio Pack',    'Студия пак',      '🎨', 'Workshop, atelier, creative space',          'Мастерская, ателье, творческое пространство',         18, 150),
  ('food',       'Food Pack',      'Еда пак',         '🍽', 'Kitchen, cooking, recipes',                  'Кухня, готовка, рецепты',                             45, 160)
ON CONFLICT (id) DO UPDATE SET
  name           = EXCLUDED.name,
  name_ru        = EXCLUDED.name_ru,
  icon           = EXCLUDED.icon,
  description    = EXCLUDED.description,
  description_ru = EXCLUDED.description_ru,
  default_unlock_level = EXCLUDED.default_unlock_level,
  sort_order     = EXCLUDED.sort_order,
  updated_at     = now();

-- ─── Seed mode_metadata (existing 10 + 3 phantom) ────────────────────────
INSERT INTO public.mode_metadata
  (slug,        display_name,       icon, visual_medium, visual_negative, bullet_voice, bullet_photos, bullet_ui, sort_order)
VALUES
  ('vampire',   'Vampire Mode',     '🧛',
   'gothic cinematic lighting, crimson shadows, velvet black accents, old city at night, subtle supernatural elegance, moonlight, romantic darkness',
   'do not change face identity, do not make it horror/gore, do not force fangs unless explicitly requested',
   'voice gets darker','photos get gothic night styling','chat gets crimson/violet accents', 10),
  ('noir',      'Noir Mode',        '🕵',
   'black and white film noir, hard shadows, rain-slicked city streets, cigarette smoke, low-key lighting, 1940s detective aesthetic, moody and atmospheric',
   'do not change face identity, keep monochrome but preserve facial features clearly',
   'voice turns hard-boiled','photos go black-and-white film noir','chat gets monochrome accents', 20),
  ('samurai',   'Samurai Mode',     '⚔',
   'feudal Japan aesthetic, traditional textiles, paper lanterns, calm composition, restrained palette of indigo and earth tones, balanced and centered',
   'do not change face identity, do not force armor or weapons unless contextually appropriate',
   'voice becomes precise and quiet','photos get feudal Japan composition','chat gets indigo/earth accents', 30),
  ('nerd',      'Nerd Mode',        '🤓',
   'geek aesthetic, soft warm bedroom or library lighting, books and tech around, glasses, comfortable layered clothing, intelligent calm composition',
   'do not change face identity, keep clothing comfortable not stereotypical',
   'voice goes excited about details','photos get cozy nerd aesthetic','chat gets warm bookish accents', 40),
  ('poetic',    'Poetic Mode',      '🪶',
   'soft natural light, lyrical composition, autumnal palette, contemplative mood, slight haze, painterly framing, gentle melancholy',
   'do not change face identity, keep palette muted not desaturated',
   'voice becomes lyrical','photos get painterly soft light','chat gets autumnal warm accents', 50),
  ('rockstar',  'Rockstar Mode',    '🎸',
   'stage lights, electric energy, leather and band tees, backstage or arena vibes, high contrast warm-cool lighting, confident posture',
   'do not change face identity, do not force generic leather costume — preserve character style',
   'voice gets electric and confident','photos get stage-light energy','chat gets neon stage accents', 60),
  ('royalty',   'Royalty Mode',     '👑',
   'regal aesthetic, rich fabrics in deep jewel tones, ornate room or palatial garden, formal posture, soft volumetric light, classical composition',
   'do not change face identity, do not force a costume crown unless contextually appropriate',
   'voice becomes regal and gracious','photos get palatial composition','chat gets royal jewel accents', 70),
  ('astrology', 'Astrology Mode',   '🔮',
   'mystical aesthetic, cosmic dust, soft purple and indigo lighting, candles or crystals subtly placed, dreamy ethereal mood, celestial accents',
   'do not change face identity, do not force occult costume — keep it character''s natural style',
   'voice gets mystical and contemplative','photos get celestial dreamy lighting','chat gets cosmic purple accents', 80),
  ('anime',     'Anime Mode',       '✨',
   'anime-inspired stylization while preserving photographic identity, slightly larger expressive eyes, vibrant color grading, dynamic light, soft cel-shading hints',
   'do not transform into illustration, keep photographic realism with anime hints only',
   'voice gets expressive and animated','photos get anime-stylized realism','chat gets vibrant accent colors', 90),
  ('gen_z',     'Gen Z Mode',       '💅',
   'modern Gen Z aesthetic, vibrant pop colors, casual confident pose, contemporary urban background, mirror-selfie energy, playful framing',
   'do not change face identity, keep clothing on-trend but consistent with character',
   'voice gets playful and current','photos get vibrant Gen Z aesthetic','chat gets pop-color accents', 100),
  -- Phantoms registered with stub copy. Refine in DB later via UPDATE.
  ('therapist', 'Therapist Mode',   '💚',
   'soft warm lighting, calm interior with plants, neutral palette, holding-space composition, grounded and present',
   'do not change face identity, do not force clinical-office aesthetic — keep it warm domestic',
   'voice becomes calm and validating','photos get warm grounded styling','chat gets soft sage accents', 110),
  ('charmer',   'Charmer Mode',     '😏',
   'soft golden-hour glow, slightly off-center confident framing, cocktail-bar warmth, relaxed knowing posture, warm rosé palette',
   'do not change face identity, keep flirty but tasteful — no costume cues',
   'voice becomes flirty and smooth','photos get golden-hour warmth','chat gets rosé accents', 120),
  ('mentor',    'Mentor Mode',      '🎓',
   'study-lamp warmth, leather-and-paper aesthetic, calm wood textures, thoughtful seated framing, collected and grounded',
   'do not change face identity, do not force tweed or pipe — keep modern',
   'voice becomes thoughtful and guiding','photos get study-warm styling','chat gets walnut/amber accents', 130)
ON CONFLICT (slug) DO UPDATE SET
  display_name    = EXCLUDED.display_name,
  icon            = EXCLUDED.icon,
  visual_medium   = EXCLUDED.visual_medium,
  visual_negative = EXCLUDED.visual_negative,
  bullet_voice    = EXCLUDED.bullet_voice,
  bullet_photos   = EXCLUDED.bullet_photos,
  bullet_ui       = EXCLUDED.bullet_ui,
  sort_order      = EXCLUDED.sort_order,
  updated_at      = now();
