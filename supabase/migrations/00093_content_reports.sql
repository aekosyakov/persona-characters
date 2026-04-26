-- 00093_content_reports.sql
-- User-submitted content reports for UGC characters.
-- Auto-flags characters after 3+ reports.

CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN (
    'inappropriate', 'real_person', 'hate_speech', 'spam', 'other'
  )),
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolution TEXT,
  UNIQUE(reporter_id, character_id)
);

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

-- Users can create reports but not read others' reports
CREATE POLICY "Users can create reports"
  ON public.content_reports FOR INSERT
  WITH CHECK (auth.uid() = reporter_id);

CREATE POLICY "Users can read own reports"
  ON public.content_reports FOR SELECT
  USING (auth.uid() = reporter_id);

-- Auto-flag trigger: >= 3 unresolved reports → moderation_status = 'flagged'
CREATE OR REPLACE FUNCTION public.auto_flag_reported_character()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_count INT;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM public.content_reports
  WHERE character_id = NEW.character_id
    AND resolved_at IS NULL;

  IF v_count >= 3 THEN
    UPDATE public.characters
    SET moderation_status = 'flagged'
    WHERE id = NEW.character_id
      AND source = 'ugc'
      AND moderation_status <> 'flagged';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_auto_flag_reported
  AFTER INSERT ON public.content_reports
  FOR EACH ROW EXECUTE FUNCTION public.auto_flag_reported_character();
