# Pulse Feed ("Что впереди" + "Эта неделя") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the lower two-thirds of the Pulse tab — a per-character "Что впереди" reward feed and an "Эта неделя" 3-metric summary — via one new edge function. Closes the rest of v2 § 3 after sub-spec E delivered the Lena's take bubble.

**Architecture:** New `pulse` edge function, thin HTTP wrapper around a new `_shared/pulse.ts` helper. Helper does: user context lookup → feed query (rewards_catalog LEFT JOIN character_rewards_flavor with tier-rank filter) → 3 parallel week-summary COUNTs → response. No new tables, no migration, no LLM. Reuses existing tables shipped by sub-specs A and D plus memory v1.

**Tech Stack:** TypeScript / Deno (edge functions), Postgres / Supabase (DB).

**Spec:** `docs/superpowers/specs/2026-05-03-pulse-feed-design.md` (sub-spec F).

---

## Task 1: Add `PULSE` config to `_shared/config.ts`

**Files:**
- Modify: `supabase/functions/_shared/config.ts`

Centralize the constants for the pulse endpoint. Mirrors the `DAILY_TAKE` block pattern from sub-spec E.

- [ ] **Step 1: Append the `PULSE` block**

Open `supabase/functions/_shared/config.ts`. Find the `DAILY_TAKE` block added by sub-spec E. Append immediately after it:

```ts
// ─── Pulse ("Что впереди" + "Эта неделя", sub-spec F) ────────────────────
export const PULSE = {
  // Max number of feed items returned per call.
  FEED_LIMIT: 10,

  // Rolling window for "Эта неделя" metrics, in days.
  WEEK_DAYS: 7,
} as const;
```

- [ ] **Step 2: Verify TS compiles**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/config.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/config.ts
git commit -m "$(cat <<'EOF'
config.ts: PULSE constants for sub-spec F

FEED_LIMIT (10), WEEK_DAYS (7).

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

Plus the standard `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` footer.

---

## Task 2: `_shared/pulse.ts` — types + user context lookup

**Files:**
- Create: `supabase/functions/_shared/pulse.ts`

Ship the file scaffold + the user-context read path. Subsequent tasks append the feed query, week summary, and orchestrator.

- [ ] **Step 1: Create the file**

Write `supabase/functions/_shared/pulse.ts`:

```ts
// supabase/functions/_shared/pulse.ts
//
// Pulse "Что впереди" + "Эта неделя" helper — sub-spec F.
//
// Public surface (used by the pulse edge function):
//   - getPulseData(supabase, args) → response shape per spec § 5
//
// Internals exported for testing / future reuse:
//   - lookupUserContext            (this task)
//   - fetchFeed                    (Task 3)
//   - fetchWeekSummary             (Task 4)
//
// Spec: docs/superpowers/specs/2026-05-03-pulse-feed-design.md

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ─── Types ──────────────────────────────────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

export interface UserContext {
  level: number;
  tier: SubscriptionTier;
}

export type FeedState = "just_unlocked" | "next";

export type RewardCategory = "photo" | "voice" | "style";

export type RewardType =
  | "mode_unlock"
  | "photo_pack"
  | "milestone_credits"
  | "feature_unlock";

export interface FeedItem {
  reward_id: string;
  level: number;
  category: RewardCategory;
  type: RewardType;
  state: FeedState;
  title: string;
  description: string;
  tier_required: SubscriptionTier;
}

export interface WeekSummary {
  memories_added: number;
  photos_generated: number;
  levels_gained: number;
}

export interface PulseResponse {
  current_level: number;
  current_tier: SubscriptionTier;
  feed: FeedItem[];
  week: WeekSummary;
}

// ─── User context (level + tier) ────────────────────────────────────────

/**
 * Resolve the user's level for this character (0 if no relationship row)
 * and the user's subscription tier (defaults to 'free' if profile missing).
 */
export async function lookupUserContext(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
): Promise<UserContext> {
  // Level — 0 if no row.
  const { data: rel, error: relErr } = await supabase
    .from("relationship_levels")
    .select("level")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();
  if (relErr) {
    console.error("[pulse] relationship_levels lookup failed", relErr);
  }
  const level = (rel?.level as number | undefined) ?? 0;

  // Tier — 'free' if profile missing.
  const { data: prof, error: profErr } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", userId)
    .maybeSingle();
  if (profErr) {
    console.error("[pulse] profile lookup failed", profErr);
  }
  const rawTier = (prof?.subscription_tier as string | undefined) ?? "free";
  const tier: SubscriptionTier =
    rawTier === "plus" || rawTier === "pro" ? rawTier : "free";

  return { level, tier };
}
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/pulse.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/pulse.ts
git commit -m "$(cat <<'EOF'
_shared/pulse.ts: types + user context lookup

PulseResponse, FeedItem, WeekSummary, UserContext types.
lookupUserContext reads relationship_levels (level=0 if no row) and
profiles (tier='free' if no row). Defensive fallbacks per spec § 6.

Subsequent tasks append fetchFeed, fetchWeekSummary, and the
getPulseData orchestrator.

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

---

## Task 3: `_shared/pulse.ts` — `fetchFeed` query + flavor merge + state assignment

**Files:**
- Modify: `supabase/functions/_shared/pulse.ts` — append the feed function

This task ships the biggest chunk: one query + post-fetch state assignment + per-type description normalization.

- [ ] **Step 1: Verify the rewards_catalog and character_rewards_flavor schema**

```bash
grep -n "rewards_catalog\|character_rewards_flavor" supabase/migrations/00138_reward_catalog_schema.sql | head
```

Note the actual column names: `rewards_catalog` has `id, level, tier_required, category, type, payload, flavor_key, display_order`. `character_rewards_flavor` has `(character_id, flavor_key, flavor jsonb)`. If anything's different, adjust the SELECT below.

- [ ] **Step 2: Append imports + helper for description normalization**

Add these to the existing import line at the top of `_shared/pulse.ts`:

```ts
import { PULSE } from "./config.ts";
```

Append after `lookupUserContext`:

```ts
// ─── Feed query ────────────────────────────────────────────────────────

interface CatalogJoinRow {
  reward_id: string;
  level: number;
  category: RewardCategory;
  type: RewardType;
  tier_required: SubscriptionTier;
  display_order: number;
  flavor: Record<string, unknown>;
}

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

/** Pull the per-type description string out of the flavor jsonb. */
function flavorDescription(
  type: RewardType,
  flavor: Record<string, unknown>,
): string {
  switch (type) {
    case "mode_unlock":
    case "milestone_credits":
    case "feature_unlock":
      return typeof flavor.character_voice_intro === "string"
        ? flavor.character_voice_intro
        : "";
    case "photo_pack":
      return typeof flavor.character_desc === "string"
        ? flavor.character_desc
        : "";
  }
}

/** Pull the title from the flavor jsonb; fall back to flavor_key prettified. */
function flavorTitle(
  flavorKey: string,
  flavor: Record<string, unknown>,
): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title;
  }
  // Fallback for missing flavor rows (UGC chars or fresh seeds).
  return flavorKey;
}
```

- [ ] **Step 3: Append `fetchFeed`**

Append after the helpers above:

```ts
/**
 * Build the "Что впереди" feed for one (user, character) pair.
 *
 * One SQL query joins rewards_catalog with character_rewards_flavor for
 * per-character title/desc overrides. Rows are filtered by:
 *   - level == user_level (state="just_unlocked"), OR
 *   - level > user_level (state="next")
 * Both branches require tier_rank(rc.tier_required) <= user_tier_rank.
 *
 * Returns at most PULSE.FEED_LIMIT items, ordered by level ASC then
 * display_order ASC. State is assigned in TS post-fetch.
 */
export async function fetchFeed(
  supabase: SupabaseClient,
  characterId: string,
  ctx: UserContext,
): Promise<FeedItem[]> {
  const userTierRank = TIER_RANK[ctx.tier];

  // We use raw SQL via .rpc() pattern — no, supabase-js doesn't allow that
  // for arbitrary queries. Instead, build the LEFT JOIN via two .from()
  // calls with a CTE workaround? Actually supabase-js's PostgREST cannot
  // express the LEFT JOIN we need. We split into two queries:
  //
  //   1. Fetch matching rewards_catalog rows.
  //   2. Fetch character_rewards_flavor for those flavor_keys + char_id.
  //   3. Merge in TS.
  //
  // This is two indexed queries (~10ms total), still well under the
  // 200ms p95 target. Postgres RPC would be marginally faster but adds
  // a migration we don't need.

  // Step 1: candidate catalog rows. Use OR pattern for the two branches.
  // Filter ranges are (level == user_level) OR (level > user_level), both
  // requiring tier covered. Equivalent to (level >= user_level).
  const { data: catalogRows, error: catErr } = await supabase
    .from("rewards_catalog")
    .select("id, level, tier_required, category, type, flavor_key, display_order")
    .gte("level", ctx.level)
    .order("level", { ascending: true })
    .order("display_order", { ascending: true });

  if (catErr) {
    console.error("[pulse] rewards_catalog fetch failed", catErr);
    return [];
  }
  if (!catalogRows || catalogRows.length === 0) return [];

  // Filter to tier-eligible rows in TS. (Doing this client-side rather
  // than pushing a CASE comparison through PostgREST keeps the query
  // simple and the rule visible.)
  const eligible = catalogRows.filter((r) => {
    const reqRank = TIER_RANK[r.tier_required as SubscriptionTier] ?? 99;
    return reqRank <= userTierRank;
  });

  // Cap at FEED_LIMIT before fetching flavor (saves a few flavor lookups).
  const capped = eligible.slice(0, PULSE.FEED_LIMIT);
  if (capped.length === 0) return [];

  // Step 2: flavor for these flavor_keys for this character.
  const flavorKeys = capped.map((r) => r.flavor_key as string);
  const { data: flavorRows, error: flavErr } = await supabase
    .from("character_rewards_flavor")
    .select("flavor_key, flavor")
    .eq("character_id", characterId)
    .in("flavor_key", flavorKeys);

  if (flavErr) {
    console.error("[pulse] character_rewards_flavor fetch failed", flavErr);
    // Don't bail — degrade to flavor_key fallback titles.
  }

  const flavorByKey = new Map<string, Record<string, unknown>>();
  for (const r of flavorRows ?? []) {
    flavorByKey.set(
      r.flavor_key as string,
      (r.flavor as Record<string, unknown>) ?? {},
    );
  }

  // Step 3: assemble FeedItems.
  return capped.map((r) => {
    const flavor = flavorByKey.get(r.flavor_key as string) ?? {};
    const flavorKey = r.flavor_key as string;
    const type = r.type as RewardType;
    const state: FeedState =
      r.level === ctx.level ? "just_unlocked" : "next";
    return {
      reward_id: r.id as string,
      level: r.level as number,
      category: r.category as RewardCategory,
      type,
      state,
      title: flavorTitle(flavorKey, flavor),
      description: flavorDescription(type, flavor),
      tier_required: r.tier_required as SubscriptionTier,
    };
  });
}
```

- [ ] **Step 4: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/pulse.ts`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/pulse.ts
git commit -m "$(cat <<'EOF'
_shared/pulse.ts: fetchFeed query + flavor merge + state assignment

Two-query approach: rewards_catalog by level >= user_level, then
character_rewards_flavor by flavor_key for the capped set. TS-side
tier filter (rank from TIER_RANK map) and state assignment
(just_unlocked vs next). Per-type description normalization:
mode_unlock/milestone/feature → character_voice_intro,
photo_pack → character_desc. Title falls back to flavor_key when
flavor row missing (UGC chars).

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

---

## Task 4: `_shared/pulse.ts` — `fetchWeekSummary`

**Files:**
- Modify: `supabase/functions/_shared/pulse.ts` — append the week summary

Three parallel COUNTs. Each is an indexed scan. Total time: time of slowest, not sum.

- [ ] **Step 1: Append `fetchWeekSummary`**

Append to `_shared/pulse.ts`:

```ts
// ─── Week summary ──────────────────────────────────────────────────────

/**
 * Three rolling-7-day counts for one (user, character) pair, run in parallel.
 * Each query is a single indexed scan; total wall time ≈ slowest of the three.
 */
export async function fetchWeekSummary(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
): Promise<WeekSummary> {
  const since = new Date(
    Date.now() - PULSE.WEEK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [memoriesResult, photosResult, levelsResult] = await Promise.all([
    supabase
      .from("character_memories")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .is("archived_at", null)
      .gte("created_at", since),
    supabase
      .from("photo_generation_log")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .gte("generated_at", since),
    supabase
      .from("user_level_up_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .gte("created_at", since),
  ]);

  if (memoriesResult.error) {
    console.error("[pulse] memories count failed", memoriesResult.error);
  }
  if (photosResult.error) {
    console.error("[pulse] photos count failed", photosResult.error);
  }
  if (levelsResult.error) {
    console.error("[pulse] levels count failed", levelsResult.error);
  }

  return {
    memories_added: memoriesResult.count ?? 0,
    photos_generated: photosResult.count ?? 0,
    levels_gained: levelsResult.count ?? 0,
  };
}
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/pulse.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/pulse.ts
git commit -m "$(cat <<'EOF'
_shared/pulse.ts: fetchWeekSummary

Three parallel COUNTs over rolling 7-day window:
- character_memories.created_at (archived_at IS NULL)
- photo_generation_log.generated_at
- user_level_up_events.created_at

Promise.all for total time = slowest scan, not sum. Errors logged
per-query; counts default to 0 on error so the response still
ships meaningful data.

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

---

## Task 5: `_shared/pulse.ts` — `getPulseData` orchestrator

**Files:**
- Modify: `supabase/functions/_shared/pulse.ts` — append the orchestrator

Single entry point used by the edge function.

- [ ] **Step 1: Append the orchestrator**

Append to `_shared/pulse.ts`:

```ts
// ─── Orchestrator ──────────────────────────────────────────────────────

interface OrchestratorArgs {
  userId: string;
  characterId: string;
}

/**
 * The single public entry point. Returns the spec § 5 response shape.
 * Resolves user context, then runs feed and week-summary in parallel.
 */
export async function getPulseData(
  supabase: SupabaseClient,
  args: OrchestratorArgs,
): Promise<PulseResponse> {
  const { userId, characterId } = args;

  // Step 1: user context (sequential — feed/week need level+tier).
  const ctx = await lookupUserContext(supabase, userId, characterId);

  // Step 2: feed + week run in parallel.
  const [feed, week] = await Promise.all([
    fetchFeed(supabase, characterId, ctx),
    fetchWeekSummary(supabase, userId, characterId),
  ]);

  return {
    current_level: ctx.level,
    current_tier: ctx.tier,
    feed,
    week,
  };
}
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/pulse.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/pulse.ts
git commit -m "$(cat <<'EOF'
_shared/pulse.ts: getPulseData orchestrator

Single public entry: lookupUserContext (sequential, feed/week need
level+tier) → fetchFeed + fetchWeekSummary (parallel). Returns the
spec § 5 response shape.

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

---

## Task 6: `pulse/index.ts` edge function

**Files:**
- Create: `supabase/functions/pulse/index.ts`

Thin HTTP wrapper. Mirrors the auth pattern from `daily-take/index.ts` (sub-spec E).

- [ ] **Step 1: Read the daily-take auth pattern**

```bash
sed -n '1,40p' supabase/functions/daily-take/index.ts
```

Note the env var pattern, CORS headers, jsonResponse helper, and the user-client + service-role split. Mirror these exactly — don't re-invent.

- [ ] **Step 2: Write the edge function**

Create `supabase/functions/pulse/index.ts`:

```ts
// supabase/functions/pulse/index.ts
//
// Pulse "Что впереди" + "Эта неделя" endpoint. POST { character_id }.
// Returns { current_level, current_tier, feed, week } per spec § 5.
// Sub-spec F.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getPulseData } from "../_shared/pulse.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  // ─── Auth ──────────────────────────────────────────────────────────────
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return jsonResponse({ error: "missing_auth" }, 401);

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) {
    return jsonResponse({ error: "invalid_auth" }, 401);
  }
  const userId = userData.user.id;

  // ─── Body ──────────────────────────────────────────────────────────────
  let body: { character_id?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const characterId = body.character_id;
  if (typeof characterId !== "string" || characterId.length === 0) {
    return jsonResponse({ error: "missing_character_id" }, 400);
  }

  // ─── Orchestrator ──────────────────────────────────────────────────────
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const response = await getPulseData(service, { userId, characterId });
    return jsonResponse(response as unknown as Record<string, unknown>);
  } catch (err) {
    console.error("[pulse] orchestrator threw", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
});
```

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/pulse/index.ts`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/pulse/index.ts
git commit -m "$(cat <<'EOF'
edge function pulse: HTTP wrapper

POST /functions/v1/pulse { character_id } with user JWT.
Auth via anon-key client (auth.getUser); DB reads via service-role
client. Calls getPulseData orchestrator. Returns spec § 5 response
with Cache-Control: no-store (state varies per user/level/tier).

verify_jwt enabled (user-scoped). NOT --no-verify-jwt at deploy.

Sub-spec F — docs/superpowers/specs/2026-05-03-pulse-feed-design.md
EOF
)"
```

---

## Task 7: Coordinator-only — deploy + smoke

**Files:** none modified (orchestration only).

This task is **not subagent-implementable** — it requires:
- `supabase` CLI authenticated to the project
- A test user account with at least one (user, character) pair where the user has been active

No migration to apply (sub-spec F adds no schema). Just deploy the edge function and run smoke checks.

- [ ] **Step 1: Deploy the edge function**

```bash
supabase functions deploy pulse
```

**Note: this function uses `verify_jwt = true` (default). Do NOT pass `--no-verify-jwt` — the endpoint is user-scoped and runs `auth.getUser()` itself.**

- [ ] **Step 2: Smoke check 1 — auth gate (no JWT)**

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena"}'
```

Expected: 401 from the Supabase gateway (`UNAUTHORIZED_NO_AUTH_HEADER` or similar).

- [ ] **Step 3: Smoke check 2 — auth gate (anon JWT, no user)**

```bash
ANON=$(grep '^SUPABASE_ANON_KEY=' .env | cut -d= -f2-)
curl -sX POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Authorization: Bearer $ANON" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena"}'
```

Expected: `{"error":"invalid_auth"}` (401). Confirms our function-level auth check rejects anon-key tokens with no user.

- [ ] **Step 4: Smoke check 3 — body validation**

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Authorization: Bearer $REAL_USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{}'
```

Expected: `{"error":"missing_character_id"}` (400).

- [ ] **Step 5: Smoke check 4 — happy path with real user**

Pick a user with a relationship for `lena`. Get their JWT (Flutter dev build → `supabase.auth.session().access_token`).

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Authorization: Bearer $REAL_USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena"}'
```

Expected JSON shape:
```json
{
  "current_level": <integer>,
  "current_tier": "free" | "plus" | "pro",
  "feed": [
    { "reward_id": "...", "level": ..., "category": "photo|voice|style",
      "type": "...", "state": "just_unlocked|next",
      "title": "...", "description": "...", "tier_required": "..." },
    ...
  ],
  "week": {
    "memories_added": <integer>,
    "photos_generated": <integer>,
    "levels_gained": <integer>
  }
}
```

Verify:
- `feed.length` ≤ 10
- All `feed[i].state` is `just_unlocked` or `next` (no `locked`)
- All `feed[i].tier_required` ranks ≤ user's tier
- `feed` is sorted by `level` ascending
- `week.*` are non-negative integers

- [ ] **Step 6: Smoke check 5 — fresh user (no relationship row)**

Pick a user_id × character_id with no row in `relationship_levels`. Either find an existing such pair via SQL or generate a fresh test user.

Expected response: `current_level = 0`, feed contains Lv 1 items as `state = "next"`, week is all zeros.

- [ ] **Step 7: Smoke check 6 — Lv 50 cap**

If a test user is at Lv 50 (hard to find naturally; can simulate by manually updating `relationship_levels.level` to 50 for one test user×character):

```sql
UPDATE public.relationship_levels SET level = 50
WHERE user_id = '<test_user>' AND character_id = 'lena';
```

Call the endpoint. Expected: feed contains only Lv 50 items as `just_unlocked` (e.g. `milestone_lv50`); no `next` items; `feed.length` < 10.

Restore after test:
```sql
UPDATE public.relationship_levels SET level = <original>
WHERE user_id = '<test_user>' AND character_id = 'lena';
```

- [ ] **Step 8: Smoke check 7 — RLS via REST (server-side gate)**

The endpoint uses service-role for DB reads, so RLS doesn't gate this path. But verify that the AUTH gate is what protects user A from seeing user B's data:

Call the endpoint with user A's JWT but `character_id` for a character user A has never interacted with:

Expected: `current_level: 0`, `week: {0,0,0}`, feed populated with Lv 1+ rewards (visible because the catalog itself is public). No leakage of user B's data.

- [ ] **Step 9: Smoke check 8 — UGC character**

Pick a UGC character (one without `character_rewards_flavor` rows for it). User must have a relationship with it. Call the endpoint.

Expected: `feed[i].title` falls back to flavor_key (e.g. `"pack_base"`) and `description` is `""`. No 500.

- [ ] **Step 10: Smoke check 9 — latency**

Time several calls during real traffic:

```bash
time curl -sX POST ... > /dev/null
```

Expected: p95 < 200ms. If consistently slower, investigate (likely missing index or unexpectedly large character_memories scan).

- [ ] **Step 11: Smoke check 10 — tier filter**

Find a free-tier test user. Call endpoint for `lena`. Expected: feed contains NO items with `tier_required: "plus"` or `tier_required: "pro"` (Plus modes like `mode_rockstar`/`mode_royalty`/`mode_astrology` should be absent).

Then escalate that test user to `tier = 'pro'`:
```sql
UPDATE public.profiles SET subscription_tier = 'pro' WHERE id = '<test_user>';
```

Call again. Expected: feed now includes Plus and Pro modes at appropriate levels. Restore tier after test.

- [ ] **Step 12: Tail edge function logs**

```bash
supabase functions logs pulse --tail
```

Watch for ~5 minutes during real traffic. Expected: clean lines per request, no `[pulse] ... failed` errors except at expected gates.

- [ ] **Step 13: Status report**

After smoke completes, note:
- p50 / p95 latency observed
- Cache-Control: no-store header confirmed in response (`curl -i ...`)
- Any user × character pairs where the orchestrator returned all-zeros week despite known activity (debug)
- Any flavor_key fallback hits (UGC chars) — log volume vs total calls

---

## Self-Review

Fresh-eyes pass against `docs/superpowers/specs/2026-05-03-pulse-feed-design.md`:

**Spec coverage:**
- § 3.1 lazy generation per Pulse open: Tasks 5–6 (orchestrator + edge fn). ✅
- § 3.2 engine sharing: auth pattern from sub-spec E in Task 6; no LLM call. ✅
- § 4.1 user context: Task 2's `lookupUserContext`. ✅
- § 4.2 feed query: Task 3's `fetchFeed`. ✅ (Implementation uses TS-side tier filter rather than SQL CASE; explained inline why.)
- § 4.3 week summary: Task 4's `fetchWeekSummary`. ✅
- § 5 API: Task 6's edge function returns the four documented response shapes (happy / fresh user / 400 / 401). ✅
- § 5.1 `current_tier ∈ free|plus|pro`: Task 2's defensive coercion. ✅
- § 5.2 description by type: Task 3's `flavorDescription`. ✅
- § 6 edge cases: fresh user (level=0), missing profile (tier='free'), Lv 50 cap, pro at Lv 5, missing flavor row, concurrent reads, tier change, week spans midnight, 0 memories. All covered by Tasks 2/3/4 logic and Task 7 smoke checks. ✅
- § 7 out-of-scope: no pagination, no locked items, no music, no caching, no cross-character — none implemented. ✅
- § 8 smoke checks 1-10: covered by Task 7 steps 2-11. ✅
- § 9 mapping: matches Tasks 1-6. ✅

**Placeholder scan:** No "TBD", "TODO", "implement later". Every code step has a complete code block. Smoke checks have exact curl commands.

**Type consistency:** `SubscriptionTier`, `RewardCategory`, `RewardType`, `FeedState`, `FeedItem`, `WeekSummary`, `PulseResponse`, `UserContext` defined in Task 2 and used identically in Tasks 3, 4, 5. `TIER_RANK` and helpers defined and used in Task 3 only. Function names: `lookupUserContext`, `fetchFeed`, `fetchWeekSummary`, `getPulseData` — referenced consistently across Tasks 2, 3, 4, 5, 6.

**Type-naming gotcha caught:** `current_tier` returns `'free' | 'plus' | 'pro'` only; never `'unlimited'` (that was renamed by sub-spec D's migration 00151).
