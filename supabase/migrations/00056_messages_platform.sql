-- 00056_messages_platform.sql
-- Track which platform a message was sent from (app, telegram, whatsapp).
-- Add external_message_id for deduplication of webhook retries.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'app';

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS external_message_id text;
