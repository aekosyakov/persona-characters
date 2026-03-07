-- =============================================================================
-- Migration 00075: Per-Character Telegram Bots Infrastructure
-- =============================================================================
-- Creates tables and cron jobs for standalone Telegram acquisition bots.
-- Each character gets its own Telegram bot that serves as a funnel to the app.
-- Sessions are ephemeral (no cross-session memory), rate-limited to 20 msg/day.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. telegram_bot_configs — Maps characters to their dedicated bot tokens
-- -----------------------------------------------------------------------------
CREATE TABLE public.telegram_bot_configs (
  character_id text PRIMARY KEY REFERENCES public.characters(id) ON DELETE CASCADE,
  bot_token text NOT NULL,
  bot_username text NOT NULL,        -- e.g. 'NadiaPersonaBot'
  webhook_secret text,               -- for webhook verification
  is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.telegram_bot_configs
  IS 'Per-character Telegram bot tokens for standalone acquisition bots';

-- Only service role should access bot tokens — RLS enabled with no policies
ALTER TABLE public.telegram_bot_configs ENABLE ROW LEVEL SECURITY;


-- -----------------------------------------------------------------------------
-- 2. telegram_sessions — Ephemeral conversation context (no persistent memory)
-- -----------------------------------------------------------------------------
CREATE TABLE public.telegram_sessions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  telegram_user_id bigint NOT NULL,
  character_id text NOT NULL REFERENCES public.characters(id),
  messages jsonb DEFAULT '[]'::jsonb,  -- conversation history [{role, content}]
  session_count integer DEFAULT 1,     -- how many sessions this user has had with this character
  started_at timestamptz DEFAULT now(),
  last_message_at timestamptz DEFAULT now(),
  UNIQUE(telegram_user_id, character_id)
);

COMMENT ON TABLE public.telegram_sessions
  IS 'Ephemeral session context for standalone Telegram bots (no cross-session memory)';

ALTER TABLE public.telegram_sessions ENABLE ROW LEVEL SECURITY;

-- Index for session expiry cleanup
CREATE INDEX idx_telegram_sessions_last_message
  ON public.telegram_sessions(last_message_at);


-- -----------------------------------------------------------------------------
-- 3. telegram_daily_counts — Rate limiting per user per character per day
-- -----------------------------------------------------------------------------
CREATE TABLE public.telegram_daily_counts (
  telegram_user_id bigint NOT NULL,
  character_id text NOT NULL REFERENCES public.characters(id),
  date date DEFAULT CURRENT_DATE,
  count integer DEFAULT 0,
  PRIMARY KEY (telegram_user_id, character_id, date)
);

COMMENT ON TABLE public.telegram_daily_counts
  IS 'Daily message counter for standalone Telegram bots (20/day limit)';

ALTER TABLE public.telegram_daily_counts ENABLE ROW LEVEL SECURITY;


-- -----------------------------------------------------------------------------
-- 4. telegram_users — Track standalone bot users for conversion analytics
-- -----------------------------------------------------------------------------
CREATE TABLE public.telegram_users (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  telegram_id bigint UNIQUE NOT NULL,
  first_name text,
  username text,
  app_user_id uuid REFERENCES auth.users(id),  -- linked after app install
  first_seen_at timestamptz DEFAULT now(),
  last_active_at timestamptz DEFAULT now(),
  converted boolean DEFAULT false,
  converted_at timestamptz
);

COMMENT ON TABLE public.telegram_users
  IS 'Telegram users from standalone bots, for conversion tracking';

ALTER TABLE public.telegram_users ENABLE ROW LEVEL SECURITY;

CREATE INDEX idx_telegram_users_telegram_id
  ON public.telegram_users(telegram_id);


-- -----------------------------------------------------------------------------
-- 5. Cron jobs — Clean up expired sessions and old daily counts
-- -----------------------------------------------------------------------------

-- Clean up sessions older than 24 hours (runs daily at 4 AM UTC)
SELECT cron.schedule(
  'cleanup-telegram-sessions',
  '0 4 * * *',
  $$DELETE FROM public.telegram_sessions WHERE last_message_at < NOW() - INTERVAL '24 hours'$$
);

-- Clean up daily counts older than 7 days (runs daily at 4 AM UTC)
SELECT cron.schedule(
  'cleanup-telegram-daily-counts',
  '0 4 * * *',
  $$DELETE FROM public.telegram_daily_counts WHERE date < CURRENT_DATE - 7$$
);
