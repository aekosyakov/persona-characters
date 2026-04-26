-- Add examples JSONB column and base preset styles

ALTER TABLE communication_styles ADD COLUMN IF NOT EXISTS examples jsonb;

-- New base preset styles (supportive, intimate, chaotic, provocative, chill)
INSERT INTO communication_styles (slug, name, name_ru, description, description_ru, icon_emoji, prompt_text, is_premium, sort_order, examples)
VALUES
  ('supportive', 'Supportive', 'Поддерживающий',
   'Warm, calm, emotionally safe', 'Тёплый, спокойный, эмоционально безопасный',
   '💛', '', false, 20, NULL),
  ('intimate', 'Intimate', 'Близкий',
   'Emotional closeness, soft vulnerability', 'Эмоциональная близость, мягкая уязвимость',
   '🤍', '', false, 21, NULL),
  ('chaotic', 'Chaotic', 'Хаотичный',
   'Unpredictable, impulsive, stream of consciousness', 'Непредсказуемый, импульсивный, поток сознания',
   '🌪️', '', false, 22, NULL),
  ('provocative', 'Provocative', 'Провокационный',
   'Challenge, tension, pushing boundaries', 'Вызов, напряжение, провокация',
   '🔥', '', false, 23, NULL),
  ('chill', 'Chill', 'Расслабленный',
   'Calm, effortless, minimal pressure', 'Спокойный, без усилий, без давления',
   '🎧', '', false, 24, NULL)
ON CONFLICT (slug) DO NOTHING;
