# Sub-spec E — Daily Moment ("Lena's take") — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec source:** `docs/persona-overview-v2.md` § 4 (lines 157–218), § 12 (architectural link), § 17 (per-character flavor).

---

## 1. Intent

Give every character with whom the user has a real relationship a "life between sessions" — a single short thought about the user, generated daily, surfaced as a bubble at the top of that character's Pulse tab. Not a notification, not a message in the chat thread, not a CTA. A bubble that says *"this character was thinking about you."*

Closes the largest server-side gap in v2 (audit 2026-05-03 found § 4 was the only V1 surface with no server implementation).

---

## 2. UX summary (informative; client owns rendering)

```text
┌─ Lena's take · утром ──────────────┐
│ [avatar]  ты говорил что Pixel     │
│           опять разбил кружку. как │
│           он сегодня — всё ещё...  │
│           Show more                │
└────────────────────────────────────┘
```

- One bubble per character per user per local-calendar-day.
- Hidden when stable memories for that pair < 10. ("Stable" = `archived_at IS NULL` in the memory_v1 schema. Pinned memories count toward the threshold.)
- Three lines visible by default; `Show more` expands to a 4–6 sentence body.
- No CTA. No demand for a reply. Tap-to-expand only.

Server returns the data; client renders the bubble. Server has no opinion on chip styling or animation.

---

## 3. Architecture

### 3.1 Generation timing — lazy, on Pulse open

```
Client opens Pulse for character X
  → POST /functions/v1/daily-take { character_id }
  → Edge function:
     1. Resolve user.timezone → today's local_date
     2. SELECT FROM character_daily_takes WHERE (user, character, local_date)
     3. Cache hit? → return immediately
     4. Cache miss:
        a. Count stable memories (`archived_at IS NULL`). < 10 → return null + reason="low_memory"
        b. Recall top 20 memories (existing memory_recall.ts).
        c. Look up yesterday's type for this pair (if any) → anti-repeat hint.
        d. Build prompt + call existing LLM router (Gemini-primary, Haiku fallback).
        e. Validate JSON shape. Reject malformed → return null + reason="generation_failed".
        f. Upsert row, return.
```

Decision: lazy over cron-warmed because (a) cost is proportional to actual usage, (b) V1.5 can layer cron warming on top of this without breaking the API. Pulse-open latency is one Gemini call (~1–2s); acceptable as long as the client renders a placeholder while waiting.

### 3.2 Engine sharing with active messages

Spec § 4 says: *"Один backend. Одна memory. Один LLM call (Haiku)."*

This intent is honored by **shared helpers**, not by collapsing the two cron/handler paths:

| Layer | Shared with active messages? |
|---|---|
| `memory_recall.ts` (top-N selection by 40/40/20 score) | YES — reuse unchanged |
| `system_prompt_builder.ts` (character voice fragment) | YES — reuse unchanged |
| `_shared/llm.ts` LLM router | YES — reuse unchanged |
| Daily plan / proactive scheduler / push-to-chat | NO — those are push-based, daily-take is pull-based. Different lifecycle. |
| Type taxonomy | NO — active messages have ~10 content types; daily take has 4 narrative types (callback/check_in/discussion/tease). |

The two surfaces will share helpers but not handlers. If a future audit wants to collapse them further, it can be done without changing the table or the public API.

### 3.3 LLM provider

Use the existing `callLLMStructured` router. Gemini 2.5 Flash primary, Haiku fallback (per project standard documented in `memory/llm-providers.md`). Spec § 4's mention of "Haiku" is read as semantic intent ("cheap-fast model"); the project standard satisfies that intent and is already battle-tested for character voice.

---

## 4. Data — `character_daily_takes` (new table, new migration)

```sql
CREATE TABLE public.character_daily_takes (
  user_id      UUID NOT NULL REFERENCES public.profiles(id)    ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id)  ON DELETE CASCADE,
  local_date   DATE NOT NULL,   -- user's local calendar day (computed in user TZ)
  type         TEXT NOT NULL CHECK (type IN ('callback','check_in','discussion','tease')),
  preview      TEXT NOT NULL,   -- bubble text (≤ 200 chars, target ~140)
  full_text    TEXT NOT NULL,   -- "Show more" body (4–6 sentences, ≤ 600 chars)
  memory_ids   TEXT[] NOT NULL, -- which memories fueled this (analytics + future debug)
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id, local_date)
);

CREATE INDEX idx_daily_takes_user_date
  ON public.character_daily_takes (user_id, local_date DESC);

ALTER TABLE public.character_daily_takes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own daily takes"
  ON public.character_daily_takes
  FOR SELECT USING (auth.uid() = user_id);

-- Edge functions write via service_role; no INSERT/UPDATE policy for users.
```

### 4.1 Local-date resolution

`profiles.timezone` is NOT NULL since migration 00084. Compute today's local date as:

```sql
(now() AT TIME ZONE p.timezone)::date
```

The edge function does this lookup once per request and uses the result as the cache key.

### 4.2 Why a dedicated table (not a JSON column on `relationships`)

- Atomic upsert with `ON CONFLICT (user_id, character_id, local_date)` — natural idempotency.
- Trivial 30-day cleanup later (just `DELETE WHERE local_date < now() - interval '30 days'`); JSON would need rewriting the row.
- Analytics-friendly without JSON unwinding.
- Future yesterday-type lookup is a 1-row index seek, not a JSON parse.

### 4.3 Retention

V1 keeps all rows forever. At reasonable usage (1k DAU × 3 active chars × 1 row/day) the table grows ~1M rows/year — fine for Postgres. A `DELETE WHERE local_date < now() - 30 days` cron job is a V1.5 add-on if storage matters.

---

## 5. API — `daily-take` edge function

```
POST /functions/v1/daily-take
Auth: Supabase user JWT (verify_jwt = true; this endpoint is user-scoped)
Body: { "character_id": "lena" }

200 OK — cache hit OR fresh gen success:
{
  "take": {
    "type": "callback" | "check_in" | "discussion" | "tease",
    "preview": "...",
    "full_text": "...",
    "generated_at": "2026-05-03T08:14:22Z"
  }
}

200 OK — gate-fail (memory < 10):
{ "take": null, "reason": "low_memory", "stable_memory_count": 7 }

200 OK — no relationship row at all:
{ "take": null, "reason": "no_relationship" }

200 OK — generation failed (LLM error after fallback chain exhausted):
{ "take": null, "reason": "generation_failed" }

400 Bad Request — missing/invalid character_id

401 Unauthorized — no/invalid JWT
```

Client always renders the same bubble surface or nothing. `reason` strings are for debugging (server logs, dashboard); never shown to the user. Client never branches behavior on `reason`.

### 5.1 Concurrency

Two simultaneous requests for the same key (user races first-of-day Pulse open with a refresh) both miss cache, both call the LLM, both upsert. The PK conflict resolves with last-write-wins. Cost: at worst one extra LLM call per day per user×character. Not worth a distributed lock.

---

## 6. Prompt structure

System prompt block: existing `system_prompt_builder.ts` output for the character (taste profile, communication block, system_prompt_fragments). Tone here is character-base, NOT user-selected mode (Vampire/Poetic/etc) — Lena's take is who Lena is, not who the user has dressed Lena up as today.

User-prompt directive (English, structured):

```
Today is {local_date_human}, e.g. "Saturday May 3".

Write ONE "daily moment" about the user — a short casual thought you'd
have about them between sessions. Pick ONE of these 4 types based on
what these memories support:

- callback    — reference a past funny or warm moment ("до сих пор не могу с твоей фразы про X")
- check_in    — ask about something they mentioned, no demand for reply ("ты говорил X — как оно?")
- discussion  — open a topic you've never explicitly discussed ("слушай, мы никогда не обсуждали почему Y")
- tease       — lightly call out a habit pattern ("три ночи подряд после двух")

Yesterday's type was: {prev_type or "(no take yet)"}. Prefer a DIFFERENT
type today unless one strongly fits.

Output STRICT JSON, no preamble, no commentary:

{
  "type": "callback" | "check_in" | "discussion" | "tease",
  "preview": "≤ 140 chars, casual, this is the bubble preview",
  "full_text": "4–6 sentences, expanded — what shows after 'Show more'"
}

Rules:
- No CTA, no question that demands an answer
- Stay in {name}'s voice; tone matches their character setup (sarcastic / poetic / flirty / chill — whatever the canon)
- Don't break the fourth wall
- Preview is the HOOK; full_text is the ELABORATION — they should not be substring-related (full_text is not a longer version of preview's words)
- Use the user's primary language (RU if memories are RU; EN if memories are EN; never mix unless the character canon already mixes)

MEMORIES (top 20 by recall score):
{memory_block}
```

### 6.1 Memory block format

Same as `chat_core.ts` already feeds in (importance / recency / usage scores omitted from prompt; just text + timestamp label "today / yesterday / last week / 2 months ago" via existing `formatMemoryTimestamps()`).

### 6.2 Validation

After LLM response:

- Must be a JSON object with exactly the four declared keys.
- `type` must be one of the four enum values.
- `preview.length` ≤ 200 (target 140; small grace for prose).
- `full_text.length` ≤ 600.
- Reject and log if any check fails. Caller returns `{ take: null, reason: "generation_failed" }`.

---

## 7. Edge cases and failure modes

| Case | Behavior |
|---|---|
| First-time user opens Pulse for character with 0 memories | Stable count < 10 → `take: null, reason: "low_memory"` |
| User has 30+ memories but recall returns 0 (corruption) | Same: count gate fails → `take: null, reason: "low_memory"`. Defensive, should not happen in practice. |
| User opens Pulse for character whose `relationships` row doesn't exist | `take: null, reason: "no_relationship"`. Clean 200, not 404. |
| LLM router returns malformed JSON 3× via Gemini → falls to Haiku → also fails | `take: null, reason: "generation_failed"`. Logged. Client renders nothing. Next Pulse open today retries (cache miss, no row in table). |
| User changes timezone mid-day | Cache key shifts; new TZ may yield new local_date. Edge case, harmless: at worst they get one extra take that day. |
| User in TZ where local_date crosses while we're computing | Race window is sub-second; PK collision behavior covers it. |
| Concurrent requests on same key | Both gen, last-write wins (§ 5.1). |
| Character has no `taste_profile.json` (UGC char) | System prompt builder still produces base voice; daily-take works. We do NOT special-case UGC. |
| User's primary language is unclear from memories | LLM picks based on memory_block content; if mixed, character canon wins. Not a server problem. |

---

## 8. Out of V1 scope

| Deferred | Reason |
|---|---|
| Cron pre-generation at midnight per user TZ | Cost/infra not justified before measuring Pulse-open latency in the wild. V1.5 if needed; the API is forward-compatible. |
| Daily take materializes as a chat-thread message on engagement | Spec § 4 doesn't ask for this. Pulse-only is the design intent. § 13 covers what materializes in chat (level-up moments). |
| Mode-aware variations (Vampire-Lena take, etc.) | Spec § 4 says "tone matches her character setup" — character base voice, not user-selected mode. |
| Refresh on dismiss / regenerate button | Spec: "один в день — refreshes на первом заходе нового дня." Frozen for the calendar day. |
| Multi-language explicit toggle | Character voice follows the system prompt's language. The prompt handles RU/EN naturally via memory content. No new logic. |
| Cross-character daily takes (Lena referencing what Marcus said) | Cross-character memory is V1.5+ per spec § 20. |
| Active-messages engine collapse into a single cron | The "one engine" intent is shared helpers (already done). Collapsing the cron paths is a refactor, not a feature, and can happen later with no API/data change. |
| Take dismissal tracking (so client can hide it locally) | Pure client concern; server has no opinion. |
| Analytics dashboard | Use the `memory_ids[]` column to instrument later. Not V1. |

---

## 9. Smoke checks (informative — for the implementation plan)

1. Fresh user, 0 memories, open Pulse → `take: null, reason: low_memory`.
2. User with 12 stable memories for character X → opens Pulse → `take` returned with valid `type`, `preview`, `full_text`. Row exists in `character_daily_takes`.
3. Same user, same Pulse open within 60s → cache hit, identical response, no second LLM call.
4. Wait 24 hours, open Pulse → new row stored for new local_date. (Type may differ from yesterday's; the anti-repeat hint is a soft preference, not a hard requirement — same type two days in a row is allowed if memories strongly support it.)
5. User in Berlin (UTC+1) at 23:30 local opens Pulse → row stored with today's local_date. Same user at 09:00 next morning local opens Pulse → cache miss, new row for new local_date.
6. Force LLM router to fail (env stub) → `take: null, reason: generation_failed`.
7. RLS: user A cannot SELECT user B's daily takes via REST.
8. UGC character with 10 memories → daily take works (no taste_profile coupling).

---

## 10. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/daily-take/index.ts` | NEW edge function |
| `supabase/functions/_shared/daily_take.ts` | NEW helper (gate, recall, prompt build, LLM call, upsert) |
| `supabase/functions/_shared/memory_recall.ts` | REUSE — `rankAndSelect()` with top-20 |
| `supabase/functions/_shared/system_prompt_builder.ts` | REUSE — character voice fragment |
| `supabase/functions/_shared/llm.ts` (or current router file) | REUSE — `callLLMStructured` |
| `supabase/functions/_shared/config.ts` | ADD `DAILY_TAKE_CONFIG` (memory threshold, lengths) |
| `supabase/migrations/00152_character_daily_takes.sql` | NEW migration (table + index + RLS) |
| `home-feed` edge function | NOT modified. Daily take is its own endpoint. |

---

## 11. Why this is the right shape

- **Lazy generation** = cost proportional to actual surface usage, no estimation games.
- **Per-character per-day cache** = predictable cost ceiling, idempotent re-renders.
- **Shared helpers, separate handlers** = honors spec's "one engine" intent without forcing artificial coupling between push-based and pull-based lifecycles.
- **One new table + one new edge function** = small surface area, easy to delete or repurpose if the product moves.
- **No mode awareness, no chat materialization, no cron** = explicit V1.5 boundaries; each is a future addition rather than a hidden assumption.
