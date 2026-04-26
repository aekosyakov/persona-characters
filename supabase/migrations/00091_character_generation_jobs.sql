-- 00091_character_generation_jobs.sql
-- Tracks avatar generation jobs for UGC characters.
-- Clients subscribe via Supabase Realtime to see progressive avatar loading.

CREATE TABLE IF NOT EXISTS public.character_generation_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT REFERENCES public.characters(id) ON DELETE CASCADE,
  style TEXT NOT NULL,
  params JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  results JSONB NOT NULL DEFAULT '[]',
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

ALTER TABLE public.character_generation_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own generation jobs"
  ON public.character_generation_jobs FOR SELECT
  USING (auth.uid() = user_id);

-- Index for rate-limiting checks (recent jobs by user)
CREATE INDEX IF NOT EXISTS idx_gen_jobs_user_created
  ON public.character_generation_jobs (user_id, created_at DESC);

-- Index for active job lookup
CREATE INDEX IF NOT EXISTS idx_gen_jobs_user_status
  ON public.character_generation_jobs (user_id, status)
  WHERE status IN ('pending', 'processing');

-- Enable Realtime so clients can subscribe to job progress
ALTER PUBLICATION supabase_realtime ADD TABLE public.character_generation_jobs;

-- Storage bucket for UGC avatars (public read for CDN delivery)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ugc-avatars',
  'ugc-avatars',
  true,
  5242880,  -- 5MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- RLS: anyone can read public UGC avatars (bucket is public)
CREATE POLICY "Public read for ugc-avatars"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'ugc-avatars');

-- RLS: service role handles uploads (no user INSERT policy needed)
