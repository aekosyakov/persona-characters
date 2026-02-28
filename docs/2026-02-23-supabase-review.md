# Supabase Schema vs content-levels-quests.md — Review

> Date: 2026-02-23 (updated 2026-02-24)
> Reviewer: supabase-reviewer agent
> Scope: Migrations 00001–00026, Edge Functions (chat-stream, extract-memories, generate-starters, generate-diary-entry, scheduled-messages)

---

## EXISTS — Fully Implemented

### Core Tables (all present)

- `profiles` — subscription_tier, display_name, primary_intent, liked_character_ids, onboarding_completed, age_verified, is_premium (generated column)
- `characters` — system_prompt, milestones (jsonb), gallery_manifest (jsonb)
- `conversations` + `messages` — full RLS
- `relationship_levels` — level, xp, relationship_type, is_active, last_interaction_at, last_completed_quest_level, current_quest_hint, last_memory_nudge_at, active_look_image_id, last_diary_at
- `character_diary_entries` — user_id, character_id, entry_text, entry_date, day_number, generated_from (jsonb) — migration 00026
- `character_memories` — memory_type, content, importance, full RLS
- `conversation_summaries` — summary, key_topics, emotional_tone
- `daily_usage` — messages_sent, tokens_used, base_xp_today, UNIQUE(user_id, date)
- `gallery_unlocks` — tracks per-user image unlock state

### RPCs (all present)

- `increment_daily_usage` — increments messages_sent + tokens_used
- `increment_relationship_xp` — upserts XP, recalculates level, path-aware
- `claim_daily_message` — atomic check-and-increment (prevents race conditions)
- `claim_base_xp` — daily base XP cap enforcement
- `award_signal_xp` — quality bonuses without daily cap (used by extract-memories)
- `switch_relationship_type` — switches active path
- All RPCs restricted to service_role only

### Storage

- `character-images` bucket (public)
- `character-gallery` bucket (private, authenticated read)

### Quest System (present but partial)

- `last_completed_quest_level` + `current_quest_hint` columns on relationship_levels (migration 00014/00016)
- Quest definitions stored as jsonb in `characters.milestones` under keys `romance_quests`, `friend_quests`, `mentor_quests` (migration 00015, Sofia only)
- Quest detection logic in chat-stream: QUEST_SIGNAL_PATTERNS regex map (~35 signals), active quest lookup, bonus XP, quest_hint persistence
- Quest data sent in SSE done event: quest_hint, quest_name, quest_completed, quest_bonus_xp

### XP + Relationship Levels

- relationship_levels table with full XP system
- Level formula: floor(sqrt(xp/10)) + 1, capped at 100
- Per-path support (friend, romantic, mentor)
- Daily base XP cap of 30, signal bonuses uncapped

### Memory System

- character_memories table with importance scoring
- extract-memories Edge Function: Claude Haiku extracts memories + interaction_signals
- Tier-aware caps: free=15, premium=200
- Memory eviction when at capacity
- Memory nudge system (last_memory_nudge_at, 3-day cooldown)

---

## MISSING — Not Implemented

### 1. `character_photos` table with `content_tier` column

The document specifies:

```sql
ALTER TABLE public.character_photos ADD COLUMN content_tier text DEFAULT 'sfw'
  CHECK (content_tier IN ('sfw', 'flirty', 'intimate', 'explicit'));
```

**Status: NOT PRESENT.** No `character_photos` table in any migration. Photo system uses gallery_manifest jsonb on characters table and gallery_unlocks, but no per-photo content_tier column.

### 2. `photo_frequency_config` table

```sql
CREATE TABLE public.photo_frequency_config (
  tier text PRIMARY KEY,
  photos_per_week int DEFAULT 3,
  updated_at timestamptz DEFAULT now()
);
```

**Status: NOT PRESENT.** Spontaneous photo frequency not configurable server-side.

### 3. `content_tier_config` (kill switch) table

```sql
CREATE TABLE public.content_tier_config (
  platform text PRIMARY KEY,
  max_tier text DEFAULT 'intimate',
  updated_at timestamptz DEFAULT now()
);
```

**Status: NOT PRESENT.** Remote kill switch for App Store compliance not implemented.

### 4. ~~`scheduled-messages` Edge Function~~

~~**Status: NOT PRESENT.**~~
**Status: PRESENT (deployed 2026-02-23).** Edge Function `scheduled-messages` v3.

### 5. Quest data for 5/6 characters

Migration 00015 only seeds quest data for Sofia. Maya, Lena, Nadia, Marcus, Kai have no quest definitions.

### 6. ~~Ambient World~~

~~No OpenWeather API calls, no calendar/season/holiday injection into system prompts.~~
**Status: PRESENT.** `_shared/ambient_context.ts` builds weather/season/calendar context. Used by `chat-stream` and `generate-diary-entry`.

---

## Summary Table

| Requirement | Status |
|---|---|
| relationship_levels table with XP | PRESENT |
| character_memories table | PRESENT |
| daily_usage table | PRESENT |
| Quest system columns on relationship_levels | PRESENT |
| Quest detection logic in chat-stream | PRESENT |
| Quest data (Sofia only) | PARTIAL |
| Quest data (other 5 characters) | MISSING |
| character_photos table with content_tier | MISSING |
| photo_frequency_config table | MISSING |
| content_tier_config kill switch table | MISSING |
| scheduled-messages Edge Function | PRESENT (v3) |
| generate-starters Edge Function | PRESENT (v2) |
| generate-diary-entry Edge Function | PRESENT (v2) |
| character_diary_entries table | PRESENT (migration 00026) |
| Ambient world (weather/calendar) in system prompt | PRESENT (_shared/ambient_context.ts) |
| gallery_unlocks table | PRESENT |
| Storage buckets | PRESENT |
| All RPCs (claim, award, increment, switch) | PRESENT |

---

## Common Issues

### 1. Edge Functions return 401 but REST API works fine

> First observed: 2026-02-23. Diagnosed: 2026-02-24. Recurred multiple times before permanent fix.

**Symptoms**:
- Chat sends fail with "Server error", starters show "Couldn't load suggestions"
- Edge Function logs show 401s with fast response times (50–100ms)
- REST API calls (profiles, conversations, messages, storage) all return 200 with the same session
- Happens regardless of how recently the user logged in — NOT token expiration

**How Supabase Edge Function auth actually works**:

Supabase has **two independent layers** of JWT verification:

```
Client request
  → [Layer 1] Supabase API Gateway — verify_jwt (on by default)
    → [Layer 2] Your function code — supabase.auth.getUser(token)
```

Layer 1 runs BEFORE your function code. If it rejects the JWT, you get a fast 401 and your function never executes. Layer 2 is the `auth.getUser()` call inside your Edge Function.

The `verify_jwt` setting is **per-deployment**. When you run `supabase functions deploy <name>` without `--no-verify-jwt`, Layer 1 is enabled. When you run it with the flag, Layer 1 is skipped.

**Why this keeps breaking**: Every time we redeploy a function and forget `--no-verify-jwt`, the gateway starts rejecting valid JWTs. The deploy command does NOT remember the previous setting — it defaults to `verify_jwt = true` each time.

**Evidence from production logs (2026-02-23/24)**:

| Function | Version | Status | Deployed with flag? |
|---|---|---|---|
| chat-stream | v3 | 200s | Yes |
| chat-stream | v4 | 401s | No |
| chat-stream | v5 | 401s | No |
| chat-stream | v6 | 200s | Yes |
| chat-stream | v7 | 401s | No |
| generate-starters | v1 | 401s | No |

**How to tell it's this issue** (not a real auth problem):
1. Response time is fast (50–100ms) — real auth failures via `getUser()` take 500ms+
2. REST API calls succeed with 200 using the same session
3. A function version change happened recently

**Permanent fix applied (2026-02-24)**:

Added to `supabase/config.toml`:

```toml
[functions.chat-stream]
verify_jwt = false

[functions.extract-memories]
verify_jwt = false

[functions.generate-starters]
verify_jwt = false

[functions.generate-diary-entry]
verify_jwt = false

[functions.scheduled-messages]
verify_jwt = false
```

This is safe because every function already handles auth internally:
- `chat-stream`, `generate-starters`, `generate-diary-entry`: call `supabase.auth.getUser(token)` — reject invalid JWTs in code
- `extract-memories`, `scheduled-messages`: service-role only — called from backend, not from client

**If it happens again**: Redeploy with `supabase functions deploy <name> --no-verify-jwt` and verify in logs that the new version returns 200s.

---

## Deployment Checklist

Follow this every time you deploy an Edge Function:

1. Deploy: `supabase functions deploy <name> --no-verify-jwt`
2. Verify: check logs with `mcp__supabase__get_logs(service: "edge-function")` — new version should show 200s
3. If you changed shared code (`_shared/`), redeploy ALL functions that import it
4. After deploying, always test from the app (send a message, open character detail)
5. Never assume 401 = user needs to re-login. Check the logs first.
