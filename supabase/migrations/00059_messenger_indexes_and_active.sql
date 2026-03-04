-- 00059_messenger_indexes_and_active.sql
-- Fix gaps found during audit:
-- 1. Index on messages.external_message_id for deduplication lookups
-- 2. Active flag on messenger_links for bot-block detection

-- 1. Index for dedup lookups (every webhook call queries this)
CREATE INDEX IF NOT EXISTS idx_messages_external_message_id
  ON public.messages(external_message_id)
  WHERE external_message_id IS NOT NULL;

-- 2. Active flag — set to false when Telegram returns 403 (user blocked bot)
ALTER TABLE public.messenger_links
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
