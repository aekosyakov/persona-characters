-- Public bucket for character avatars, headers, level-up, paywall images
INSERT INTO storage.buckets (id, name, public) VALUES ('character-images', 'character-images', true)
  ON CONFLICT (id) DO NOTHING;

-- Private bucket for gallery images (tier-gated access)
INSERT INTO storage.buckets (id, name, public) VALUES ('character-gallery', 'character-gallery', false)
  ON CONFLICT (id) DO NOTHING;

-- Public bucket: anyone can read
CREATE POLICY "Public read character images" ON storage.objects
  FOR SELECT USING (bucket_id = 'character-images');

-- Private bucket: authenticated users can read
CREATE POLICY "Authenticated read gallery images" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'character-gallery'
    AND auth.role() = 'authenticated'
  );
