# Memory System V1 — Implementation Plan

**Spec:** `docs/memory-system-v1-spec.md`
**Branch:** `feat/memory-system-v1`
**Approach:** subagent-driven development. One implementer + spec reviewer + code quality reviewer per task. Two-stage review gate before any task is marked complete.

## Engineering principles for this work

- **Pure-function core, IO at the edges.** Scoring and selection live in a pure module; supabase calls happen in a thin wrapper. Lets us unit-test the math without DB stubs.
- **One file, one responsibility.** New logic gets its own module (`memory_recall.ts`, `memory_timestamps.ts`); we don't pile more behavior into `chat_core.ts` or `system_prompt_builder.ts`.
- **Schema first, then behavior.** Every code change can assume the new columns exist. We do NOT branch on "old schema vs new" anywhere.
- **No silent data loss.** Eviction is replaced by archive everywhere. `DELETE` on `character_memories` survives only for explicit reminder cleanup.
- **Tests pin real behavior.** Each unit test fails for a real reason if the code regresses (per the project's "tests must catch regressions" rule). No 2+2=4 trivial assertions.

## Tasks (in execution order)

### Task A — Schema migration + tier config

Add the four new columns + indexes per spec § 2. Update `config.ts` constants:
- `MEMORY_CAP` → `{ free: 50, plus: 50, unlimited: 50 }`
- New `PINNED_SLOTS = { free: 3, plus: 10, unlimited: 30 }`
- New `ACTIVE_RECALL_LIMIT = 20`

Files:
- `supabase/migrations/00133_memory_v1_schema.sql` (new)
- `supabase/functions/_shared/config.ts`

Verification:
- `supabase db reset` runs cleanly locally.
- New columns visible in psql: `\d character_memories` shows `pinned`, `archived_at`, `last_used_at`, `used_count`.
- Indexes present.
- Type-check passes (`deno check supabase/functions/**/*.ts` or equivalent).

### Task B — Pure recall module + tests

New file `supabase/functions/_shared/memory_recall.ts` exporting:
- `scoreMemory(m, now): number` — pure function per spec § 5.
- `bucketForTimestamp(createdAt, now): string` — pure function per spec § 6.
- `selectForPrompt(memories, limit = 20, now): Memory[]` — pure function: pinned first then top-N by score, with the pinned-overflow edge case handled.

Test file `supabase/functions/_shared/memory_recall.test.ts`:
- Covers each bucket boundary (today / yesterday / last week / 2 weeks / month / 2 months / a while).
- Importance vs recency vs usage tradeoffs (high-importance-old vs medium-importance-fresh).
- Pinned always selected.
- Pinned-overflow: 25 pinned → top-20 by `last_used_at`.
- Tie-break stability.

Verification:
- `deno test supabase/functions/_shared/memory_recall.test.ts` green.

### Task C — Wire recall + timestamps into chat path

Replace the recall block in `chat_core.ts` (line ~504-511) and the prompt-builder block in `system_prompt_builder.ts` (line ~520-526):

In `chat_core.ts`:
- Fetch ALL `archived_at IS NULL` memories for the (user, character) pair (≤ 50 rows, cheap).
- Select via `selectForPrompt`.
- Batch-update `last_used_at = NOW(), used_count = used_count + 1` for selected ids.
- Pass selected memories (with `created_at`) into the prompt builder.

In `system_prompt_builder.ts`:
- Render `- [{memory_type}, {bucket}] {content}` using `bucketForTimestamp`.
- Update the type signature to include `created_at`.

Files:
- `supabase/functions/_shared/chat_core.ts`
- `supabase/functions/_shared/system_prompt_builder.ts`
- `supabase/functions/_shared/system_prompt_builder.test.ts` (extend)

Verification:
- Existing tests still pass.
- New test: prompt builder renders bucket labels correctly.
- Manual: log injected prompt for a synthetic user and eyeball the format.

### Task D — Pin / unpin / restore RPCs

Two migrations split the RPC work:
- `00134_memory_v1_rpcs_recall.sql` — recall-side RPC `bump_memory_usage(p_ids uuid[])` for batch-updating `last_used_at` / `used_count` from the chat path.
- `00135_memory_v1_pin_rpcs.sql` — three SECURITY DEFINER functions per spec § 8:
  - `pin_memory(p_memory_id uuid)` — checks ownership, checks tier pin-slot cap, sets `pinned=true`, returns the row (or raises a coded exception on cap-exceeded).
  - `unpin_memory(p_memory_id uuid)` — checks ownership, sets `pinned=false`.
  - `restore_archived_memory(p_memory_id uuid)` — checks ownership, if at active cap archives the lowest-scored non-pinned active memory (calls scoring inline as a CTE; SQL-side sort by `(0.4*importance/10 + 0.4*exp(-extract(epoch...)/2592000.0) + 0.2*COALESCE(...))` is fine — exact match to TS scoring within float tolerance), then sets `archived_at = NULL`.

Verification:
- Deno test or psql session that:
  - Inserts a free user with 3 pinned memories, `pin_memory` on a 4th raises cap-exceeded.
  - Inserts 50 active + 1 archived memory, `restore_archived_memory` archives one and restores the target.
  - User cannot pin a memory they don't own.

### Task E — Update extract-memories: archive-instead-of-delete

In `supabase/functions/extract-memories/index.ts`, the eviction branch (line ~404-420) currently `DELETE`s low-importance rows. Replace with `UPDATE ... SET archived_at = NOW()` and select the lowest by score (not just lowest importance). Use the same scoring logic — share via `memory_recall.ts` if straightforward, else duplicate the SQL formula and add a comment pointing back to `memory_recall.ts`.

Counts and capacity logic must read from "active only" (`archived_at IS NULL`).

Files:
- `supabase/functions/extract-memories/index.ts`

Verification:
- A dry-run-style unit test or a manual trace against a synthetic user that has 50 active + new memory arriving → confirms one row archived, none deleted.

### Task F — Update consolidate-memories: respect archived_at

In `supabase/functions/consolidate-memories/index.ts`:
- All queries that scan or merge should filter `archived_at IS NULL`. (Some already filter `reminder_date is null`; add `archived_at` similarly.)
- The dedup-merge step should NOT pull archived rows into the merge candidate pool.
- Cap enforcement uses `MEMORY_CAP` (now 50 for all tiers) and archives overflow (does not delete).

Files:
- `supabase/functions/consolidate-memories/index.ts`

Verification:
- Existing tests pass (if any) or add a test that runs the consolidator over a fixture with an archived row and confirms it's untouched.

### Task G — Audit memos counter callers

The 🧠 memos count reaches the client via `chat_core.ts` (`actualMemoryCount` near line 1469). Replace the count query with the spec § 7 rule:

```sql
SELECT count(*) FROM character_memories
WHERE user_id = $1 AND character_id = $2
  AND archived_at IS NULL
  AND memory_type IN ('fact','preference','event')
  AND reminder_date IS NULL
```

Search the rest of the codebase for any other places that count memories for the UI, fix them too. The dashboard RPC override shipped as `00136_dashboard_memos_count.sql`, which redefines the dashboard's memos counter to match the spec § 7 rule.

Files:
- `supabase/functions/_shared/chat_core.ts`
- `supabase/migrations/00136_dashboard_memos_count.sql`

Verification:
- New test or sanity query against a fixture: emotions / archived / reminder rows are excluded; facts / preferences / events are counted.

### Task I — Read-path archive filter audit

Discovered during Task G review: the original plan only addressed the chat-path memos counter, but five additional read-path callers were loading user-visible memories without filtering archived rows. Fix added `.is('archived_at', null)` to user-visible memory loads in `deliver-photos`, `widget-content`, `generate-guidance`, `scheduled-messages`, and `generate-diary-entry` so archived memos no longer leak into photos, widgets, guidance prompts, scheduled-message generation, or diary entries. Completed.

### Task H — Grandfathering migration

New migration `00137_memory_v1_grandfather.sql` runs once at deploy:

```sql
-- For every (user_id, character_id) with >50 active memories, archive the
-- lowest-scored excess. Pinned never archived (no rows are pinned at this
-- point, so this is moot for the initial run, but the WHERE keeps the rule
-- explicit for any future re-run).
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY user_id, character_id
           ORDER BY (
             0.4 * (importance::numeric / 10)
             + 0.4 * exp(-extract(epoch FROM (now() - created_at)) / 2592000.0)
           ) DESC
         ) AS rn
  FROM character_memories
  WHERE archived_at IS NULL AND pinned = false
)
UPDATE character_memories
SET archived_at = now()
WHERE id IN (SELECT id FROM ranked WHERE rn > 50);
```

(Usage score is omitted from the SQL formula because every row has `used_count = 0` pre-migration. Importance + recency are sufficient to pick what to keep.)

Verification:
- Apply migration on a snapshot of remote data → no row count delta in `count(*)`, but `count(*) WHERE archived_at IS NULL` ≤ 50 per pair.

## Final review

After all tasks: dispatch a final code-reviewer over the full diff (`git log --oneline main..HEAD`) checking for:
- Cross-file consistency in the scoring formula.
- No dead code from the old eviction path.
- The product locks from `persona-overview-v2.md` § 14 still hold (rule #10 "Core intimacy is never paywalled" → total memory equal across tiers; rule #11 "Memory has natural limits" → 50/20/3-30 ratios).

## Deploy order

1. `./scripts/deploy_remote.sh` (full — applies migrations 00133, 00134, 00135, 00136, 00137)
2. Deploy edge functions with `--no-verify-jwt`:
   - `supabase functions deploy extract-memories --no-verify-jwt`
   - `supabase functions deploy consolidate-memories --no-verify-jwt`
   - All chat-stream-adjacent functions that import `_shared/chat_core.ts` redeploy automatically as part of their bundle — list and deploy each.
3. Smoke-test chat with a real account before announcing.
