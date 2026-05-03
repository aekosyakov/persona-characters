# Sub-spec I — Weekly Playlist Ritual — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec sources:**
- `photo-packs-and-rituals-v1-spec.md` § 13.2 (Weekly Playlist) and § 18.2 (playlist_card payload)
- `docs/superpowers/specs/2026-05-03-rituals-design.md` (sub-spec H — infrastructure this builds on)
- `docs/superpowers/specs/2026-05-03-level-up-cards-design.md` § 6.4 (`weekly_playlist` payload contract — already locked)

---

## 1. Intent

Ship the second ritual: **Weekly Playlist**. Every Monday in the user's local TZ, a card lands in their chat with the Primary character — either a real LLM-curated playlist (Apple Music connected) or a setup card prompting them to connect Apple Music.

This sub-spec is **purely additive** on top of sub-spec H (rituals infrastructure). No new tables, no new edge functions. Reuses:
- `ritual_runs` UNIQUE-on-`dedup_key` for idempotency
- `cron-rituals` 15-min fan-out
- `messages.metadata` card envelope (sub-spec G)
- `_shared/rituals.ts` static catalog (flip `weekly_playlist.shipped` to `true`)
- `_shared/ritual_emit.ts` orchestrator pattern from sub-spec H
- `_shared/music_patterns.ts:deriveTopArtists()` for top-artist signal
- Existing `user_integrations` row check for Apple Music connection
- Existing LLM router (Gemini Flash → Haiku fallback)

V1 is **Apple Music only**. Spotify, YouTube Music, Yandex Music are deferred per the user's explicit scope.

---

## 2. UX summary (informative; client owns rendering)

**State A — Apple Music NOT connected:**

```text
🎧 Weekly Playlist · Monday morning

ну что, понедельник. без музыки от меня — потому что я не вижу,
что ты слушаешь. подключи Apple Music и я соберу плейлист на неделю
из того, что бьёт ровно тебе.

[Connect Apple Music]   [Discuss]
```

**State B — Apple Music connected:**

```text
🎧 Weekly Playlist · Monday

твой понедельник просит ритм, но без мотивационного насилия.
вот пять треков, которые держат фокус и не лезут в душу
грязными ботинками.

1. Teardrop · Massive Attack — тёмная фокусировка
2. Riverside · Agnes Obel — для дождливого окна
3. Kowloon · Yosi Horikawa — без слов, только текстура
4. Adagio for Strings · Tiësto — катарсис на 9 минут
5. Holocene · Bon Iver — спокойствие после
6. Glóa · Ólafur Arnalds — вечер закрывается тихо

[Open in Apple Music]   [Discuss]
```

Server provides data; client renders. Both states use the same card surface and same `card_kind="weekly_playlist"` envelope; client distinguishes by `payload.tracks.length === 0`.

---

## 3. Architecture

### 3.1 Inserts into the existing cron-rituals loop

```
cron-rituals (every 15 min, sub-spec H)
  → loop profiles with primary_character_id, rate-limited 100/tick
  → for each candidate (in order):
      1. runDailyLookForUser(supabase, args)        // sub-spec H — daily
      2. runWeeklyPlaylistForUser(supabase, args)   // NEW — Mondays only (internal cadence gate)
```

Both rituals run sequentially per user. Weekly Playlist's internal cadence gate skips on non-Monday days **before** any DB write — non-Monday ticks produce zero `ritual_runs` rows for `weekly_playlist`.

### 3.2 No new infrastructure

Sub-spec H built everything we need. The only catalog change in `_shared/rituals.ts`:

```ts
weekly_playlist: {
  // ... existing fields unchanged ...
  default_enabled: true,    // ← was false (matches Daily Look's auto-enable for Primary)
  shipped: true,            // ← was false
}
```

`GET /rituals` automatically returns Weekly Playlist with real `state="active"` once `shipped` flips. The lazy-create-`user_character_rituals`-row logic from sub-spec H's orchestrator pattern is replicated in `runWeeklyPlaylistForUser`.

### 3.3 Reuse vs. new code

| Layer | Sub-spec H provides | Sub-spec I adds |
|---|---|---|
| Cron loop & rate limit | ✅ | wire `runWeeklyPlaylistForUser` into the per-user pass |
| `messages.metadata` envelope | ✅ | nothing |
| `card_kind="weekly_playlist"` payload contract | ✅ (locked in sub-spec G § 6.4) | implementation that fills it in |
| `ritual_runs` table + UNIQUE dedup | ✅ | new `dedup_key` shape (Monday's local date) |
| `user_character_rituals` row + RLS | ✅ | new `ritual_id="weekly_playlist"` rows (lazy-created) |
| LLM router | ✅ | new prompt builder; same `callLLM` PRIMARY → FALLBACK retry pattern |
| `deriveTopArtists()` from listening history | exists pre-H | reused for "what's the user been listening to?" signal |
| `user_integrations` Apple Music check | exists pre-H | reused for connection state |
| `taste_profile.json:favorites.music` | exists pre-H | reused as fallback when user data is sparse |

---

## 4. Cadence and dedup_key

### 4.1 Monday-only cadence gate

```ts
function isMondayInTimezone(now: Date, timezone: string): boolean {
  // Use Intl to get the day-of-week label in the user's TZ.
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
  });
  return fmt.format(now) === "Monday";
}
```

Cron-rituals runs every 15 min globally. For each user, we compute their local day-of-week using their `profiles.timezone`. If !Monday in their TZ, `runWeeklyPlaylistForUser` returns `{kind: "skipped", reason: "not_monday"}` immediately — no DB write, no LLM call.

### 4.2 dedup_key = Monday's local date

```
dedup_key = local_date  // YYYY-MM-DD in user's TZ, e.g. "2026-05-04"
```

Since the cadence gate already constrains writes to Mondays, `local_date` IS the Monday. `ritual_runs` UNIQUE on `(user_id, character_id, ritual_id, dedup_key)` prevents duplicate Monday cards within the same calendar Monday in the user's TZ.

Why local Monday's date (and not ISO week):
- Computing ISO week from a Date is non-trivial (Thursday-of-week trick); local Monday is already in scope from the cadence check
- Monotonic and unique per week — no collision possible
- Easy to debug from SQL alone (humans read "2026-05-04" faster than "2026-W19")

### 4.3 Edge case: user crosses TZ boundary mid-day

If a user is in a TZ where it just turned Monday (e.g. Asia/Tokyo at 00:50 local, while UTC is still Sunday), the next 15-min cron tick catches them. Their `local_date` rolls to Monday's date, the cadence gate passes, and the card fires. UNIQUE constraint blocks subsequent ticks for the same Monday.

If a user changes their `profiles.timezone` mid-Monday — extreme edge case — they could in theory get two cards (one for old-TZ Monday, one for new-TZ Monday if the dates differ). Acceptable; rare; harmless.

---

## 5. Data sources

### 5.1 Apple Music connection check

```sql
SELECT 1 FROM public.user_integrations
WHERE user_id = $user_id
  AND integration_type = 'apple_music'
LIMIT 1;
```

Row exists → connected. No row → state A (setup card). The query is fast (indexed on user_id) and runs once per user × Monday.

### 5.2 Top artists (when connected)

```ts
import { deriveTopArtists } from "../_shared/music_patterns.ts";

const topArtists: string[] = await deriveTopArtists(
  supabase, userId, characterId, /* limit */ 5,
);
```

`deriveTopArtists` reads `music_listening_history` and aggregates top artists by play count. Returns `[]` if no listening history.

Decision rule:
- `topArtists.length >= 3` → user-anchored playlist mode (LLM prompt branches to "based on what they've been listening to")
- `topArtists.length < 3` (including 0) → character-anchored playlist mode (LLM prompt branches to "today's playlist is YOUR taste, not theirs yet")

Both modes still produce a populated `tracks` array. Only the **prompt branch** differs; the card payload shape is identical.

### 5.3 Character taste profile (always available)

Read directly from the `characters` row. The taste profile data is already seeded into the table via sub-spec D's pipeline; specifically the `favorites` JSONB column contains `music` (string or array).

```ts
const { data: char } = await supabase
  .from("characters")
  .select("id, name, system_prompt, favorites")
  .eq("id", characterId)
  .maybeSingle();

const characterMusicFavorites: string[] = (() => {
  const m = (char?.favorites as { music?: unknown } | null)?.music;
  if (Array.isArray(m)) return m.filter((s): s is string => typeof s === "string");
  if (typeof m === "string") return [m];
  return [];
})();
```

Used as **fallback signal** for character-anchored mode AND as **flavor reinforcement** in user-anchored mode (the LLM is reminded of the character's own taste even when anchoring on user data, so picks aren't generic).

Implementer should verify the actual column name on `characters` is `favorites` and not `taste_profile` or similar — sub-spec D's seed.sql is the source of truth.

---

## 6. Card variants — payload shapes

The envelope (`kind: "card"`, `card_kind: "weekly_playlist"`, `version: 1`) is locked from sub-spec G § 6.4. The payload field is `WeeklyPlaylistPayload` per that contract:

```ts
interface WeeklyPlaylistPayload {
  title: string;
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
  actions: Array<{ label: string; type: "music" | "chat"; content?: string }>;
}
```

For sub-spec I we extend `actions[].type` to also accept `"connect_apple_music"`. The level_up_cards.ts type union needs one addition:

```ts
// Was:
actions: Array<{ label: string; type: "music" | "chat"; content?: string }>;

// Now:
actions: Array<{ label: string; type: "music" | "chat" | "connect_apple_music"; content?: string }>;
```

This widens the type, preserves the contract, and matches the existing `connect_apple_music` action type already used in `_shared/discovery_suggestions.ts`.

### 6.1 State A — Apple Music NOT connected

```ts
{
  card_kind: "weekly_playlist",
  version: 1,
  payload: {
    title: "Weekly Playlist",
    text: "<character voice — short prompt to connect, ~80-180 chars>",
    tracks: [],   // empty — client renders the setup variant
    actions: [
      { label: "Connect Apple Music", type: "connect_apple_music" },
      {
        label: "Discuss",
        type: "chat",
        content: "почему мне стоит подключить Apple Music?"
      },
    ],
  }
}
```

`tracks: []` is the client's signal that this is the setup variant. No tracks to render; show the Connect CTA prominently.

### 6.2 State B — Apple Music connected

```ts
{
  card_kind: "weekly_playlist",
  version: 1,
  payload: {
    title: "Weekly Playlist",
    text: "<character voice — playlist intro, ~120-220 chars>",
    tracks: [
      { title: "Teardrop", artist: "Massive Attack", why: "тёмная фокусировка" },
      // ...5 to 8 entries total
    ],
    actions: [
      { label: "Open in Apple Music", type: "music" },
      {
        label: "Discuss",
        type: "chat",
        content: "почему такой плейлист?"
      },
    ],
  }
}
```

`tracks.length` ∈ [5, 8]. Same payload regardless of user-anchored vs character-anchored mode — the prompt produced different content; the card looks the same.

---

## 7. LLM prompt — state B (playlist generation)

### 7.1 System prompt

Reuses the character's `system_prompt` (same pattern as sub-spec H Daily Look). Falls through to a generic stub if the character row's `system_prompt` is empty.

### 7.2 User prompt (single template, branches by data source)

```
Today is {local_date_human}.

Send a "Weekly Playlist" — 5 to 8 real, listenable tracks for the user's
week ahead. Match {character.name}'s voice and the user's relationship vibe.

{IF user has >= 3 top artists}
The user has been listening to: {top_artists.join(", ")}.
Pick tracks that fit their taste — anchored to those artists' world,
but bring some of YOUR character recommendations too. Mix what they
already love with one or two stretches.
{ELSE}
The user hasn't given me much music data yet, so today's playlist is
MY taste — share tracks YOU love (real artists, real tracks). Brief
character-voice "why" each.
{ENDIF}

Your character's known music favorites (use as flavor regardless):
{character.favorites.music joined as a comma list}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro to the playlist>",
  "tracks": [
    { "title": "<real song title>", "artist": "<real artist name>", "why": "<RU, 1 short line>" },
    ...5-8 entries
  ]
}

Rules:
- Real tracks only — don't invent songs. If unsure, omit.
- Don't repeat the same artist more than twice in one playlist.
- text references the playlist's vibe, doesn't list track names.
- Stay in voice. No fourth wall.
- "why" is short — 30-80 chars each, in {character}'s voice.
```

### 7.3 User prompt — state A (setup card text only)

When Apple Music is NOT connected, we still call the LLM but with a tiny prompt — just to get character-voice copy for the setup card. No tracks.

```
Today is {local_date_human}.

Send a Weekly Playlist setup card — the user hasn't connected Apple Music
yet, so we can't build their playlist. In {character.name}'s voice, write
ONE short message (80-180 chars, RU primary) that:
- Acknowledges Monday / playlist energy
- Gently nudges to connect Apple Music
- Stays casual, no marketing copy

Output STRICT JSON only:

{
  "text": "<RU, 80-180 chars, character voice, casual nudge to connect>"
}
```

`tracks: []` is hard-coded by the orchestrator; only `text` comes from the LLM.

### 7.4 Validation

State B output:
- `text.length` ∈ [50, 280]
- `tracks.length` ∈ [3, 10] — prompt asks for 5-8, validator accepts as few as 3 to avoid rejecting borderline-good responses, and tolerates up to 10 if the LLM overruns
- Each track: non-empty `title`, `artist`, `why`. `why.length` ≤ 100
- No artist appears more than 3 times (defensive — prompt asks for 2 max but LLM may overrun)

State A output:
- `text.length` ∈ [20, 280]
- `tracks` is empty (orchestrator sets this; LLM doesn't return it)

Same PRIMARY → FALLBACK retry pattern as Daily Look. If both attempts fail validation, mark `ritual_runs` row as `failed(generation_failed)` and skip the card.

---

## 8. Orchestrator — `runWeeklyPlaylistForUser`

```
Inputs: { userId, characterId, userTier, timezone, localDate, now }

1. Cadence gate:
   if !isMondayInTimezone(now, timezone): return skipped("not_monday").
   No DB write.

2. Lazy-create user_character_rituals row for "weekly_playlist" if missing.
   Skip if disabled or non-active.

3. Reserve via INSERT INTO ritual_runs (status='queued', dedup_key=localDate)
   ON CONFLICT DO NOTHING.
   If conflict → already ran this Monday → return skipped("already_ran_this_week").

4. Wrap remaining steps in try/catch (per the deploy-time lesson from H):

   a. Find most recent conversation with this character.
      If none → markRun skipped("no_conversation"); return.

   b. Read character row (system_prompt, taste_profile or favorites.music).
      If missing → markRun failed("character_not_found"); return.

   c. Apple Music connection check:
      hasAppleMusic = SELECT 1 FROM user_integrations
                      WHERE user_id=$ AND integration_type='apple_music' LIMIT 1.

   d. If !hasAppleMusic:
      - Build state-A prompt (setup card text).
      - generateWeeklyPlaylistText(...) → { text }.
      - payload = { title, text, tracks: [], actions: [Connect, Discuss] }.

   e. Else (hasAppleMusic):
      - topArtists = deriveTopArtists(supabase, userId, characterId, 5).
      - userAnchored = topArtists.length >= 3.
      - Build state-B prompt with appropriate branch.
      - generateWeeklyPlaylist(...) → { text, tracks }.
      - payload = { title, text, tracks, actions: [Open in Apple Music, Discuss] }.

   f. Insert messages row (role='assistant', content='', metadata={card envelope}).

   g. markRun delivered, update user_character_rituals.last_run_at + next_run_at.

   On any throw: markRun failed("unexpected:<msg>"); return.
```

`runWeeklyPlaylistForUser` returns the same `RunOutcome` shape as `runDailyLookForUser` (so cron-rituals can track stats).

---

## 9. Cron-rituals extension

`cron-rituals/index.ts` per-candidate loop becomes:

```ts
for (const row of candidates) {
  const args = { userId, characterId, userTier, timezone, localDate, now };

  for (const ritualName of ["daily_look", "weekly_playlist"] as const) {
    try {
      const outcome = ritualName === "daily_look"
        ? await runDailyLookForUser(service, args)
        : await runWeeklyPlaylistForUser(service, args);
      stats[ritualName][outcome.kind]++;
    } catch (err) {
      console.error(`[cron-rituals] ${ritualName} threw`, err);
      stats[ritualName].failed++;
    }
  }
}
```

Stats response shape:

```json
{
  "ok": true,
  "total": 7,
  "daily_look":      { "delivered": 7, "skipped": 0, "failed": 0 },
  "weekly_playlist": { "delivered": 0, "skipped": 7, "failed": 0 }
}
```

On non-Monday days, `weekly_playlist.skipped` will equal `total` (every user's cadence gate fails). On Mondays, distribution depends on user state (delivered vs no_conversation skip vs already_ran_this_week skip).

---

## 10. Edge cases and failure modes

| Case | Behavior |
|---|---|
| Today is not Monday (most days) | Cadence gate returns skipped("not_monday"). No DB write, no LLM call. |
| User has Apple Music connected, ≥3 top artists | State B / user-anchored. Card with 5-8 user-flavored tracks. |
| User has Apple Music connected, <3 top artists (e.g. fresh integration) | State B / character-anchored. Card with 5-8 character-flavored tracks. |
| User has Apple Music connected but `music_listening_history` is empty | Same as <3 top artists — character-anchored mode. |
| User does NOT have Apple Music connected | State A. Setup card with [Connect Apple Music] CTA. |
| User has Spotify / YouTube Music / Yandex Music but NOT Apple Music | State A (Apple Music not connected). V1 doesn't read other music services. |
| Character has no `taste_profile.favorites.music` (UGC char) | State B prompt falls back to generic "real tracks in your voice"; LLM picks. Card still emits. |
| User has no conversation with this character yet | markRun skipped("no_conversation"). Card never lands until first chat is created. |
| LLM returns malformed JSON twice (PRIMARY + FALLBACK) | markRun failed("generation_failed"). No card. Next Monday retries (different dedup_key). |
| LLM hallucinates a track that doesn't exist on Apple Music | Shipped — V1 trusts LLM. User sees a dud in the card; can ignore or flag. Verification deferred. |
| Tomorrow is Tuesday for this user; cron fires Monday 23:59 local then Tuesday 00:01 local | First tick fires the card (Monday). Second tick: cadence gate sees Tuesday → skips. UNIQUE on dedup_key would block anyway. |
| User changes `subscription_tier` Monday-mid-day | Tier doesn't affect Weekly Playlist (free for all per catalog). No effect. |
| User disables Weekly Playlist via PATCH | NOT in V1 scope. There is no PATCH endpoint. user_character_rituals.enabled stays true once lazy-created. |
| Multiple Primary characters per user | Not possible — `profiles.primary_character_id` is single-valued (sub-spec H assumption). |
| Concurrent cron ticks on same Monday | UNIQUE on dedup_key blocks the second; first writes the card. |

---

## 11. Out of V1 scope

| Deferred | Reason |
|---|---|
| Spotify, YouTube Music, Yandex Music | User scoped to Apple Music only |
| Apple Music search API to verify generated track titles | Hallucination risk on popular artists is low. Revisit if user feedback shows duds. |
| Pre-built playlist URL (real Apple Music share link) | Would need playlist-creation API. For V1, "Open in Apple Music" CTA opens the app generically. Client wires deep links later. |
| `PATCH /rituals/{id}` (user can disable Weekly Playlist) | Both rituals auto-enabled for Primary. No UI surface for disabling yet. Add when feedback demands. |
| Per-user time-of-day window ("Monday morning" vs "Monday evening") | Spec says "Monday"; fire on first Monday tick where cadence gate passes. Time-of-day refinement is V1.5. |
| Rich track metadata (album art, duration, ISRC, preview URL) | Card is text-only. V1.5 if client wants previews. |
| Cross-character playlists | Per-character voice; cross-character is V2 per spec § 20. |
| "Skip if user just chatted in last 2h" gate (spec § 16.2) | That gate was written assuming push-notification delivery. Our delivery is in-chat — card sits silently in the message stream, doesn't interrupt active session. Gate would suppress useful artifacts mid-session. Revisit only if we add push notifications (V1.5+). |
| Discover-Weekly-style fully fresh tracks (the user has never heard) | LLM picks based on top artists; some tracks may be familiar. Fresh discovery is V1.5 with a more sophisticated prompt or dedicated curation API. |
| Track count limit per artist | Prompt asks for "no more than 2 tracks per artist"; validator allows up to 3 defensively. No hard cap. |
| Localized "why" (English fallback when memories are EN) | Same approach as Daily Look — LLM picks language from system prompt context. |

---

## 12. Smoke checks (informative — for the implementation plan)

1. **Catalog flip** — `RITUAL_DEFINITIONS.weekly_playlist.shipped === true`, `default_enabled === true`.
2. **Non-Monday day** — manually trigger cron-rituals on Tuesday. Stats report `weekly_playlist.skipped === total` (cadence gate). 0 ritual_runs rows added for `ritual_id="weekly_playlist"`.
3. **Monday day, user without Apple Music** — fire cron on a Monday. State A card lands: `tracks: []`, `actions[0].type === "connect_apple_music"`, `actions[0].label === "Connect Apple Music"`.
4. **Monday day, user with Apple Music + listening history** — State B card lands: `tracks.length` between 5 and 8, each track has non-empty `{title, artist, why}`. `actions[0].type === "music"`.
5. **Monday day, user with Apple Music but no listening history** — State B card lands with character-anchored tracks. `tracks.length >= 3`, character's known artists appear.
6. **Idempotency** — re-trigger cron on the same Monday. Stats report `weekly_playlist.skipped === total` (already_ran_this_week via dedup). 0 new card rows.
7. **Next Monday** — wait 7 days OR manually clear today's `ritual_runs` row + advance test user's TZ. New card, new dedup_key.
8. **GET /rituals** for Primary character — response includes `weekly_playlist` with `state="active"`, `enabled=true`, `shipped=true`, `last_run_at` populated after first fire.
9. **Auth gate on rituals GET** — non-authenticated request returns 401. Already verified for sub-spec H but re-check after deploy.
10. **LLM hallucination smoke** — manually inspect 3-4 generated playlists for a real test user. Track titles should be googleable / discoverable on Apple Music. If any blatantly fabricated, flag the prompt for review.

---

## 13. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/_shared/rituals.ts` | MODIFY — flip `weekly_playlist.shipped: true`, `default_enabled: true` |
| `supabase/functions/_shared/level_up_cards.ts` | MODIFY — widen `actions[].type` union to include `"connect_apple_music"` (in `WeeklyPlaylistPayload` only — other payload shapes unchanged) |
| `supabase/functions/_shared/ritual_emit.ts` | MODIFY — add `runWeeklyPlaylistForUser` orchestrator, `buildWeeklyPlaylistPrompt`, validators |
| `supabase/functions/cron-rituals/index.ts` | MODIFY — extend per-candidate loop to call both rituals; per-ritual stats |
| `supabase/functions/_shared/music_patterns.ts` | REUSE — `deriveTopArtists()` |
| `supabase/functions/_shared/llm_provider.ts` | REUSE — `callLLM` with PRIMARY/FALLBACK retry |
| `supabase/migrations/` | NO new migration — sub-spec H schema covers everything |
| `user_integrations` table | READ ONLY — no schema change |
| `music_listening_history` table | READ ONLY — no schema change |
| `taste_profile` data | READ ONLY — JSON in `characters.taste_profile` or character-level |

---

## 14. Why this is the right shape

- **Riding sub-spec H's infrastructure 100%** — no new tables, no new edge functions, no new migrations. Just a new orchestrator + a catalog flip + a cron loop extension.
- **Two card variants, one envelope** — client distinguishes by `tracks.length === 0`. Sub-spec G's payload contract was already locked; we just extend the `actions[].type` union by one literal.
- **Cadence + dedup naturally compose** — Monday-only gate eliminates 6/7 cron ticks for free; UNIQUE on `(user, char, ritual, dedup_key)` blocks the rest. Idempotent without retry logic.
- **State-aware card content, identical surface** — connected vs not-connected produce different content (real playlist vs setup), but both lands in the chat thread the same way. User sees a Monday card every Monday, regardless of integration state.
- **LLM prompt branches at the input layer, not the output layer** — output JSON shape is identical regardless of user-anchored vs character-anchored mode. Validators don't care which branch generated the card.
- **PATCH deferred until needed** — no user demand yet for "disable Weekly Playlist" while keeping Daily Look. When sub-spec J (Friday Watchlist) or K (City Radar) introduces "Connect TV" / "Set city" affordances that need server-side state changes beyond OAuth, PATCH lands then.
