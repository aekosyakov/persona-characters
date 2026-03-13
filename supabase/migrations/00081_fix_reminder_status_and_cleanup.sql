-- 00081_fix_reminder_status_and_cleanup.sql
--
-- 1. Fix reminder_status constraint: add 'processing' state used by
--    scheduled-messages edge function for atomic claim logic.
-- 2. Clean up message_templates.relationship_types: replace dead 'mentor'
--    with current values ('friend','flirt').
-- 3. Add 'random' to proactive_message_log integration_type constraint
--    for the new random message system.

-- ── 1. Fix reminder_status constraint ──────────────────────────────────

ALTER TABLE public.character_memories
  DROP CONSTRAINT IF EXISTS character_memories_reminder_status_check;

ALTER TABLE public.character_memories
  ADD CONSTRAINT character_memories_reminder_status_check
  CHECK (reminder_status IN ('pending', 'processing', 'sent', 'expired', 'cancelled'));

-- ── 2. Clean up relationship_types in message_templates ────────────────

UPDATE public.message_templates
  SET relationship_types = '{friend,flirt}'
  WHERE relationship_types @> ARRAY['mentor']
     OR relationship_types @> ARRAY['romantic'];

-- ── 3. Add 'random' to proactive_message_log constraint ────────────────

ALTER TABLE public.proactive_message_log
  DROP CONSTRAINT IF EXISTS proactive_message_log_integration_type_check;

ALTER TABLE public.proactive_message_log
  ADD CONSTRAINT proactive_message_log_integration_type_check
  CHECK (integration_type = ANY (ARRAY[
    'music', 'calendar', 'steam', 'tv', 'achievement', 'checkin',
    'youtube', 'spontaneous', 'reminder', 'random', 'reaction', 'event'
  ]));
