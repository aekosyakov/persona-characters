-- Add intellectual + mysterious as base personality rows in communication_styles.
-- These were declared in the personality roster (docs/client-character-creation-personality.md)
-- but never got rows in the table — so characters with personality_type 'intellectual'
-- or 'mysterious' had no examples to load (used by chat_core base voice AND by the new
-- generate-character `personality_samples` that surfaces real phrases on the creation screen).
--
-- examples column is populated by conversation_styles/seed_examples.sql (run after this migration).

INSERT INTO communication_styles (slug, name, name_ru, description, description_ru, icon_emoji, prompt_text, is_premium, sort_order, examples)
VALUES
  ('intellectual', 'Intellectual', 'Интеллектуальный',
   'Analyzes, connects ideas, asks clarifying questions',
   'Анализирует, связывает идеи, задаёт уточняющие вопросы',
   '🧠', '', false, 25, NULL),
  ('mysterious', 'Mysterious', 'Загадочный',
   'Withholds, leaves space, implies more than says, answers with questions',
   'Скрывает, оставляет пространство, намекает больше чем говорит',
   '🌙', '', false, 26, NULL)
ON CONFLICT (slug) DO NOTHING;
