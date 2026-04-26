-- Supabase Realtime needs REPLICA IDENTITY FULL to filter UPDATE events
-- by non-PK columns (user_id). Without this, the client-side filter on
-- user_id won't match and updates will be silently dropped.
ALTER TABLE public.conversations REPLICA IDENTITY FULL;
