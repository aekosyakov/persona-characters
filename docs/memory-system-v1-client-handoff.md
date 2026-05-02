# Memory System V1 — Flutter Client Handoff

**Status:** server-side shipped to production on 2026-05-02.
**Deploy:** migrations 00133–00137 applied; 24 edge functions redeployed; 479 active memories on prod, 0 archived (no grandfathering needed — no pair was over 50).
**Spec:** `docs/memory-system-v1-spec.md`. **Product bible:** `docs/persona-overview-v2.md` § 8.

This document is the contract between the server and the Flutter client. It tells the client team exactly what changed, what new APIs are available, and what the Memory tab should look like.

---

## TL;DR — what the client must do

1. **Update the Memory tab** to show three sections: Pinned, Active, Archive (collapsible).
2. **Add three actions:** pin, unpin, restore-from-archive — calls into three new RPCs.
3. **Display tier-aware pin slot count** (`Pinned N/{3 free | 10 plus | 30 pro}` per character).
4. **Memos counter** (the 🧠 N indicator on the chat header) is now stable-only — value comes from existing `dashboardStats.memories_count` field; just trust it (the formula changed server-side).
5. **Show timestamps on memory rows** if you want — server now stamps each row with `pinned`, `archived_at`, `last_used_at`, `used_count`.

Nothing else changes. The chat itself works exactly as before from the client's perspective — the model sees richer context but the UI doesn't need to know.

---

## Architecture (one sentence)

> A user has up to **50 active memories per character**, of which the model sees **the top 20 by score** each turn (pinned first, then by recency × importance × usage). Anything beyond the 50 cap is **archived**, not deleted; the user can browse the archive and restore. **Pinned slots** (3 / 10 / 30 by tier) are the only memory feature that varies by tier — total memory is the same for everyone (core intimacy never paywalled).

---

## Data model — `character_memories` row shape

The table already existed; V1 added four columns. Full row shape:

```dart
class CharacterMemory {
  String id;                  // uuid
  String userId;              // uuid (auth.users)
  String characterId;
  String memoryType;          // 'fact' | 'preference' | 'event' | 'emotion'
  String content;
  int importance;             // 1..10
  DateTime createdAt;

  // V1 new columns:
  bool pinned;                // default false
  DateTime? archivedAt;       // null = active, non-null = archived
  DateTime? lastUsedAt;       // null until first appearance in a chat turn
  int usedCount;              // default 0; bumped each time row is in active recall

  // Existing reminder columns (orthogonal to V1 archive lifecycle):
  DateTime? reminderDate;     // pending reminder this row carries
  String? reminderStatus;     // 'pending' | 'sent' | 'expired'

  // Existing 00035 column:
  String? category;           // legacy, redundant with memory_type — leave alone
}
```

**Active vs archived:**
- Active = `archivedAt == null`. Counts toward the 50-cap. Eligible for prompt injection.
- Archived = `archivedAt != null`. Does NOT count toward the 50-cap. Not injected into prompt. Visible in Memory tab Archive section. Restorable.

**Reminders:** rows where `reminderDate != null`. They piggyback on `memory_type = 'event'` but have their own lifecycle (`reminderStatus`). The Memory tab should NOT count or display reminders as "memos" — surface them in a separate "Upcoming reminders" section (existing behavior, no change).

---

## New RPCs (Flutter client calls these)

All three are `SECURITY DEFINER`. Caller passes its own user id explicitly (we use the service role pattern from migrations 00007/00008/00134). Authenticated clients can call them via `supabase.rpc(...)`.

### `pin_memory(p_user_id uuid, p_memory_id uuid)`

Pins a memory so it's always included in the model's recall (regardless of score). Tier-aware cap: 3 / 10 / 30 active pinned per `(user, character)`.

**Returns:** void.
**Raises:** `'memory_not_found'`, `'memory_archived'`, `'pin_slots_exceeded'` (all `SQLSTATE = 'P0001'`).

```dart
try {
  await supabase.rpc('pin_memory', params: {
    'p_user_id': userId,
    'p_memory_id': memoryId,
  });
} on PostgrestException catch (e) {
  switch (e.message) {
    case 'memory_not_found':
      // Memory doesn't exist or isn't owned by this user. Refresh list.
      break;
    case 'memory_archived':
      // The user is trying to pin an archived row.
      // Either restore first (call restore_archived_memory) or surface a
      // "Restore from archive to pin" CTA.
      break;
    case 'pin_slots_exceeded':
      // User is at their tier's pin slot cap.
      // Show: "You've used all 3 pin slots for Lena. Plus gets 10, Pro gets 30."
      // → upgrade CTA.
      break;
  }
}
```

**Idempotency:** re-pinning an already-pinned memory is a no-op (no error, no slot consumed).

### `unpin_memory(p_user_id uuid, p_memory_id uuid)`

Unpins a memory. Idempotent (no error on already-unpinned). Allowed on archived rows too (lets the user clean up pin state without restoring first).

**Returns:** void.
**Raises:** `'memory_not_found'`.

```dart
await supabase.rpc('unpin_memory', params: {
  'p_user_id': userId,
  'p_memory_id': memoryId,
});
```

### `restore_archived_memory(p_user_id uuid, p_memory_id uuid)`

Restores an archived memory to active. If the (user, character) is at the 50-cap, the lowest-scored non-pinned active memory is automatically archived to make room. **Pinned rows are never archived** by this path.

**Returns:** void.
**Raises:** `'memory_not_found'`, `'memory_not_archived'`.

```dart
try {
  await supabase.rpc('restore_archived_memory', params: {
    'p_user_id': userId,
    'p_memory_id': memoryId,
  });
} on PostgrestException catch (e) {
  if (e.message == 'memory_not_archived') {
    // The row is already active — refresh list, ignore.
  }
}
```

**Edge case the client should know about:** if all 50 active rows are pinned (rare — would need 30 Pro pins + 20 random other pinned somehow, basically impossible under the tier caps), the restore goes through and the active count becomes 51. The next archive sweep (consolidate-memories cron, daily 04:00 UTC) will NOT fix this — the user has to unpin something. Don't optimize for this case.

---

## Read API — listing memories

The Memory tab needs four queries:

### 1. Active, non-archived memories (the main list)

```dart
final memories = await supabase
  .from('character_memories')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .filter('archived_at', 'is', null)
  .filter('reminder_date', 'is', null)  // exclude reminders from "memos" list
  .order('pinned', ascending: false)    // pinned at top
  .order('importance', ascending: false)
  .limit(50);
```

### 2. Archived memories (for the Archive section)

```dart
final archived = await supabase
  .from('character_memories')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .not('archived_at', 'is', null)
  .filter('reminder_date', 'is', null)
  .order('archived_at', ascending: false);
```

### 3. Active counts (for the "N/50" badge)

```dart
final stats = await supabase.rpc('get_companion_dashboard_stats', params: {
  'p_character_id': characterId,
});
final memosCount = stats['memories_count'] as int;  // already stable-only
```

The dashboard RPC's `memories_count` field is now spec § 7 compliant: counts only `(memory_type IN ('fact','preference','event') AND archived_at IS NULL AND reminder_date IS NULL)`. Use this value directly for the 🧠 indicator. Don't recompute on the client.

### 4. Pin-slot count (for the "Pinned N/3" badge)

```dart
final pinnedCount = await supabase
  .from('character_memories')
  .select('id', count: CountOption.exact, head: true)
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .eq('pinned', true)
  .filter('archived_at', 'is', null);
```

The denominator (3 / 10 / 30) comes from the user's `subscription_tier`. You probably already have that in your auth state — just hardcode the mapping client-side OR read from the server config (we don't currently expose it, but a simple `SELECT subscription_tier` works).

---

## UI structure (recommended)

This mirrors `docs/persona-overview-v2.md` § 8 Memory dashboard:

```
┌─ Memory ────────────────────────────────────┐
│  Active 38/50                              │
│  Pinned 2/3   [Free | Plus 10 | Pro 30]    │
│  +4 archived                                │
│                                             │
│  Pinned (amber accent)                      │
│   📌 You moved to Berlin — 2 weeks ago      │
│      [Unpin]                                │
│   📌 You like Riverpod — last week          │
│      [Unpin]                                │
│                                             │
│  Facts                                      │
│   • You have a cat named Pixel — today      │
│      [Pin]                                  │
│   ...                                       │
│                                             │
│  Preferences                                │
│   ...                                       │
│                                             │
│  Events                                     │
│   ...                                       │
│                                             │
│  ▾ Archive (4)                              │
│   • You felt overwhelmed by the move        │
│      archived a while back                  │
│      [Restore]                              │
│   ...                                       │
└─────────────────────────────────────────────┘
```

**Group active rows by `memoryType`** (Pinned / Facts / Preferences / Events). Hide Emotions from the Memory tab (they're TTL'd by the consolidate cron and don't represent stable knowledge).

**Show relative timestamps** ("today", "last week", "2 weeks ago", "last month", "2 months ago", "a while back"). The exact bucket boundaries match the prompt format — see `docs/memory-system-v1-spec.md` § 6 if you want the same labels.

**Pinned section is always at top with amber accent.** The product bible's mockup uses an amber border to signal "this is something Lena always remembers."

**Pin slot badge** turns red/disabled when at-cap. Tap to surface the upgrade CTA (Plus = 10 slots, Pro = 30).

**Archive section is collapsible**, hidden by default. Restore button on each archived row → calls `restore_archived_memory`.

---

## Tier-aware constants

Pin slots scale by tier; nothing else does. Mapping:

| Tier         | Pin slots | Total stored | Active recall |
|--------------|-----------|--------------|---------------|
| `free`       | 3         | 50           | top 20 by score |
| `plus`       | 10        | 50           | top 20 by score |
| `unlimited`  | 30        | 50           | top 20 by score |

These are **per character**, not globally. A free user can pin 3 memories with each character independently.

The "20 in active recall" is a server-side prompt-budget thing. The client never needs to compute it — just know that even if a user has 50 active memories, the model only sees 20 per turn.

---

## Behavior changes the client should be aware of

### 1. Memos counter shrinks for some users

Pre-V1, the memos count was every row in `character_memories` (including emotions, reminders, archived rows once those existed). Post-V1, it's spec § 7: only `(fact|preference|event)` AND `archived_at IS NULL` AND `reminder_date IS NULL`.

For a user who had 30 facts + 5 emotions + 3 reminders, the counter goes from 38 → 30. **This is intentional.** The client should not assert monotonic growth on this value.

### 2. Free-tier nudge fires later

Pre-V1: free user got "you've reached the memory cap, upgrade to Plus" nudge at 15 memories. Post-V1: nudge fires at 50. Same `memoryNudge` flag in the chat-stream response payload — no client change needed.

### 3. Chat reply shape unchanged

The chat reply payload structure is the same. The model just sees more contextful memory injection in the system prompt (bucketed timestamps, score ranking, pinned priority). From the client's perspective, replies look the same.

### 4. New columns visible in API responses

If you `SELECT *` on `character_memories`, you'll now get `pinned`, `archived_at`, `last_used_at`, `used_count` in the row. Update your model class. None are required for existing flows — only for the new Memory tab UI.

### 5. Realtime / Realtime subscriptions

No realtime events are emitted on `character_memories` (only `messages`). Client must refetch after each pin / unpin / restore RPC call to update its view. The RPCs are fast (<100ms) so this is fine UX-wise.

---

## Error handling cookbook

```dart
// Pinning at cap
try {
  await pinMemory(...);
} on PostgrestException catch (e) {
  if (e.message == 'pin_slots_exceeded') {
    showUpgradeCta(currentTier: tier, limit: pinLimitForTier(tier));
  } else if (e.message == 'memory_archived') {
    showRestoreThenPinDialog(memory);
  } else if (e.message == 'memory_not_found') {
    refreshMemoryList();  // probably stale list
  } else {
    rethrow;
  }
}

// Restore at cap (the implicit "free a slot" path runs server-side, no client error)
await supabase.rpc('restore_archived_memory', params: {...});
// → On success, refetch both active and archived lists. The lowest-scored
//   active row may have moved into archived to make room.
```

---

## What V1 does NOT include (V1.5+)

These are explicitly out of scope. Don't build the UI assuming they exist:

- **Manual edit / forget UI** for memories. The user can pin / unpin / restore but cannot edit the content text or delete. Server-side enforcement is implicit (no edit RPC exists).
- **Cross-character memory.** Each character has its own memory pool; no "shared facts" feature.
- **Memory export / import.**
- **Voice notes attached to memories.**
- **Per-character pin slot overrides** (e.g., "primary character gets 10 slots even on free"). Pin slots are uniform per tier across all characters.

---

## Reference paths in the server repo

For client engineers who want to read the server side:

| Concept | Server file |
|---|---|
| Schema columns | `supabase/migrations/00133_memory_v1_schema.sql` |
| Usage-bump RPC | `supabase/migrations/00134_memory_v1_rpcs_recall.sql` |
| Pin/unpin/restore RPCs + scoring helper | `supabase/migrations/00135_memory_v1_pin_rpcs.sql` |
| Dashboard memos count | `supabase/migrations/00136_dashboard_memos_count.sql` |
| Grandfathering (one-time data move) | `supabase/migrations/00137_memory_v1_grandfather.sql` |
| Pure scoring + bucket + selection | `supabase/functions/_shared/memory_recall.ts` |
| Pure eviction picker | `supabase/functions/_shared/memory_eviction.ts` |
| Tier limits + recall budget | `supabase/functions/_shared/config.ts` (`MEMORY_CAP`, `PINNED_SLOTS`, `ACTIVE_RECALL_LIMIT`) |
| Chat path recall + bump | `supabase/functions/_shared/chat_core.ts` |
| Prompt rendering with timestamps | `supabase/functions/_shared/system_prompt_builder.ts` |
| Spec | `docs/memory-system-v1-spec.md` |
| Product bible | `docs/persona-overview-v2.md` § 8 |

---

## Smoke checklist for the client team

When you build the Memory tab, smoke-test these scenarios against the deployed prod:

1. **Pin within cap.** Pin a memory; refresh; verify badge shows N+1.
2. **Pin at cap.** Free user, pin 3 memories. Try a 4th → expect `pin_slots_exceeded` and the upgrade CTA.
3. **Pin archived row.** Try to pin an archived memory → expect `memory_archived`. Surface "Restore first" UX.
4. **Unpin.** Unpin a pinned row; refresh; verify badge shows N-1 and amber accent gone.
5. **Restore from archive (room available).** Active count = 30. Restore → active becomes 31, archive count drops by 1.
6. **Restore from archive (at cap).** Active count = 50. Restore → some other low-score active row moves to archive automatically. Active stays 50, archive net change = 0.
7. **Memos counter sanity.** A user with mixed types (5 facts, 3 prefs, 2 events, 4 emotions, 1 reminder, 2 archived) → memos counter shows `5 + 3 + 2 = 10`. Not 17.
8. **Chat still works.** Send messages, verify replies stream normally. Pin a memory, send another message — the model should reference the pinned content if it's relevant.

---

## Contact

Server-side questions → this repo's CLAUDE.md + the spec doc (`docs/memory-system-v1-spec.md`).
Server changes since deploy → check `git log` after merge commit on `main`.
