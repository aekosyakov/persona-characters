-- 00058_linking_codes.sql
-- Short-lived codes for linking messenger accounts to Persona accounts.
-- Generated in the app, redeemed via /link command in the messenger bot.

CREATE TABLE public.messenger_linking_codes (
  code text PRIMARY KEY,              -- 6-char alphanumeric
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL,             -- 'telegram' | 'whatsapp'
  expires_at timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_linking_codes_expires
  ON public.messenger_linking_codes(expires_at);

ALTER TABLE public.messenger_linking_codes ENABLE ROW LEVEL SECURITY;

-- Users can only see their own linking codes
CREATE POLICY "Users manage own linking codes"
  ON public.messenger_linking_codes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- RPC: generate a 6-character linking code with 10-minute TTL
CREATE OR REPLACE FUNCTION public.generate_linking_code(
  p_user_id uuid,
  p_platform text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_code text;
BEGIN
  -- Delete previous codes for this user + platform
  DELETE FROM public.messenger_linking_codes
    WHERE user_id = p_user_id AND platform = p_platform;

  -- Generate a unique 6-character code
  LOOP
    v_code := upper(substr(md5(random()::text), 1, 6));
    BEGIN
      INSERT INTO public.messenger_linking_codes (code, user_id, platform, expires_at)
        VALUES (v_code, p_user_id, p_platform, now() + interval '10 minutes');
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      -- Collision — retry with a new code
    END;
  END LOOP;
END;
$$;
