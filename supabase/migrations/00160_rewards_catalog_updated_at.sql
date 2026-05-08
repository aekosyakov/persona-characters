-- 00160_rewards_catalog_updated_at.sql
--
-- Adds updated_at to rewards_catalog so /character-catalog can return a
-- catalog_version field. Trigger bumps the column on every row update.
--
-- Spec: persona_ai/docs/superpowers/specs/2026-05-08-character-catalog-endpoint-design.md § 3.2

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.rewards_catalog_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rewards_catalog_set_updated_at ON public.rewards_catalog;
CREATE TRIGGER rewards_catalog_set_updated_at
  BEFORE UPDATE ON public.rewards_catalog
  FOR EACH ROW EXECUTE FUNCTION public.rewards_catalog_set_updated_at();
