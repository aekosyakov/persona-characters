# Sub-spec F — Pulse "Что впереди" + "Эта неделя" — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec source:** `docs/persona-overview-v2.md` § 3 (Progress popup → Pulse, lines 102–131), § 5 (reward categories), § 16 (reward density), § 17 (per-character flavor).

---

## 1. Intent

Complete the Pulse tab of the per-character progress popup. Sub-spec E shipped the top bubble ("Lena's take"). This sub-spec ships the other two blocks:

- **"Что впереди"** — single chronological feed of rewards relative to the user's current level for this character. State `just_unlocked` for items at the current level, `next` for items at upcoming levels (tier-locked items hidden in V1).
- **"Эта неделя"** — compact bottom strip showing 3 numeric metrics aggregated over the last 7 days: memories added, photos generated, levels gained.

After this, all 3 blocks of Pulse have server data sources. The Memory and Insights tabs of the popup are out of scope (Memory is already shipped per § 8; Insights is a future sub-spec).

---

## 2. UX summary (informative; client owns rendering)

```text
┌─ Pulse — Lena ────────────────────────────────────┐
│                                                   │
│ [Lena's take bubble — sub-spec E]                 │
│                                                   │
│ ── Что впереди ──                                 │
│  •photo  Weather Pack            Lv 10  unlocked  │
│  •voice  Nerd Mode               Lv 11  unlocked  │
│  •photo  Style Pack              Lv 13   next     │
│  •photo  Cozy Pack               Lv 16   next     │
│  ...                                              │
│                                                   │
│ ── Эта неделя ──                                  │
│ +7 memories · 3 photos · +1 level                 │
│                                                   │
└───────────────────────────────────────────────────┘
```

Server returns ordered list and counts; client renders dots, badges, and copy.

---

## 3. Architecture

### 3.1 Single new endpoint, no new tables

```
Client opens Pulse for character X
  → POST /functions/v1/pulse  { character_id }
  → handler:
     1. Auth + character_id validation
     2. Resolve user.level (relationship_levels) + user.tier (profiles.subscription_tier)
     3. Build feed: one SQL query joining rewards_catalog with character_rewards_flavor
     4. Build week: 3 parallel COUNT queries, each scoped to (user_id, character_id, ≥ now() − 7d)
     5. Return { current_level, current_tier, feed, week }
```

Pure DB-driven. No LLM. No caching for V1 — sub-100ms p95 expected.

### 3.2 Engine sharing with sibling endpoints

| Layer | Shared with daily-take? |
|---|---|
| Auth flow (anon-key user client → `auth.getUser()` → service-role for DB) | YES — copy the pattern from `daily-take/index.ts` |
| Flavor merge (catalog row + per-character override) | NO — different shape than the prompt builder; one-shot SQL JOIN here |
| LLM router | NO — this endpoint never calls an LLM |

The `pulse` endpoint is a sibling of `daily-take`, not a superset. Client makes both calls in parallel on Pulse open.

### 3.3 Why not extend `daily-take` or `home-feed`?

- Extending `daily-take` would couple two unrelated lifecycles: take is LLM-bound (slow path), feed/week are DB-bound (fast path). Coupling them blocks fast on slow.
- Extending `home-feed` would muddy that endpoint with character-popup-specific data. `home-feed` is for the home tab; Pulse is per-character popup. Distinct surfaces.

---

## 4. Data — queries on existing tables

No migration. All sources already exist on remote.

### 4.1 User context

```sql
-- Level: 0 if no relationship row.
SELECT level FROM public.relationship_levels
WHERE user_id = $user_id AND character_id = $character_id;

-- Tier: 'free' if profile row missing (defensive).
SELECT subscription_tier FROM public.profiles WHERE id = $user_id;
```

### 4.2 Feed query

```sql
-- $tier_rank = 0 (free) | 1 (plus) | 2 (pro). Computed from subscription_tier.
SELECT
  rc.id            AS reward_id,
  rc.level,
  rc.category,
  rc.type,
  rc.tier_required,
  rc.display_order,
  rc.flavor_key,
  COALESCE(crf.flavor, '{}'::jsonb) AS flavor
FROM public.rewards_catalog rc
LEFT JOIN public.character_rewards_flavor crf
  ON crf.flavor_key = rc.flavor_key
  AND crf.character_id = $character_id
WHERE
  -- "just_unlocked": items at current level, regardless of whether
  -- the user's tier covers them (a Plus user at Lv 1 sees Plus modes
  -- as just_unlocked too — they ARE unlocked for them).
  (rc.level = $user_level
    AND tier_rank(rc.tier_required) <= $tier_rank)
  OR
  -- "next": upcoming items the user's current tier can access.
  (rc.level > $user_level
    AND tier_rank(rc.tier_required) <= $tier_rank)
ORDER BY rc.level ASC, rc.display_order ASC
LIMIT 10;
```

`tier_rank` is an inlined SQL CASE expression in the WHERE clause: `CASE rc.tier_required WHEN 'free' THEN 0 WHEN 'plus' THEN 1 WHEN 'pro' THEN 2 ELSE 99 END`. No new SQL function; no migration.

State is assigned in TS after fetch:
- `row.level === user_level` → `state = "just_unlocked"`
- `row.level > user_level` → `state = "next"`

### 4.3 Week summary — 3 parallel COUNTs

```sql
-- Memories added (stable, last 7 days)
SELECT count(*) FROM public.character_memories
WHERE user_id = $user_id AND character_id = $character_id
  AND archived_at IS NULL
  AND created_at >= now() - interval '7 days';

-- Photos generated (last 7 days)
SELECT count(*) FROM public.photo_generation_log
WHERE user_id = $user_id AND character_id = $character_id
  AND generated_at >= now() - interval '7 days';

-- Levels gained (last 7 days)
SELECT count(*) FROM public.user_level_up_events
WHERE user_id = $user_id AND character_id = $character_id
  AND created_at >= now() - interval '7 days';
```

Run all three in parallel via `Promise.all`. Each is a single indexed scan — sub-10ms each.

### 4.4 Tables touched (read-only)

| Table | Migration introduced | Used for |
|---|---|---|
| `rewards_catalog` | 00138 (sub-spec A) + 00149 (sub-spec D) | feed source |
| `character_rewards_flavor` | 00138 (sub-spec A) | feed flavor overrides |
| `relationship_levels` | 00009 (legacy) | user level lookup |
| `profiles` | 00001 (legacy) | tier lookup |
| `character_memories` | 00133 (memory v1) | week metric |
| `photo_generation_log` | 00112 (photo monetization) | week metric |
| `user_level_up_events` | 00138 (sub-spec A) | week metric |

No writes. No new indexes — all filter columns are already indexed on the existing tables.

---

## 5. API — `pulse` edge function

```
POST /functions/v1/pulse
Auth: Supabase user JWT (verify_jwt = true)
Body: { "character_id": "lena" }

200 OK — happy path:
{
  "current_level": 12,
  "current_tier": "free",
  "feed": [
    {
      "reward_id": "pack_weather",
      "level": 10,
      "category": "photo",
      "type": "photo_pack",
      "state": "just_unlocked",
      "title": "Weather Pack",
      "description": "atmosphere — rain, wind, golden hour.",
      "tier_required": "free"
    },
    {
      "reward_id": "mode_nerd",
      "level": 11,
      "category": "voice",
      "type": "mode_unlock",
      "state": "just_unlocked",
      "title": "Nerd Mode",
      "description": "Activating geek mode — full nerd loadout, no apologies.",
      "tier_required": "free"
    },
    {
      "reward_id": "pack_style",
      "level": 13,
      "category": "photo",
      "type": "photo_pack",
      "state": "next",
      "title": "Style Pack",
      "description": "fashion and self-expression.",
      "tier_required": "free"
    }
  ],
  "week": {
    "memories_added": 7,
    "photos_generated": 3,
    "levels_gained": 1
  }
}

200 OK — no relationship row (user has never engaged with this character):
{
  "current_level": 0,
  "current_tier": "free",
  "feed": [
    {
      "reward_id": "pack_base",
      "level": 1,
      "category": "photo",
      "type": "photo_pack",
      "state": "next",
      "title": "Base",
      "description": "the starter set — basic moods and places.",
      "tier_required": "free"
    }
    /* …more "next" items at upcoming free-tier levels, capped at 10… */
  ],
  "week": { "memories_added": 0, "photos_generated": 0, "levels_gained": 0 }
}

(`current_level = 0` means no relationship row. The feed shows Lv 1 items as
`state = "next"` since `level > current_level (0)` — nothing is yet
"just_unlocked." This is the fresh-user landing case: feed teases what's coming.)

400 Bad Request — missing/invalid character_id, body parse error
401 Unauthorized — missing/invalid JWT
500 Internal — DB error (logged server-side; client renders empty Pulse)
```

### 5.1 Field semantics

- `current_level` — the user's level for this character, integer ≥ 0. 0 means no relationship row.
- `current_tier` — one of `'free' | 'plus' | 'pro'` (post-migration 00151).
- `feed` — ordered ascending by `level`, then `display_order`. Length ∈ [0, 10].
- `feed[i].state` — `"just_unlocked"` if `level == current_level`, `"next"` if `level > current_level`. No `"locked"` state in V1.
- `feed[i].title`, `feed[i].description` — derived from flavor merge (§ 6).
- `week.*` — non-negative integers.

### 5.2 Description field by type

The `flavor` jsonb has different field names per `type`. The endpoint normalizes to a single `description` string:

| `type` | `description` source |
|---|---|
| `mode_unlock` | `flavor.character_voice_intro` |
| `photo_pack` | `flavor.character_desc` |
| `milestone_credits` | `flavor.character_voice_intro` |
| `feature_unlock` | `flavor.character_voice_intro` |

Falls back to `""` if the specific field is missing on the flavor row.

---

## 6. Edge cases and failure modes

| Case | Behavior |
|---|---|
| User has no `relationship_levels` row (fresh) | `current_level = 0`. Feed shows Lv 1 items as `state = "next"` (everything is upcoming). Week is all zeros. Clean 200, not 404. |
| User has no `profiles` row (impossible in practice) | `current_tier = "free"` (defensive default). Feed degrades to free-tier items. Don't 500 the call. |
| User is at Lv 50 (cap) | Feed shows only Lv 50 items as `just_unlocked`. No `next` items. `feed.length` may be < 10. |
| User's tier is `pro` but they're at Lv 5 | Plus and Pro items at Lv 1 — those should appear as `just_unlocked` (their tier covers them retroactively). The query handles this via `tier_rank(...) <= $tier_rank`. |
| Catalog row exists but `character_rewards_flavor` is missing (UGC chars or fresh seed) | LEFT JOIN returns NULL flavor; `COALESCE` produces `'{}'::jsonb`; description is `""`. Title falls through to `flavor_key` if `flavor.title` is missing — TS fallback. |
| Concurrent reads | Idempotent; no writes; nothing to coordinate. |
| User changes tier mid-session | Next Pulse open returns updated state. Server is stateless; nothing to invalidate. |
| Week metrics span midnight | `now() - interval '7 days'` is rolling, not calendar-aligned. Spec says "эта неделя" without date alignment; rolling 7-day window is correct. |
| 0 stable memories | `week.memories_added = 0`. Not an error. |

---

## 7. Out of V1 scope

| Deferred | Reason |
|---|---|
| Pagination beyond 10 feed items | Spec § 3 says "single feed"; 10 covers ~3-5 future levels for everyone front-loaded density. V1.5 if late-game users push back. |
| `state = "locked"` items (tier-required teasers, far-future Lv) | Q1 of brainstorm chose hidden in V1 to honor "Core intimacy never paywalled" framing. Upsell teaser is a separate product call. |
| "Just unlocked" time window beyond `level == current_level` | E.g. last 24h of unlock events. Needs notification-tracking; V1.5 if needed. |
| Music / playlists in `week` | Q2 chose `levels_gained` over `playlists` — universal metric, no integration coverage gap. Music belongs to § 11 Insights v2. |
| Caching | Sub-100ms p95 expected. No cache layer for V1. Add 60s in-memory cache later if observed cold-start latency justifies it. |
| Cross-character "global Pulse" | Pulse is per-character by spec § 3. |
| Push when feed changes | Client polls on Pulse open. No background invalidation. |
| `feed[i].state = "locked"` for tier-restricted items | Hidden, not represented. |
| Inclusion of features already unlocked at lower levels (gallery, photos toggle) | Out — those are user-state, not catalog rewards. The feed strictly mirrors `rewards_catalog`. |

The endpoint sends `Cache-Control: no-store` on every response (already in V1, not deferred) — the response varies with user level / tier / week activity, and stale data here would mislead the user about progression.

---

## 8. Smoke checks (informative — for the implementation plan)

1. **Fresh user, no relationship row** → `current_level = 0`, feed has Lv 1 items as `next`, week all zeros.
2. **User at Lv 12, free tier, character lena** → feed contains `just_unlocked` items at Lv 12 (mode_nerd) and `next` items at Lv 13/16/19/...; no Plus/Pro modes (mode_rockstar/royalty/astrology) since `tier_required > free`.
3. **User at Lv 1, pro tier** → feed contains `just_unlocked` items at Lv 1 (Plus modes, Pro modes — they ARE accessible at Lv 1 for Pro), then Lv 5 next, etc.
4. **User at Lv 50** → feed shows only Lv 50 items (`milestone_lv50`) as `just_unlocked`; no `next` items; `feed.length = 1`.
5. **User × character with 7 memories created in last 5 days, 2 photos generated, 1 level gained** → `week = { memories_added: 7, photos_generated: 2, levels_gained: 1 }`.
6. **UGC character with no `character_rewards_flavor` rows** → feed returns items with `title` falling back to flavor_key, `description = ""`. No 500.
7. **User × character with 100 memories, 50 photos, 5 levels gained in last 7 days** → counts match exactly. No silent caps.
8. **RLS isolation** — User A's JWT cannot fetch User B's pulse via the endpoint. Auth check before any DB read.
9. **Latency** — p95 < 200ms on warm production with realistic data.
10. **Catalog → feed correctness** — Total feed item count for Lv 1 free user = number of Lv 1-X catalog rows where X is the level at which the cumulative count hits 10. Spot-check by comparing to a hand-run SQL on `rewards_catalog`.

---

## 9. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/pulse/index.ts` | NEW edge function |
| `supabase/functions/_shared/pulse.ts` | NEW helper (queries + flavor merge + state assignment) |
| `supabase/functions/_shared/config.ts` | ADD `PULSE` config block (FEED_LIMIT = 10, WEEK_DAYS = 7) |
| `supabase/migrations/` | NO new migration |
| `home-feed`, `daily-take` edge functions | NOT modified |

---

## 10. Why this is the right shape

- **No new tables, no new migration** — sub-spec D + memory v1 already shipped every table this needs.
- **Single endpoint** — one client call for the popup's lower two-thirds, parallel with `daily-take` for the bubble.
- **No LLM, no caching** — pure SQL keeps latency predictable and cost zero per call.
- **State assignment in TS** — keeps the SQL portable and the business rule visible at the edge.
- **Tier filter is server-side** — client never sees Plus/Pro items it can't access; no leakage of catalog metadata to lower tiers.
- **Week as rolling 7-day window** — matches spec wording "эта неделя"; no timezone arithmetic needed for the metric (only relevant timezone is the user's, and rolling-7d is timezone-invariant within ±1 day).
