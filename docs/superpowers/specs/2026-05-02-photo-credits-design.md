# Photo Credits Ledger (Sub-spec B) — Design

**Status:** binding contract for sub-project B. Sub-projects C–E (mode gating, level-up messages, Pulse feed) are separate specs that consume this one.
**Source of truth:** `docs/persona-overview-v2.md` § 7 (Photo credits) and § 14 lock #6 ("Photo credits only, and only at spending moments").
**Date:** 2026-05-02.
**Depends on:** sub-spec A (Reward Catalog) — already shipped (migrations 00138/00139, `xp_engine` integrated, catalog/flavor seeded).

## 1. Purpose

Replace the existing per-month image-cap system (`monthly_image_usage` + `image_boosters`) with a single permanent credit ledger. Photo credits are the sole photo economy: every photo gen costs 1 credit, every grant source (monthly tier grant + level drip + milestone gifts + IAP packs) writes into the same ledger, the balance is `SUM(delta)`. No tier-aware drip multipliers, no time-based booster packs in V1. Charge-on-success — failed gens don't deduct.

Anchors three product locks from `persona-overview-v2.md` § 14:
- #6 "Photo credits only, and only at spending moments" — ledger is the sole spend path; no parallel quota systems.
- #10 "Core intimacy is never paywalled" — photos themselves aren't paywalled at any tier; the credit grant scales with paid tier and gameplay progress.
- #16 "Claude writes the voice; deterministic systems own the facts" — the ledger is the deterministic system; balance is queryable, every entry is auditable.

## 2. Scope locked in brainstorming

| Decision | Choice |
|---|---|
| Storage shape | **Ledger only** (B in brainstorm). Balance = `SUM(delta) WHERE user_id = ?`. No balance column. |
| Monthly rollover rule | **Rule Y — refill to at least tier limit.** On 1st of month: `if balance < tier_limit then top up to tier_limit`. Earned credits above tier_limit carry. |
| Tier-aware grants | Plus = +100/mo, Pro/`unlimited` = +250/mo, Free = nothing. Matches existing `IMAGE_LIMITS`. |
| Drip rule | Flat 1/2/3 per level band (Lv 1–15 / 16–30 / 31–50). All tiers same. |
| Spend semantics | **Charge-on-success.** Pre-flight balance gate, generate, debit only on success. No refund mechanism. |
| Concurrency mitigation | None in V1. Two parallel gens from same user = brief negative balance + one un-charged photo. Acceptable for typical UX; per-user advisory lock can be added later if abuse appears. |
| `monthly_image_usage` + `image_boosters` | Drop after migration. Test-user-only, no compat burden. |
| Free tier | No monthly grant. Earns drip via xp_engine. Hits message paywall (100 msgs) before credits matter. No special signup grant in V1. |

Total V1 lifetime earnings (Lv 1 → 50, no purchases):
- Drip across 36 empty levels: `(10 × 1) + (10 × 2) + (16 × 3) = 78` credits.
- Milestones: `+15` (Lv 25) + `+30` (Lv 50) = 45 credits.
- **Total earned via gameplay: 123 credits over the entire 50-level journey.**
- Plus a Plus user: +100/mo recurring (Rule Y refill).
- Plus a Pro user: +250/mo recurring (Rule Y refill).

## 3. Data model

### 3.1 `photo_credits_ledger` table

```sql
CREATE TABLE public.photo_credits_ledger (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  delta         integer NOT NULL,                 -- positive = grant, negative = spend
  reason        text NOT NULL,
  reference_id  text NULL,                        -- catalog id / iap purchase id / photo job id / 'YYYY-MM' / 'lvl_N'
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT photo_credits_ledger_reason_check
    CHECK (reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack', 'photo_spend', 'admin'))
);

-- Read path: SUM(delta) per user. Index supports both balance queries and history scans.
CREATE INDEX idx_photo_credits_ledger_user_created
  ON photo_credits_ledger (user_id, created_at DESC);

-- Idempotency: prevent double-grants on retries (cron, xp_engine, IAP webhook).
-- photo_spend and admin are intentionally excluded (multiple spends per user are normal;
-- admin entries are manual and may reference the same id legitimately).
CREATE UNIQUE INDEX idx_photo_credits_ledger_grants_unique
  ON photo_credits_ledger (user_id, reason, reference_id)
  WHERE reason IN ('monthly_grant', 'level_drip', 'milestone', 'iap_pack');

ALTER TABLE photo_credits_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own ledger"
  ON photo_credits_ledger FOR SELECT
  USING (auth.uid() = user_id);
-- INSERT path is RPC-only (SECURITY DEFINER); no client-side INSERT policy.
```

### 3.2 Reference-id conventions

| `reason` | `reference_id` value | Uniqueness |
|---|---|---|
| `monthly_grant` | `'YYYY-MM'` (e.g. `'2026-05'`) | One per (user, month) |
| `level_drip` | `'lvl_N'` (e.g. `'lvl_17'`) | One per (user, level) |
| `milestone` | catalog row id (e.g. `'milestone_lv25'`) | One per (user, catalog id) |
| `iap_pack` | IAP purchase id (Stripe charge id, App Store transactionId, etc.) | One per (user, purchase) |
| `photo_spend` | photo job id (UUID) | NOT enforced; multiple ok |
| `admin` | free-form (support ticket id, etc.) | NOT enforced |

### 3.3 Free tier ledger semantics

Free users (`profiles.subscription_tier = 'free'`) have a row in `photo_credits_ledger` only when `xp_engine` grants drip/milestone credits to them. The monthly cron skips them. `get_photo_credits_balance` returns `SUM(delta)` regardless of tier — for a free user with no prior grants, that's `0` (the implicit empty SUM).

## 4. Read API

### 4.1 `get_photo_credits_balance` RPC

```sql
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
```

Caller passes the user id explicitly because the chat / photo edge functions invoke via service-role client where `auth.uid()` is NULL — same convention as `bump_memory_usage` (00134) and `record_level_up_event` (00138).

Performance: the index `idx_photo_credits_ledger_user_created` makes `SUM(delta)` an index-only scan. A typical Plus user over 5 years accumulates ≈ 60 monthly_grants + ≈ 100 drips + ≈ 2 milestones + a few packs + spends ≈ low thousands of rows. SUM at this scale is sub-millisecond.

### 4.2 Direct table read for history

The Flutter client (or future Pulse feed in sub-spec E) reads its own ledger via PostgREST:

```dart
final history = await supabase
  .from('photo_credits_ledger')
  .select()
  .eq('user_id', userId)
  .order('created_at', ascending: false)
  .limit(50);
```

RLS allows the user to see only their own rows.

## 5. Write API

### 5.1 `grant_photo_credits` RPC — single write surface

```sql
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
  -- ON CONFLICT DO NOTHING vs the partial unique index makes grant
  -- reasons (monthly_grant, level_drip, milestone, iap_pack) idempotent
  -- on retries. photo_spend and admin are not in the unique index, so
  -- they always insert.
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
```

Single write API: positive delta = grant, negative delta = spend. Returns new balance so callers can decide on follow-up actions (e.g., show "low credits" hint in chat).

### 5.2 No separate spend RPC

Callers spend by passing `p_delta = -1, p_reason = 'photo_spend'`. There's no `claim_photo_credit` because charge-on-success doesn't need an atomic "select and decrement" — the spend insert always succeeds (no constraint blocks negative balances), and the pre-flight gate is a separate read.

The trade-off was discussed in brainstorming: parallel gens from one user can briefly drive balance negative. Acceptable for V1; a per-user advisory lock around the spend path can be added later if abuse appears.

## 6. Grant sources

### 6.1 Monthly tier grant (Rule Y)

A pg_cron job runs at `0 0 1 * *` (00:00 UTC, 1st of every month). For each Plus/Pro user, the function tops up to tier limit:

```sql
CREATE OR REPLACE FUNCTION public.run_monthly_photo_credit_grant()
RETURNS integer  -- count of users topped up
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

-- Schedule it.
SELECT cron.schedule(
  'photo_credits_monthly_grant',
  '0 0 1 * *',
  $$ SELECT public.run_monthly_photo_credit_grant() $$
);
```

The partial unique index on `(user_id, reason, reference_id) WHERE reason IN (...)` makes the cron idempotent on its own re-runs (same `'YYYY-MM'` won't double-insert).

Tier-limit constants `100` and `250` are duplicated between this SQL and `_shared/config.ts:IMAGE_LIMITS`. The implementation plan (separate doc) will deduplicate by either (a) reading from `IMAGE_LIMITS` in TS callers and passing it in, or (b) centralizing in a tiny SQL constants table. For V1 the duplication is acceptable; both sites have a comment pointing at the other.

### 6.2 Level drip + milestone (xp_engine integration)

In `_shared/xp_engine.ts`, the existing level-up branch (sub-spec A's integration already loads the catalog cache and fires `record_level_up_event`) gains a second loop that walks every level crossed and grants credits per level:

```ts
for (let lvl = prevLevel + 1; lvl <= newLevel; lvl++) {
  const rewardsAtLevel = getRewardsAtLevel(catalog, lvl);
  const milestone = rewardsAtLevel.find(r => r.type === 'milestone_credits');

  if (milestone) {
    const amount = (milestone.payload as { amount: number }).amount;
    void Promise.resolve(supabase.rpc('grant_photo_credits', {
      p_user_id: userId,
      p_delta: amount,
      p_reason: 'milestone',
      p_reference_id: milestone.id,
    })).catch(err => console.warn('[credits] milestone grant failed', err));
  } else if (rewardsAtLevel.length === 0) {
    const dripAmount = lvl <= 15 ? 1 : (lvl <= 30 ? 2 : 3);
    void Promise.resolve(supabase.rpc('grant_photo_credits', {
      p_user_id: userId,
      p_delta: dripAmount,
      p_reason: 'level_drip',
      p_reference_id: `lvl_${lvl}`,
    })).catch(err => console.warn('[credits] drip grant failed', err));
  }
  // Else: this level has a non-milestone catalog reward (mode_unlock /
  // photo_pack / feature_unlock). The catalog reward is the level's
  // celebration; no drip on top.
}
```

Rules:
- A level with a `milestone_credits` catalog row → grant the milestone amount, no drip.
- A level with any other catalog reward (mode/pack/feature) → no drip, no milestone.
- A level with NO catalog row → drip 1/2/3 by band.

`Promise.resolve(supabase.rpc(...)).catch(...)` matches the established pattern in xp_engine.ts (PostgrestBuilder typing wrinkle documented in sub-spec A's reviews).

The reference_id schemes (`'lvl_N'` and the catalog id) keep retries idempotent via the partial unique index.

### 6.3 IAP packs (deferred to IAP integration)

No live IAP webhook handler exists in the repo today. Sub-spec B adds:

- A documented helper signature: `grant_photo_credits(userId, +N, 'iap_pack', purchaseId)`. Caller is the IAP webhook (whichever function ends up handling Stripe / App Store / Play Store events).
- A migration step (§ 7 below) that converts existing `image_boosters` rows into ledger entries.

Until IAP lands as a separate sub-spec, no live caller of this code path. The helper is correct; it just isn't invoked.

### 6.4 Admin grants (support tooling)

Manual grants (refunds for failed photo experiences, comp credits, gameplay rewards from external campaigns) use `reason = 'admin'`. No reference_id constraint. Operator runs SQL directly or via a future admin tool.

## 7. Spend path: `generate-photo` integration

`_shared/photo_pipeline.ts` currently calls `claim_monthly_image` at line 126 (atomic claim against the monthly cap). Replace with the credit gate + post-success spend:

```ts
// Pre-flight: gate on balance >= 1.
const { data: balance } = await supabase.rpc('get_photo_credits_balance', {
  p_user_id: userId,
});
if ((balance ?? 0) < 1) {
  return {
    ok: false,
    reason: 'insufficient_credits',
    balance: 0,
  };
}

// ... existing image generation call, returns {ok: true, photoId, photoUrl} or {ok: false, error} ...

if (!genResult.ok) {
  // No ledger write on failure. Charge-on-success means failures are free.
  return { ok: false, reason: genResult.error };
}

// Post-success: insert -1 spend row.
void Promise.resolve(supabase.rpc('grant_photo_credits', {
  p_user_id: userId,
  p_delta: -1,
  p_reason: 'photo_spend',
  p_reference_id: genResult.photoId,
})).catch(err => console.warn('[credits] photo_spend write failed', err));

return { ok: true, photo: genResult };
```

Notes:
- The existing `claim_pack_photo` fallback (booster pack consumption) is removed. Booster packs are migrated into the ledger, so credit balance covers everything.
- `photo_spend` is fire-and-forget. If the insert fails, the user gets the photo for free this turn. The ledger inserts are cheap and rarely fail; if observability later shows drift, switch to `await`. V1 keeps it consistent with the rest of xp_engine's fire-and-forget RPCs.
- The "402-style" response shape (`reason: 'insufficient_credits'`) is consumed by the Flutter client to render a paywall. The exact payload field names will be locked during implementation; the design just commits to "the response indicates the user needs more credits."

## 8. Migration of existing photo systems

Existing artifacts to retire:
- `monthly_image_usage` (table) — counts per user per month, replaced by ledger SUM.
- `image_boosters` (table) — purchasable packs, replaced by ledger entries.
- `claim_monthly_image(uuid, int)` (RPC)
- `get_monthly_image_usage(uuid)` (RPC)
- `claim_pack_photo(uuid)` (RPC) and `claim_booster_image(uuid)` (RPC, duplicate of the same idea)

### 8.1 One-shot data migration

Convert remaining `image_boosters` value into ledger entries. Test users only — small dataset, no downtime concerns.

```sql
-- Count-based packs: convert remaining_count into a single grant.
INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id, remaining_count, 'iap_pack', id::text, created_at
FROM image_boosters
WHERE remaining_count IS NOT NULL AND remaining_count > 0
ON CONFLICT DO NOTHING;

-- Time-based packs (unlimited-for-X-days): convert active ones to a flat +50 credits.
-- Test users only; the exact value is pragmatic, not derived from any prior business rule.
INSERT INTO photo_credits_ledger (user_id, delta, reason, reference_id, created_at)
SELECT user_id, 50, 'iap_pack', 'time_based_' || id::text, created_at
FROM image_boosters
WHERE remaining_count IS NULL
  AND (expires_at IS NULL OR expires_at > now())
ON CONFLICT DO NOTHING;
```

`ON CONFLICT DO NOTHING` makes the migration idempotent (uses `(user_id, 'iap_pack', reference_id)` partial unique index).

### 8.2 Bootstrap monthly grants for existing Plus/Pro users

After the migration, run `run_monthly_photo_credit_grant()` once manually to top up Plus/Pro users to their tier limits for the current month. The cron handles every subsequent month.

### 8.3 Drop legacy artifacts

Follow-up migration (separate file from the schema migration to keep diff readable):

```sql
DROP FUNCTION IF EXISTS public.claim_monthly_image(uuid, int);
DROP FUNCTION IF EXISTS public.get_monthly_image_usage(uuid);
DROP FUNCTION IF EXISTS public.claim_pack_photo(uuid);
DROP FUNCTION IF EXISTS public.claim_booster_image(uuid);
DROP TABLE IF EXISTS public.monthly_image_usage;
DROP TABLE IF EXISTS public.image_boosters;
```

Order constraint: this migration runs ONLY after `photo_pipeline.ts` is redeployed (so the dropped RPCs aren't called). The implementation plan sequences this correctly.

## 9. Out of scope for sub-spec B

Handled by other sub-specs:
- **C (mode/tier gating)**: not B's concern.
- **D (level-up custom messages)**: when a user crosses a milestone level, D renders the inline "+15 credits" celebration card. B just grants the credits and increments the balance.
- **E (Pulse feed)**: shows current balance + recent grants in the Pulse tab; B owns the read API (`get_photo_credits_balance`, direct ledger SELECT for history).

Out of scope for V1:
- IAP webhook live wiring (helper signature documented; no live caller until IAP sub-spec).
- Tier-aware drip multipliers (spec § 7 specifies flat 1/2/3; V1 follows it).
- Refund mechanism (charge-on-success means failures don't deduct; no refund needed).
- Per-user advisory lock for concurrent spend serialization (negligible blast radius; add only if abuse appears).
- Signup grant for free tier (YAGNI; product can add `signup_grant` reason later if free funnel needs a demo).
- Out-of-credits paywall UI (server returns `{ok: false, reason: 'insufficient_credits'}`; client renders the upsell).
- Time-based booster packs (the existing `image_boosters` time-based variant is converted to a flat credit grant on migration; not preserved in the new model).

## 10. Test plan

### 10.1 Pure unit tests

No purely functional core to extract — the credit logic is straightforward arithmetic + DB calls. Unit testable bits:

- `_shared/credits_drip.ts` (new, optional): `dripAmountForLevel(level: number): number` returning 1/2/3 by band. Unit-tested for boundary cases: `level == 15` → 1, `level == 16` → 2, `level == 30` → 2, `level == 31` → 3, `level == 50` → 3.

That's the only meaningful pure helper. Everything else is integration.

### 10.2 DB integration tests (postgres@17 fixture, pattern from Memory V1)

Direct psql or a Deno smoke script:

- `get_photo_credits_balance` for a user with no rows → 0.
- `grant_photo_credits` (positive delta) → balance increases, returns new balance.
- `grant_photo_credits` (negative delta) → balance decreases.
- `grant_photo_credits` idempotency: two calls with same `(user_id, 'monthly_grant', '2026-05')` → only one row inserted, balance unchanged on the second call.
- `grant_photo_credits` for `'photo_spend'`: same reference_id can be inserted multiple times (no uniqueness).
- `run_monthly_photo_credit_grant`:
  - User at balance 50, Plus tier → balance becomes 100.
  - User at balance 100, Plus tier → balance unchanged (Rule Y: no top-up needed).
  - User at balance 200, Plus tier → balance unchanged (above tier limit, milestones/IAP carry).
  - Free tier user → no change.
  - Re-run in same month → idempotent (no new rows).

### 10.3 xp_engine integration smoke

Insert a test user at Lv 17, simulate a chat message that crosses Lv 18:
- Verify `level_drip` row inserted at `lvl_17` (because Lv 17 has no catalog reward) with delta=2 (Lv 16-30 band).
- Verify NO drip at Lv 18 (catalog has `mode_vampire`, non-milestone reward → suppress drip).
- Insert another test user at Lv 24, simulate cross to Lv 25 → `milestone` row with delta=15, reference_id=`milestone_lv25`.
- Multi-level cross from Lv 23 → 26: drip at lvl_23 (2), no drip at 24 (catalog has pack_night_out), milestone at 25 (15), drip at 26 (2). Three ledger inserts total.

### 10.4 generate-photo end-to-end smoke

- Spend on success: user at balance 5, photo gen succeeds → balance becomes 4, `photo_spend` row inserted.
- No spend on failure: user at balance 5, photo gen fails (force a 5xx from image provider) → balance stays at 5, no ledger write.
- Pre-flight gate: user at balance 0, photo gen request → returns `{ok: false, reason: 'insufficient_credits'}`, no image gen called, no $$ spent.

### 10.5 Migration smoke

- Apply migration to a copy of the dev DB. Verify `image_boosters` rows produce expected ledger entries. Run `run_monthly_photo_credit_grant()` once. Confirm Plus/Pro users have ≥ tier limit after.
- Run `generate-photo` for a Plus user post-migration → spend works, balance decrements.

## 11. Deploy order

1. Migration adds `photo_credits_ledger` table, `get_photo_credits_balance` RPC, `grant_photo_credits` RPC, `run_monthly_photo_credit_grant` function, partial unique index, RLS policies. (One migration.)
2. Migration adds the pg_cron schedule entry. (Same migration or follow-up.)
3. `xp_engine.ts` updated to grant drip + milestone credits on level cross. Deploy `chat-stream`.
4. `photo_pipeline.ts` switched from `claim_monthly_image` to the credit ledger pre-flight + post-success spend. Deploy `generate-photo` (and any other function bundling photo_pipeline).
5. One-shot data migration: convert `image_boosters` to ledger entries. Run `run_monthly_photo_credit_grant()` once to bootstrap Plus/Pro users.
6. Smoke test in production.
7. Follow-up migration: drop `monthly_image_usage`, `image_boosters`, and the four obsolete RPCs.

## 12. Open items deferred to writing-plans

- Exact migration numbering (next after 00139 is 00140, but check at plan time in case of new merges).
- Whether to centralize tier-limit constants (currently duplicated between `_shared/config.ts:IMAGE_LIMITS` and `run_monthly_photo_credit_grant` SQL) or accept the duplication with cross-reference comments.
- Exact response shape from `generate-photo` for the "insufficient credits" case — needs alignment with the Flutter client's existing error-handling code.
- Whether to extract a `_shared/credits_drip.ts` pure helper for `dripAmountForLevel` (for test isolation) or keep the rule inline in xp_engine. (Plan-time call; small either way.)
