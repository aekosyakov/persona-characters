# Memory System V1 — Spec

**Status:** binding contract for server-side implementation.
**Source of truth:** `docs/persona-overview-v2.md` § 8.
**Owner:** server team (this repo).

This spec is what `persona-overview-v2.md` § 8 expands into. The product bible is the why; this is the what.

---

## 1. Tier limits

| Tier | Total stored (per character) | Pinned slots (per character) | Active recall (per character) |
|---|---|---|---|
| free | 50 | 3 | top 20 by score |
| plus | 50 | 10 | top 20 by score |
| unlimited (pro) | 50 | 30 | top 20 by score |

- **Total is the same for every tier.** Core intimacy is never paywalled.
- **Premium scales pinned slots only** — that's the only memory feature that varies by tier.
- The `50` cap is a technical ceiling, not a paywall.
- The `20 in active recall` cap is the prompt-budget ceiling, not a paywall.

## 2. Schema additions

```sql
ALTER TABLE character_memories
  ADD COLUMN pinned        boolean     NOT NULL DEFAULT false,
  ADD COLUMN archived_at   timestamptz NULL,
  ADD COLUMN last_used_at  timestamptz NULL,
  ADD COLUMN used_count    integer     NOT NULL DEFAULT 0;

CREATE INDEX idx_memories_user_char_active
  ON character_memories (user_id, character_id)
  WHERE archived_at IS NULL;

CREATE INDEX idx_memories_user_char_pinned
  ON character_memories (user_id, character_id)
  WHERE pinned = true AND archived_at IS NULL;
```

Existing columns stay (`memory_type`, `category`, `importance`, `created_at`, `reminder_date`, `reminder_status`).

## 3. Active vs archived

- **Active** = `archived_at IS NULL`. Counts toward the 50-cap. Eligible for prompt injection.
- **Archived** = `archived_at IS NOT NULL`. Does NOT count toward the 50-cap. Not injected into prompt. Visible in Memory tab UI under a separate "Archive" section. Restorable to active.

## 4. Soft archive (overflow)

When a new memory would push active count above 50:

1. Pinned memories never get archived. Period.
2. Among non-pinned active memories, archive the one with the **lowest score** (see § 5) by setting `archived_at = NOW()`.
3. Insert the new memory.

Archive is a soft delete: data is preserved.

## 5. Scoring (active recall ranking)

```
score(m) = 0.4 * (importance / 10)
        + 0.4 * recencyScore(created_at)
        + 0.2 * usageScore(used_count, last_used_at)

recencyScore(t) = exp(-daysSince(t) / 30)

usageScore(used_count, last_used_at):
  if last_used_at IS NULL: return 0
  base = min(used_count / 10, 1)        # saturates at 10 uses
  decay = exp(-daysSince(last_used_at) / 14)
  return base * decay
```

`recencyScore` and `usageScore` are bounded `[0, 1]`. `importance / 10` is in `[0.1, 1.0]` (importance is `1..10`). So `score(m) ∈ [0.04, 1.0]`.

**Selection for prompt:**
1. Take all `pinned = true AND archived_at IS NULL` rows. They go in regardless of score.
2. Take remaining `pinned = false AND archived_at IS NULL` rows, compute `score(m)`, sort desc, fill the rest of the budget up to 20 total.
3. After selection, bump `used_count += 1` and `last_used_at = NOW()` for selected rows (single batched UPDATE per turn).

Pinned-overflow case (a user with 30 pinned slots could theoretically pin all 30 in their 50-cap; only 20 reach the prompt): in that edge case, take the most recent 20 pinned by `last_used_at` (then `created_at` as tiebreak). Don't include unpinned.

## 6. Timestamp injection in prompt

Replace flat `[memory_type] content` with bucketed-timestamp form:

```
- [fact, today] You moved to Berlin
- [preference, last week] You like Riverpod over Provider
- [event, 2 weeks ago] You started a new job at Klarna
- [emotion, a while back] You felt overwhelmed by the move
```

Bucket function:
```
bucketFor(created_at):
  d = days since created_at
  if d < 1:  "today"
  elif d < 2:  "yesterday"
  elif d < 8:  "last week"
  elif d < 15: "2 weeks ago"
  elif d < 35: "last month"
  elif d < 65: "2 months ago"
  else:        "a while back"
```

Behavior in copy: lower-cased bucket label, English (Russian is also acceptable but English is the default for prompt — character handles the language switch).

## 7. Memory types (V1 — single table, type-as-discriminator)

V1 keeps one table (`character_memories`) and uses `memory_type` to discriminate:

- `fact`, `preference` — **stable**. Counted in memos. Eligible for prompt.
- `event` — episodes. Eligible for prompt. Counted in memos (decision: yes for V1, since events anchor history).
- `emotion` — temporary. TTL 7 days via `consolidate-memories`. Eligible for prompt. NOT counted in memos. (Already partially behaves this way.)
- Reminders piggyback on `event` rows with `reminder_date`/`reminder_status` set. NOT counted in memos.

`Insights` (the analytics derived from integrations) live in a different system, not this table. Don't conflate.

**Memos counter rule** (the 🧠 N indicator in the UI): count rows where
```
archived_at IS NULL
AND memory_type IN ('fact', 'preference', 'event')
AND reminder_date IS NULL
```

## 8. Pin / unpin / restore RPCs

Three RPCs callable from Flutter (and exercised by Memory tab UI):

```sql
pin_memory(p_memory_id uuid)        -- sets pinned=true if user owns it AND tier allows
unpin_memory(p_memory_id uuid)      -- sets pinned=false
restore_archived_memory(p_memory_id uuid)  -- sets archived_at=NULL; archives the lowest-scored
                                            -- active row if at-cap to make room
```

`pin_memory` enforces tier-aware pin slots:
- counts user's current `pinned = true AND archived_at IS NULL` rows for the same character_id
- if at limit, returns an error code the client uses to surface the upgrade CTA
- pinning an archived memory implicitly restores it (sets `archived_at = NULL`) — but that may push active count over 50, so it must also archive lowest-scored active row to make room

All three RPCs are SECURITY DEFINER, run RLS-aware (caller must own the memory), and never modify other users' data.

## 9. Grandfathering existing data

Migration runs once after the schema migration:

1. For every (user_id, character_id) pair with > 50 active memories: archive (set `archived_at`) the lowest-scored excess so active count = 50.
2. No memories are deleted by this step. Everything is preserved.
3. Pinned defaults to `false` for all existing rows. Users start with empty pin slots. (No automatic pinning of "important" memories — let the user choose.)

## 10. Out of scope for V1

- Cross-character memory.
- Memory edit / forget UI from the user's side (V1 only allows pin/unpin/restore).
- Voice notes attached to memories.
- Per-character memory-importance overrides.
- Memory export.

## 11. Test surface

Per file:

- `system_prompt_builder.test.ts` — bucket function, timestamp injection in rendered prompt.
- New `memory_recall.test.ts` — pure scoring + selection function (no supabase mock); pinned-priority correctness; tie-breaks.
- `chat_helpers.test.ts` (or new) — `last_used_at` / `used_count` bump after a recall.
- New SQL tests via integration migrations or a small Deno test for the three RPCs (cap enforcement, archive-on-restore, ownership checks).
- `extract-memories` — archive-instead-of-delete path covered by an integration test or at minimum a dry-run unit on the eviction branch.
