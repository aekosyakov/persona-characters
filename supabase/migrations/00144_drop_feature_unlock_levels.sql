-- 00144_drop_feature_unlock_levels.sql
--
-- Drops the obsolete feature_unlock_levels table from migration 00045.
-- chat_core.ts and xp_engine.ts no longer load it (sub-spec C tasks 1-2).
-- generate-diary-entry/index.ts is paused via DIARY_FEATURE_ACTIVE flag
-- and no longer reads it (sub-spec C task 3). The catalog branch in
-- xp_engine.ts (rewards_catalog → user_level_up_events) is the new
-- source for client-side unlock celebrations.
--
-- IMPORTANT: edge functions chat-stream and generate-diary-entry MUST
-- be redeployed BEFORE this migration is applied to remote, otherwise
-- a running function will crash with "relation does not exist".
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.3

DROP TABLE IF EXISTS public.feature_unlock_levels;
