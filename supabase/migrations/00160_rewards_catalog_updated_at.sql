-- rewards_catalog.updated_at — row-level change timestamp for catalog versioning.
--
-- Adds an updated_at column so the /character-catalog edge function can return
-- a catalog_version derived from MAX(updated_at) across the table. When any
-- reward row is modified (content, images, tags, etc.) the trigger bumps this
-- column automatically.
--
-- Reuses the existing public.handle_updated_at() helper (defined in 00001)
-- rather than duplicating it as a table-scoped function.
--
-- Spec: persona_ai/docs/superpowers/specs/2026-05-08-character-catalog-endpoint-design.md § 3.2

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS rewards_catalog_set_updated_at ON public.rewards_catalog;
CREATE TRIGGER rewards_catalog_set_updated_at
  BEFORE UPDATE ON public.rewards_catalog
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
