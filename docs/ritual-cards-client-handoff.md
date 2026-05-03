# Ritual Cards — Client Handoff

**For:** `persona_ai` Flutter client.
**Server status:** Sub-specs H/I/J/K shipped. 4 ritual card kinds firing in production via pg_cron.

## What's new

The server now pushes 4 new card kinds into chat as `assistant` messages with empty `content` and a `metadata.kind="card"` envelope. Each card is a one-shot, character-voiced bubble that lands at a fixed cadence in the user's timezone:

| `card_kind` | When it fires | Source |
|---|---|---|
| `daily_look` | Every day in user TZ | Daily mode photo prompt — sub-spec H |
| `weekly_playlist` | Every Monday in user TZ | Apple Music recap + recommendations — sub-spec I |
| `friday_watchlist` | Every Friday in user TZ | TVMaze-anchored show recommendations — sub-spec J |
| `city_radar` | Every Thursday in user TZ | Ticketmaster nearby events — sub-spec K |

These reuse the **same `messages.metadata` envelope** that sub-spec G's `scene_pack_unlock` and `mode_unlock` cards already use. If your client already renders G's cards via `metadata.kind === "card"`, plumbing for these 4 is the same — you just need new payload types and CTA handlers.

---

## 1. Envelope (universal)

Every card is an `assistant` row in the `messages` table:

```jsonc
{
  "role": "assistant",
  "content": "",                 // always empty — render the card, not the text field
  "metadata": {
    "kind": "card",              // discriminator
    "card_kind": "daily_look",   // one of: daily_look | weekly_playlist | friday_watchlist | city_radar | scene_pack_unlock | mode_unlock
    "version": 1,
    "payload": { ... }           // shape depends on card_kind, see below
  }
}
```

**Detection in the stream:**

```dart
final isCard = msg.role == 'assistant'
            && (msg.metadata?['kind'] == 'card');
final kind = msg.metadata?['card_kind'] as String?;
```

If `kind` is not in the known set, render a graceful fallback (e.g., the card title from `payload.title` or just an "update from <character>" placeholder). New kinds will ship over time.

`version` is always `1` today. Treat unknown versions as a sentinel to fall back rather than crash.

---

## 2. `daily_look` — daily photo prompt (sub-spec H)

**Cadence:** Once per day in the user's local TZ.
**Always emits** when the user has unlocked chips for their level + tier (every active user).

```jsonc
{
  "card_kind": "daily_look",
  "version": 1,
  "payload": {
    "title": "Daily Look",
    "text": "<RU 80-220 chars, character voice — references date, mood, mode>",
    "photo_request": {
      "category": "selfie",                  // "selfie" | "outfit" | "place" | "mood"
      "subcategory": "selfie_default",       // chip id, used by photo pipeline
      "scene_hint": "<1-line scene context>",
      "mode": "playful"                      // active Mode id, or null if user has no Mode set
    },
    "actions": [
      { "label": "More", "type": "photo_more" },
      { "label": "Discuss", "type": "chat", "content": "разбери мой daily look" }
    ]
  }
}
```

**Rendering:**
- Header: character avatar + `payload.title`
- Body: `payload.text` (multi-line, Russian primary)
- (Optional) Show the chip category icon
- Actions: button row from `payload.actions`

**Action handlers:** see § 7.

---

## 3. `weekly_playlist` — Monday music drop (sub-spec I)

**Cadence:** Every Monday in user's local TZ.
**State machine:** server emits one of two variants distinguished by `actions[0].type`.

### Variant A — Apple Music NOT connected

```jsonc
{
  "card_kind": "weekly_playlist",
  "version": 1,
  "payload": {
    "title": "Weekly Playlist",
    "text": "<RU 120-220 chars, character voice + 'connect Apple Music' nudge>",
    "tracks": [
      { "title": "Around the World", "artist": "Daft Punk", "why": "<RU 30-100 chars>" },
      { "title": "Virtual Insanity", "artist": "Jamiroquai", "why": "<...>" }
    ],
    "actions": [
      { "label": "Connect Apple Music", "type": "connect_apple_music" },
      { "label": "Discuss", "type": "chat", "content": "почему такой плейлист?" }
    ]
  }
}
```

Even without integration, the card ships **2-3 character-anchored picks** so the user gets value immediately. Connect CTA is enrichment, not a gate.

### Variant B — Apple Music connected

Identical shape; only `actions[0]` changes:

```jsonc
{
  "actions": [
    { "label": "Open in Apple Music", "type": "music" },
    { "label": "Discuss", "type": "chat", "content": "почему такой плейлист?" }
  ]
}
```

`tracks` are real artists/songs the LLM picks based on either user listening history (when connected with ≥3 top artists) or the character's own taste (when connected but sparse history, OR not connected). Always 2-3 entries.

**Rendering:** title + text + numbered `tracks` (each: `title — artist · why`) + actions.

---

## 4. `friday_watchlist` — Friday TV picks (sub-spec J)

**Cadence:** Every Friday in user's local TZ.
**State machine:** two variants distinguished by `actions[0].type`.

### Variant A — TVMaze NOT connected

```jsonc
{
  "card_kind": "friday_watchlist",
  "version": 1,
  "payload": {
    "title": "Friday Watchlist",
    "text": "<RU 120-220 chars, character voice + connect nudge>",
    "shows": [
      { "title": "Mindhunter", "reason": "<RU 30-100 chars>" },
      { "title": "Mare of Easttown", "reason": "<...>" },
      { "title": "Severance", "reason": "<...>" }
    ],
    "actions": [
      { "label": "Connect TV shows", "type": "connect_tvmaze" },
      { "label": "Discuss", "type": "chat", "content": "почему мне стоит подключить TV?" }
    ]
  }
}
```

Character recommends 2-3 of their own picks regardless of connection state.

### Variant B — TVMaze connected (with watchlist signal)

```jsonc
{
  "actions": [
    { "label": "Open in TV", "type": "tv" },
    { "label": "Discuss", "type": "chat", "content": "почему такой выбор?" }
  ]
}
```

When connected with ≥2 shows in the user's watchlist, the LLM uses that watchlist as **taste anchor + exclusion list**: recommendations are based on similar vibes but server-guaranteed to be NEW shows the user isn't already tracking.

**Rendering:** title + text + numbered `shows` (each: `title — reason`) + actions.

---

## 5. `city_radar` — Thursday nearby events (sub-spec K)

**Cadence:** Every Thursday in user's local TZ.
**State machine:** three variants distinguished by `actions[0].type` and `events.length`.

### State A — User has no city/lat-lon set

```jsonc
{
  "card_kind": "city_radar",
  "version": 1,
  "payload": {
    "title": "City Radar",
    "text": "<RU 80-180 chars, character voice — Thursday + 'set your city' nudge>",
    "events": [],
    "actions": [
      { "label": "Connect Ticketmaster", "type": "connect_ticketmaster" },
      { "label": "Discuss", "type": "chat", "content": "почему мне стоит подключить Ticketmaster?" }
    ]
  }
}
```

**`events` is always `[]` in State A.** No event list to render — show CTA cluster only. Without coordinates the server genuinely can't query Ticketmaster.

### State B/C — User has city + Ticketmaster ready

Same envelope; State B/C share the same action shape:

```jsonc
{
  "title": "City Radar",
  "text": "<RU 100-220 chars, character voice — references city, top artists or category>",
  "events": [
    {
      "name": "Pyxls",
      "date": "2026-04-18",
      "venue": "Melkweg",
      "reason": "<RU 30-100 chars, character voice>",
      "url": "https://www.ticketmaster.com/event/..."
    },
    {
      "name": "TUL8TE",
      "date": "2026-05-03",
      "venue": "Melkweg",
      "reason": "<...>",
      "url": "https://www.ticketmaster.com/event/..."
    }
  ],
  "actions": [
    { "label": "Open Ticketmaster", "type": "ticketmaster" },
    { "label": "Discuss", "type": "chat", "content": "почему такой выбор?" }
  ]
}
```

**Differences B vs C:**
- **State B** (city set, Ticketmaster categories empty/missing): general scan — events span any of music/sports/arts.
- **State C** (city + Ticketmaster categories set): events filtered to user's chosen categories; if "music" is selected, weighted toward user's recent top artists.

The server doesn't expose the state name in the payload — `actions[0].type` tells you whether it's State A (`connect_ticketmaster`) vs B/C (`ticketmaster`), and `events.length` distinguishes empty vs populated.

**Per-event rendering:**
- Date: `event.date` is `YYYY-MM-DD` (or human-readable in some LLM responses — render as-is)
- Venue: `event.venue`
- Reason: `event.reason` — character voice line
- (Optional) tap → open `event.url` if present (else show modal / chat the venue name)
- `events.length` is **0-3** in B/C states. 0 happens when the user is in a small market with no upcoming events; render text + CTA without a list.

---

## 6. Sub-spec G cards (existing)

The server has been emitting these since sub-spec G shipped:

- `scene_pack_unlock` — fires when user levels up to a milestone that unlocks a new photo Scene Pack. Payload: `level`, `pack { id, name, icon }`, `new_chips[]`, `cta { action: "open_photo_menu", label }`.
- `mode_unlock` — fires when user levels up to a milestone that unlocks a new Mode. Payload: `level`, `mode { id, name, icon }`, `changes[]`, `cta { action: "apply_mode", label, mode_id }`.

If your client doesn't render these yet, fix that too — same envelope. Source of truth for both: `supabase/functions/_shared/level_up_cards.ts`.

---

## 7. Action types — handler dispatch table

Every card has an `actions: [{label, type, content?}]` array. The `type` field is the discriminator for what tapping the button should do:

| `type` | Where it appears | What the client should do on tap |
|---|---|---|
| `chat` | All ritual cards (always 2nd action) | Send `actions[i].content` as a regular user message into chat. The character will respond. |
| `photo_more` | `daily_look` | Trigger a "more variations of this photo" request — client owns the existing photo flow. |
| `music` | `weekly_playlist` (connected) | Open the user's Apple Music app/integration — server doesn't include a per-track URL today; client picks deep-link strategy (search query? library?). |
| `connect_apple_music` | `weekly_playlist` (not connected) | Navigate to the Apple Music integration connect flow. |
| `tv` | `friday_watchlist` (connected) | Open the user's TV/TVMaze surface in the app (e.g., the Watchlist tile). |
| `connect_tvmaze` | `friday_watchlist` (not connected) | Navigate to the TVMaze integration connect flow. |
| `ticketmaster` | `city_radar` (city set) | Open the Ticketmaster integration tile. Per-event `url` (when present) is the recommended deep-link target for "tap on a specific event"; the action button opens the integration root. |
| `connect_ticketmaster` | `city_radar` (no city / no integration) | Navigate to the Ticketmaster connect flow — same flow that lets the user pick city + categories. Per the screenshot in the brainstorm, city + Ticketmaster are presented as one product surface. |
| `open_photo_menu` | `scene_pack_unlock.cta` | Open the photo menu for the unlocked pack. |
| `apply_mode` | `mode_unlock.cta` | Apply the new mode (or open mode picker pre-selected). |

**`content` field:** Only present on `chat` actions today. The string is what to send as the user message — usually a Russian phrase like `"почему такой выбор?"`. Send verbatim. The server's reply will be in character voice.

---

## 8. Cadence + delivery details

- **Trigger:** `pg_cron` runs `cron-rituals` every 15 minutes globally. Each tick scans up to 100 active users and dispatches all 4 rituals per user. Each ritual has its own day-of-week gate, so non-applicable rituals skip with no DB write.
- **TZ:** Each user's local day-of-week is computed from `profiles.timezone`. A user in Tokyo gets Friday Watchlist before a user in LA — same calendar Friday, different walltimes.
- **Idempotency:** A unique constraint on `(user_id, character_id, ritual_id, dedup_key)` (where `dedup_key` is the user's local date for that ritual day) blocks duplicate cards within the same calendar day.
- **Notification surface:** these cards land as `assistant` messages in the user's `conversations` row with the Primary character. Client should treat them like any other inbound assistant message — refresh the chat view, ring the bell, etc.
- **No push for V1.** The card is delivered into the chat backend; whatever push the client already has for new messages applies. Out-of-band notifications (system push when app is backgrounded) are V1.5.

---

## 9. Edge cases worth handling

| Case | What client sees | Suggested behavior |
|---|---|---|
| `events.length === 0` on `city_radar` State A | Empty array in payload | Render text + CTA only; do NOT show a "no events" empty state with sad face — the text already explains. |
| `events.length === 0` on `city_radar` State B/C | Empty array in payload | Same: text + CTA only. The character voice handles the "nothing this week" framing. |
| `tracks` / `shows` length is 2 instead of 3 | Server allows 2-3 (sometimes 4) | Render whatever's in the array. Don't pad. |
| `payload.text` length > what fits in one bubble | RU prose can be long-ish | Truncate visually with "show more" toggle if needed. Don't truncate semantically. |
| Unknown `card_kind` | Future ritual not yet shipped (sub-spec L+) | Render a generic "<character> sent an update" placeholder + show `payload.title` if present. Don't crash. |
| `actions` length is 1 (no Discuss button) | Should not happen today, but defensive | Render the available action(s); don't synthesize a missing Discuss. |
| `content` is null on a `chat` action | Should not happen today | Treat as empty — open chat composer rather than sending. |
| `mode` is null on `daily_look.photo_request` | User has no active mode | Render normally — no mode badge. |
| `url` missing on a `city_radar` event | API didn't return one | Tap-to-open falls back to opening the integration root or sending venue name into chat. |

---

## 10. Source of truth (server)

- **Type definitions:** `supabase/functions/_shared/level_up_cards.ts`
- **Daily Look orchestrator:** `supabase/functions/_shared/ritual_emit.ts` — `runDailyLookForUser`
- **Weekly Playlist orchestrator:** same file — `runWeeklyPlaylistForUser`
- **Friday Watchlist orchestrator:** same file — `runFridayWatchlistForUser`
- **City Radar orchestrator:** same file — `runCityRadarForUser`
- **Cron loop:** `supabase/functions/cron-rituals/index.ts` — `RITUALS = ["daily_look", "weekly_playlist", "friday_watchlist", "city_radar"]`
- **Specs:** `docs/superpowers/specs/2026-05-03-{rituals,weekly-playlist,friday-watchlist,city-radar}-design.md`
- **Plans:** `docs/superpowers/plans/2026-05-03-{rituals,weekly-playlist,friday-watchlist,city-radar}.md`

Pin questions on this doc, not the specs — specs assume server context and full sub-spec lineage.

---

## 11. Quick verification recipes

**Force a card delivery for testing:**
The server has smoke harnesses that bypass the cadence gate via a synthetic `now`:

- `scripts/smoke_friday_watchlist.ts <user_id> <character_id> [tz]`
- `scripts/smoke_city_radar.ts <user_id> <character_id> [tz] [date_iso]`

These insert real `messages` rows into the conversation, so the client can pick up the new bubble live. Cleanup is documented inside each script.

**Inspect a recent card on remote:**

```sql
SELECT m.created_at, m.metadata->>'card_kind' AS kind, m.metadata->'payload' AS payload
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE c.user_id = '<user_id>'
  AND m.metadata->>'kind' = 'card'
ORDER BY m.created_at DESC
LIMIT 5;
```
