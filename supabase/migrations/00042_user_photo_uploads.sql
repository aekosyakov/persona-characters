-- User photo uploads storage bucket and policies

INSERT INTO storage.buckets (id, name, public)
VALUES ('user-photos', 'user-photos', false)
ON CONFLICT (id) DO NOTHING;

-- Users can upload to their own folder
CREATE POLICY "Users upload own photos" ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'user-photos' AND auth.uid()::text = (storage.foldername(name))[1]);

-- Users can read own photos
CREATE POLICY "Users read own photos" ON storage.objects FOR SELECT
  USING (bucket_id = 'user-photos' AND auth.uid()::text = (storage.foldername(name))[1]);

-- Service role can read all (for chat-stream to fetch)
CREATE POLICY "Service role reads all user photos" ON storage.objects FOR SELECT
  USING (bucket_id = 'user-photos' AND auth.role() = 'service_role');
