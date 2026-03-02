-- 00050_merge_galleries.sql
-- Add flirt_only flag to gallery_photo_levels for unified gallery system.
-- flirt_only = true means the photo is only shown to users on the flirt path.

ALTER TABLE public.gallery_photo_levels
  ADD COLUMN IF NOT EXISTS flirt_only boolean DEFAULT false;

COMMENT ON COLUMN public.gallery_photo_levels.flirt_only IS 'If true, photo only visible to users on flirt relationship path';
