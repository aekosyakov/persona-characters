-- 00060_on_demand_image_generation.sql
-- On-demand AI image generation in chat: quotas, rate limiting, boosters, storage.

-- ============================================================
-- 1. daily_image_usage — tracks per-user daily image generation count
-- ============================================================

CREATE TABLE public.daily_image_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date date NOT NULL DEFAULT CURRENT_DATE,
  images_generated int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date)
);

ALTER TABLE public.daily_image_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own image usage"
  ON public.daily_image_usage FOR SELECT
  USING (auth.uid() = user_id);

-- Service role handles inserts/updates via RPC.

-- ============================================================
-- 2. claim_daily_image — atomic image quota claim (mirrors claim_daily_message)
-- ============================================================

CREATE OR REPLACE FUNCTION public.claim_daily_image(
  p_user_id uuid,
  p_limit int
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_count int;
BEGIN
  -- Upsert today's row and lock it
  INSERT INTO public.daily_image_usage (user_id, date, images_generated)
  VALUES (p_user_id, CURRENT_DATE, 0)
  ON CONFLICT (user_id, date) DO NOTHING;

  SELECT images_generated INTO v_count
  FROM public.daily_image_usage
  WHERE user_id = p_user_id AND date = CURRENT_DATE
  FOR UPDATE;

  IF v_count >= p_limit THEN
    RETURN false;
  END IF;

  UPDATE public.daily_image_usage
  SET images_generated = images_generated + 1
  WHERE user_id = p_user_id AND date = CURRENT_DATE;

  RETURN true;
END;
$$;

-- ============================================================
-- 3. check_message_rate — sliding window rate limiter
-- ============================================================

CREATE OR REPLACE FUNCTION public.check_message_rate(
  p_user_id uuid,
  p_window_seconds int DEFAULT 60,
  p_max_count int DEFAULT 10
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
  v_count int;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM public.messages m
  JOIN public.conversations c ON c.id = m.conversation_id
  WHERE c.user_id = p_user_id
    AND m.role = 'user'
    AND m.created_at > now() - (p_window_seconds || ' seconds')::interval;

  RETURN v_count < p_max_count;
END;
$$;

-- ============================================================
-- 4. image_boosters — future IAP booster packs
-- ============================================================

CREATE TABLE public.image_boosters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  booster_type text NOT NULL CHECK (booster_type IN ('hour_unlimited', 'day_unlimited')),
  expires_at timestamptz NOT NULL,
  iap_transaction_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.image_boosters ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own boosters"
  ON public.image_boosters FOR SELECT
  USING (auth.uid() = user_id);

CREATE INDEX idx_image_boosters_user_expires
  ON public.image_boosters (user_id, expires_at);

-- ============================================================
-- 5. Storage bucket for generated selfies
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'generated-selfies',
  'generated-selfies',
  false,
  5242880, -- 5MB
  ARRAY['image/jpeg', 'image/png']
)
ON CONFLICT (id) DO NOTHING;

-- RLS: users can read their own selfies
CREATE POLICY "Users can read own generated selfies"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'generated-selfies'
    AND auth.uid()::text = (string_to_array(name, '/'))[1]
  );

-- RLS: service role writes (handled by service key, no policy needed for INSERT)

-- ============================================================
-- 6. get_daily_image_usage — helper for quota display
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_daily_image_usage(p_user_id uuid)
RETURNS int
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT COALESCE(
    (SELECT images_generated FROM public.daily_image_usage
     WHERE user_id = p_user_id AND date = CURRENT_DATE),
    0
  );
$$;
