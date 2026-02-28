-- Fix feature unlock labels: Secret → Secrets, Diary → {name}'s Diary
UPDATE public.feature_unlock_levels SET label = 'Secrets' WHERE feature = 'secret';
UPDATE public.feature_unlock_levels SET label = '{name}''s Diary' WHERE feature = 'diary';
