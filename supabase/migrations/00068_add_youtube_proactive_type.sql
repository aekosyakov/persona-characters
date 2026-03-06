-- Add 'youtube' to proactive_message_log integration_type constraint

ALTER TABLE proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;

ALTER TABLE proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'spontaneous', 'reminder', 'youtube'
  ]));
