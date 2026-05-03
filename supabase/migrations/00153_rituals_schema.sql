-- 00153_rituals_schema.sql
--
-- Sub-spec H: rituals infrastructure.
-- - user_character_rituals — per-(user, character, ritual) state row.
--   Lazily created by cron-rituals on first eligible tick.
-- - ritual_runs — history + dedup. UNIQUE on (user, character, ritual,
--   dedup_key) makes the cron loop idempotent at the DB level.
--
-- Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 4

CREATE TABLE IF NOT EXISTS public.user_character_rituals (
  user_id      UUID NOT NULL REFERENCES public.profiles(id)    ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id)  ON DELETE CASCADE,
  ritual_id    TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  state        TEXT NOT NULL DEFAULT 'active'
                 CHECK (state IN ('active','suggested','needs_integration',
                                  'needs_city','paused','locked_tier','not_enough_data')),
  next_run_at  TIMESTAMPTZ,
  last_run_at  TIMESTAMPTZ,
  settings     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id, ritual_id)
);

CREATE INDEX IF NOT EXISTS idx_ucr_due
  ON public.user_character_rituals (next_run_at)
  WHERE enabled = TRUE AND state = 'active';

ALTER TABLE public.user_character_rituals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own ritual state" ON public.user_character_rituals;
CREATE POLICY "Users read own ritual state"
  ON public.user_character_rituals
  FOR SELECT USING (auth.uid() = user_id);


CREATE TABLE IF NOT EXISTS public.ritual_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES public.profiles(id)    ON DELETE CASCADE,
  character_id  TEXT NOT NULL REFERENCES public.characters(id)  ON DELETE CASCADE,
  ritual_id     TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('queued','skipped','delivered','failed')),
  skip_reason   TEXT,
  output_type   TEXT,
  output_payload JSONB,
  dedup_key     TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at  TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS ritual_runs_dedup_idx
  ON public.ritual_runs (user_id, character_id, ritual_id, dedup_key);

ALTER TABLE public.ritual_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own ritual runs" ON public.ritual_runs;
CREATE POLICY "Users read own ritual runs"
  ON public.ritual_runs
  FOR SELECT USING (auth.uid() = user_id);

GRANT SELECT ON public.user_character_rituals TO authenticated;
GRANT ALL    ON public.user_character_rituals TO service_role;
GRANT SELECT ON public.ritual_runs            TO authenticated;
GRANT ALL    ON public.ritual_runs            TO service_role;
