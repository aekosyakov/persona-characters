-- Enable Realtime for the conversations table so the Flutter client
-- receives live updates when messages arrive (last_message_at,
-- last_message_preview changes trigger chat list refresh).
ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
