# Photo Credits Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the monthly image cap (`monthly_image_usage` + `image_boosters`) with a single `photo_credits_ledger`. Charge-on-success spend, Rule Y monthly grants for Plus/Pro tiers, drip + milestone grants on level-ups, IAP packs route through the same ledger.

**Architecture:** One ledger table with signed deltas, balance = `SUM(delta)` per user. Single `grant_photo_credits` write RPC handles all grants and spends, idempotent for grant reasons via partial unique index. `xp_engine` grants drip and milestone credits on level cross. `photo_pipeline` gates pre-flight; `photo_gen_job` writes the spend on success. Legacy systems dropped after edge functions are redeployed and verified.

**Tech Stack:** Postgres (migrations + plpgsql RPCs + pg_cron), Deno/TypeScript (edge function shared modules), MCP `apply_migration` for remote deploy (CLI `db push` blocked by pre-existing migration drift).

**Spec:** `docs/superpowers/specs/2026-05-02-photo-credits-design.md`.

---

## File Structure

### New files
- `supabase/migrations/00140_photo_credits_ledger_schema.sql` — table + indexes + RLS + 3 RPCs + cron
- `supabase/migrations/00141_photo_credits_data_migration.sql` — convert `image_boosters` → ledger, bootstrap monthly grants
- `supabase/migrations/00142_drop_legacy_photo_systems.sql` — drop old tables + RPCs (run AFTER edge functions redeployed)
- `supabase/functions/_shared/credits_drip.ts` — pure helper `dripAmountForLevel(level): number`
- `supabase/functions/_shared/credits_drip.test.ts` — boundary tests
- `docs/photo-credits-v1-client-handoff.md` — Flutter client contract

### Modified files
- `supabase/functions/_shared/xp_engine.ts` — add per-level loop after `record_level_up_event` for drip + milestone grants
- `supabase/functions/_shared/photo_pipeline.ts` — remove `claimImageSlot` deps method (the `imageQuotaRemaining > 0` pre-flight is now sufficient)
- `supabase/functions/_shared/photo_pipeline.test.ts` — drop `claimImageSlot` from test mock, update assertions
- `supabase/functions/_shared/quota_service.ts` — `resolveImageQuota` reads balance from ledger instead of `monthly_image_usage` + boosters
- `supabase/functions/_shared/photo_gen_job.ts` — on success, fire `grant_photo_credits(-1)` ledger insert

---

## Task 1: Schema migration (00140)

**Files:**
- Create: `supabase/migrations/00140_photo_credits_ledger_schema.sql`

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/00140_photo_credits_ledger_schema.sql`:

```sql
-- 00140_photo_credits_ledger_schema.sql
--
-- Photo credits ledger (sub-spec B). Replaces monthly_image_usage and
-- image_boosters with a single signed-delta ledger.
-- Spec: docs/superpowers/specs/2026-05-02-photo-credits-design.md.
-- Reward catalog (sub-spec A) lives at migrations 00138-00139.

-- ─────────────────────────────────────────────────────────────────
-- photo_credits_ledger table
-- ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.photo_credits_ledger (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  delta         integer NOT NULL,
  reason        text NOT NULL,
  reference_id  text NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT photo_credits_ledger_reason_check
    CHECK (reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack', 'photo_spend', 'admin'))
);

CREATE INDEX IF NOT EXISTS idx_photo_credits_ledger_user_created
  ON photo_credits_ledger (user_id, created_at DESC);

-- Idempotency: grant reasons cannot be double-inserted with same reference.
-- photo_spend and admin are not in this index — duplicates allowed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_photo_credits_ledger_grants_unique
  ON photo_credits_ledger (user_id, reason, reference_id)
  WHERE reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack');

ALTER TABLE photo_credits_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own ledger" ON photo_credits_ledger;
CREATE POLICY "Users read own ledger"
  ON photo_credits_ledger FOR SELECT
  USING (auth.uid() = user_id);
-- INSERT path is RPC-only (SECURITY DEFINER); no client-side INSERT policy.

-- ─────────────────────────────────────────────────────────────────
-- get_photo_credits_balance: read API
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_photo_credits_balance(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(SUM(delta), 0)::int
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.get_photo_credits_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_photo_credits_balance(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────
-- grant_photo_credits: single write RPC for grants and spends.
--
-- Idempotent for grant reasons via the partial unique index above.
-- photo_spend and admin reasons always insert (no uniqueness).
-- Returns the user's new balance after the insert (0 on no-op for
-- callers that need to gate UI on result).
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.grant_photo_credits(
  p_user_id      uuid,
  p_delta        integer,
  p_reason       text,
  p_reference_id text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance int;
BEGIN
  INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id)
  VALUES (p_user_id, p_delta, p_reason, p_reference_id)
  ON CONFLICT DO NOTHING;

  SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
  FROM photo_credits_ledger
  WHERE user_id = p_user_id;

  RETURN v_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_photo_credits(uuid, integer, text, text) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────
-- run_monthly_photo_credit_grant: cron entry point.
--
-- Rule Y: balance := max(balance, tier_limit). Plus = 100, Pro = 250.
-- Tier limits mirror IMAGE_LIMITS in supabase/functions/_shared/config.ts.
-- The partial unique index makes re-runs in the same month no-op.
-- ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.run_monthly_photo_credit_grant()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count int := 0;
  v_user record;
  v_tier_limit int;
  v_balance int;
  v_topup int;
  v_month text := to_char(now(), 'YYYY-MM');
BEGIN
  FOR v_user IN
    SELECT id, subscription_tier
    FROM profiles
    WHERE subscription_tier IN ('plus', 'unlimited')
  LOOP
    v_tier_limit := CASE v_user.subscription_tier
      WHEN 'plus' THEN 100
      WHEN 'unlimited' THEN 250
      ELSE 0
    END;

    SELECT COALESCE(SUM(delta), 0)::int INTO v_balance
    FROM photo_credits_ledger
    WHERE user_id = v_user.id;

    v_topup := v_tier_limit - v_balance;

    IF v_topup > 0 THEN
      INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id)
      VALUES (v_user.id, v_topup, 'monthly_grant', v_month)
      ON CONFLICT DO NOTHING;

      IF FOUND THEN
        v_count := v_count + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.run_monthly_photo_credit_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_monthly_photo_credit_grant() TO service_role;

-- ─────────────────────────────────────────────────────────────────
-- pg_cron: 1st of every month at 00:00 UTC.
-- DO block makes this idempotent — schedule only if not already present.
-- ─────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'photo_credits_monthly_grant'
  ) THEN
    PERFORM cron.schedule(
      'photo_credits_monthly_grant',
      '0 0 1 * *',
      $cron$ SELECT public.run_monthly_photo_credit_grant() $cron$
    );
  END IF;
END
$$;
```

- [ ] **Step 2: Verify SQL parses against a temp postgres@17 DB**

```bash
# If postgres@17 is available locally:
createdb photocredits_check
# Stub the dependencies the migration needs:
psql photocredits_check <<'SQL'
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, subscription_tier text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
CREATE EXTENSION IF NOT EXISTS pg_cron;  -- might require setup; skip if it errors
CREATE ROLE authenticated;
CREATE ROLE service_role;
SQL
psql photocredits_check -f supabase/migrations/00140_photo_credits_ledger_schema.sql
psql photocredits_check -c "\d photo_credits_ledger"
psql photocredits_check -c "\df get_photo_credits_balance"
psql photocredits_check -c "\df grant_photo_credits"
psql photocredits_check -c "\df run_monthly_photo_credit_grant"
dropdb photocredits_check
```

Expected: table + 3 functions present; CHECK and partial unique index visible. If `pg_cron` extension setup fails locally (it may require shared_preload_libraries), comment out the cron `DO` block for the local check and add it back before commit. The MCP deploy in Task 6 will exercise the real cron path.

If postgres@17 isn't available locally, skip — Task 6 (MCP `apply_migration`) catches syntax errors.

- [ ] **Step 3: Run the Deno test suite to confirm no regression**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/
```

Expected: all green. The migration file doesn't affect Deno tests, but the project's pre-commit hook runs them.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/00140_photo_credits_ledger_schema.sql
git commit -m "Photo credits: ledger schema + RPCs + monthly cron

Migration 00140: photo_credits_ledger table (signed deltas), partial
unique index for grant idempotency, RLS read-own policy, RPCs
get_photo_credits_balance + grant_photo_credits, monthly cron
run_monthly_photo_credit_grant scheduled at 0 0 1 * * UTC.

Sub-spec B — first task. Data migration, edge function integrations,
and legacy drops follow.
"
```

---

## Task 2: Pure drip helper + tests (TDD)

**Files:**
- Create: `supabase/functions/_shared/credits_drip.ts`
- Create: `supabase/functions/_shared/credits_drip.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `supabase/functions/_shared/credits_drip.test.ts`:

```ts
import { assertStrictEquals } from "jsr:@std/assert@1";
import { dripAmountForLevel } from "./credits_drip.ts";

Deno.test("dripAmountForLevel: Lv 1 returns 1 (band 1-15)", () => {
  assertStrictEquals(dripAmountForLevel(1), 1);
});

Deno.test("dripAmountForLevel: Lv 15 returns 1 (band 1-15 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(15), 1);
});

Deno.test("dripAmountForLevel: Lv 16 returns 2 (band 16-30 lower boundary)", () => {
  assertStrictEquals(dripAmountForLevel(16), 2);
});

Deno.test("dripAmountForLevel: Lv 30 returns 2 (band 16-30 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(30), 2);
});

Deno.test("dripAmountForLevel: Lv 31 returns 3 (band 31-50 lower boundary)", () => {
  assertStrictEquals(dripAmountForLevel(31), 3);
});

Deno.test("dripAmountForLevel: Lv 50 returns 3 (band 31-50 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(50), 3);
});

Deno.test("dripAmountForLevel: Lv 100 returns 3 (above max level — defensive)", () => {
  assertStrictEquals(dripAmountForLevel(100), 3);
});
```

- [ ] **Step 2: Run tests to verify they fail (no module yet)**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/credits_drip.test.ts
```

Expected: FAIL with module-not-found error on `./credits_drip.ts`.

- [ ] **Step 3: Implement the helper**

Create `supabase/functions/_shared/credits_drip.ts`:

```ts
// Pure helper for the photo credits drip rule (spec § 7).
// Lv 1-15  → 1 credit per "empty" level
// Lv 16-30 → 2 credits per "empty" level
// Lv 31-50 → 3 credits per "empty" level
//
// "Empty" = level has no catalog reward. The xp_engine integration
// decides emptiness by checking getRewardsAtLevel(catalog, level).length === 0.

export function dripAmountForLevel(level: number): number {
  if (level <= 15) return 1;
  if (level <= 30) return 2;
  return 3;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/credits_drip.test.ts
```

Expected: 7 passed | 0 failed.

- [ ] **Step 5: Run the full `_shared` suite**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/
```

Expected: 368+ passed (361 from prior tasks + 7 new).

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/_shared/credits_drip.ts \
        supabase/functions/_shared/credits_drip.test.ts
git commit -m "Photo credits: pure dripAmountForLevel helper + tests

credits_drip.ts: dripAmountForLevel(level) returns 1/2/3 by band per
spec § 7. Pure, no IO. Boundary-pinned tests cover Lv 1, 15, 16, 30,
31, 50, 100 (defensive above-max).
"
```

---

## Task 3: xp_engine integration (drip + milestone grants)

**Files:**
- Modify: `supabase/functions/_shared/xp_engine.ts` (around the existing level-up branch)

- [ ] **Step 1: Read the existing level-up branch in xp_engine.ts**

Open `supabase/functions/_shared/xp_engine.ts` and locate the catalog block from sub-spec A (added in commit `d27c932`). It looks like this — the block runs inside the existing `if (newLevel > prevLevel)` guard:

```ts
if (newLevel > prevLevel) {
  // Existing legacy milestone lookup (preserved as fallback).
  const milestoneDesc = (...);

  // Catalog-aware level-up (sub-spec A).
  const catalog = await loadCatalog(supabase);
  const fired = getCatalogTransitions(catalog, prevLevel, newLevel, tier);

  let levelUpMilestone = milestoneDesc;
  if (fired.length > 0) {
    // ... flavor lookup + record_level_up_event RPC call ...
  }

  levelUpData = { new_level: newLevel, milestone: levelUpMilestone };
}
```

- [ ] **Step 2: Add the imports for the new helpers**

At the top of `xp_engine.ts`, add the new import alongside the existing `./rewards_catalog.ts` import:

```ts
import { dripAmountForLevel } from "./credits_drip.ts";
import { getRewardsAtLevel } from "./rewards_catalog.ts";  // already imported via Task A — confirm
```

`getRewardsAtLevel` is already exported from `rewards_catalog.ts` (per sub-spec A). If the existing import at the top of xp_engine doesn't include it, add it to the named imports list.

- [ ] **Step 3: Add the per-level credit-grant loop**

Inside the same `if (newLevel > prevLevel) { ... }` block, AFTER the existing `record_level_up_event` RPC call, add:

```ts
// Photo credits: drip on empty levels, milestone on milestone_credits levels.
for (let lvl = prevLevel + 1; lvl <= newLevel; lvl++) {
  const rewardsAtLevel = getRewardsAtLevel(catalog, lvl);
  const milestone = rewardsAtLevel.find(r => r.type === "milestone_credits");

  if (milestone) {
    const amount = (milestone.payload as { amount: number }).amount;
    void Promise.resolve(supabase.rpc("grant_photo_credits", {
      p_user_id: userId,
      p_delta: amount,
      p_reason: "milestone",
      p_reference_id: milestone.id,
    })).catch((err: unknown) =>
      console.warn("[credits] milestone grant failed", err),
    );
  } else if (rewardsAtLevel.length === 0) {
    const dripAmount = dripAmountForLevel(lvl);
    void Promise.resolve(supabase.rpc("grant_photo_credits", {
      p_user_id: userId,
      p_delta: dripAmount,
      p_reason: "level_drip",
      p_reference_id: `lvl_${lvl}`,
    })).catch((err: unknown) =>
      console.warn("[credits] drip grant failed", err),
    );
  }
  // Else: this level has a non-milestone catalog reward (mode_unlock /
  // photo_pack / feature_unlock). No drip — the catalog reward is the
  // celebration for this level.
}
```

`Promise.resolve(...)` wrap matches the existing pattern in xp_engine.ts (PostgrestBuilder typing wrinkle, see sub-spec A's review).

- [ ] **Step 4: Run the test suite to verify no regression**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/
```

Expected: all green. xp_engine has no unit tests against the level-up branch (smoke-tested integration); the suite confirms no syntax / type / import regression.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/xp_engine.ts
git commit -m "Photo credits: xp_engine grants drip + milestone on level cross

After the existing record_level_up_event call, walk each level
crossed and grant credits:
- Level with milestone_credits catalog row → grant payload.amount
  with reason='milestone', reference_id=catalog.id (idempotent via
  the partial unique index).
- Level with no catalog reward → drip 1/2/3 by band via
  dripAmountForLevel, reason='level_drip', reference_id='lvl_N'.
- Level with other catalog reward (mode/pack/feature) → no drip.

Fire-and-forget pattern matches sub-spec A's record_level_up_event.
"
```

---

## Task 4: photo_pipeline + quota_service + photo_gen_job (charge-on-success wiring)

**Files:**
- Modify: `supabase/functions/_shared/quota_service.ts` (`resolveImageQuota`)
- Modify: `supabase/functions/_shared/photo_pipeline.ts` (drop `claimImageSlot` from deps + caller)
- Modify: `supabase/functions/_shared/photo_pipeline.test.ts` (drop mock)
- Modify: `supabase/functions/_shared/photo_gen_job.ts` (post-success spend)

This task touches four files at once because the call graph is tightly coupled. Land it as one commit.

- [ ] **Step 1: Update `resolveImageQuota` to read from the credit ledger**

Open `supabase/functions/_shared/quota_service.ts`. Replace the body of `resolveImageQuota` (currently lines ~31-69, with the booster fetches and `get_monthly_image_usage` RPC) with the credit-balance read:

```ts
export async function resolveImageQuota(
  supabase: SupabaseClient,
  userId: string,
  tier: string,
): Promise<ImageQuotaResult> {
  const imageLimit = IMAGE_LIMITS[tier] ?? IMAGE_LIMITS.free;

  // Photo credits ledger is the single source of truth (spec § 7,
  // sub-spec B). Replaces the prior monthly_image_usage + image_boosters
  // resolution path.
  const { data: balance } = await supabase.rpc("get_photo_credits_balance", {
    p_user_id: userId,
  });

  return {
    imageQuotaRemaining: (balance as number | null) ?? 0,
    imageQuotaLimit: imageLimit,
  };
}
```

`imageQuotaLimit` stays as a tier-display field — `_shared/config.ts:IMAGE_LIMITS` keeps its meaning ("what tier provides as monthly grant"). Do NOT remove `IMAGE_LIMITS` from config.ts; the cron in migration 00140 mirrors those values, and chat replies surface `imageQuotaLimit` for client display.

- [ ] **Step 2: Drop `claimImageSlot` from photo_pipeline deps**

Open `supabase/functions/_shared/photo_pipeline.ts`.

Remove the `claimImageSlot` field from the deps interface (currently line ~71):

```ts
// Delete this line:
// claimImageSlot: (userId: string, monthlyLimit: number) => Promise<boolean>;
```

Remove the default implementation (currently lines ~125-135):

```ts
// Delete this block from defaultDeps(...):
// claimImageSlot: async (userId, monthlyLimit) => {
//   const { data: monthlyClaimed } = await supabase.rpc("claim_monthly_image", { ... });
//   if (monthlyClaimed) return true;
//   const { data: boosterClaimed } = await supabase.rpc("claim_booster_image", { ... });
//   return !!boosterClaimed;
// },
```

Remove the caller (currently lines ~380-388):

```ts
// Before:
if (imageQuotaRemaining > 0) {
  const imageClaimed = await d.claimImageSlot(userId, imageQuotaLimit);
  await log(`claim result: claimed=${imageClaimed}`);

  if (imageClaimed) {
    imageGenerating = true;
    imageQuotaRemaining = Math.max(0, imageQuotaRemaining - 1);
    // ... rest of the gen-firing block ...
  }
}

// After:
if (imageQuotaRemaining > 0) {
  // Pre-flight gate is sufficient: charge-on-success means we don't claim
  // upfront. The actual ledger spend happens inside runPhotoGenJob on
  // generation success (Task 4 step 4).
  imageGenerating = true;
  imageQuotaRemaining = Math.max(0, imageQuotaRemaining - 1);
  // ... rest of the gen-firing block ... (the `if (imageClaimed)` indent
  // becomes the body of the outer `if (imageQuotaRemaining > 0)`)
}
```

Net behavior change: the function no longer atomically claims a quota slot before firing gen. With charge-on-success, the spend write is in `photo_gen_job.ts` (next step). The `imageQuotaRemaining` decrement on the local variable stays — it informs the rest of this turn's response shape (e.g., the chat reply's quota_remaining field for the client).

- [ ] **Step 3: Update `photo_pipeline.test.ts` to drop the deleted mock**

Open `supabase/functions/_shared/photo_pipeline.test.ts`. Find the `claimImageSlot` mock entry (around line 56) and remove it from the mock deps object. If the test asserts on `claimImageSlot` being called, drop those assertions too.

Run the test file in isolation:

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/photo_pipeline.test.ts
```

Expected: passes. If a test asserted on `claimImageSlot` being called, that assertion is now obsolete — delete the assertion (the test confirms the gen path fires; the credit gate is tested separately by smoke against postgres@17 in Task 6).

- [ ] **Step 4: Add post-success spend to `photo_gen_job.ts`**

Open `supabase/functions/_shared/photo_gen_job.ts`. Find the success path inside `runPhotoGenJob` — the place where the function returns `{ ok: true, ... }`. Just before that return, add the ledger spend:

```ts
// Charge the user one credit on successful generation. Fire-and-forget;
// failures here mean the user got a free photo this turn, which is fine —
// drift is rare and the next monthly grant will smooth it. See spec § 7.
void Promise.resolve(supabase.rpc("grant_photo_credits", {
  p_user_id: userId,
  p_delta: -1,
  p_reason: "photo_spend",
  p_reference_id: messageId,
})).catch((err: unknown) =>
  log("CREDIT_SPEND_FAILED", { error: String(err) }),
);

return { ok: true, imageUrl: ... };
```

`messageId` is destructured at the top of the function (`const { messageId, ... } = job;`); use it as the spend's reference. `userId` is also destructured. `log` is the LogFn parameter.

DO NOT add this in the failure paths (the various `markFailed` / `return { ok: false, ... }` branches). Charge-on-success means failures don't deduct.

- [ ] **Step 5: Run the test suite**

```bash
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/
```

Expected: all green. The `photo_pipeline.test.ts` should pass with the smaller deps interface; the rest is unchanged.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/_shared/quota_service.ts \
        supabase/functions/_shared/photo_pipeline.ts \
        supabase/functions/_shared/photo_pipeline.test.ts \
        supabase/functions/_shared/photo_gen_job.ts
git commit -m "Photo credits: charge-on-success spend wiring

quota_service: resolveImageQuota now reads from photo_credits_ledger
via get_photo_credits_balance instead of monthly_image_usage +
image_boosters.

photo_pipeline: drop claimImageSlot from deps. The pre-flight
imageQuotaRemaining > 0 check is sufficient — no atomic upfront claim
under charge-on-success.

photo_gen_job: on successful gen, fire grant_photo_credits(-1) with
reason='photo_spend' and reference_id=messageId. Failures don't
deduct (charge-on-success per spec § 7).

The legacy claim_monthly_image / claim_booster_image RPCs no longer
have callers in this codebase. They are dropped in migration 00142
after edge functions are redeployed.
"
```

---

## Task 5: Data migration (00141)

**Files:**
- Create: `supabase/migrations/00141_photo_credits_data_migration.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 00141_photo_credits_data_migration.sql
--
-- One-shot data migration from image_boosters → photo_credits_ledger.
-- Test users only (per project state); idempotent via the partial
-- unique index on (user_id, reason='iap_pack', reference_id).

-- ─────────────────────────────────────────────────────────────────
-- Convert count-based packs into ledger grants.
-- Each row's remaining_count becomes a single positive ledger entry
-- with reason='iap_pack' and reference_id = booster row id.
-- ─────────────────────────────────────────────────────────────────
INSERT INTO public.photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id,
       remaining_count,
       'iap_pack',
       id::text,
       created_at
FROM public.image_boosters
WHERE remaining_count IS NOT NULL
  AND remaining_count > 0
ON CONFLICT DO NOTHING;

-- ─────────────────────────────────────────────────────────────────
-- Convert active time-based packs (unlimited-for-X-days) to a flat
-- +50 credits. The exact value is pragmatic — test users only, no
-- prior business rule was preserved across the model change.
-- reference_id prefixed 'time_based_' to distinguish from count-based
-- conversions in case the same booster id ever exists in both columns.
-- ─────────────────────────────────────────────────────────────────
INSERT INTO public.photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id,
       50,
       'iap_pack',
       'time_based_' || id::text,
       created_at
FROM public.image_boosters
WHERE remaining_count IS NULL
  AND (expires_at IS NULL OR expires_at > now())
ON CONFLICT DO NOTHING;

-- ─────────────────────────────────────────────────────────────────
-- Bootstrap monthly grants for existing Plus/Pro users so they have
-- credit balance starting today (rather than waiting for the next
-- 1st-of-month cron). Idempotent on re-runs via the same partial
-- unique index used by the cron.
-- ─────────────────────────────────────────────────────────────────
SELECT public.run_monthly_photo_credit_grant();
```

- [ ] **Step 2: Verify SQL is well-formed (best-effort, locally if available)**

If you can connect to a copy of the dev DB (read-only mode would be safer for verification) or have a local stack with `image_boosters` already seeded, do a `\i 00141_photo_credits_data_migration.sql` and check `photo_credits_ledger` has rows after.

If not available, skip — Task 6 (MCP `apply_migration`) catches errors against the real DB.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/00141_photo_credits_data_migration.sql
git commit -m "Photo credits: data migration from image_boosters

Migration 00141:
- Count-based image_boosters rows → +remaining_count ledger entries
  with reason='iap_pack', reference_id=booster id.
- Active time-based image_boosters → flat +50 ledger entries with
  reason='iap_pack', reference_id='time_based_'+id.
- Bootstraps monthly grants for existing Plus/Pro users via
  run_monthly_photo_credit_grant().

ON CONFLICT DO NOTHING via the partial unique index makes this
idempotent. Test users only — no business-rule preservation needed.
"
```

---

## Task 6: Apply to remote + deploy edge functions + smoke

**Goal:** Apply migrations 00140 + 00141 via MCP, redeploy `chat-stream` and `generate-photo` (the two functions that bundle the modified `_shared/` code), smoke-test against the live DB.

This is the deploy task. Skip syntax errors via the MCP tool; verify each step before moving on.

- [ ] **Step 1: Pre-deploy verification**

```bash
git status --short
# Expected: only docs/superpowers/* if you've been committing;
# unrelated .claude/ files are pre-existing.
deno test --allow-env --allow-net --allow-read supabase/functions/_shared/
# Expected: 368+ passed | 0 failed.
```

- [ ] **Step 2: Apply migration 00140 via MCP**

Use the MCP `mcp__supabase__apply_migration` tool with:
- `project_id`: `pgzailvadrtccrtnlspm`
- `name`: `photo_credits_ledger_schema`
- `query`: the full SQL body from `supabase/migrations/00140_photo_credits_ledger_schema.sql` (everything after the `-- 00140_...` comment header, INCLUDING the `cron.schedule` `DO $$` block).

If `pg_cron` is enabled on the remote project (it is — see migrations 00027 and 00076 already use it), the `cron.schedule` call works as-is. If you get a `cron.schedule does not exist` error, run `CREATE EXTENSION IF NOT EXISTS pg_cron;` first via MCP `execute_sql`, then retry.

Expected response: `{"success": true}`.

- [ ] **Step 3: Verify schema landed**

Use MCP `execute_sql` against `pgzailvadrtccrtnlspm`:

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name = 'photo_credits_ledger';
```

Expected: 1 row.

```sql
SELECT proname FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('get_photo_credits_balance', 'grant_photo_credits', 'run_monthly_photo_credit_grant')
ORDER BY proname;
```

Expected: 3 rows.

```sql
SELECT jobname, schedule
FROM cron.job
WHERE jobname = 'photo_credits_monthly_grant';
```

Expected: 1 row, `schedule = '0 0 1 * *'`.

- [ ] **Step 4: Apply migration 00141 (data migration)**

Use MCP `apply_migration`:
- `name`: `photo_credits_data_migration`
- `query`: the full SQL body from `supabase/migrations/00141_photo_credits_data_migration.sql`.

Expected: `{"success": true}`.

- [ ] **Step 5: Verify ledger seeded**

```sql
SELECT count(*) AS total_rows,
       count(*) FILTER (WHERE reason = 'monthly_grant') AS grants,
       count(*) FILTER (WHERE reason = 'iap_pack') AS pack_conversions
FROM photo_credits_ledger;
```

Expected: at least 0 pack_conversions (test users may have no `image_boosters` rows; that's OK), grants count = number of Plus/Pro users on prod (use `SELECT count(*) FROM profiles WHERE subscription_tier IN ('plus', 'unlimited')` to verify).

```sql
-- Spot-check one user's balance.
SELECT subscription_tier, public.get_photo_credits_balance(id) AS balance
FROM profiles
WHERE subscription_tier = 'plus'
LIMIT 5;
```

Expected: `balance >= 100` for each Plus user (Rule Y: topped up to at least tier limit).

- [ ] **Step 6: Deploy edge functions**

```bash
supabase functions deploy chat-stream --no-verify-jwt
```

Expected: `Deployed Functions on project pgzailvadrtccrtnlspm: chat-stream`.

```bash
supabase functions deploy generate-photo --no-verify-jwt
```

Expected: `Deployed Functions on project pgzailvadrtccrtnlspm: generate-photo`.

The shared module changes (xp_engine, photo_pipeline, photo_gen_job, quota_service, credits_drip) are bundled into these two functions. Other edge functions that import `_shared/` modules (per Memory V1's experience: most of them) should ideally also be redeployed for consistency. If you want to be thorough, run the loop from `scripts/deploy_remote.sh:168` for the full list. For minimum viable deploy, the two above are enough for the credits path to work.

- [ ] **Step 7: Smoke test 1 — gating works on insufficient balance**

Use MCP `execute_sql` to set up a fixture (or use an existing test user). For a free user (no monthly grant from cron), the balance should be 0:

```sql
SELECT public.get_photo_credits_balance(id) AS balance
FROM profiles
WHERE subscription_tier = 'free'
LIMIT 1;
```

Open the app as that user, request a photo (or trigger via chat). Expected: photo gen does NOT fire; chat reply indicates insufficient credits or the request is silently dropped (the existing client-side handling).

If the app is unavailable, query the most recent generate-photo logs for that user via MCP `get_logs(service='edge-function')`. A 200 with no follow-up image generation OR a 4xx tagged with insufficient_credits both confirm the gate.

- [ ] **Step 8: Smoke test 2 — spend writes on success**

For a Plus user (balance ≥ 100 after migration), trigger a photo gen via the app or via `generate-photo`'s HTTP endpoint. After ~30s, query:

```sql
SELECT delta, reason, reference_id, created_at
FROM photo_credits_ledger
WHERE user_id = '<plus_user_id>'
  AND reason = 'photo_spend'
ORDER BY created_at DESC
LIMIT 1;
```

Expected: row with `delta = -1`, `reason = 'photo_spend'`, `reference_id` matching the message id. Balance should be tier_limit − N for N successful gens this month.

- [ ] **Step 9: Smoke test 3 — drip / milestone fires on level cross**

If you have a test user near a level boundary, trigger a level cross (or insert XP via direct DB to fast-forward). After the next chat-stream response, verify:

```sql
SELECT delta, reason, reference_id, created_at
FROM photo_credits_ledger
WHERE user_id = '<test_user_id>'
  AND reason IN ('level_drip', 'milestone')
ORDER BY created_at DESC
LIMIT 5;
```

Expected: at least one new row from the level cross. `level_drip` if the new level had no catalog entry; `milestone` if the new level was Lv 25 or 50.

- [ ] **Step 10: No new commit needed for deploy**

The deploy doesn't produce file changes. Confirm working tree clean:

```bash
git status --short
```

Expected: same pre-existing state from before this task.

---

## Task 7: Drop legacy migration (00142)

**Goal:** Remove the obsolete `monthly_image_usage` + `image_boosters` tables and their RPCs. Run ONLY after Task 6 confirms the new path works in production for at least a few real photo gens.

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/00142_drop_legacy_photo_systems.sql`:

```sql
-- 00142_drop_legacy_photo_systems.sql
--
-- Drop the obsolete monthly image cap + booster systems. Replaced by
-- photo_credits_ledger (00140) + data migration (00141). Run AFTER
-- chat-stream and generate-photo have been redeployed and verified.
--
-- The four RPCs and two tables below have no callers in the codebase
-- after 00140/00141 + the photo_pipeline / quota_service edits.
-- Drop functions BEFORE tables (functions reference the tables).

DROP FUNCTION IF EXISTS public.claim_monthly_image(uuid, int);
DROP FUNCTION IF EXISTS public.get_monthly_image_usage(uuid);
DROP FUNCTION IF EXISTS public.claim_pack_photo(uuid);
DROP FUNCTION IF EXISTS public.claim_booster_image(uuid);

DROP TABLE IF EXISTS public.monthly_image_usage;
DROP TABLE IF EXISTS public.image_boosters;
```

- [ ] **Step 2: Apply via MCP**

Use `mcp__supabase__apply_migration`:
- `name`: `drop_legacy_photo_systems`
- `query`: the SQL body above.

Expected: `{"success": true}`.

- [ ] **Step 3: Verify drops**

```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('monthly_image_usage', 'image_boosters');
```

Expected: 0 rows.

```sql
SELECT proname FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('claim_monthly_image', 'get_monthly_image_usage', 'claim_pack_photo', 'claim_booster_image');
```

Expected: 0 rows.

- [ ] **Step 4: Re-deploy chat-stream + generate-photo to confirm no lingering references**

Already deployed in Task 6, but a second deploy with the dropped tables forces any cached references to surface. Run:

```bash
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy generate-photo --no-verify-jwt
```

Trigger one chat with a photo gen. Check edge function logs via MCP `get_logs` for any `relation does not exist` errors. Expected: none.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/00142_drop_legacy_photo_systems.sql
git commit -m "Photo credits: drop legacy monthly_image_usage + image_boosters

Migration 00142 drops:
- Tables: monthly_image_usage, image_boosters
- Functions: claim_monthly_image(uuid, int), get_monthly_image_usage(uuid),
  claim_pack_photo(uuid), claim_booster_image(uuid)

All four RPCs have no remaining callers after the photo_pipeline +
quota_service refactor. The data migration in 00141 preserved the
useful state (booster counts → ledger grants).
"
```

---

## Task 8: Client handoff doc

**Files:**
- Create: `docs/photo-credits-v1-client-handoff.md`

- [ ] **Step 1: Write the handoff doc**

Mirror the structure of `docs/memory-system-v1-client-handoff.md` and `docs/reward-catalog-v1-client-handoff.md`. The Flutter team's contract for sub-spec B should cover:

- TL;DR — what shipped, what client must do (read balance, render paywall on insufficient_credits, optionally show ledger history).
- Data model: `photo_credits_ledger` row shape (Dart model fields), reason enum values, reference_id conventions.
- Read APIs:
  - `get_photo_credits_balance` RPC for the current balance.
  - Direct PostgREST SELECT on `photo_credits_ledger` for history (RLS limits to own rows).
- Spend behavior: client doesn't directly call grant_photo_credits; it's server-only. The chat-stream / generate-photo response contains balance updates (or the client polls).
- Insufficient-credits response shape: server returns a flag the client uses to render paywall (exact payload field documented per the implementation, since spec § 12 left that for plan-time).
- Tier-aware monthly grant: Plus = +100/mo, Pro = +250/mo, Free = nothing. Rule Y: refill to at least tier limit on 1st of month.
- What's NOT in scope for the client: server handles all writes; client does not insert ledger rows. IAP integration is deferred (the helper exists server-side; webhook wiring is later).
- Smoke checklist for Flutter QA.

Save to `docs/photo-credits-v1-client-handoff.md`.

- [ ] **Step 2: Commit**

```bash
git add docs/photo-credits-v1-client-handoff.md
git commit -m "docs: photo credits v1 Flutter client handoff

Contract for the Flutter team: read photo_credits_ledger balance
via get_photo_credits_balance RPC; direct PostgREST SELECT for history;
render paywall on insufficient_credits response; tier-aware monthly
grants (Plus 100, Pro 250, Free 0); Rule Y refill semantics. All
ledger writes are server-side.
"
```

---

## Self-review checklist

**1. Spec coverage:** every spec section maps to a task —
- § 2 scope decisions → Task 1 (schema), Task 4 (charge-on-success wiring), Task 5 (data migration).
- § 3 schema → Task 1 (table + indexes + RLS).
- § 4 read API → Task 1 (`get_photo_credits_balance`), Task 8 (client doc).
- § 5 write API → Task 1 (`grant_photo_credits`).
- § 6 grant sources → Task 1 (cron + `run_monthly_photo_credit_grant`), Task 3 (xp_engine drip + milestone), Task 8 (IAP doc as deferred).
- § 7 spend path → Task 4 (photo_pipeline + photo_gen_job).
- § 8 migration → Task 5 (data) + Task 7 (drops).
- § 9 out of scope → preserved; nothing in plan reaches into C/D/E.
- § 10 test plan → Task 2 (pure helper unit tests), Task 6 (smoke).
- § 11 deploy order → Task 6 + Task 7.
- § 12 open items → resolved at plan time: migration numbering 00140-00142; tier-limit constants stay duplicated with cross-reference comment; insufficient_credits response shape lives in client handoff doc.

**2. Placeholder scan:** no "TBD", "TODO", "implement later" in steps. The IAP integration and signup grant are explicitly documented as out of scope per spec § 9, not placeholders.

**3. Type consistency:** `photo_credits_ledger` columns match between Task 1 (CREATE TABLE) and Task 5 (INSERT). `grant_photo_credits` signature `(uuid, int, text, text)` matches across Task 1 (definition), Task 3 (xp_engine call), Task 4 (photo_gen_job call), Task 5 (no call — uses INSERT directly). `run_monthly_photo_credit_grant()` signature `() RETURNS integer` matches Task 1 definition and Task 5 invocation.

---

## Open follow-ups (not in this plan)

- IAP webhook wiring — when an IAP integration sub-spec lands, it calls `grant_photo_credits(userId, +N, 'iap_pack', purchaseId)`. Plan: helper signature documented in spec; live caller deferred.
- Per-user advisory lock for concurrent spend serialization — only if abuse appears.
- Tier-aware drip multipliers — only if product economics need them.
- Signup grant for free tier — only if the free funnel needs a photo demo before the message paywall hits.
- Paywall UI on the Flutter side — sub-spec B server emits the signal; UI renders.
- Catalog `pack_id` payload semantics for `photo_pack` rows — sub-spec B treats them as opaque; the actual photo-pack content (scene prompts, mode-aware variants) is its own future spec.
