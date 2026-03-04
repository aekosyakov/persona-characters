-- 00057_conversations_platform_meta.sql
-- Store platform-specific chat ID for routing responses back to messengers.
-- Telegram chat_id or WhatsApp phone number.

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS platform_chat_id text;
