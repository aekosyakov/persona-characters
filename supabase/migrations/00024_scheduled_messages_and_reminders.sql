-- 00024_scheduled_messages_and_reminders.sql
-- Infrastructure for proactive scheduled messages, spontaneous photos,
-- smart reminders, push notifications, and unread tracking.

-- =============================================================================
-- 1. scheduled_message_log — tracks all proactively sent messages
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.scheduled_message_log (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id         uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  character_id    text NOT NULL,
  message_type    text NOT NULL CHECK (message_type IN ('template', 'haiku', 'reminder')),
  template_id     text,
  content         text NOT NULL,
  photo_id        text,
  sent_at         timestamptz DEFAULT now(),
  push_sent       boolean DEFAULT false,
  metadata        jsonb
);

CREATE INDEX idx_sml_user_char_sent
  ON public.scheduled_message_log(user_id, character_id, sent_at DESC);

ALTER TABLE public.scheduled_message_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own scheduled message logs"
  ON public.scheduled_message_log
  FOR SELECT USING (auth.uid() = user_id);

-- =============================================================================
-- 2. spontaneous_photo_log — tracks photo sends for frequency limiting
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.spontaneous_photo_log (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id         uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  character_id    text NOT NULL,
  photo_id        text NOT NULL,
  sent_at         timestamptz DEFAULT now()
);

CREATE INDEX idx_spl_user_char_sent
  ON public.spontaneous_photo_log(user_id, character_id, sent_at DESC);

ALTER TABLE public.spontaneous_photo_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own spontaneous photo logs"
  ON public.spontaneous_photo_log
  FOR SELECT USING (auth.uid() = user_id);

-- =============================================================================
-- 3. message_templates — pre-written templates per character, tagged by context
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.message_templates (
  id                  text PRIMARY KEY,
  character_id        text NOT NULL,
  content             text NOT NULL,
  time_of_day         text CHECK (time_of_day IN ('morning', 'afternoon', 'evening', 'any')),
  mood                text CHECK (mood IN ('cheerful', 'thoughtful', 'playful', 'warm', 'casual')),
  min_level           int DEFAULT 1,
  max_level           int DEFAULT 100,
  relationship_types  text[] DEFAULT '{friend,romantic,mentor}',
  photo_tag           text,
  created_at          timestamptz DEFAULT now()
);

ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read message templates"
  ON public.message_templates
  FOR SELECT USING (auth.role() = 'authenticated');

-- =============================================================================
-- 4. profiles — add FCM token, notification preferences, timezone
-- =============================================================================

DO $$ BEGIN
  ALTER TABLE public.profiles ADD COLUMN fcm_token text;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.profiles ADD COLUMN notification_preferences jsonb
    DEFAULT '{"scheduled_messages": true, "reminders": true}'::jsonb;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.profiles ADD COLUMN timezone text;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- =============================================================================
-- 5. character_memories — add reminder fields for smart reminders
-- =============================================================================

DO $$ BEGIN
  ALTER TABLE public.character_memories ADD COLUMN reminder_date date;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.character_memories ADD COLUMN reminder_status text DEFAULT 'pending'
    CHECK (reminder_status IN ('pending', 'sent', 'expired', 'cancelled'));
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_cm_reminders
  ON public.character_memories(reminder_date, reminder_status)
  WHERE reminder_date IS NOT NULL;

-- =============================================================================
-- 6. conversations — add spontaneous tracking and unread support
-- =============================================================================

DO $$ BEGIN
  ALTER TABLE public.conversations ADD COLUMN last_spontaneous_at timestamptz;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.conversations ADD COLUMN last_read_at timestamptz;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- =============================================================================
-- 7. upsert_fcm_token RPC — called by Flutter client after push permission
-- =============================================================================

CREATE OR REPLACE FUNCTION public.upsert_fcm_token(
  p_token text,
  p_timezone text DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  UPDATE public.profiles
  SET
    fcm_token = p_token,
    timezone = COALESCE(p_timezone, timezone)
  WHERE id = auth.uid();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
