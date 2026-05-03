# Sub-spec K — City Radar Ritual — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec sources:**
- `docs/persona-overview-v2.md` § 12 (rituals catalog) and § 18 (event_card payload)
- `docs/superpowers/specs/2026-05-03-rituals-design.md` (sub-spec H — infrastructure)
- `docs/superpowers/specs/2026-05-03-weekly-playlist-design.md` (sub-spec I — first ritual instance)
- `docs/superpowers/specs/2026-05-03-friday-watchlist-design.md` (sub-spec J — closest analogue)
- `docs/superpowers/specs/2026-05-03-level-up-cards-design.md` § 6.5 (`city_radar` payload contract — defined here for the first time)

---

## 1. Intent

Ship the fourth ritual: **City Radar**. Every Thursday in the user's local TZ, a card lands in the chat with the Primary character — 1-3 nearby live events (concerts, sports, arts) within 100km of the user's city, filtered by the user's Ticketmaster category preferences and (for music) weighted by their top artists.

Structurally close to sub-specs I + J. Differs in three substantive ways:
1. **Geographic gate**: requires `profiles.city_lat`/`city_lon`. Without it, no events are possible — the card collapses to a CTA-only variant.
2. **Cross-week re-surface prevention**: same Coachella will still be on sale next Thursday. The orchestrator records surfaced `event_id`s in a per-user-character ring buffer to avoid recommending the same event repeatedly.
3. **Three-state machine** instead of two (J's `connected` vs `not_connected`). City + Ticketmaster setup are presented as a single product surface (per the integration UI), but the underlying schema has two independent gates: city set vs. categories set.

V1 is **Ticketmaster only**. Other event sources (Songkick, Eventbrite, Resident Advisor) deferred.

---

## 2. Key clarifications

### 2.1 Card-source vs. existing Ticketmaster integration tile

The Ticketmaster integration screen **already** surfaces "lena's pick" event cards — that's an always-on browse surface. **City Radar is different**: it's a Thursday push *into chat*, with a character-voiced wrapper, a small (1-3) curated set, and a conversational CTA. They share a backend (`findNearbyEvents`) and visual language but live in different surfaces. City Radar should never be a duplicate of what the integration tile shows; it's the curated weekly digest.

### 2.2 City + Ticketmaster as one product surface

UI-wise, the Ticketmaster integration card displays both the connection state ("Connected · Music · Utrecht"). Schema-wise: city lives on `profiles.city/city_lat/city_lon`, categories on `user_integrations.context_data.categories: string[]`. The City Radar orchestrator treats them as a single "ready" gate: ready ⟺ `city_lat IS NOT NULL` AND `city_lon IS NOT NULL`. Whether or not Ticketmaster integration is connected separately, the geographic gate is what blocks event lookup.

### 2.3 Re-surface prevention via ring buffer

Sub-spec J's analogue ("never recommend shows already in user's watchlist") used the `user_watchlist` table as the exclusion list. K has no such persistent user-curated list. Instead, the orchestrator stores the last 50 surfaced `event_id`s in `user_character_rituals.context_data.surfaced_event_ids[]` (a JSONB array on the existing infrastructure table). On each Thursday tick, candidate events are filtered against this list before being passed to the LLM.

This is the **A2** option from the brainstorm: keep schema unchanged, scope per-user-character (which is fine since users have one Primary). If a future sub-spec needs cross-character or cross-ritual exclusion, graduate to a dedicated `ritual_surfaced_events` table.

---

## 3. UX summary (informative; client owns rendering)

**State A — Not ready (no city set):**

```text
🎟️ City Radar · Thursday

похоже, я ещё не знаю, где ты. подключи Ticketmaster и выбери город —
буду подкидывать тебе живое каждую четверг.

[Connect Ticketmaster]   [Discuss]
```

State A ships **NO events** — only the CTA + character-voice nudge. Per user's product call: "if no city set — no list, only CTA button to set up city." Without lat/lon we genuinely can't query Ticketmaster.

**State B — Ready, no Ticketmaster categories set:**

```text
🎟️ City Radar · Thursday

вот что вообще шевелится у тебя в Утрехте на этой неделе. что-то
из этого может зацепить, что-то — нет:

1. The Aces · Feb 17 · Melkweg — приятный indie-pop, рядом
2. Nederlands Kamerorkest · Feb 19 · TivoliVredenburg — камерный вечер
3. EK Korfbal · Feb 21 · Galgenwaard — местная экзотика, если без скуки

[Open Ticketmaster]   [Discuss]
```

**State C — Ready, Ticketmaster categories set (typical case):**

```text
🎟️ City Radar · Thursday

ты слушаешь Daft Punk и Justice — а у нас в Утрехте кое-что в нерве:

1. Pyxls · Apr 18 · Melkweg — рок с резким уклоном в электронику
2. TUL8TE · May 3 · Melkweg — на этой неделе, странная маска и качающий
   синтипоп
3. Justice (announced) · Sep 14 · Ziggo Dome — да, ТЕ САМЫЕ

[Open Ticketmaster]   [Discuss]
```

Server provides data; client renders. All three states use the same `card_kind="city_radar"` envelope; client distinguishes by inspecting `actions[0].type` and the `events` array length.

---

## 4. Architecture

### 4.1 Inserts into the existing cron-rituals loop

```
cron-rituals (every 15 min, sub-spec H + I + J + K)
  → loop profiles with primary_character_id, rate-limited 100/tick
  → for each candidate (in order):
      1. runDailyLookForUser           (sub-spec H — daily)
      2. runWeeklyPlaylistForUser      (sub-spec I — Mondays only)
      3. runFridayWatchlistForUser     (sub-spec J — Fridays only)
      4. runCityRadarForUser           (NEW — Thursdays only)
```

All four rituals run sequentially per user. Each has its own internal cadence gate. Non-applicable days produce zero `ritual_runs` rows for that ritual.

### 4.2 No new infrastructure

Sub-specs H + I + J built everything we need. The only changes:
- `_shared/rituals.ts` — flip `city_radar.shipped: true`, `default_enabled: true`. Update cadence from `event_based` to `weekly { day_of_week: 4 }` (Thursday) — overrides the original v1 spec stub.
- `_shared/level_up_cards.ts` — define `CityRadarPayload` (new card kind not yet in this file).
- `_shared/ritual_emit.ts` — add `runCityRadarForUser` orchestrator + prompt builder + validator + helpers.
- `cron-rituals/index.ts` — add `"city_radar"` to the `RITUALS` tuple + 4th switch arm.

No migrations, no new tables. `user_character_rituals.context_data` is already JSONB and untyped, so `surfaced_event_ids` lands there without schema work.

### 4.3 Reuse vs. new code

| Layer | Sub-spec H/I/J provides | Sub-spec K adds |
|---|---|---|
| Cron loop & rate limit (100/tick) | ✅ | wire `runCityRadarForUser` into the per-user pass |
| `messages.metadata` envelope | ✅ | nothing |
| `card_kind="city_radar"` payload contract | not yet — define here in `level_up_cards.ts` | new `CityRadarPayload` type |
| `ritual_runs` UNIQUE-on-`dedup_key` | ✅ | new dedup_key shape (Thursday's local date) |
| `user_character_rituals` row + RLS | ✅ | new `ritual_id="city_radar"` rows (lazy-created); use `context_data.surfaced_event_ids` for ring buffer |
| LLM router with PRIMARY → FALLBACK retry | ✅ | new prompt builder |
| `findNearbyEvents()` from `_shared/concert_context.ts` | exists pre-K | reused as the candidate-event source |
| `deriveTopArtists()` from `_shared/music_patterns.ts` | exists pre-K | reused as the music taste signal in State C |
| `user_integrations` Ticketmaster check | exists pre-K | reused for category prefs |
| `profiles.city_lat`/`city_lon` | exists pre-K | reused as the geographic gate |

---

## 5. Cadence and dedup_key

```ts
function isThursdayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Thursday";
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Thursday";
  }
}
```

Cron-rituals runs every 15 min globally. For each user, we compute their local day-of-week using their `profiles.timezone`. If !Thursday → `runCityRadarForUser` returns `{kind: "skipped", reason: "not_thursday"}` immediately. No DB write. No external API calls.

`dedup_key = local_date` (the user's local Thursday's `YYYY-MM-DD`). UNIQUE constraint on `(user_id, character_id, ritual_id, dedup_key)` blocks duplicate Thursday cards within the same calendar Thursday.

---

## 6. Data sources

### 6.1 Geographic gate (the "ready" check)

```sql
SELECT city, city_lat, city_lon, timezone
FROM public.profiles
WHERE id = $user_id;
```

`city_lat IS NULL OR city_lon IS NULL` → State A (no events; CTA only). Even legacy users with `city='utrecht'` but null lat/lon (geocoder never ran) collapse to State A — we need numeric coordinates for the 100km radius search.

### 6.2 Ticketmaster category preferences

```sql
SELECT context_data
FROM public.user_integrations
WHERE user_id = $user_id
  AND integration_type = 'ticketmaster'
LIMIT 1;
```

`context_data.categories: string[]` is the prefs surface. Empty/absent array → State B (general events). Non-empty → State C (filtered events). Valid values: `"music"`, `"sports"`, `"arts"`.

### 6.3 Music taste signal (only when "music" is in categories)

```ts
import { deriveTopArtists } from "../_shared/music_patterns.ts";
const topArtists = await deriveTopArtists(supabase, userId);
// string[] of recent top artists, or [] if listening history empty
```

Used to bias music event candidates: events whose `name` mentions a top artist rank higher. If the user's top artists are empty, music events are still surfaced unweighted — same as Apple Music sub-spec I's character-anchored fallback.

### 6.4 Candidate events

```ts
import { findNearbyEvents } from "../_shared/concert_context.ts";
const events = await findNearbyEvents({
  lat: city_lat,
  lon: city_lon,
  categories,            // [] for State B; user's array for State C
  topArtists,            // [] unless State C with "music"
  radiusKm: 100,
  daysAhead: 30,
});
// returns Array<{ event_id, name, date, venue_name, category, url, … }>
```

This wraps Ticketmaster Discovery API. Existing helper from sub-spec K's predecessor work — we reuse as-is. If the array is empty after the radius/category filter, we still ship the card with whatever the LLM produces from `[]` (which is "no events found this week" — see Edge cases § 11).

### 6.5 Ring buffer — surfaced events exclusion

`user_character_rituals.context_data.surfaced_event_ids: string[]` (last 50 event IDs surfaced for this user × character × ritual). On each Thursday tick:

```ts
// Read existing surfaced set
const surfaced: string[] = ucr?.context_data?.surfaced_event_ids ?? [];

// Filter candidates
const fresh = events.filter(e => !surfaced.includes(e.event_id));

// After delivery, append + truncate to last 50
const newSurfaced = [...surfaced, ...delivered.map(e => e.event_id)].slice(-50);
await supabase.from("user_character_rituals")
  .update({ context_data: { ...existing, surfaced_event_ids: newSurfaced } })
  .eq(...);
```

50 IDs ≈ ~1 KB — negligible. Roll-off after ~17 weeks at 3 events/Thursday means a long-running event re-emerges as recommendable after roughly 4 months. Acceptable.

---

## 7. Card variants — payload shapes

Define new `CityRadarPayload` in `_shared/level_up_cards.ts`:

```ts
export interface CityRadarPayload {
  title: string;
  text: string;
  events: Array<{
    name: string;
    date: string;        // YYYY-MM-DD or human-readable per LLM
    venue: string;
    reason: string;
    url?: string;        // Ticketmaster event URL when available
  }>;
  actions: Array<{
    label: string;
    type: "ticketmaster" | "chat" | "connect_ticketmaster";
    content?: string;
  }>;
}
```

Type union:
- `"ticketmaster"` — open Ticketmaster integration tile (State B, State C)
- `"connect_ticketmaster"` — open Ticketmaster connect flow (State A)
- `"chat"` — quote-and-send into chat (Discuss button)

### 7.1 State A — not ready

```ts
{
  card_kind: "city_radar",
  version: 1,
  payload: {
    title: "City Radar",
    text: "<RU, ~120-220 chars, character voice — Thursday + connect nudge>",
    events: [],     // empty by design
    actions: [
      { label: "Connect Ticketmaster", type: "connect_ticketmaster" },
      {
        label: "Discuss",
        type: "chat",
        content: "почему мне стоит подключить Ticketmaster?",
      },
    ],
  },
}
```

Empty `events` array is the State A signal for the client. Client renders only the CTA cluster.

### 7.2 State B — ready, no categories

```ts
{
  card_kind: "city_radar",
  version: 1,
  payload: {
    title: "City Radar",
    text: "<RU, character voice — references city + 'general scan' tone>",
    events: [
      { name: "...", date: "2026-05-08", venue: "...", reason: "...", url: "..." },
      // 1-3 events
    ],
    actions: [
      { label: "Open Ticketmaster", type: "ticketmaster" },
      { label: "Discuss", type: "chat", content: "почему такой выбор?" },
    ],
  },
}
```

### 7.3 State C — ready, with categories (typical)

Same shape as State B, but `text` and `events[].reason` reference the user's categories / top artists explicitly ("ты слушаешь Daft Punk — а у нас тут …").

---

## 8. LLM prompt structure

Single prompt builder, branches internally on `state ∈ {A, B, C}`:

```
You are <character>, sending the user's weekly City Radar for the upcoming weekend.
Today is <local_date_human>, in <city>.

[STATE A: no city/lat-lon set]
You DON'T know the user's city yet. Write a 1-2 sentence Thursday nudge in
character voice asking them to set up Ticketmaster + city. NO events.
Output: { "text": "<RU 80-180 chars>", "events": [] }.

[STATE B: city set, no Ticketmaster category prefs]
The user is in <city>. Here are the candidate live events nearby (next 30 days):
<events_block>
Write a "general scan" Thursday card in character voice — 1-3 events the user
might enjoy. Don't pretend to know their taste; the tone is "here's what's
moving this week."

[STATE C: city + categories]
The user is in <city>. Their picked Ticketmaster categories: <categories>.
Their recent top artists: <topArtists or "(none)">.
Candidate events nearby (already filtered to their categories):
<events_block>
Write a Thursday City Radar in the character's voice. Pick 1-3 events that fit
the user's taste — reference their categories or top artists when natural.
Make the reasons feel like the character chose them (not a search result list).

Output STRICT JSON only:

{
  "text": "<RU primary, 100-220 chars, character voice intro>",
  "events": [
    {
      "name": "<exact event name from candidates>",
      "date": "<exact date from candidates>",
      "venue": "<exact venue from candidates>",
      "reason": "<RU, 30-100 chars, character voice>"
    }
    // 0-3 entries
  ]
}

Rules:
- Pick from the provided candidates ONLY. Never invent an event.
- 0 events allowed (only when candidates list is empty).
- For State A, events MUST be empty.
- Reason is short — one sharp line, in character.
- Stay in voice. No fourth wall.
- Don't repeat the same event twice.
```

Validation:
- `text.length` ∈ [50, 280]
- `events.length` ∈ [0, 4] (asks 0-3, tolerates 4)
- For State A: `events.length === 0` enforced
- For States B/C: each event has non-empty `name` (1-200 chars), `date` (1-40 chars), `venue` (1-150 chars), `reason` (10-150 chars)
- Each `name`+`date` must match a candidate (defensive — strip non-matches; if `events.length` drops below 1 in a populated state, fall back to "show first 1-3 candidates with placeholder reasons")
- No duplicate `(name, date)` pairs
- Same PRIMARY → FALLBACK retry pattern as Weekly Playlist (Gemini Flash → Haiku)

---

## 9. Orchestrator — `runCityRadarForUser`

```
Inputs: { userId, characterId, userTier, timezone, localDate, now }

1. Cadence gate:
   if !isThursdayInTimezone(now, timezone): return skipped("not_thursday").
   No DB write.

2. Lazy-create user_character_rituals row for "city_radar" if missing.
   Skip if disabled or non-active.

3. Reserve via INSERT INTO ritual_runs (status='queued', dedup_key=localDate)
   ON CONFLICT DO NOTHING.
   If conflict → already ran this Thursday → skipped("already_ran_this_week").

4. Wrap remaining steps in try/catch (deploy lesson from sub-specs H + I + J):

   a. Find most recent conversation with this character.
      If none → markRun skipped("no_conversation"); return.

   b. Read character row (system_prompt, name, favorites).
      If missing → markRun failed("character_not_found"); return.

   c. Read profile row (city, city_lat, city_lon).
      State derivation:
        - city_lat == null OR city_lon == null → STATE_A
        - else: read user_integrations.ticketmaster
          - row.context_data.categories == [] OR row missing → STATE_B
          - row.context_data.categories != [] → STATE_C

   d. Read user_character_rituals.context_data.surfaced_event_ids[] (or [])

   e. Fetch events:
        - STATE_A: []
        - STATE_B: findNearbyEvents({lat, lon, categories: [], …, radiusKm: 100, daysAhead: 30})
        - STATE_C: same + categories from prefs + topArtists if "music" in cats
      Filter out surfaced_event_ids. Cap to top 12 candidates (LLM input bound).

   f. Build prompt (single builder; branches internally on state).
   g. generateCityRadar(...) → { text, events[0-3] }.
   h. Validate output.

   i. Build payload — actions vary by state:
      - STATE_A → [Connect Ticketmaster, Discuss]
      - STATE_B/C → [Open Ticketmaster, Discuss]

   j. Insert messages row (role='assistant', content='', metadata={card envelope}).
   k. markRun delivered with output_type="event_card", output_payload=payload.
   l. Update user_character_rituals.context_data.surfaced_event_ids:
      append delivered events' IDs, truncate to last 50.
      Update last_run_at, next_run_at = next-Thursday-noon-UTC.

   On any throw: markRun failed("unexpected:<msg>"); return.
```

Returns the same `RunOutcome` shape as the other three orchestrators (cron-rituals tracks stats uniformly).

---

## 10. Cron-rituals extension

`cron-rituals/index.ts` `RITUALS` tuple grows by one entry, dispatch becomes a 4-way switch. Per-ritual stats become 4-way:

```json
{
  "ok": true,
  "total": 7,
  "daily_look":       { "delivered": 7, "skipped": 0, "failed": 0 },
  "weekly_playlist":  { "delivered": 0, "skipped": 7, "failed": 0 },
  "friday_watchlist": { "delivered": 0, "skipped": 7, "failed": 0 },
  "city_radar":       { "delivered": 0, "skipped": 7, "failed": 0 }
}
```

On non-Thursday days, `city_radar.skipped === total`. On Thursdays, distribution depends on user state.

---

## 11. Edge cases and failure modes

| Case | Behavior |
|---|---|
| Today is not Thursday (most days) | Cadence gate returns skipped("not_thursday"). No DB write, no API call. |
| User has no city / null lat-lon | STATE_A. Card with empty `events` + Connect CTA. |
| User has city but no Ticketmaster integration | STATE_B (general events). |
| User has Ticketmaster but no categories picked | STATE_B (general events). |
| User has Ticketmaster + categories | STATE_C (filtered events). |
| `findNearbyEvents` returns [] (small market, no upcoming events) | LLM produces 0 events; card shows `text` only with CTA. Acceptable; rare in big cities. |
| All candidate events are in `surfaced_event_ids` (every nearby event already pushed) | Same as the empty-candidates case: 0 events, text-only card. Will resolve as new events drop or ring buffer ages out. |
| Ticketmaster API timeout / 5xx | `findNearbyEvents` returns []. Same as empty case. Failed-to-fetch errors are logged but not treated as failures (the card still ships). |
| User has ZERO `top_artists` in music_listening_history but "music" is a category | STATE_C with `topArtists: []` — Ticketmaster query falls back to general music events; LLM doesn't reference any specific artist. Same UX promise as Weekly Playlist's empty-data fallback. |
| Concurrent cron ticks on same Thursday | UNIQUE on dedup_key blocks the second; first writes the card. |
| User changes city Thursday-mid-day | Could land card with old city's events if cron-1 fires before edit and dedup blocks cron-2. Acceptable; rare. |
| `surfaced_event_ids` jsonb column mutation race | Read-modify-write; last writer wins. Dedup is best-effort, not strict. Acceptable since the card itself is dedup'd by `ritual_runs` UNIQUE. |
| LLM returns malformed JSON twice (PRIMARY + FALLBACK) | markRun failed("generation_failed"). Next Thursday retries (different dedup_key). |
| User on subscription_tier "free" | Free for all (no tier gate). Same as I/J. |

---

## 12. Out of V1 scope

| Deferred | Reason |
|---|---|
| `event_based` cadence (fire when a hot event drops) | Spec stub had this, but Thursday-fixed cadence is simpler and predictable. Revisit if user feedback says "it should hit when something cool announces." |
| Cross-character or cross-ritual surfaced-events store | Per-user-character ring buffer is fine for V1. Graduate to a dedicated table if multiple rituals start needing it. |
| Saving "I'm interested" / "Remind me" state | Out of scope — that lives on the existing Ticketmaster integration tile (the screenshot's "Remind me" button). Card's CTA opens the integration, where Remind-me lives. |
| Ticket purchase deep-link | URL is included in the payload when available; client decides how to render. No purchase-side changes here. |
| Multi-city / travel mode ("I'll be in NYC next weekend") | V1 reads `profiles.city_lat/city_lon` only. Travel mode = V1.5+. |
| Localized labels ("Open Ticketmaster" → RU) | Server emits EN labels; same as I/J. V1.5 if i18n becomes priority. |
| Top-artist similarity ranking ("you like Daft Punk → Justice is similar") | Light prompt-level "weight by name overlap" only. Real similarity scoring is V2. |
| Songkick / Eventbrite / RA event sources | Ticketmaster only V1. |
| Skip card if user just chatted in last 2h | In-chat card, not push — same reasoning as I/J. |
| Fuzzy event-name dedup against surfaced_event_ids | Strict string match on `event_id`. If Ticketmaster issues two IDs for the same effective event (rare), we may re-surface. Acceptable. |

---

## 13. Smoke checks (informative — for the implementation plan)

1. **Catalog flip** — `RITUAL_DEFINITIONS.city_radar`: `shipped === true`, `default_enabled === true`, `cadence: { type: "weekly", day_of_week: 4 }`. Currently `event_based` + `shipped: false`.
2. **Non-Thursday day** — manually trigger cron on any other weekday. Stats: `city_radar.skipped === total`. 0 ritual_runs rows for `ritual_id="city_radar"`.
3. **Thursday, user with NO city set** — STATE_A card lands: `events: []`, `actions[0].type === "connect_ticketmaster"`. `text` is character voice nudge to set up.
4. **Thursday, user with city + no Ticketmaster** — STATE_B card lands: 0-3 events, `actions[0].type === "ticketmaster"`. Events are general (any category).
5. **Thursday, user with city + Ticketmaster + ["music"]** — STATE_C card lands: 0-3 events, all music category. If user has top_artists, card text or reasons reference at least one.
6. **Thursday, user with categories but small/empty market** — STATE_C structure (Open Ticketmaster CTA), but `events` may be 0-1. Card still ships.
7. **Idempotency** — re-trigger cron on same Thursday for same user. Stats: `city_radar.delivered === 0`, `skipped === N` (already_ran_this_week via dedup). 0 new rows.
8. **Re-surface prevention** — synthetic test: force two consecutive Thursdays for the same user. Verify second Thursday's `events[].event_id` does NOT overlap with first Thursday's. Inspect `user_character_rituals.context_data.surfaced_event_ids`.
9. **GET /rituals** for Primary character — response includes `city_radar` with `state="active"`, `enabled=true`, `shipped=true`. All four rituals now show `shipped: true`.
10. **No regression** — Daily Look, Weekly Playlist, Friday Watchlist still fire on their respective days. Stats dict has all 4 keys.
11. **Auth gate** — sanity GET /rituals without JWT → 401.
12. **LLM event-name veracity** — manually inspect 2-3 generated cards. Event names should match Ticketmaster Discovery results (no hallucination beyond candidates).

---

## 14. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/_shared/rituals.ts` | MODIFY — flip `city_radar.shipped`, `default_enabled`, `cadence` (event_based → weekly Thursday) |
| `supabase/functions/_shared/level_up_cards.ts` | MODIFY — add `CityRadarPayload` interface + export |
| `supabase/functions/_shared/ritual_emit.ts` | MODIFY — add `runCityRadarForUser` orchestrator + `markCityRun` helper + prompt builder + validator + helpers (`isThursdayInTimezone`, `deriveCityRadarState`, `loadSurfacedEventIds`, `appendSurfacedEventIds`) |
| `supabase/functions/cron-rituals/index.ts` | MODIFY — add `"city_radar"` to `RITUALS` tuple + dispatch case |
| `supabase/functions/_shared/concert_context.ts` | REUSE — `findNearbyEvents` for candidate fetch |
| `supabase/functions/_shared/music_patterns.ts` | REUSE — `deriveTopArtists` for music weighting |
| `supabase/functions/_shared/llm_provider.ts` | REUSE — `callLLM` with PRIMARY/FALLBACK retry |
| `supabase/migrations/` | NO new migration |
| `profiles`, `user_integrations`, `user_character_rituals.context_data` | READ + WRITE (context_data ring buffer); no schema change |

---

## 15. Why this is the right shape

- **Mirroring sub-specs I + J** keeps the implementation a near-copy — fewer surprises, faster review, consistent operational shape.
- **Ring buffer in `context_data`** avoids a new table for the lifetime of V1. Trivially graduates to a dedicated table later if needed.
- **3-state machine matches user mental model**: not-set-up vs. set-up-roughly vs. set-up-with-prefs. The screenshot's UI already conflates city + Ticketmaster as one product surface; we follow that lead in CTA copy while keeping schema gates independent.
- **No migration** — riding the rituals infrastructure shipped by H + I + J. Lowest possible blast radius.
- **Cadence-fixed Thursday** — predictable for both implementation (clone of I/J) and users ("I get my weekend events on Thursday"). Defers the more complex `event_based` cadence to V1.5+.
