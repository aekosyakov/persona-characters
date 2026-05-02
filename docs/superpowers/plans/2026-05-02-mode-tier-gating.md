# Sub-spec C: Mode/Tier Gating Cleanup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drop legacy `feature_unlock_levels` table and adjacent dead code, soft-deactivate dead picker styles in `communication_styles`, add `mode_anime` and `mode_gen_z` to `rewards_catalog`, replacing legacy unlock plumbing with the catalog → `user_level_up_events` stream that Sub-spec A established.

**Architecture:** Three migrations + three edge-function file edits + seed.sql whitelist patch. No new RPCs. Server-side enforcement of style locks is an explicit non-goal — client is authoritative. Functions ship before destructive migrations so no running edge function ever sees the dropped table.

**Tech Stack:** Supabase Postgres (migrations via MCP `apply_migration`), Deno/TypeScript edge functions, `_shared` modules pattern.

**Spec:** `docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md`

---

## File Map

**New files:**
- `supabase/migrations/00144_drop_feature_unlock_levels.sql` — drop table
- `supabase/migrations/00145_deactivate_dead_styles.sql` — whitelist-based UPDATE
- `supabase/migrations/00146_add_anime_genz_to_catalog.sql` — two INSERTs

**Modified files:**
- `supabase/functions/_shared/chat_core.ts` — strip `featureLevels` plumbing (lines 325, 439-442, 1102, 1176, 1184-1185, 1492)
- `supabase/functions/_shared/xp_engine.ts` — strip `featureLevels` from `XpContext` and the `unlockedFeatures` computation
- `supabase/functions/generate-diary-entry/index.ts` — add `DIARY_FEATURE_ACTIVE = false` early-return; strip `diaryUnlockLevel` lookup and downstream gates
- `supabase/seed.sql` — extend catalog whitelist with `mode_anime` and `mode_gen_z` (line ~40419)

**Active style whitelist (used in Task 5 migration):**

```
natural, sarcastic, flirty, chill,                        -- tones (4)
samurai, vampire, noir, royalty, astrology,
gen_z, anime, poetic, rockstar, nerd,                     -- roleplay (10)
intellectual, mysterious                                   -- personality_type rows (2)
```

= 16 active slugs. Everything else gets `is_active = false`.

---

## Task 1: Strip `featureLevels` from `xp_engine.ts`

**Files:**
- Modify: `supabase/functions/_shared/xp_engine.ts:61, 122, 447-451`

The legacy unlock computation produced an `unlockedFeatures` array consumed by `chat-stream/index.ts:196`. After this change the array is always empty; the catalog branch (`xp_engine.ts:218-243`) populates `user_level_up_events` instead, which is the new SSE source. The `unlockedFeatures: string[]` field on `XpResult` is kept (still shipped over SSE) so the client SSE schema doesn't break — its value just stops being meaningful.

- [ ] **Step 1: Read the existing file to confirm exact lines**

```bash
grep -n "featureLevels" supabase/functions/_shared/xp_engine.ts
```

Expected output: lines 61 (interface), 122 (destructure), 449 (filter), and possibly more.

- [ ] **Step 2: Remove the field from `XpContext` interface (line 61)**

Edit `supabase/functions/_shared/xp_engine.ts`. Remove this line:

```ts
  featureLevels: Array<{ feature: string; unlock_level: number }>;
```

- [ ] **Step 3: Remove the destructure (line 122)**

Edit `supabase/functions/_shared/xp_engine.ts`. In the `processXpUpdate` body destructure block (lines ~115-123), remove:

```ts
    featureLevels,
```

- [ ] **Step 4: Replace the unlock detection block (lines 447-451)**

Replace the legacy block:

```ts
  // ─── 10. Detect feature unlocks ───────────────────────────────────────────
  const unlockedFeatures =
    featureLevels
      ?.filter((f) => newLevel >= f.unlock_level && prevLevel < f.unlock_level)
      .map((f) => f.feature) ?? [];
```

With:

```ts
  // ─── 10. Legacy feature-unlock SSE field ──────────────────────────────────
  // The catalog → user_level_up_events stream (see step 9 above) is the new
  // source for client-side unlock celebrations. The legacy SSE field
  // `unlocked_features` is kept on XpResult for client-schema compatibility
  // but is always empty after sub-spec C dropped feature_unlock_levels.
  const unlockedFeatures: string[] = [];
```

- [ ] **Step 5: Run the Deno test suite**

Run: `deno test --allow-all supabase/functions/_shared/`
Expected: all tests pass (no test references `featureLevels`).

- [ ] **Step 6: Run `deno check` on the file**

Run: `deno check supabase/functions/_shared/xp_engine.ts`
Expected: no type errors.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/_shared/xp_engine.ts
git commit -m "$(cat <<'EOF'
xp_engine: drop legacy featureLevels path

Remove the featureLevels field from XpContext and the unlockedFeatures
computation (lines 447-451). The catalog branch (218-243) populates
user_level_up_events as the new client-facing unlock stream. Keep
unlockedFeatures: [] on XpResult so the SSE schema in chat-stream
doesn't break.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 2: Strip `featureLevels` from `chat_core.ts`

**Files:**
- Modify: `supabase/functions/_shared/chat_core.ts:325, 439-442, 1102, 1176, 1184-1185, 1492`

This is the larger of the two cleanups. Five touchpoints.

- [ ] **Step 1: Confirm exact line numbers**

```bash
grep -n "featureLevels\|feature_unlock_levels" supabase/functions/_shared/chat_core.ts
```

Expected lines: 325 (interface field), 440-442 (load), 1102 (prepared payload), 1176 (handler destructure), 1184-1185 (`_levelFor` helper), 1492 (xp call).

- [ ] **Step 2: Remove the `PreparedChat` field (line 325)**

Edit `supabase/functions/_shared/chat_core.ts`. Remove the line:

```ts
  featureLevels: Array<{ feature: string; unlock_level: number }>;
```

- [ ] **Step 3: Remove the DB load (lines 439-442)**

Replace the block:

```ts
  // --- Load feature unlock levels ---
  const { data: featureLevels } = await supabase
    .from("feature_unlock_levels")
    .select("feature, unlock_level");
```

With nothing (delete those four lines, including the leading comment).

- [ ] **Step 4: Remove the field from the prepared payload (line 1102)**

Remove the line:

```ts
    featureLevels: featureLevels ?? [],
```

- [ ] **Step 5: Remove the destructure entry (line 1176)**

In the destructure block at the top of the post-process handler (around lines 1165-1182), remove:

```ts
    featureLevels,
```

- [ ] **Step 6: Remove the dead `_levelFor` helper (lines 1184-1185)**

Remove:

```ts
  const _levelFor = (f: string) =>
    featureLevels?.find((r) => r.feature === f)?.unlock_level ?? 999;
```

- [ ] **Step 7: Remove the field from the xp_engine call (line 1492)**

In the `processXpUpdate` call site, remove:

```ts
    featureLevels,
```

- [ ] **Step 8: Run the Deno test suite**

Run: `deno test --allow-all supabase/functions/_shared/`
Expected: all tests pass.

- [ ] **Step 9: Run `deno check`**

Run: `deno check supabase/functions/_shared/chat_core.ts`
Expected: no type errors. If a test fixture in another file constructed `PreparedChat` with `featureLevels:`, the type check will surface it; remove that field from the fixture as well.

- [ ] **Step 10: Commit**

```bash
git add supabase/functions/_shared/chat_core.ts
git commit -m "$(cat <<'EOF'
chat_core: drop featureLevels plumbing

Remove the feature_unlock_levels DB load, the PreparedChat.featureLevels
field, the dead _levelFor helper, and the propagation through the
prepared payload and processXpUpdate call. xp_engine no longer
consumes the field after Task 1.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 3: Disable `generate-diary-entry` + strip `diaryUnlockLevel`

**Files:**
- Modify: `supabase/functions/generate-diary-entry/index.ts:61-65, 69, 124-128, 162, 197`

Diary feature is paused per spec § 3.3. We add an early-return guard so even an accidental caller gets a clear 410 response, then strip every reference to `diaryUnlockLevel` and the `feature_unlock_levels` lookup. The Claude prompt and DB insert stay intact for future re-enablement.

- [ ] **Step 1: Confirm the function's current structure**

```bash
grep -n "diaryUnlockLevel\|feature_unlock_levels\|serve(\|export\|async function handle" supabase/functions/generate-diary-entry/index.ts | head -30
```

- [ ] **Step 2: Add the feature flag near the top of the file**

Open `supabase/functions/generate-diary-entry/index.ts`. Just below the imports (before the `serve(` call, near line ~30), add:

```ts
// Diary feature is paused per spec docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
// § 3.3 — generation logic below is preserved for future re-enablement.
// Flip this constant to true to bring the function back online.
const DIARY_FEATURE_ACTIVE = false;
```

- [ ] **Step 3: Add the early-return guard inside `serve(...)`**

Find the existing `serve(async (req: Request) => {` handler. After the OPTIONS/CORS preflight check (typically around line 50-55) and before the auth and DB code, add:

```ts
    if (!DIARY_FEATURE_ACTIVE) {
      return new Response(
        JSON.stringify({ error: "Diary feature is currently disabled" }),
        { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
```

- [ ] **Step 4: Remove the `feature_unlock_levels` lookup (lines 61-65)**

Delete:

```ts
    // Load diary unlock level from feature_unlock_levels table
    const { data: featureLevels } = await supabase
      .from("feature_unlock_levels")
      .select("feature, unlock_level");
    const diaryUnlockLevel = featureLevels?.find((r: { feature: string; unlock_level: number }) => r.feature === "diary")?.unlock_level ?? 25;
```

- [ ] **Step 5: Update the batch-mode dispatch (line ~69)**

Find:

```ts
      return await handleBatchMode(supabase, diaryUnlockLevel);
```

Replace with:

```ts
      return await handleBatchMode(supabase);
```

- [ ] **Step 6: Remove the single-mode 403 gate (lines 124-128)**

Delete:

```ts
    if ((relLevel?.level ?? 1) < diaryUnlockLevel) {
      return new Response(
        JSON.stringify({ error: "Diary unlocks at level " + diaryUnlockLevel }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
```

The block at lines 117-122 that loads `relLevel` should also be removed if its only consumer was this gate. Re-grep for `relLevel` afterward to confirm:

```bash
grep -n "relLevel" supabase/functions/generate-diary-entry/index.ts
```

If `relLevel` has no other use, delete its declaration and the lookup as well.

- [ ] **Step 7: Update `handleBatchMode` signature (line ~162)**

Find:

```ts
async function handleBatchMode(supabase: ReturnType<typeof createClient>, diaryUnlockLevel: number) {
```

Replace with:

```ts
async function handleBatchMode(supabase: ReturnType<typeof createClient>) {
```

- [ ] **Step 8: Remove the level filter inside `handleBatchMode` (line ~197)**

Find:

```ts
    .in("user_id", premiumUserIds)
    .gte("level", diaryUnlockLevel)
    .or(`last_diary_at.is.null,last_diary_at.lt.${threeDaysAgo}`);
```

Replace with:

```ts
    .in("user_id", premiumUserIds)
    .or(`last_diary_at.is.null,last_diary_at.lt.${threeDaysAgo}`);
```

(Removes the `.gte("level", diaryUnlockLevel)` line.)

- [ ] **Step 9: Update the inline batch-mode comment block (line ~166)**

Find:

```ts
  // Find eligible pairs:
  // - Premium users
  // - last_diary_at IS NULL OR last_diary_at < now() - 3 days
  // - Relationship level >= diaryUnlockLevel
  // - Conversation has >= 10 messages
```

Replace with:

```ts
  // Find eligible pairs:
  // - Premium users
  // - last_diary_at IS NULL OR last_diary_at < now() - 3 days
  // - Conversation has >= 10 messages
```

(Removes the level-gate bullet.)

- [ ] **Step 10: Verify no `diaryUnlockLevel` references remain**

```bash
grep -n "diaryUnlockLevel\|feature_unlock_levels" supabase/functions/generate-diary-entry/index.ts
```

Expected: empty output.

- [ ] **Step 11: Run `deno check`**

Run: `deno check supabase/functions/generate-diary-entry/index.ts`
Expected: no type errors.

- [ ] **Step 12: Commit**

```bash
git add supabase/functions/generate-diary-entry/index.ts
git commit -m "$(cat <<'EOF'
generate-diary-entry: pause feature, drop level gate

Add DIARY_FEATURE_ACTIVE = false flag with 410 early-return so any
accidental caller fails loud. Remove diaryUnlockLevel lookup, the
single-mode 403 gate, and the batch-mode level filter. Generation
logic (Claude prompt, diary_entries insert) is preserved intact for
future re-enablement as a special-message surface per Persona V2.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 4: Migration `00144_drop_feature_unlock_levels.sql`

**Files:**
- Create: `supabase/migrations/00144_drop_feature_unlock_levels.sql`

- [ ] **Step 1: Create the migration file**

Write to `supabase/migrations/00144_drop_feature_unlock_levels.sql`:

```sql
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
```

- [ ] **Step 2: Apply locally to verify syntax**

Run: `supabase db reset` (or whatever the local apply path is in this repo).
Expected: migration applies cleanly. The table is dropped.

If the local DB doesn't have the table (e.g. a fresh reset), `IF EXISTS` makes the statement idempotent.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/00144_drop_feature_unlock_levels.sql
git commit -m "$(cat <<'EOF'
migration 00144: drop feature_unlock_levels table

The table from migration 00045 has no live consumers after sub-spec C
tasks 1-3 strip the feature_unlock_levels lookups from chat_core.ts,
xp_engine.ts, and generate-diary-entry/index.ts.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 5: Migration `00145_deactivate_dead_styles.sql`

**Files:**
- Create: `supabase/migrations/00145_deactivate_dead_styles.sql`

Use a whitelist-based UPDATE so newly-seeded historical rows can't accidentally survive the deactivation. The whitelist mirrors the active picker styles plus the two personality-type rows that `chat_core.ts:567-595` loads by `personality_type` slug match.

- [ ] **Step 1: Create the migration file**

Write to `supabase/migrations/00145_deactivate_dead_styles.sql`:

```sql
-- 00145_deactivate_dead_styles.sql
--
-- Soft-deactivate every row in communication_styles that the shipping
-- client picker no longer renders. Whitelist = 14 active picker slugs
-- (4 tones + 10 roleplays per docs/superpowers/specs/2026-05-02-mode-
-- tier-gating-design.md § 2.2) plus 2 personality_type rows that
-- chat_core.ts loads by slug for personality reasoning patterns
-- (intellectual, mysterious — see § 2.3 caveat).
--
-- Soft (not hard) delete because:
--   1. examples JSON in those rows is expensive content (~50 entries
--      × language × gender) — cheap to keep, expensive to regenerate.
--   2. user_character_styles.tone_id / .roleplay_id are ON DELETE
--      SET NULL, but a soft deactivation degrades any straggling user
--      to no-style (matches the WHERE is_active = true filter at
--      chat_core.ts:612) without data loss.
--   3. Reversing requires one row update per slug.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.4

UPDATE public.communication_styles
SET is_active = false
WHERE slug NOT IN (
  -- Tone (4)
  'natural', 'sarcastic', 'flirty', 'chill',
  -- Roleplay (10)
  'samurai', 'vampire', 'noir', 'royalty', 'astrology',
  'gen_z', 'anime', 'poetic', 'rockstar', 'nerd',
  -- Personality_type rows (must remain active)
  'intellectual', 'mysterious'
);
```

- [ ] **Step 2: Apply locally and verify**

Apply the migration. Then run:

```sql
SELECT slug, is_active FROM communication_styles ORDER BY is_active DESC, slug;
```

Expected: 16 rows with `is_active = true` (the whitelist exactly), the rest `is_active = false`.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/00145_deactivate_dead_styles.sql
git commit -m "$(cat <<'EOF'
migration 00145: soft-deactivate dead picker styles

Whitelist-based UPDATE that flips is_active = false on every
communication_styles row not in the shipping client picker's active
set. Preserves intellectual/mysterious personality_type rows used by
chat_core.ts:567-595.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 6: Migration `00146_add_anime_genz_to_catalog.sql`

**Files:**
- Create: `supabase/migrations/00146_add_anime_genz_to_catalog.sql`

- [ ] **Step 1: Create the migration file**

Write to `supabase/migrations/00146_add_anime_genz_to_catalog.sql`:

```sql
-- 00146_add_anime_genz_to_catalog.sql
--
-- Adds the two roleplay modes that ship in the client picker but are
-- missing from rewards_catalog (so the picker has no unlock metadata
-- to render lock icons / level hints for them).
--
-- Levels per design: gen_z at Lv 8 (between poetic-6 and nerd-11),
-- anime at Lv 14 (between nerd-11 and vampire-18).
-- Both free-tier, idempotent via ON CONFLICT.
--
-- Spec: docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md § 3.2

INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order)
VALUES
  ('mode_gen_z', 8,  'free', 'voice', 'mode_unlock', '{"mode_id": "gen_z"}'::jsonb, 'mode_gen_z', 0),
  ('mode_anime', 14, 'free', 'voice', 'mode_unlock', '{"mode_id": "anime"}'::jsonb, 'mode_anime', 0)
ON CONFLICT (id) DO NOTHING;
```

- [ ] **Step 2: Apply locally and verify**

```sql
SELECT id, level, tier_required, payload->>'mode_id' AS mode_id
FROM rewards_catalog
WHERE type = 'mode_unlock'
ORDER BY level, id;
```

Expected: 10 rows total — the original 8 plus `mode_gen_z` (Lv 8) and `mode_anime` (Lv 14).

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/00146_add_anime_genz_to_catalog.sql
git commit -m "$(cat <<'EOF'
migration 00146: add mode_anime + mode_gen_z to rewards_catalog

The two roleplay modes ship in the client picker but were missing
from the catalog, so the picker has no unlock metadata to render
lock icons or level hints. gen_z @ Lv 8, anime @ Lv 14.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 7: Update `seed.sql` catalog whitelist

**Files:**
- Modify: `supabase/seed.sql:40391-40419`

The seed re-inserts the catalog (with `ON CONFLICT DO UPDATE`) and then runs a `DELETE WHERE id NOT IN (...)` whitelist to prune anything else. Re-running the seed today would delete the new `mode_gen_z` and `mode_anime` rows. Two edits keep the seed idempotent end-to-end.

- [ ] **Step 1: Confirm current seed state**

```bash
grep -n "mode_anime\|mode_gen_z\|DELETE FROM public.rewards_catalog" supabase/seed.sql
```

Expected: only the DELETE line at ~40419, no anime / gen_z entries.

- [ ] **Step 2: Add the two rows to the catalog INSERT block**

Find the line (around 40401):

```sql
  ('mode_astrology', 1, 'unlimited', 'voice', 'mode_unlock', '{"mode_id": "astrology"}'::jsonb, 'mode_astrology', 0),
```

Insert two new rows immediately above the `'pack_window_view'` line so all `mode_*` entries stay grouped:

```sql
  ('mode_astrology', 1, 'unlimited', 'voice', 'mode_unlock', '{"mode_id": "astrology"}'::jsonb, 'mode_astrology', 0),
  ('mode_gen_z', 8, 'free', 'voice', 'mode_unlock', '{"mode_id": "gen_z"}'::jsonb, 'mode_gen_z', 0),
  ('mode_anime', 14, 'free', 'voice', 'mode_unlock', '{"mode_id": "anime"}'::jsonb, 'mode_anime', 0),
  ('pack_window_view', 3, 'free', 'photo', 'photo_pack', '{"pack_id": "window_view"}'::jsonb, 'pack_window_view', 0),
```

- [ ] **Step 3: Update the DELETE whitelist (line ~40419)**

Find:

```sql
DELETE FROM public.rewards_catalog WHERE id NOT IN ('feature_photos_unlock', 'mode_poetic', 'mode_nerd', 'mode_vampire', 'mode_noir', 'mode_samurai', 'mode_rockstar', 'mode_royalty', 'mode_astrology', 'pack_window_view', 'pack_outdoor', 'pack_cafe', 'pack_night_out', 'pack_cozy_home', 'pack_travel', 'milestone_lv25', 'milestone_lv50');
```

Replace with:

```sql
DELETE FROM public.rewards_catalog WHERE id NOT IN ('feature_photos_unlock', 'mode_poetic', 'mode_nerd', 'mode_vampire', 'mode_noir', 'mode_samurai', 'mode_rockstar', 'mode_royalty', 'mode_astrology', 'mode_gen_z', 'mode_anime', 'pack_window_view', 'pack_outdoor', 'pack_cafe', 'pack_night_out', 'pack_cozy_home', 'pack_travel', 'milestone_lv25', 'milestone_lv50');
```

(Adds `'mode_gen_z'` and `'mode_anime'` between `'mode_astrology'` and `'pack_window_view'`.)

- [ ] **Step 4: Verify**

```bash
grep -c "mode_gen_z\|mode_anime" supabase/seed.sql
```

Expected: 4 — two from the INSERT block, two from the DELETE whitelist.

- [ ] **Step 5: Commit**

```bash
git add supabase/seed.sql
git commit -m "$(cat <<'EOF'
seed.sql: include mode_anime + mode_gen_z in catalog

Mirror migration 00146. Re-running --seed-only now keeps the new
rows instead of pruning them via the DELETE whitelist.

Sub-spec C — docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md
EOF
)"
```

---

## Task 8: Deploy + smoke verification (coordinator-only, no subagent)

**Files:** none (executes already-committed code)

This task runs commands against remote Supabase and is **not** suitable for a subagent — it requires an authenticated environment, direct user supervision, and live smoke checks. The coordinator runs it after Tasks 1-7 are reviewed and merged. The order below is critical: edge functions ship before destructive migrations.

- [ ] **Step 1: Deploy `chat-stream` to remote**

```bash
supabase functions deploy chat-stream --no-verify-jwt
```

Expected: `Function chat-stream deployed.`

- [ ] **Step 2: Run health check after chat-stream redeploy**

Per CLAUDE.md: always before deploying anything that touches `callLLMStructured`.

```bash
deno run --allow-env --allow-net scripts/health_check.ts --threshold 15
```

Expected: exit 0 with all three providers passing the 16 input shapes.

- [ ] **Step 3: Deploy `generate-diary-entry` to remote**

```bash
supabase functions deploy generate-diary-entry --no-verify-jwt
```

Expected: `Function generate-diary-entry deployed.`

- [ ] **Step 4: Apply migration 00144 via MCP**

Use the Supabase MCP `apply_migration` tool with the contents of `supabase/migrations/00144_drop_feature_unlock_levels.sql` (do NOT use `supabase db push` — there is pre-existing remote migration filename drift).

Verify after:

```sql
-- Run via MCP execute_sql:
SELECT to_regclass('public.feature_unlock_levels');
```

Expected: `null`.

- [ ] **Step 5: Apply migration 00145 via MCP**

Apply `supabase/migrations/00145_deactivate_dead_styles.sql`.

Verify:

```sql
SELECT slug FROM communication_styles WHERE is_active = true ORDER BY slug;
```

Expected: 16 rows — `anime, astrology, chill, flirty, gen_z, intellectual, mysterious, natural, nerd, noir, poetic, rockstar, royalty, samurai, sarcastic, vampire`.

- [ ] **Step 6: Apply migration 00146 via MCP**

Apply `supabase/migrations/00146_add_anime_genz_to_catalog.sql`.

Verify:

```sql
SELECT id, level FROM rewards_catalog
WHERE type = 'mode_unlock'
ORDER BY level, id;
```

Expected: 10 rows. `mode_rockstar` and `mode_royalty` and `mode_astrology` appear at level 1; `mode_poetic` 6; `mode_gen_z` 8; `mode_nerd` 11; `mode_anime` 14; `mode_vampire` 18; `mode_noir` 28; `mode_samurai` 38.

- [ ] **Step 7: Re-seed (if any rebuilt seed.sql whitelist mismatch is detected)**

If the catalog DELETE whitelist on remote pruned the new rows during a recent seed run, re-deploy:

```bash
./scripts/deploy_remote.sh --seed-only
```

Re-verify Step 6's query.

- [ ] **Step 8: Smoke — chat as a free Lv 1 user**

Send a chat message as a fresh free user. Expected: 200, normal response, no `feature_unlock_levels does not exist` errors in logs.

- [ ] **Step 9: Smoke — chat as a Lv 30 free user**

Same. Expected: works.

- [ ] **Step 10: Smoke — chat as a Plus user**

Same. Expected: works.

- [ ] **Step 11: Smoke — Vampire style still applies**

Pick a user whose `user_character_styles.roleplay_id` points to the Vampire style row. Send a chat message. Expected: response is in Vampire register (regression check on the style loading path that the cleanup didn't touch).

- [ ] **Step 12: Smoke — `generate-diary-entry` returns 410**

```bash
curl -X POST "$SUPABASE_URL/functions/v1/generate-diary-entry" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"sofia"}'
```

Expected: HTTP 410 with `{"error":"Diary feature is currently disabled"}`.

- [ ] **Step 13: Tail edge function logs for 5 minutes**

```bash
supabase functions logs chat-stream --tail
```

Watch for any `relation "feature_unlock_levels" does not exist` errors. Expected: none.

---

## Self-Review Checklist (run before merge)

1. **Spec coverage:**
   - § 3.1 (no server-side gating) — no enforcement code added ✅
   - § 3.2 (catalog additions) — Task 6 + Task 7 ✅
   - § 3.3 (drop feature_unlock_levels + cleanup) — Tasks 1, 2, 3, 4 ✅
   - § 3.4 (soft-deactivate dead styles) — Task 5 ✅
   - § 3.5 (client work) — out of scope, tracked in client handoff doc ✅
   - § 4 (deploy order) — Task 8 ✅
   - § 5 (tests + smoke) — Task 8 steps 8-13 ✅

2. **Type consistency:** `featureLevels` removed everywhere it was declared/destructured/passed; `XpResult.unlockedFeatures` kept (only the population logic changed); whitelist string list in Task 5 matches Task 8 step 5 verification query.

3. **No placeholders:** every step has either exact code or an exact command.
