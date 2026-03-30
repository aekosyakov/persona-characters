-- 00105_widen_proactive_types.sql
-- Widen the CHECK constraint on proactive_message_log.integration_type
-- to support new integration signal types from priority queue system.

ALTER TABLE proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;

ALTER TABLE proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'youtube', 'spontaneous', 'reminder', 'random', 'reaction', 'event',
    'weather', 'music_pattern', 'youtube_topic', 'discovery'
  ]));
