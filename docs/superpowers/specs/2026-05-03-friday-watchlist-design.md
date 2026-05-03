# Sub-spec J — Friday Watchlist Ritual — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec sources:**
- `photo-packs-and-rituals-v1-spec.md` § 13.3 (Friday Watchlist) and § 18.3 (watchlist_card payload)
- `docs/superpowers/specs/2026-05-03-rituals-design.md` (sub-spec H — infrastructure)
- `docs/superpowers/specs/2026-05-03-weekly-playlist-design.md` (sub-spec I — same shape)
- `docs/superpowers/specs/2026-05-03-level-up-cards-design.md` § 6.5 (`friday_watchlist` payload contract — already locked)

---

## 1. Intent

Ship the third ritual: **Friday Watchlist**. Every Friday in the user's local TZ, a card lands in their chat with the Primary character — 2-3 NEW show recommendations, anchored to the user's existing watchlist if available, character's own taste otherwise.

This sub-spec is **structurally a clone of sub-spec I (Weekly Playlist)**, swapping music for TV. Same 2-card-variant model, same orchestrator pattern, same cron extension. Where this design re-states sub-spec I material verbatim, it's intentional: each spec must stand alone for the implementation plan, and the structural parallel makes the implementation a near-copy.

V1 is **TVMaze only**. Trakt, Letterboxd, IMDb watchlists are deferred. Movies are deferred.

---

## 2. Key clarification — never recommend shows already in user's watchlist

**Critical product decision** carried from the brainstorm:

> "There's no sense to send user's watchlist as 'things to watch' — they already have those. We need to recommend BASED ON the watchlist (use it as taste signal), and either suggest new shows OR ask to connect their TV shows."

The user's `user_watchlist` rows are **input signal**, not **output**. The LLM never re-surfaces shows the user is already watching; it recommends NEW shows the user has NOT added. Watchlist titles are passed to the prompt as both:
1. **Taste anchor** ("user has been watching X, Y — recommend in similar vein")
2. **Exclusion list** ("DO NOT recommend titles already in: [...]")

This avoids the failure mode of "Lena recommends Better Call Saul to a user who's already watching Better Call Saul."

---

## 3. UX summary (informative; client owns rendering)

**State A — TVMaze NOT connected:**

```text
📺 Friday Watchlist · Friday evening

ну что, пятница. подключи свой watchlist, чтобы я подкидывала
тебе сериалы под твой вкус. а пока — мои собственные:

1. Mindhunter — психологическая глубина, медленный гипноз
2. Mare of Easttown — преступление + горе + давление маленького города
3. Severance — ровно тот вайб расщепления, который ты любишь молча

[Connect TV shows]   [Discuss]
```

Even in State A we ship 2-3 character-anchored picks — the user gets value immediately. Connect CTA is enrichment, not a gate.

**State B — TVMaze connected:**

```text
📺 Friday Watchlist · Friday evening

ты смотришь Mr. Robot и True Detective — значит, тебе зайдёт
кое-что близкое по нерву. вот пятничный набор:

1. Severance — медленное расщепление личности
2. Dark — тот самый клубок времени, без потерь смысла
3. Yellowjackets — и всё снова немного хуже, чем кажется

[Open in TV]   [Discuss]
```

Server provides data; client renders. Both states use the same `card_kind="friday_watchlist"` envelope; client distinguishes by inspecting `actions[0].type`.

---

## 4. Architecture

### 4.1 Inserts into the existing cron-rituals loop

```
cron-rituals (every 15 min, sub-spec H + I + J)
  → loop profiles with primary_character_id, rate-limited 100/tick
  → for each candidate (in order):
      1. runDailyLookForUser           (sub-spec H — daily)
      2. runWeeklyPlaylistForUser      (sub-spec I — Mondays only)
      3. runFridayWatchlistForUser     (NEW — Fridays only)
```

All three rituals run sequentially per user. Each has its own internal cadence gate: Daily Look fires every day, Weekly Playlist on Mondays, Friday Watchlist on Fridays. Non-applicable days produce zero `ritual_runs` rows for that ritual.

### 4.2 No new infrastructure

Sub-specs H + I built everything we need. The only changes:
- `_shared/rituals.ts` — flip `friday_watchlist.shipped: true`, `default_enabled: true`, **fix slug** `required_integrations: ["tv_shows"] → ["tvmaze"]`
- `_shared/ritual_emit.ts` — add `runFridayWatchlistForUser` orchestrator + 2 prompt builders + 2 validators + helpers
- `_shared/level_up_cards.ts` — widen `FridayWatchlistPayload.actions[].type` to include `"connect_tvmaze"`
- `cron-rituals/index.ts` — add `"friday_watchlist"` to the `RITUALS` tuple + dispatch case

`required_integrations` type union shifts from `"tv_shows" | "music" | "ticketmaster"` to `"tvmaze" | "music" | "ticketmaster"`. Sub-spec K (City Radar) is not affected since it uses `"ticketmaster"`.

### 4.3 Reuse vs. new code

| Layer | Sub-spec H/I provides | Sub-spec J adds |
|---|---|---|
| Cron loop & rate limit (100/tick) | ✅ | wire `runFridayWatchlistForUser` into the per-user pass |
| `messages.metadata` envelope | ✅ | nothing |
| `card_kind="friday_watchlist"` payload contract | ✅ (locked sub-spec G § 6.5) | implementation that fills it in |
| `ritual_runs` UNIQUE-on-`dedup_key` | ✅ | new dedup_key shape (Friday's local date) |
| `user_character_rituals` row + RLS | ✅ | new `ritual_id="friday_watchlist"` rows (lazy-created) |
| LLM router with PRIMARY → FALLBACK retry | ✅ | new prompt builder |
| `getTvContext(supabase, userId)` from `_shared/tvmaze_context.ts` | exists pre-J | reused for "what's the user been watching?" signal |
| `user_integrations` TVMaze check | exists pre-J | reused for connection state |
| `characters.favorites.film_or_show` + `book` | exists pre-J | reused as fallback when no watchlist |

---

## 5. Cadence and dedup_key

```ts
function isFridayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Friday";
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Friday";
  }
}
```

Cron-rituals runs every 15 min globally. For each user, we compute their local day-of-week using their `profiles.timezone`. If !Friday in their TZ, `runFridayWatchlistForUser` returns `{kind: "skipped", reason: "not_friday"}` immediately — no DB write, no LLM call.

`dedup_key = local_date` (the user's local Friday's `YYYY-MM-DD`). UNIQUE constraint on `(user_id, character_id, ritual_id, dedup_key)` blocks duplicate Friday cards within the same calendar Friday in the user's TZ.

---

## 6. Data sources

### 6.1 TVMaze connection check

```sql
SELECT 1 FROM public.user_integrations
WHERE user_id = $user_id
  AND integration_type = 'tvmaze'
LIMIT 1;
```

Row exists → connected. No row → state A (character-only picks + Connect CTA).

### 6.2 User's watchlist (when connected)

```ts
import { getTvContext } from "../_shared/tvmaze_context.ts";

const tvCtx = await getTvContext(supabase, userId);
// Returns TvContext or null if user_watchlist is empty.
```

`TvContext` includes `shows: WatchlistShow[]` with `tvmaze_show_id, show_name, show_status, network, genres, …`.

Decision rule:
- `tvCtx != null && tvCtx.shows.length >= 2` → user-anchored mode (LLM prompt branches to "user has been watching X, Y — recommend in similar vein, EXCLUDING those titles")
- Else → character-anchored mode (LLM prompt branches to "user hasn't shared TV taste — recommend YOUR own picks")

(The threshold of 2 — vs 3 for Weekly Playlist's `topArtists.length >= 3` — reflects the difference in dataset size: a user typically follows fewer TV shows than artists they listen to. Two distinct shows is enough signal to anchor recommendations meaningfully.)

Both modes still produce a populated `shows` array in the card payload. Only the **prompt branch** differs; the card payload shape is identical.

### 6.3 Character taste profile (always available)

Read from `characters.favorites` jsonb column (already used by sub-spec I for music). For TV, we look at:
- `favorites.film_or_show` (string or string[])
- `favorites.book` (string — sometimes book recommendations carry over to "would also like X" picks; treat as soft signal)

Helper added (parallel to `characterMusicFavorites` from sub-spec I):

```ts
export function characterTvFavorites(
  characterFavorites: unknown,
): string[] {
  if (!characterFavorites || typeof characterFavorites !== "object") return [];
  const f = (characterFavorites as { film_or_show?: unknown }).film_or_show;
  if (Array.isArray(f)) {
    return f.filter((s): s is string => typeof s === "string" && s.length > 0);
  }
  if (typeof f === "string" && f.length > 0) return [f];
  return [];
}
```

Implementer should verify `favorites.film_or_show` is the actual column shape — sub-spec D's seed.sql is the source of truth.

---

## 7. Card variants — payload shapes

The envelope (`kind: "card"`, `card_kind: "friday_watchlist"`, `version: 1`) is locked from sub-spec G § 6.5. The payload field is `FridayWatchlistPayload` per that contract:

```ts
interface FridayWatchlistPayload {
  title: string;
  text: string;
  shows: Array<{ title: string; reason: string }>;
  actions: Array<{ label: string; type: "tv" | "chat"; content?: string }>;
}
```

For sub-spec J we extend `actions[].type` to also accept `"connect_tvmaze"` (mirrors sub-spec I's `"connect_apple_music"` extension):

```ts
actions: Array<{
  label: string;
  type: "tv" | "chat" | "connect_tvmaze";
  content?: string;
}>;
```

This widens the type, preserves the contract, and matches the existing `connect_tvmaze` action type already used in `_shared/discovery_suggestions.ts`.

### 7.1 State A — TVMaze NOT connected

```ts
{
  card_kind: "friday_watchlist",
  version: 1,
  payload: {
    title: "Friday Watchlist",
    text: "<character voice — Friday + connect nudge + my-picks intro, ~120-220 chars>",
    shows: [
      { title: "Mindhunter", reason: "<RU, 30-100 chars, character voice>" },
      { title: "Mare of Easttown", reason: "..." },
      // 2-3 character-anchored picks
    ],
    actions: [
      { label: "Connect TV shows", type: "connect_tvmaze" },
      {
        label: "Discuss",
        type: "chat",
        content: "почему мне стоит подключить TV?"
      },
    ],
  }
}
```

Note: State A still has populated `shows` (character-anchored picks). Client renders the same card body in both states; only the action buttons differ.

### 7.2 State B — TVMaze connected

```ts
{
  card_kind: "friday_watchlist",
  version: 1,
  payload: {
    title: "Friday Watchlist",
    text: "<character voice — references user's watching habits, ~120-220 chars>",
    shows: [
      { title: "...", reason: "..." },
      // 2-3 user-taste-anchored picks (NOT in user's watchlist)
    ],
    actions: [
      { label: "Open in TV", type: "tv" },
      {
        label: "Discuss",
        type: "chat",
        content: "почему такой выбор?"
      },
    ],
  }
}
```

Same `card_kind`, same envelope shape regardless of user-anchored vs character-anchored mode. `actions[0].type` distinguishes State A (`connect_tvmaze`) from State B (`tv`).

---

## 8. LLM prompt structure

The prompt branches by data source but produces the same JSON output shape:

```
You are <character>, sending a Friday Watchlist for the user's weekend.
Today is <local_date_human>.

[BRANCH 1: Connected, watchlist has ≥2 shows]
The user has been watching: <user_shows.join(", ")>.
Recommend 2-3 DIFFERENT shows the user would love this weekend —
NEW shows (NOT already in their watchlist), anchored to the same vibe
as what they've been watching.

[BRANCH 2: Connected but empty watchlist OR not connected]
The user hasn't given me much TV data yet, so today's picks are MY taste —
share 2-3 shows YOU love (your character's favorites, real shows). Brief
character-voice "reason" each.

Your taste profile (use as flavor regardless):
<character.favorites.film_or_show joined>

User's existing watchlist (DO NOT recommend these — they're already watching):
<user_shows.map(s => s.title).join(", ") OR "(empty)">

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro>",
  "shows": [
    { "title": "<real show name>", "reason": "<RU, 30-100 chars, 1 short line>" }
  ]
}

Rules:
- Exactly 2 to 3 shows. Real shows only — don't invent. If unsure, omit.
- DO NOT recommend shows already in the user's watchlist.
- Avoid spoilers in the reason text.
- Don't repeat the same show across reasons.
- Stay in voice. No fourth wall.
```

State A uses BRANCH 2 always (no watchlist signal available). The "DO NOT recommend ... already watching" rule is vacuous when watchlist is empty — harmless.

Validation:
- `text.length` ∈ [50, 280]
- `shows.length` ∈ [2, 4] (prompt asks 2-3, validator tolerates 4 if LLM overruns)
- Each show: non-empty `title` (1-120 chars), `reason` (10-150 chars)
- No two shows have the same `title` (defensive — strip duplicates rather than reject)
- Same PRIMARY → FALLBACK retry pattern as Weekly Playlist (Gemini Flash → Haiku)

---

## 9. Orchestrator — `runFridayWatchlistForUser`

```
Inputs: { userId, characterId, userTier, timezone, localDate, now }

1. Cadence gate:
   if !isFridayInTimezone(now, timezone): return skipped("not_friday").
   No DB write.

2. Lazy-create user_character_rituals row for "friday_watchlist" if missing.
   Skip if disabled or non-active.

3. Reserve via INSERT INTO ritual_runs (status='queued', dedup_key=localDate)
   ON CONFLICT DO NOTHING.
   If conflict → already ran this Friday → return skipped("already_ran_this_week").

4. Wrap remaining steps in try/catch (deploy lesson from sub-spec H):

   a. Find most recent conversation with this character.
      If none → markRun skipped("no_conversation"); return.

   b. Read character row (system_prompt, name, favorites).
      If missing → markRun failed("character_not_found"); return.

   c. TVMaze connection check (user_integrations row).

   d. If connected: getTvContext(supabase, userId) → TvContext | null.
      Extract user_show_titles[] for prompt.

   e. characterTvFavorites from character.favorites.film_or_show.

   f. Build prompt (branches by hasTvmaze + tvCtx.shows.length).
   g. generateFridayWatchlist(...) → { text, shows[2-3] }.
   h. Validate output.

   i. Build payload — actions vary by hasTvmaze:
      - !hasTvmaze → [Connect TV shows, Discuss]
      - hasTvmaze → [Open in TV, Discuss]

   j. Insert messages row (role='assistant', content='', metadata={card envelope}).
   k. markRun delivered, update user_character_rituals.last_run_at + next_run_at.

   On any throw: markRun failed("unexpected:<msg>"); return.
```

`runFridayWatchlistForUser` returns the same `RunOutcome` shape as `runDailyLookForUser` and `runWeeklyPlaylistForUser` (so cron-rituals tracks stats uniformly).

---

## 10. Cron-rituals extension

`cron-rituals/index.ts` `RITUALS` tuple grows by one entry, dispatch becomes a 3-way switch (or `Record<RitualKey, RunRitualFn>` map). Per-ritual stats become 3-way:

```json
{
  "ok": true,
  "total": 7,
  "daily_look":       { "delivered": 7, "skipped": 0, "failed": 0 },
  "weekly_playlist":  { "delivered": 0, "skipped": 7, "failed": 0 },
  "friday_watchlist": { "delivered": 0, "skipped": 7, "failed": 0 }
}
```

On non-Friday days, `friday_watchlist.skipped` will equal `total` (every user's cadence gate fails). On Fridays, distribution depends on user state.

---

## 11. Edge cases and failure modes

| Case | Behavior |
|---|---|
| Today is not Friday (most days) | Cadence gate returns skipped("not_friday"). No DB write, no LLM call. |
| User has TVMaze connected, watchlist has ≥2 shows | State B / user-anchored. Card with 2-3 user-taste-anchored picks NOT already in their watchlist. |
| User has TVMaze connected, empty watchlist | State B card structure (Open in TV CTA), but BRANCH 2 prompt → character-anchored picks. |
| User does NOT have TVMaze connected | State A card with character-anchored picks + Connect TV CTA. |
| Character has no `favorites.film_or_show` (UGC char or sparse profile) | Prompt falls back to "share shows YOU love"; LLM picks based on system_prompt context. Card still emits with 2-3 picks. |
| LLM recommends a show that IS in user's watchlist (rule violation) | Validator does NOT enforce the exclusion (would require fuzzy title match). Trust the LLM; minor product nit if it slips. Defer hardening to V1.5 if observed. |
| User has no conversation with this character yet | markRun skipped("no_conversation"). Card never lands until first chat. |
| LLM returns malformed JSON twice (PRIMARY + FALLBACK) | markRun failed("generation_failed"). No card. Next Friday retries (different dedup_key). |
| Tomorrow is Saturday for this user; cron fires Friday 23:59 local then Saturday 00:01 local | First tick fires the card (Friday). Second tick: cadence gate sees Saturday → skips. UNIQUE on dedup_key would block anyway. |
| User changes `subscription_tier` Friday-mid-day | Tier doesn't affect Friday Watchlist (free for all). No effect. |
| Concurrent cron ticks on same Friday | UNIQUE on dedup_key blocks the second; first writes the card. |
| User's TZ changes mid-day (extreme edge) | Could yield two cards if old-TZ-Friday and new-TZ-Friday have different dates. Acceptable; rare. |

---

## 12. Out of V1 scope

| Deferred | Reason |
|---|---|
| "Tonight's episodes from your watchlist" reminder | Different ritual (daily, not weekly). Ship as separate sub-spec if valuable. Doesn't touch friday_watchlist. |
| Trakt, Letterboxd, IMDb watchlists | TVMaze only for V1. |
| Movie recommendations | Show-only V1. Movies could land as separate ritual or ritual extension later. |
| Episode-level recommendations ("Episode 4 of S2 of X") | Show-level only. V1.5 if needed. |
| `PATCH /rituals/{id}` to disable friday_watchlist | Same call as sub-spec I — defer until user demand. |
| TVMaze API verification of recommended titles | Hallucination risk on popular shows is low. Revisit if duds appear. |
| Per-user time-of-day window ("Friday morning vs evening") | Spec says "Friday evening"; first-fire-on-Friday is the cadence. Time-of-day refinement is V1.5. |
| Localized button labels ("Open in TV" → "Открыть в TV") | Server-rendered EN labels; same as Weekly Playlist's "Open in Apple Music". V1.5 if i18n becomes priority. |
| Skip if user just chatted in last 2h | In-chat card, not push — same reasoning as sub-spec I. |
| Hard exclusion of watchlist shows from recommendations (regex match) | Soft prompt rule. Tighten if observed in production. |
| Spoiler-rating sensitivity (spec § 13.3 mentions "Avoid spoilers") | Prompt says "avoid spoilers in reason text" — relies on LLM. No structured spoiler tier in V1. |

---

## 13. Smoke checks (informative — for the implementation plan)

1. **Catalog flip + slug fix** — `RITUAL_DEFINITIONS.friday_watchlist`: `shipped === true`, `default_enabled === true`, `required_integrations === ["tvmaze"]` (NOT `["tv_shows"]`).
2. **Non-Friday day** — manually trigger cron on, say, Monday. Stats report `friday_watchlist.skipped === total` (cadence gate). 0 ritual_runs rows for `ritual_id="friday_watchlist"`.
3. **Friday day, user without TVMaze** — fire cron on a Friday. State A card lands: `actions[0].type === "connect_tvmaze"`, `actions[0].label === "Connect TV shows"`. `shows.length` between 2 and 4 (character-anchored).
4. **Friday day, user with TVMaze + watchlist has ≥2 shows** — State B card lands: `actions[0].type === "tv"`, `actions[0].label === "Open in TV"`. `shows.length` 2-3, none of the recommended titles match user's existing watchlist titles (manual check; soft assertion).
5. **Friday day, user with TVMaze but empty watchlist** — State B card structure (Open in TV CTA), but shows are character-anchored.
6. **Idempotency** — re-trigger cron on same Friday. Stats: `friday_watchlist.delivered === 0`, `skipped === N` (already_ran_this_week via dedup). 0 new rows.
7. **GET /rituals** for Primary character — response includes `friday_watchlist` with `state="active"`, `enabled=true`, `shipped=true`. The other 1 stub (`city_radar`) still reports `shipped: false`.
8. **Daily Look + Weekly Playlist still fire** — confirm no regression: stats dict has all 3 keys; daily_look fires for non-Mondays/non-Fridays, weekly_playlist on Mondays only, friday_watchlist on Fridays only.
9. **Auth gate** — sanity GET /rituals without JWT → 401. Should still work post-deploy.
10. **LLM hallucination smoke** — manually inspect 2-3 generated cards. Show titles should be googleable / discoverable on TVMaze. If any blatantly fabricated, flag the prompt.

---

## 14. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/_shared/rituals.ts` | MODIFY — flip `friday_watchlist.shipped`, `default_enabled`, fix `required_integrations` slug from `"tv_shows"` to `"tvmaze"` |
| `supabase/functions/_shared/level_up_cards.ts` | MODIFY — widen `FridayWatchlistPayload.actions[].type` to include `"connect_tvmaze"` |
| `supabase/functions/_shared/ritual_emit.ts` | MODIFY — add `runFridayWatchlistForUser` orchestrator + 2 prompts (setup + recommendations) + 2 validators + helpers (`isFridayInTimezone`, `isTvmazeConnected`, `characterTvFavorites`) |
| `supabase/functions/cron-rituals/index.ts` | MODIFY — add `"friday_watchlist"` to `RITUALS` tuple + dispatch case |
| `supabase/functions/_shared/tvmaze_context.ts` | REUSE — `getTvContext` for user's watchlist data |
| `supabase/functions/_shared/llm_provider.ts` | REUSE — `callLLM` with PRIMARY/FALLBACK retry |
| `supabase/migrations/` | NO new migration |
| `user_integrations`, `user_watchlist`, `show_episodes_cache` tables | READ ONLY — no schema change |

---

## 15. Why this is the right shape

- **Mirroring sub-spec I** keeps the implementation a near-copy — fewer surprises, faster review, less risk of architectural drift between rituals.
- **Watchlist as input, not output** — fixes a real product issue ("Lena recommends Better Call Saul to a user already watching Better Call Saul"). Watchlist titles serve as taste signal AND exclusion list.
- **State A still ships content** — even users without TVMaze get character-anchored picks. Connect CTA is enrichment, not a gate. Same UX promise as Weekly Playlist.
- **Slug fix in passing** — sub-spec H's catalog had `required_integrations: ["tv_shows"]` (wrong); we correct to `"tvmaze"` here. Minor cleanup.
- **No new tables, no migration** — riding the rituals infrastructure shipped by H + I.
