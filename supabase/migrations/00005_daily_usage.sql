-- 00005_daily_usage.sql
-- Daily usage tracking and rate limiting

CREATE TABLE IF NOT EXISTS public.daily_usage (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  date          date NOT NULL DEFAULT CURRENT_DATE,
  messages_sent int DEFAULT 0,
  tokens_used   int DEFAULT 0,
  UNIQUE (user_id, date)
);

-- RLS
ALTER TABLE public.daily_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own daily usage"
  ON public.daily_usage
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own daily usage"
  ON public.daily_usage
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own daily usage"
  ON public.daily_usage
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Function: increment_daily_usage
-- Upserts into daily_usage, incrementing messages_sent and tokens_used
CREATE OR REPLACE FUNCTION public.increment_daily_usage(
  p_user_id  uuid,
  p_messages int DEFAULT 1,
  p_tokens   int DEFAULT 0
)
RETURNS void AS $$
BEGIN
  INSERT INTO public.daily_usage (user_id, date, messages_sent, tokens_used)
  VALUES (p_user_id, CURRENT_DATE, p_messages, p_tokens)
  ON CONFLICT (user_id, date)
  DO UPDATE SET
    messages_sent = daily_usage.messages_sent + p_messages,
    tokens_used   = daily_usage.tokens_used + p_tokens;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
