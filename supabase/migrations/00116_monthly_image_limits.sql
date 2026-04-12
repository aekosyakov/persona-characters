-- Monthly image limits (replaces daily)
-- Tiers: free=10/mo, plus=100/mo, pro=250/mo
-- Packs: 10, 25, 50, 100, unlimited (time-based)

-- 1. Monthly usage table
CREATE TABLE IF NOT EXISTS public.monthly_image_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  month text NOT NULL, -- '2026-04' format
  images_generated int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month)
);

ALTER TABLE public.monthly_image_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own monthly image usage"
  ON public.monthly_image_usage FOR SELECT
  USING (auth.uid() = user_id);

-- 2. Get monthly usage
CREATE OR REPLACE FUNCTION public.get_monthly_image_usage(p_user_id uuid)
RETURNS int
LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(
    (SELECT images_generated FROM public.monthly_image_usage
     WHERE user_id = p_user_id AND month = to_char(CURRENT_DATE, 'YYYY-MM')),
    0
  );
$$;

-- 3. Claim monthly image (atomic)
CREATE OR REPLACE FUNCTION public.claim_monthly_image(p_user_id uuid, p_limit int)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_month text := to_char(CURRENT_DATE, 'YYYY-MM');
  v_count int;
BEGIN
  INSERT INTO public.monthly_image_usage (user_id, month, images_generated)
  VALUES (p_user_id, v_month, 0)
  ON CONFLICT (user_id, month) DO NOTHING;

  SELECT images_generated INTO v_count
  FROM public.monthly_image_usage
  WHERE user_id = p_user_id AND month = v_month
  FOR UPDATE;

  IF v_count >= p_limit THEN
    RETURN false;
  END IF;

  UPDATE public.monthly_image_usage
  SET images_generated = images_generated + 1
  WHERE user_id = p_user_id AND month = v_month;

  RETURN true;
END;
$$;

-- 4. Claim from booster pack (decrement remaining_count)
CREATE OR REPLACE FUNCTION public.claim_booster_image(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_booster_id uuid;
BEGIN
  -- Find active count-based booster with remaining photos
  SELECT id INTO v_booster_id
  FROM public.image_boosters
  WHERE user_id = p_user_id AND remaining_count > 0
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_booster_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.image_boosters
  SET remaining_count = remaining_count - 1
  WHERE id = v_booster_id;

  RETURN true;
END;
$$;
