-- Fix proactive_message_log constraint to allow spontaneous and reminder types
-- Previously only allowed: music, calendar, steam, tv, achievement, checkin
-- This caused logProactiveMessage() to silently fail for scheduled-messages,
-- breaking rate limiting and allowing unlimited spontaneous message spam.

ALTER TABLE proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;

ALTER TABLE proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'spontaneous', 'reminder'
  ]));
