-- User gender for grammatical correctness in gendered languages (Russian, etc.)
-- This is about grammar, not identity: "How should characters address you?"

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS user_gender text DEFAULT NULL
    CHECK (user_gender IS NULL OR user_gender IN ('male', 'female'));
