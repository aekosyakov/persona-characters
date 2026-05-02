-- 00150_character_photo_chip_flavor_schema.sql
--
-- Sub-spec D: per-character chip flavor for ~21 curated chips × 32
-- characters. Sparse — UGC chars get NO rows (they fall through to the
-- universal SELFIE_SCENES/OUTFIT_SCENES/PLACE_SCENES/MOOD_SCENES pools
-- in _shared/photo_menu.ts at gen time).
--
-- scene_hints REPLACES the universal pool for the (character, chip) pair
-- — server-side photo_pipeline.ts picks one random variant from this
-- pool when present, otherwise falls back to universal.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.7

CREATE TABLE IF NOT EXISTS public.character_photo_chip_flavor (
  character_id  TEXT  NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  chip_id       TEXT  NOT NULL,
  label         TEXT  NOT NULL,
  user_message  TEXT,
  scene_hints   TEXT[] NOT NULL,
  PRIMARY KEY (character_id, chip_id),
  CONSTRAINT character_photo_chip_flavor_scene_hints_nonempty
    CHECK (array_length(scene_hints, 1) >= 1)
);

CREATE INDEX IF NOT EXISTS idx_character_photo_chip_flavor_chip
  ON public.character_photo_chip_flavor (chip_id);

ALTER TABLE public.character_photo_chip_flavor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read character_photo_chip_flavor"
  ON public.character_photo_chip_flavor;
CREATE POLICY "Anyone can read character_photo_chip_flavor"
  ON public.character_photo_chip_flavor
  FOR SELECT USING (true);
