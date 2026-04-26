-- 00132_music_history_user_access.sql
-- Allow authenticated users to insert their own listening history.
-- Previously only the service role could write (migration 00107), which
-- blocked the Flutter client from bulk-writing recently played tracks
-- fetched via MusicKit. Read access for users already exists in prod.

CREATE POLICY "Users insert own music history"
  ON music_listening_history FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);
