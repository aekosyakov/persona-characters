-- Enable Realtime UPDATE events on the messages table.
-- The chat-stream → generate-photo flow inserts a placeholder messages row,
-- and generate-photo UPDATEs it with metadata.image_url once the photo is
-- ready. The Flutter client subscribes to that row via Realtime and swaps
-- the placeholder bubble for the photo. Without the table in the
-- supabase_realtime publication, the subscription receives no events and
-- the photo only appears after the user navigates away and back to the chat.

ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
