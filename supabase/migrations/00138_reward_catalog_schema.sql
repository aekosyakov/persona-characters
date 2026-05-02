-- 00138_reward_catalog_schema.sql
--
-- Reward catalog (sub-spec A) — three tables + two RPCs.
-- Spec: docs/superpowers/specs/2026-05-02-reward-catalog-design.md.
-- Memory V1 lives at migrations 00133-00137.

-- ─────────────────────────────────────────────────────────────────
-- rewards_catalog: universal, stateless source of truth
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rewards_catalog (
  id              text PRIMARY KEY,
  level           int  NOT NULL,
  tier_required   text NOT NULL DEFAULT 'free',
  category        text NOT NULL,
  type            text NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  flavor_key      text NOT NULL,
  display_order   int  NOT NULL DEFAULT 0,
  CONSTRAINT rewards_catalog_tier_check     CHECK (tier_required IN ('free', 'plus', 'unlimited')),
  CONSTRAINT rewards_catalog_category_check CHECK (category IN ('photo', 'voice', 'style')),
  CONSTRAINT rewards_catalog_type_check     CHECK (type IN ('mode_unlock', 'photo_pack', 'milestone_credits', 'feature_unlock')),
  CONSTRAINT rewards_catalog_level_check    CHECK (level >= 1 AND level <= 50)
);

CREATE INDEX IF NOT EXISTS idx_rewards_catalog_level ON rewards_catalog (level);

ALTER TABLE rewards_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read rewards_catalog" ON rewards_catalog;
CREATE POLICY "Anyone can read rewards_catalog" ON rewards_catalog FOR SELECT USING (true);

-- ─────────────────────────────────────────────────────────────────
-- character_rewards_flavor: per-character flavor copy
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.character_rewards_flavor (
  character_id  text NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  flavor_key    text NOT NULL,
  flavor        jsonb NOT NULL,
  PRIMARY KEY (character_id, flavor_key)
);

ALTER TABLE character_rewards_flavor ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can read character_rewards_flavor" ON character_rewards_flavor;
CREATE POLICY "Anyone can read character_rewards_flavor" ON character_rewards_flavor FOR SELECT USING (true);

-- ─────────────────────────────────────────────────────────────────
-- user_level_up_events: per-user notification log
--
-- level encoding:
--   >= 1   — chat-driven level cross
--   -1     — tier upgrade free → plus
--   -2     — tier upgrade plus → unlimited
--   -3     — tier upgrade free → unlimited (skipping plus)
--
-- UNIQUE (user, character, level) makes record_level_up_event idempotent.
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.user_level_up_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id  text NOT NULL REFERENCES characters(id),
  level         int  NOT NULL,
  reward_ids    text[] NOT NULL,
  notified_at   timestamptz NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_level_up_events_unique UNIQUE (user_id, character_id, level)
);

CREATE INDEX IF NOT EXISTS idx_level_up_events_user_char_unnotified
  ON user_level_up_events (user_id, character_id)
  WHERE notified_at IS NULL;

ALTER TABLE user_level_up_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read their own level-up events"   ON user_level_up_events;
DROP POLICY IF EXISTS "Users update their own level-up events" ON user_level_up_events;
CREATE POLICY "Users read their own level-up events"   ON user_level_up_events FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users update their own level-up events" ON user_level_up_events FOR UPDATE USING (auth.uid() = user_id);
-- INSERT path is via record_level_up_event RPC (SECURITY DEFINER); no client-side INSERT policy needed.

-- ─────────────────────────────────────────────────────────────────
-- record_level_up_event RPC (idempotent insert)
--
-- Caller passes p_user_id explicitly because xp_engine invokes via
-- the service-role client where auth.uid() is NULL — same pattern
-- as bump_memory_usage in migration 00134.
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.record_level_up_event(
  p_user_id      uuid,
  p_character_id text,
  p_level        int,
  p_reward_ids   text[]
) RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO user_level_up_events (user_id, character_id, level, reward_ids)
  VALUES (p_user_id, p_character_id, p_level, p_reward_ids)
  ON CONFLICT (user_id, character_id, level) DO NOTHING
  RETURNING id;
$$;

REVOKE ALL ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────
-- mark_level_up_event_notified RPC (client marks render complete)
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mark_level_up_event_notified(
  p_user_id  uuid,
  p_event_id uuid
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE user_level_up_events
  SET notified_at = now()
  WHERE id = p_event_id
    AND user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) TO authenticated, service_role;
