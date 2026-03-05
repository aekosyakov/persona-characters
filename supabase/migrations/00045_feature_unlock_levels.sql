-- Feature unlock levels: single source of truth for level-gated features.
-- Both Flutter (on startup) and edge functions (per invocation) query this table.

CREATE TABLE public.feature_unlock_levels (
  feature text PRIMARY KEY,
  unlock_level int NOT NULL,
  display_order int NOT NULL,
  icon_name text NOT NULL,
  label text NOT NULL,
  description_template text NOT NULL
);

-- Allow anonymous read access (public reference data)
ALTER TABLE public.feature_unlock_levels ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read feature_unlock_levels"
  ON public.feature_unlock_levels FOR SELECT
  USING (true);

INSERT INTO public.feature_unlock_levels (feature, unlock_level, display_order, icon_name, label, description_template) VALUES
  ('photo',  5,  1, 'camera_alt',   'Photos',  '{name} will start sending you photos'),
  ('memory', 10, 2, 'psychology',   'Memories',  '{name} will remember your conversations'),
  ('quest',  15, 3, 'explore',      'Quests',  'Guided conversation quests with bonus XP'),
  ('diary',  25, 4, 'auto_stories', '{name}''s Diary',   '{name} writes diary entries about your relationship'),
  ('secret', 50, 5, 'lock_open',    'Secrets',  '{name} reveals deep personal secrets');
