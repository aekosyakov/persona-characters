# City Radar Ritual Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the fourth ritual — City Radar — by extending sub-specs H + I + J infrastructure. Thursdays in the user's local TZ produce a chat card with 1-3 nearby live events curated to the user's Ticketmaster category prefs and top artists. State A (no city/lat-lon) is a CTA-only card with no events; States B (no categories) and C (with categories) ship 1-3 events with a re-surface ring buffer.

**Architecture:** Flip `RITUAL_DEFINITIONS.city_radar` to `shipped: true, default_enabled: true, cadence: { weekly day_of_week: 4 }` (override the sub-spec H stub which had `event_based`). Add `CityRadarPayload` to `_shared/level_up_cards.ts`. Extend `_shared/concert_context.ts` to expose Ticketmaster `event.id` and accept a categories override. Add `runCityRadarForUser` orchestrator to `_shared/ritual_emit.ts` (mirrors `runFridayWatchlistForUser`). Extend `cron-rituals/index.ts` `RITUALS` tuple to include `"city_radar"` (4-way switch).

**Tech Stack:** TypeScript / Deno (edge functions), Postgres / Supabase, Gemini Flash → Haiku fallback (existing LLM router), Ticketmaster Discovery API (existing integration).

**Spec:** `docs/superpowers/specs/2026-05-03-city-radar-design.md` (sub-spec K).

---

## Task 1: Catalog flip — `_shared/rituals.ts`

**Files:**
- Modify: `supabase/functions/_shared/rituals.ts` — flip `city_radar.shipped`, `default_enabled`, and replace `cadence`

Sub-spec H stubbed City Radar with `cadence: { type: "event_based", max_freq_days: 7 }, default_enabled: false, shipped: false`. Per the brainstorm, V1 ships with `cadence: { type: "weekly", day_of_week: 4 }` (Thursday). Note that `RitualDefinition.cadence` already supports `{ type: "weekly", day_of_week: number }` (used by Weekly Playlist + Friday Watchlist), so no type change is needed.

- [ ] **Step 1: Locate the entry**

```bash
grep -n "city_radar" supabase/functions/_shared/rituals.ts
```

Expected: hits in the union type (if any) and the `RITUAL_DEFINITIONS` map.

- [ ] **Step 2: Apply the change**

In `supabase/functions/_shared/rituals.ts`, find the `city_radar` entry inside `RITUAL_DEFINITIONS`:

```ts
  city_radar: {
    id: "city_radar",
    title: "City Radar",
    title_ru: "City Radar",
    icon: "🎟️",
    category: "events",
    cadence: { type: "event_based", max_freq_days: 7 },
    required_integrations: ["ticketmaster"],
    requires_city: true,
    output_type: "event_card",
    default_enabled: false,
    primary_only: true,
    tier_required: "free",
    shipped: false,
  },
```

Change to:

```ts
  city_radar: {
    id: "city_radar",
    title: "City Radar",
    title_ru: "City Radar",
    icon: "🎟️",
    category: "events",
    cadence: { type: "weekly", day_of_week: 4 },   // ← was event_based
    required_integrations: ["ticketmaster"],
    requires_city: true,
    output_type: "event_card",
    default_enabled: true,                          // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: true,                                  // ← was false
  },
```

`day_of_week: 4` is Thursday (Sunday=0, Monday=1, …, Thursday=4, Friday=5). Verify by inspecting `friday_watchlist.cadence.day_of_week === 5` and `weekly_playlist.cadence.day_of_week === 1` in the same file.

Leave all other ritual entries (`daily_look`, `weekly_playlist`, `friday_watchlist`) unchanged.

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/rituals.ts`
Expected: no errors. `RitualDefinition.cadence` already accepts `{ type: "weekly"; day_of_week: number }`, so the literal change type-checks.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/rituals.ts
git commit -m "$(cat <<'EOF'
_shared/rituals.ts: flip city_radar to shipped + Thursday weekly

Sub-spec K: City Radar ritual goes live.

- shipped=true makes cron-rituals fire it (after orchestrator wiring
  lands in subsequent tasks)
- default_enabled=true matches Daily Look + Weekly Playlist + Friday
  Watchlist auto-on-for-Primary behavior
- cadence: event_based → weekly { day_of_week: 4 } (Thursday).
  V1 ships with a fixed weekday for predictability + simpler
  implementation. The original event_based stub from sub-spec H is
  deferred to V1.5+ if user feedback says we should fire on hot drops
  instead of a fixed day.

Sub-spec K — docs/superpowers/specs/2026-05-03-city-radar-design.md
EOF
)"
```

Plus the standard `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` footer.

---

## Task 2: Add `CityRadarPayload` type — `_shared/level_up_cards.ts`

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — define and export the new payload interface

`level_up_cards.ts` is the single source of truth for chat card payload contracts (sub-spec G § 6.5). `CityRadarPayload` is a new card kind not yet defined there.

- [ ] **Step 1: Locate where existing payloads are defined**

```bash
grep -n "FridayWatchlistPayload\|WeeklyPlaylistPayload\|export interface" supabase/functions/_shared/level_up_cards.ts | head -20
```

Expected: existing exports for `WeeklyPlaylistPayload`, `FridayWatchlistPayload`, etc.

- [ ] **Step 2: Add the interface near the others**

In `supabase/functions/_shared/level_up_cards.ts`, after the `FridayWatchlistPayload` definition (or grouped with the other ritual payloads), add:

```ts
/**
 * Sub-spec K — City Radar (`card_kind="city_radar"`).
 *
 * Three render states distinguished by `events.length` and
 * `actions[0].type`:
 *   - State A (no city set): events=[], actions[0].type="connect_ticketmaster".
 *     Card shows only `text` + CTA cluster.
 *   - State B (city, no Ticketmaster categories): events.length 1-3,
 *     actions[0].type="ticketmaster".
 *   - State C (city + categories): same shape as State B.
 *
 * Server emits the same envelope; client distinguishes by inspecting
 * `actions[0].type` and the `events` array.
 */
export interface CityRadarPayload {
  title: string;
  text: string;
  events: Array<{
    name: string;
    date: string;       // YYYY-MM-DD or human-readable per LLM
    venue: string;
    reason: string;
    url?: string;       // Ticketmaster event URL when available
  }>;
  actions: Array<{
    label: string;
    type: "ticketmaster" | "chat" | "connect_ticketmaster";
    content?: string;
  }>;
}
```

Three action types:
- `"ticketmaster"` — open the Ticketmaster integration tile (States B + C).
- `"connect_ticketmaster"` — open the connect/setup flow (State A).
- `"chat"` — quote-and-send into chat (the "Discuss" button on every state).

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: add CityRadarPayload

Sub-spec K — fourth chat-card kind. Three render states (no city,
no categories, fully set up) share one payload shape; client
distinguishes by inspecting actions[0].type and events.length.

EOF
)"
```

Plus the standard Co-Authored-By footer.

---

## Task 3: Extend `findNearbyEvents` — `_shared/concert_context.ts`

**Files:**
- Modify: `supabase/functions/_shared/concert_context.ts`

City Radar's ring buffer needs a stable Ticketmaster `event.id` per `NearbyEvent`. The current `NearbyEvent` interface omits it. We add `id: string` and wire `e.id` into `addEvent`. We also add an optional `categoriesOverride` parameter so the orchestrator can request "all categories" (State B) instead of the current `?? ["music"]` default.

These are minimal additive changes — the existing call site (`findNearbyConcerts`) and content-triggers usage stay backward compatible.

- [ ] **Step 1: Add `id` to `NearbyEvent`**

In `supabase/functions/_shared/concert_context.ts`, find:

```ts
export interface NearbyEvent {
  name: string;
  artist: string;
  category: string;
  ...
}
```

Change to:

```ts
export interface NearbyEvent {
  id: string;           // Ticketmaster event id (stable across requests)
  name: string;
  artist: string;
  category: string;
  ...
}
```

`id` is a non-optional string. If for some reason Ticketmaster returns an event with no `id` field, fall back to a synthetic key in the next step.

- [ ] **Step 2: Wire `e.id` in `addEvent`**

In the same file, find the `addEvent` closure (around line 96). The line that pushes onto `allEvents`:

```ts
allEvents.push({
  name: e.name,
  artist: artistName,
  category,
  genre,
  date: dateStr,
  venue: venue?.name ?? "",
  city: venue?.city?.name ?? "",
  ticketUrl: e.url,
  imageUrl: img?.url,
  priceMin: price?.min,
  priceMax: price?.max,
  currency: price?.currency,
  isTopArtist: topArtistsLower.has(artistName.toLowerCase()),
});
```

Change the first field:

```ts
allEvents.push({
  id: typeof e.id === "string" && e.id.length > 0
    ? e.id
    : `${e.name}|${dateStr}|${venue?.name ?? ""}`,
  name: e.name,
  artist: artistName,
  ...
});
```

The synthetic-id fallback uses `name|date|venue` — same shape as the in-batch `key` that already dedups within a single response. Stable enough for the ring buffer's purpose.

- [ ] **Step 3: Add `categoriesOverride` parameter**

Find the function signature (around line 54):

```ts
export async function findNearbyEvents(
  supabase: SupabaseClient,
  userId: string,
  radiusKm = 100,
): Promise<NearbyEvent[] | null> {
```

Change to:

```ts
export async function findNearbyEvents(
  supabase: SupabaseClient,
  userId: string,
  radiusKm = 100,
  categoriesOverride?: string[] | null,
): Promise<NearbyEvent[] | null> {
```

Then find the line that resolves `categories` (around line 78-79):

```ts
const tmCtx = (tmInt?.context_data ?? {}) as Record<string, unknown>;
const categories = (tmCtx.categories as string[]) ?? ["music"];
```

Change to:

```ts
const tmCtx = (tmInt?.context_data ?? {}) as Record<string, unknown>;
const integrationCategories = (tmCtx.categories as string[]) ?? [];
let categories: string[];
if (Array.isArray(categoriesOverride)) {
  // Explicit override: empty array means "all categories"
  categories = categoriesOverride.length > 0
    ? categoriesOverride
    : Object.keys(CATEGORY_TO_SEGMENT);
} else {
  // No override: use integration's categories, defaulting to music
  // for backward compat with content_triggers callers
  categories = integrationCategories.length > 0
    ? integrationCategories
    : ["music"];
}
```

`Object.keys(CATEGORY_TO_SEGMENT)` evaluates to `["music", "sports", "arts"]` — the V1 universe.

- [ ] **Step 4: Update `findNearbyConcerts` (backward compat caller)**

Find `findNearbyConcerts` (around line 194). It calls `findNearbyEvents(supabase, userId, radiusKm)` — still 3 args. No change needed; the new 4th parameter is optional. Leave as-is.

- [ ] **Step 5: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/concert_context.ts`
Expected: no errors.

- [ ] **Step 6: Verify no broken callers**

```bash
grep -rn "findNearbyEvents" supabase/functions/ --include="*.ts" | grep -v "concert_context.ts"
```

Expected callers: `_shared/content_triggers.ts`, possibly others. Each call should still type-check (3-arg form still valid). If any caller now expects `id` on a returned `NearbyEvent`, that's fine — it's only additive.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/_shared/concert_context.ts
git commit -m "$(cat <<'EOF'
_shared/concert_context.ts: expose event id + categories override

For sub-spec K (City Radar) ring-buffer dedup we need a stable id
on NearbyEvent. Pulled from Ticketmaster's e.id; falls back to a
synthetic name|date|venue key.

Also added optional categoriesOverride parameter:
  - undefined/null → existing behavior (read from integration, default
    ["music"])
  - []           → "all categories" (music + sports + arts)
  - ["sports"]   → explicit subset

Backward-compat: existing callers (findNearbyConcerts,
content_triggers) are unaffected since the new param is optional.

Sub-spec K — docs/superpowers/specs/2026-05-03-city-radar-design.md
EOF
)"
```

Plus the standard Co-Authored-By footer.

---

## Task 4: `ritual_emit` helpers + LLM prompt — `_shared/ritual_emit.ts` (no orchestrator yet)

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append helpers + prompt builder + validator + generator (NO orchestrator yet — that's Task 5)

This task adds:
- `isThursdayInTimezone(now, timezone): boolean` — cadence gate predicate
- `loadSurfacedEventIds(ucr): string[]` — read ring buffer from `user_character_rituals.context_data`
- `appendSurfacedEventIds(supabase, args, deliveredIds): Promise<void>` — write ring buffer (last 50)
- `deriveCityRadarState(profile, tmIntegration): "A" | "B" | "C"` — state-machine resolver
- `buildCityRadarPrompt(input): { prompt: string; system?: string }` — single prompt builder, branches internally on state
- `validateCityRadarOutput(raw, candidates, state): { text; events } | null` — JSON validator + candidate-match enforcer
- `generateCityRadar(built): Promise<{ text; events } | null>` — PRIMARY → FALLBACK retry around `callLLM`

Mirrors the J Task 3 structure exactly. The orchestrator (Task 5) consumes these.

- [ ] **Step 1: Read tail of file to know where to append**

```bash
wc -l supabase/functions/_shared/ritual_emit.ts
```

Note the current line count. Append all new functions to the END of the file (preserving existing exports unchanged). Do NOT modify `runFridayWatchlistForUser`, `runWeeklyPlaylistForUser`, `runDailyLookForUser`, or any helper above.

- [ ] **Step 2: Imports — add at top of file (only if not already imported)**

At the top of `supabase/functions/_shared/ritual_emit.ts`, check the existing imports. The new helpers need:

```ts
import { findNearbyEvents, type NearbyEvent } from "./concert_context.ts";
import type { CityRadarPayload } from "./level_up_cards.ts";
```

`callLLM` is already imported from `./llm_provider.ts` for the existing orchestrators — reuse that import. Same for `SupabaseClient`, `RunDailyLookArgs`, `CharacterRow`, etc. — these are already in the file.

If the file does NOT yet import `findNearbyEvents` / `NearbyEvent`, add the import line in the imports block at the top.
If it does NOT yet import `CityRadarPayload`, add it.

- [ ] **Step 3: Append `isThursdayInTimezone`**

At the end of the file, append:

```ts
/** Cadence predicate for sub-spec K (City Radar). */
export function isThursdayInTimezone(now: Date, timezone: string): boolean {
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

Mirrors `isFridayInTimezone` / `isMondayInTimezone` exactly.

- [ ] **Step 4: Append state derivation helper**

```ts
type CityRadarState = "A" | "B" | "C";

interface ProfileForCityRadar {
  city: string | null;
  city_lat: number | null;
  city_lon: number | null;
}

interface TicketmasterIntegrationRow {
  context_data: Record<string, unknown> | null;
}

/**
 * Sub-spec K state machine:
 *   A — city_lat or city_lon is null → CTA-only card.
 *   B — city set, but Ticketmaster integration row missing OR
 *        context_data.categories is empty → general events.
 *   C — city set + Ticketmaster categories non-empty → filtered events.
 */
export function deriveCityRadarState(
  profile: ProfileForCityRadar | null,
  tmIntegration: TicketmasterIntegrationRow | null,
): CityRadarState {
  if (!profile || profile.city_lat == null || profile.city_lon == null) return "A";
  const cats = (tmIntegration?.context_data?.["categories"] as string[] | undefined) ?? [];
  if (cats.length === 0) return "B";
  return "C";
}
```

- [ ] **Step 5: Append surfaced-event-ids ring-buffer helpers**

```ts
/** Maximum size of the per-(user, character) surfaced-events ring buffer. */
const CITY_RADAR_RING_MAX = 50;

/** Read the last-N surfaced event ids from user_character_rituals.context_data. */
export function loadSurfacedEventIds(
  ucrContext: unknown,
): string[] {
  if (!ucrContext || typeof ucrContext !== "object") return [];
  const raw = (ucrContext as Record<string, unknown>)["surfaced_event_ids"];
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is string => typeof s === "string" && s.length > 0);
}

/**
 * Append delivered event ids to the ring buffer, truncate to the
 * last CITY_RADAR_RING_MAX, and write back. Read-modify-write — last
 * writer wins. Best-effort dedup.
 */
export async function appendSurfacedEventIds(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  deliveredIds: string[],
): Promise<void> {
  if (deliveredIds.length === 0) return;
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("context_data")
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar")
    .maybeSingle();
  const existing = loadSurfacedEventIds(ucr?.context_data);
  const merged = [...existing, ...deliveredIds].slice(-CITY_RADAR_RING_MAX);
  const newCtx = {
    ...((ucr?.context_data as Record<string, unknown>) ?? {}),
    surfaced_event_ids: merged,
  };
  const { error } = await supabase
    .from("user_character_rituals")
    .update({ context_data: newCtx })
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar");
  if (error) console.warn("[ritual_emit] CR ring-buffer update failed", error);
}
```

- [ ] **Step 6: Append the prompt builder**

```ts
interface CityRadarPromptInput {
  character: CharacterRow;
  city: string | null;     // human-readable city name
  state: CityRadarState;
  candidates: NearbyEvent[]; // already filtered against ring buffer
  categories: string[];    // user's picked categories ([] for State B)
  topArtists: string[];    // empty unless State C with "music"
  localDateHuman: string;
}

/** Build the LLM prompt for sub-spec K (City Radar). */
export function buildCityRadarPrompt(input: CityRadarPromptInput): {
  system: string;
  user: string;
} {
  const { character, city, state, candidates, categories, topArtists, localDateHuman } = input;
  const characterName = character.name ?? "the character";
  const sysPrompt = character.system_prompt ?? "";

  const candidateBlock = candidates.length === 0
    ? "(no events found nearby)"
    : candidates.map((c, i) => {
        const star = c.isTopArtist ? " ⭐ matches user top artist" : "";
        const priceLabel = c.priceMin != null
          ? ` · ~${c.priceMin}${c.currency ? " " + c.currency : ""}`
          : "";
        return `${i + 1}. ${c.name} — ${c.date} · ${c.venue} · ${c.category}${priceLabel}${star}`;
      }).join("\n");

  const stateBranch = (() => {
    if (state === "A") {
      return [
        `STATE: NO CITY SET.`,
        `You don't know the user's city yet. Write a 1-2 sentence Thursday`,
        `nudge in character voice asking them to set up Ticketmaster + city.`,
        `NO events. Output: { "text": "<RU 80-180 chars>", "events": [] }.`,
      ].join("\n");
    }
    if (state === "B") {
      return [
        `STATE: CITY SET, NO CATEGORY PREFS.`,
        `The user is in ${city ?? "(unknown)"}. They haven't picked Ticketmaster`,
        `categories yet, so this is a general scan of what's moving nearby.`,
        `Pick 1-3 events from the candidates that feel worth flagging`,
        `regardless of personal taste. Tone: "here's what's happening."`,
      ].join("\n");
    }
    return [
      `STATE: CITY + CATEGORIES SET.`,
      `The user is in ${city ?? "(unknown)"}.`,
      `Their picked Ticketmaster categories: ${categories.join(", ")}.`,
      `Their recent top artists: ${topArtists.length > 0 ? topArtists.slice(0, 8).join(", ") : "(none recorded)"}.`,
      `Pick 1-3 events from the candidates that fit their taste.`,
      `When natural, reference top artists or category. Tone: a friend`,
      `who knows what they like.`,
    ].join("\n");
  })();

  const user = [
    `Today: ${localDateHuman}.`,
    ``,
    stateBranch,
    ``,
    `Candidate events nearby (already pre-filtered):`,
    candidateBlock,
    ``,
    `Output STRICT JSON only, no preamble. Schema:`,
    ``,
    `{`,
    `  "text": "<RU primary, 100-220 chars, character voice intro>",`,
    `  "events": [`,
    `    {`,
    `      "name": "<exact name from candidates>",`,
    `      "date": "<exact date from candidates>",`,
    `      "venue": "<exact venue from candidates>",`,
    `      "reason": "<RU, 30-100 chars, character voice>"`,
    `    }`,
    `  ]`,
    `}`,
    ``,
    `Rules:`,
    `- Pick from the provided candidates ONLY. Never invent an event.`,
    `- 0 events allowed (only when candidates is empty OR State A).`,
    `- For State A, events MUST be []`,
    `- 1-3 events otherwise.`,
    `- name, date, venue must match a candidate exactly (copy/paste).`,
    `- reason is a single sharp line in character voice.`,
    `- Don't repeat the same event twice.`,
    `- Stay in voice as ${characterName}. No fourth wall.`,
  ].join("\n");

  return {
    system: sysPrompt,
    user,
  };
}
```

- [ ] **Step 7: Append the validator**

```ts
interface CityRadarOutputEvent {
  name: string;
  date: string;
  venue: string;
  reason: string;
}

interface CityRadarOutput {
  text: string;
  events: CityRadarOutputEvent[];
}

/**
 * Validate LLM JSON output for City Radar. Returns null on hard failure
 * (caller should retry / mark failed).
 *
 * Rules:
 *   - text length [50, 280]
 *   - events.length [0, 4] — prompt asks 0-3, allow 4 slack
 *   - For State A: events.length must be 0
 *   - For B/C: 1-3 events; each must (name+date) match a candidate;
 *     non-matching entries are stripped. If we drop below 1, fall back
 *     to candidates[0..min(2,len)] with a placeholder reason.
 *   - No duplicate (name, date) pairs
 */
export function validateCityRadarOutput(
  raw: unknown,
  candidates: NearbyEvent[],
  state: CityRadarState,
): CityRadarOutput | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const events = obj.events;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(events)) return null;

  if (state === "A") {
    return { text, events: [] };
  }

  // Build candidate lookup: key = `${name}|${date}`.
  const candKey = (e: { name: string; date: string }) => `${e.name}|${e.date}`;
  const candByKey = new Map<string, NearbyEvent>();
  for (const c of candidates) candByKey.set(candKey(c), c);

  const seenKeys = new Set<string>();
  const validated: CityRadarOutputEvent[] = [];
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const e = ev as Record<string, unknown>;
    const name = typeof e.name === "string" ? e.name.trim() : "";
    const date = typeof e.date === "string" ? e.date.trim() : "";
    const venue = typeof e.venue === "string" ? e.venue.trim() : "";
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!name || !date || !venue || !reason) continue;
    if (name.length > 200 || date.length > 40 || venue.length > 150 || reason.length < 10 || reason.length > 150) continue;
    const k = `${name}|${date}`;
    if (seenKeys.has(k)) continue;
    if (!candByKey.has(k)) continue; // hallucination — drop
    seenKeys.add(k);
    validated.push({ name, date, venue, reason });
    if (validated.length >= 4) break;
  }

  // Fallback: if LLM produced 0 valid events but we DO have candidates, pick first 2.
  if (validated.length === 0 && candidates.length > 0) {
    for (const c of candidates.slice(0, Math.min(2, candidates.length))) {
      validated.push({
        name: c.name,
        date: c.date,
        venue: c.venue,
        reason: "что-то рядом, может зацепить",
      });
    }
  }

  return { text, events: validated };
}
```

- [ ] **Step 8: Append `generateCityRadar` (PRIMARY → FALLBACK retry)**

Use the same `callLLM` retry shape as `generateFridayWatchlist` and `generateWeeklyPlaylist`. Look at one of those functions for the exact pattern (model selection, JSON-mode flag, error handling). Append:

```ts
/**
 * Generate the City Radar JSON via PRIMARY → FALLBACK retry.
 * On hard failure (both models fail to return valid JSON), returns null.
 */
export async function generateCityRadar(
  built: { system: string; user: string },
  candidates: NearbyEvent[],
  state: CityRadarState,
): Promise<CityRadarOutput | null> {
  // Try PRIMARY (Gemini Flash via callLLM router) first.
  for (const attempt of ["primary", "fallback"] as const) {
    try {
      const resp = await callLLM({
        system: built.system,
        user: built.user,
        json: true,
        provider: attempt === "primary" ? undefined : "anthropic",
        // Keep these defaults aligned with friday_watchlist's generator;
        // implementer should diff against generateFridayWatchlist for the
        // exact field set the local callLLM signature requires.
      });
      if (!resp) continue;
      const parsed = (() => {
        try {
          return JSON.parse(resp.text ?? resp);
        } catch {
          return null;
        }
      })();
      const validated = validateCityRadarOutput(parsed, candidates, state);
      if (validated) return validated;
    } catch (err) {
      console.warn(`[ritual_emit] CR generate ${attempt} threw`, err);
    }
  }
  return null;
}
```

> **Note for the implementer:** the exact `callLLM` argument shape (especially the provider override) varies. Do NOT guess. Read `generateFridayWatchlist` (search the file for `function generateFridayWatchlist`) and copy its retry shape verbatim, swapping only the validator + the prompt input.

- [ ] **Step 9: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

- [ ] **Step 10: Verify lint**

Run: `bash scripts/lint_edge_functions.sh` (the file's pre-commit hook runs this; doing it explicitly here surfaces any lint problems before staging).
Expected: pass.

- [ ] **Step 11: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: city radar helpers + LLM prompt

Adds (no orchestrator yet — that's Task 5):
  - isThursdayInTimezone — cadence gate
  - deriveCityRadarState — A/B/C resolver from profile + tm integration
  - loadSurfacedEventIds, appendSurfacedEventIds — ring-buffer helpers
    (jsonb on user_character_rituals.context_data, last 50)
  - buildCityRadarPrompt — single prompt builder, branches per state
  - validateCityRadarOutput — JSON validator + hallucination drop
    (events whose (name+date) don't match a candidate are stripped;
     fallback to first 2 candidates if all dropped)
  - generateCityRadar — PRIMARY → FALLBACK retry around callLLM

Sub-spec K — docs/superpowers/specs/2026-05-03-city-radar-design.md
EOF
)"
```

Plus the standard Co-Authored-By footer.

---

## Task 5: `runCityRadarForUser` orchestrator — `_shared/ritual_emit.ts`

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append the 12-step orchestrator + `markCityRun` helper

Mirrors `runFridayWatchlistForUser` exactly. Differences:
- Cadence gate is `isThursdayInTimezone`
- After step 4 (queue insert) we do state derivation + event candidate fetch + ring-buffer filter
- `output_type = "event_card"`, `card_kind = "city_radar"`
- `actions` vary by state (A: connect_ticketmaster, B/C: ticketmaster)
- After successful delivery, append delivered events' IDs to the ring buffer

- [ ] **Step 1: Read `runFridayWatchlistForUser` for reference**

```bash
grep -n "runFridayWatchlistForUser\|markFridayRun" supabase/functions/_shared/ritual_emit.ts
```

This shows the orchestrator and `markFridayRun` helper line ranges. Read them in full — your orchestrator copies their structure with the differences noted above.

- [ ] **Step 2: Append `runCityRadarForUser`**

At the end of the file (after the helpers from Task 4), append:

```ts
/**
 * Sub-spec K — Thursday City Radar orchestrator.
 * Returns a RunOutcome usable by cron-rituals stats.
 */
export async function runCityRadarForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate.
  if (!isThursdayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_thursday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "city_radar",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state, context_data")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "city_radar")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 4. Reserve today's run via INSERT ... ON CONFLICT semantics.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "city_radar",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] CR queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch (sub-specs H/I/J lesson).
  try {
    // 5. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markCityRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 6. Read character (system_prompt, name, favorites).
    const { data: character } = await supabase
      .from("characters")
      .select("id, name, system_prompt, favorites")
      .eq("id", characterId)
      .maybeSingle();
    if (!character) {
      await markCityRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Read profile + Ticketmaster integration → state.
    const { data: profile } = await supabase
      .from("profiles")
      .select("city, city_lat, city_lon")
      .eq("id", userId)
      .maybeSingle();
    const { data: tmInt } = await supabase
      .from("user_integrations")
      .select("context_data")
      .eq("user_id", userId)
      .eq("integration_type", "ticketmaster")
      .maybeSingle();
    const state = deriveCityRadarState(profile ?? null, tmInt ?? null);
    const categories = ((tmInt?.context_data as Record<string, unknown> | null)?.categories as string[] | undefined) ?? [];

    // 8. Fetch candidate events (skip API call entirely on State A).
    let candidates: NearbyEvent[] = [];
    if (state !== "A") {
      const cb = state === "B"
        ? [] // empty array → "all categories" via Task 3 override
        : categories;
      const events = await findNearbyEvents(supabase, userId, 100, cb);
      candidates = events ?? [];
    }

    // 9. Ring-buffer filter.
    const surfaced = loadSurfacedEventIds(ucr.context_data);
    const surfacedSet = new Set(surfaced);
    const fresh = candidates.filter(c => !surfacedSet.has(c.id));
    // Cap to top 12 LLM input. findNearbyEvents already sorts top_artist
    // matches first then by date, so .slice(0, 12) preserves quality.
    const llmCandidates = fresh.slice(0, 12);

    // 10. topArtists for prompt context (only meaningful in State C with "music")
    let topArtists: string[] = [];
    if (state === "C" && categories.includes("music")) {
      const { data: musicInt } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_music")
        .maybeSingle();
      topArtists = (((musicInt?.context_data as Record<string, unknown> | null)?.top_artists as string[] | undefined) ?? []).slice(0, 12);
    }

    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 11. Build prompt + generate.
    const built = buildCityRadarPrompt({
      character: character as CharacterRow,
      city: profile?.city ?? null,
      state,
      candidates: llmCandidates,
      categories,
      topArtists,
      localDateHuman,
    });
    const parsed = await generateCityRadar(built, llmCandidates, state);
    if (!parsed) {
      await markCityRun(supabase, args, "failed", "generation_failed", null);
      return { kind: "failed", reason: "generation_failed" };
    }

    // 12. Build payload, insert messages row, mark delivered, update ring buffer.
    const stateAActions: CityRadarPayload["actions"] = [
      { label: "Connect Ticketmaster", type: "connect_ticketmaster" },
      { label: "Discuss", type: "chat", content: "почему мне стоит подключить Ticketmaster?" },
    ];
    const stateBCActions: CityRadarPayload["actions"] = [
      { label: "Open Ticketmaster", type: "ticketmaster" },
      { label: "Discuss", type: "chat", content: "почему такой выбор?" },
    ];

    // Re-attach url to the payload events from the matching candidates.
    const eventsWithUrl = parsed.events.map((e) => {
      const match = llmCandidates.find(c => c.name === e.name && c.date === e.date);
      return match?.ticketUrl ? { ...e, url: match.ticketUrl } : e;
    });

    const payload: CityRadarPayload = {
      title: "City Radar",
      text: parsed.text,
      events: eventsWithUrl,
      actions: state === "A" ? stateAActions : stateBCActions,
    };

    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "city_radar",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] CR messages insert failed", msgErr);
      await markCityRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // Mark delivered + update ring buffer with delivered event ids.
    await markCityRun(supabase, args, "delivered", null, payload);

    const deliveredIds = parsed.events
      .map((e) => llmCandidates.find(c => c.name === e.name && c.date === e.date)?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    await appendSurfacedEventIds(supabase, args, deliveredIds);

    // next_run_at: rough next-Thursday-noon-UTC; informational only.
    const nextThursdayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextThursdayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextThursdayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "city_radar");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] CR unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markCityRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (city_radar) to its final status. */
async function markCityRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: CityRadarPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "event_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] CR markRun update failed", error);
  }
}
```

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

- [ ] **Step 4: Verify lint**

Run: `bash scripts/lint_edge_functions.sh`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: runCityRadarForUser orchestrator

12-step orchestrator mirroring runFridayWatchlistForUser:
  1. Cadence gate (Thursday in user TZ).
  2. Lazy-create user_character_rituals row.
  3. Skip if disabled/inactive.
  4. Reserve ritual_runs row (UNIQUE on dedup_key=localDate). Catch
     23505 → already_ran_this_week.
  5-12. Try/catch wrapping conversation lookup, character read, profile
     read, integration read, state derivation, findNearbyEvents query,
     ring-buffer filter, top_artists fetch, prompt build, LLM call with
     retry, payload build, messages insert, markRun delivered, ring
     buffer append, last_run_at/next_run_at update. Any throw →
     markRun failed("unexpected:<detail>") so no stranded queued rows.

card_kind="city_radar", output_type="event_card".
actions: State A → [Connect Ticketmaster, Discuss],
         State B/C → [Open Ticketmaster, Discuss].

Sub-spec K — docs/superpowers/specs/2026-05-03-city-radar-design.md
EOF
)"
```

Plus the standard Co-Authored-By footer.

---

## Task 6: Extend `cron-rituals/index.ts` — add `city_radar` to the `RITUALS` tuple

**Files:**
- Modify: `supabase/functions/cron-rituals/index.ts`

The cron currently dispatches `daily_look` + `weekly_playlist` + `friday_watchlist` via a 3-way switch. We add `"city_radar"` and a fourth dispatch arm.

- [ ] **Step 1: Read current file**

```bash
cat supabase/functions/cron-rituals/index.ts
```

Note the imports, the `RITUALS` tuple (currently 3 entries), the `stats` initializer (3 entries), and the switch dispatch (3 cases).

- [ ] **Step 2: Update imports**

In `supabase/functions/cron-rituals/index.ts`, find:

```ts
import {
  runDailyLookForUser,
  runFridayWatchlistForUser,
  runWeeklyPlaylistForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";
```

Change to:

```ts
import {
  runCityRadarForUser,
  runDailyLookForUser,
  runFridayWatchlistForUser,
  runWeeklyPlaylistForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";
```

(Alphabetical sort: `City` < `Daily` < `Friday` < `Weekly`.)

- [ ] **Step 3: Extend the `RITUALS` tuple**

Find:

```ts
const RITUALS = ["daily_look", "weekly_playlist", "friday_watchlist"] as const;
type RitualKey = typeof RITUALS[number];
```

Change to:

```ts
const RITUALS = ["daily_look", "weekly_playlist", "friday_watchlist", "city_radar"] as const;
type RitualKey = typeof RITUALS[number];
```

- [ ] **Step 4: Initialize stats for the new ritual**

Find:

```ts
const stats: Record<RitualKey, RitualStats> = {
  daily_look:       { delivered: 0, skipped: 0, failed: 0 },
  weekly_playlist:  { delivered: 0, skipped: 0, failed: 0 },
  friday_watchlist: { delivered: 0, skipped: 0, failed: 0 },
};
```

Change to:

```ts
const stats: Record<RitualKey, RitualStats> = {
  daily_look:       { delivered: 0, skipped: 0, failed: 0 },
  weekly_playlist:  { delivered: 0, skipped: 0, failed: 0 },
  friday_watchlist: { delivered: 0, skipped: 0, failed: 0 },
  city_radar:       { delivered: 0, skipped: 0, failed: 0 },
};
```

- [ ] **Step 5: Add `case "city_radar"` to the switch**

Find the existing switch:

```ts
        switch (ritualName) {
          case "daily_look":
            outcome = await runDailyLookForUser(supabase, args);
            break;
          case "weekly_playlist":
            outcome = await runWeeklyPlaylistForUser(supabase, args);
            break;
          case "friday_watchlist":
            outcome = await runFridayWatchlistForUser(supabase, args);
            break;
        }
```

Change to:

```ts
        switch (ritualName) {
          case "daily_look":
            outcome = await runDailyLookForUser(supabase, args);
            break;
          case "weekly_playlist":
            outcome = await runWeeklyPlaylistForUser(supabase, args);
            break;
          case "friday_watchlist":
            outcome = await runFridayWatchlistForUser(supabase, args);
            break;
          case "city_radar":
            outcome = await runCityRadarForUser(supabase, args);
            break;
        }
```

- [ ] **Step 6: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/cron-rituals/index.ts`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/cron-rituals/index.ts
git commit -m "$(cat <<'EOF'
edge function cron-rituals: add city_radar dispatch

Extend the RITUALS tuple from 3 to 4 entries:
  [daily_look, weekly_playlist, friday_watchlist] →
  [..., city_radar]

Switch dispatch grows a fourth case. Per-ritual stats break out
delivered/skipped/failed for all four.

Response shape:
{ ok, total,
  daily_look:       { delivered, skipped, failed },
  weekly_playlist:  { delivered, skipped, failed },
  friday_watchlist: { delivered, skipped, failed },
  city_radar:       { delivered, skipped, failed } }

Sub-spec K — docs/superpowers/specs/2026-05-03-city-radar-design.md
EOF
)"
```

Plus the standard Co-Authored-By footer.

---

## Task 7: Coordinator-only — deploy + smoke

**Files:** none modified.

Coordinator-driven: requires `supabase` CLI authenticated to the project + ability to run smoke scripts on the controller's machine. Does NOT require waiting until Thursday — we'll use the same TZ-shift / synthetic-`now` approach as sub-specs I + J via a one-shot smoke harness.

NO new migration. NO new edge function. Just redeploy `cron-rituals` and `rituals` with the new code.

- [ ] **Step 1: Deploy**

```bash
supabase functions deploy cron-rituals --no-verify-jwt
supabase functions deploy rituals
```

`cron-rituals` retains `--no-verify-jwt` (pg_cron-callable). `rituals` retains verify_jwt enabled (user-scoped GET).

- [ ] **Step 2: Smoke check 1 — non-Thursday cadence gate**

If today is NOT Thursday, manually trigger:

```bash
SUPABASE_URL=$(grep '^SUPABASE_URL=' .env | cut -d= -f2-)
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}' --max-time 180
```

Expected response (with `city_radar.skipped === total`, `delivered === 0`):
```json
{
  "ok": true, "total": N,
  "daily_look":       { ... },
  "weekly_playlist":  { ... },
  "friday_watchlist": { ... },
  "city_radar":       { "delivered": 0, "skipped": N, "failed": 0 }
}
```

Verify:
```sql
SELECT count(*) FROM public.ritual_runs WHERE ritual_id = 'city_radar';
```

Should be 0 — cadence gate didn't write anything.

- [ ] **Step 3: Smoke harness — write `scripts/smoke_city_radar.ts`**

Mirror `scripts/smoke_friday_watchlist.ts` but for City Radar. Construct a synthetic Thursday `now` (e.g., `new Date("2026-05-07T15:00:00Z")` — Thursday in UTC).

The harness should:
- Take `<user_id> <character_id> [tz]` args.
- Build args with `now = fakeThursday`, `localDate` derived from that `now` in user TZ.
- Call `runCityRadarForUser(supabase, args)`.
- Print outcome + the resulting `ritual_runs` row + the `messages.metadata.payload`.

This script is committed for future Thursday smoke re-runs.

- [ ] **Step 4: Smoke check 2 — STATE_A (no city set)**

Pick a test user with `primary_character_id` but no `city_lat/city_lon`. If none exists, temporarily NULL out city_lat/city_lon for one user:

```sql
-- Find a victim
SELECT id, primary_character_id, city, city_lat, city_lon
FROM profiles
WHERE primary_character_id IS NOT NULL
  AND city_lat IS NOT NULL
LIMIT 1;

-- Save and clear (record the original lat/lon so you can restore)
UPDATE profiles SET city_lat = NULL, city_lon = NULL WHERE id = '<test_user_id>';
```

Run smoke:
```bash
deno run --allow-env --allow-net --allow-read \
  scripts/smoke_city_radar.ts <test_user_id> <character_id> UTC
```

Expected outcome: `{ "kind": "delivered" }`. Inspect:

```sql
SELECT
  output_payload->>'title' AS title,
  jsonb_array_length(output_payload->'events') AS event_count,
  output_payload->'actions'->0->>'type' AS first_action
FROM ritual_runs
WHERE ritual_id='city_radar' AND user_id='<test_user_id>'
ORDER BY created_at DESC LIMIT 1;
```

Expect: `event_count=0`, `first_action='connect_ticketmaster'`.

Restore the user's city_lat/city_lon when done.

- [ ] **Step 5: Smoke check 3 — STATE_C (city + categories)**

Pick a test user with city + Ticketmaster connected + categories. Run smoke for that user. Inspect the card:

```sql
SELECT
  output_payload->>'text' AS text,
  output_payload->'events' AS events,
  output_payload->'actions'->0->>'type' AS first_action
FROM ritual_runs
WHERE ritual_id='city_radar' AND user_id='<test_user_id>'
ORDER BY created_at DESC LIMIT 1;
```

Expect: 1-3 events with name/date/venue/reason; `first_action='ticketmaster'`. Real venue + real Ticketmaster URL on each event.

- [ ] **Step 6: Smoke check 4 — STATE_B (city, no categories)**

If a user with `categories=[]` is hard to find on remote, temporarily clear:

```sql
UPDATE user_integrations
SET context_data = '{}'::jsonb
WHERE user_id = '<test_user_id>' AND integration_type = 'ticketmaster';
```

Run smoke. Expect: 1-3 events, `first_action='ticketmaster'`. Events span any of music/sports/arts (not just music).

Restore the user's `context_data` after.

- [ ] **Step 7: Smoke check 5 — idempotency**

Re-run the State C smoke for the same user. Expect: `{ "kind": "skipped", "reason": "already_ran_this_week" }`. The original delivered row should be unchanged.

- [ ] **Step 8: Smoke check 6 — re-surface prevention**

Force a second Thursday delivery (different dedup_key, e.g., next-week's Thursday `2026-05-14`). Inspect both deliveries:

```sql
SELECT dedup_key, output_payload->'events' AS events
FROM ritual_runs
WHERE ritual_id='city_radar' AND user_id='<test_user_id>'
ORDER BY dedup_key;
```

Expect: NO `event.name` in dedup_key=`2026-05-14` matches any in `2026-05-07`. Inspect the ring buffer:

```sql
SELECT context_data->'surfaced_event_ids'
FROM user_character_rituals
WHERE ritual_id='city_radar' AND user_id='<test_user_id>';
```

Expect: array containing event ids from BOTH deliveries.

- [ ] **Step 9: Smoke check 7 — no regression on H/I/J**

```sql
SELECT ritual_id, status, count(*)
FROM ritual_runs
WHERE created_at > now() - interval '24 hours'
GROUP BY ritual_id, status ORDER BY ritual_id, status;
```

Daily Look should still be delivering (today's ticks). Weekly Playlist + Friday Watchlist counts should match pre-deploy expectations.

- [ ] **Step 10: Cleanup smoke artifacts**

The smoke harness inserted real `ritual_runs` + `messages` rows. Clean them up so they don't collide with real Thursday delivery on 2026-05-07 / 2026-05-14:

```sql
-- Delete smoke messages
DELETE FROM messages
WHERE id IN (
  SELECT m.id FROM messages m
  JOIN ritual_runs r ON r.user_id = (
    SELECT user_id FROM conversations WHERE id = m.conversation_id LIMIT 1
  )
  WHERE m.metadata->>'card_kind'='city_radar'
    AND r.dedup_key IN ('2026-05-07', '2026-05-14')
);

-- Delete smoke ritual_runs
DELETE FROM ritual_runs
WHERE ritual_id='city_radar'
  AND dedup_key IN ('2026-05-07', '2026-05-14');

-- Reset ring buffer for affected users
UPDATE user_character_rituals
SET context_data = '{}'::jsonb,
    last_run_at = NULL,
    next_run_at = NULL
WHERE ritual_id='city_radar'
  AND user_id IN (<list of test user ids>);
```

- [ ] **Step 11: Commit smoke harness**

```bash
git add scripts/smoke_city_radar.ts
git commit -m "$(cat <<'EOF'
scripts/smoke_city_radar.ts: city radar smoke harness

Mirrors smoke_friday_watchlist.ts. Invokes runCityRadarForUser
with a synthetic Thursday now so we can verify end-to-end without
waiting until 2026-05-07.

Note: writes real ritual_runs + messages rows. Clean up
dedup_key='2026-05-07'/'2026-05-14' rows after running.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-review notes for the executor

Spec coverage:
- § 5 Cadence — Tasks 1, 4 (helper), 5 (gate)
- § 6 Data sources — Task 3 (concert_context), Task 5 (orchestrator queries)
- § 7 Card variants — Task 2 (type), Task 5 (payload construction)
- § 8 LLM prompt — Task 4 (builder + validator + generator)
- § 9 Orchestrator — Task 5
- § 10 Cron extension — Task 6
- § 11 Edge cases — exercised in Task 7 smoke

No placeholders. Each step has actual code or a concrete command. Type names match across tasks (`CityRadarPayload`, `CityRadarState`, `NearbyEvent.id`, `findNearbyEvents` 4-arg signature). State names ("A", "B", "C") used consistently in helpers, prompt, validator, orchestrator, smoke.

`callLLM`'s exact argument shape varies — Task 4 step 8 explicitly tells the implementer to copy from `generateFridayWatchlist` rather than guess.

Ring-buffer write is best-effort (read-modify-write); Task 5 step 12 is non-throwing (it logs warnings via `appendSurfacedEventIds`). The card delivery is committed before the ring-buffer write so we never strand a queued row over a context_data update failure.
