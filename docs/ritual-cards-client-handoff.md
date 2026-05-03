# Ritual + Level-up Cards — Client Handoff

**For:** `persona_ai` Flutter client.
**Server status:** All 6 card kinds shipped and running. Real cards are landing in `messages` rows on remote NOW.

## Server status — verified live

```
card_kind           │ total emitted │ status
────────────────────┼───────────────┼──────────────────────────────
daily_look          │       16      │ ✅ running (every day)
weekly_playlist     │        2      │ ✅ running (Mondays)
mode_unlock         │        1      │ ✅ running (on level-up)
scene_pack_unlock   │        0      │ ✅ wired, awaits a user hitting a pack-unlock level
friday_watchlist    │        0      │ ✅ armed, fires Friday in user TZ
city_radar          │        0      │ ✅ armed, fires Thursday in user TZ
```

Counts are real production data as of 2026-05-03 21:30 UTC. If the client polls `messages WHERE metadata->>'kind' = 'card'` against the remote DB right now, the 19 already-delivered cards are visible.

**There is no client work blocked on the server.** The full envelope contract has been live since sub-spec G shipped, and four new payloads have been added on top of it. Client work is purely a renderer that detects `metadata.kind == "card"` and dispatches on `card_kind`.

## What this doc covers

The server pushes cards into chat as `assistant` messages with empty `content` and a `metadata.kind="card"` envelope. Each card is a one-shot, character-voiced bubble. Some fire on a fixed cadence in the user's timezone (rituals); some fire on level-up triggers (sub-spec G unlocks).

| `card_kind` | Trigger | Source |
|---|---|---|
| `scene_pack_unlock` | On level-up to a Scene Pack milestone | Sub-spec G (level-up reward card) |
| `mode_unlock` | On level-up to a Mode milestone | Sub-spec G (level-up reward card) |
| `daily_look` | Every day in user TZ | Sub-spec H (ritual) |
| `weekly_playlist` | Every Monday in user TZ | Sub-spec I (ritual — Apple Music) |
| `friday_watchlist` | Every Friday in user TZ | Sub-spec J (ritual — TVMaze) |
| `city_radar` | Every Thursday in user TZ | Sub-spec K (ritual — Ticketmaster) |

All 6 share the **same `messages.metadata` envelope**. Client work is one renderer that switches on `card_kind` — not 6 separate features.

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

### Delivery channel — no new infrastructure

Cards arrive via the **existing realtime subscription on `messages`** (or whatever channel your client already uses to watch the conversation with the Primary character). Server-side this is just a normal `INSERT INTO messages` — RLS, realtime, and ordering are unchanged.

What this means for the client:
- **No new SSE field.** `chat-stream` is unaffected; cards are not part of the streaming chat reply path.
- **No new polling.** If you already get realtime updates for new assistant messages, you'll get cards.
- **No new endpoint.** The server inserts the row; the client reads it like any other message.
- **Ordering:** cards interleave with regular chat replies by `created_at`. They appear "from" the character at whatever moment the cron tick or level-up fires.

The only client-side change is the renderer: when `metadata.kind == "card"`, render the card widget instead of the text bubble.

---

## 2. `scene_pack_unlock` — Scene Pack reward (sub-spec G)

**Trigger:** User levels up to a level that unlocks a new photo Scene Pack. Fires from `xp_engine.ts` after the level write commits.

```jsonc
{
  "card_kind": "scene_pack_unlock",
  "version": 1,
  "payload": {
    "level": 12,
    "pack": { "id": "winter_evenings", "name": "Winter Evenings", "icon": "❄️" },
    "new_chips": [
      { "id": "fireplace_cozy", "label": "fireplace", "category": "place" },
      { "id": "cocoa_steam",    "label": "cocoa",     "category": "mood" }
    ],
    "cta": { "action": "open_photo_menu", "label": "Try it" }
  }
}
```

Note: `pack` may be `null` if the milestone unlocks chips that aren't part of any pack — render the `new_chips` list with a neutral title like "New looks unlocked" in that case.

**CTA:** `cta.action === "open_photo_menu"` → open the photo menu, ideally scrolled to the new pack/chip.

---

## 3. `mode_unlock` — Mode reward (sub-spec G)

**Trigger:** User levels up to a level that unlocks a new Mode (communication style). Fires from `xp_engine.ts`.

```jsonc
{
  "card_kind": "mode_unlock",
  "version": 1,
  "payload": {
    "level": 18,
    "mode": { "id": "playful", "name": "Playful", "icon": "😜" },
    "changes": [
      "punchier voice, more teasing",
      "occasional emoji",
      "shorter sentences when she's amused"
    ],
    "cta": { "action": "apply_mode", "label": "Try Playful", "mode_id": "playful" }
  }
}
```

**CTA:** `cta.action === "apply_mode"` → call your existing apply-mode flow with `cta.mode_id`.

---

## 4. `daily_look` — daily photo prompt (sub-spec H)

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

## 5. `weekly_playlist` — Monday music drop (sub-spec I)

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

## 6. `friday_watchlist` — Friday TV picks (sub-spec J)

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

## 7. `city_radar` — Thursday nearby events (sub-spec K)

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

## 8. Action types — handler dispatch table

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

## 9. Cadence + delivery details

- **Trigger:** `pg_cron` runs `cron-rituals` every 15 minutes globally. Each tick scans up to 100 active users and dispatches all 4 rituals per user. Each ritual has its own day-of-week gate, so non-applicable rituals skip with no DB write.
- **TZ:** Each user's local day-of-week is computed from `profiles.timezone`. A user in Tokyo gets Friday Watchlist before a user in LA — same calendar Friday, different walltimes.
- **Idempotency:** A unique constraint on `(user_id, character_id, ritual_id, dedup_key)` (where `dedup_key` is the user's local date for that ritual day) blocks duplicate cards within the same calendar day.
- **Notification surface:** these cards land as `assistant` messages in the user's `conversations` row with the Primary character. Client should treat them like any other inbound assistant message — refresh the chat view, ring the bell, etc.
- **No push for V1.** The card is delivered into the chat backend; whatever push the client already has for new messages applies. Out-of-band notifications (system push when app is backgrounded) are V1.5.

---

## 10. Edge cases worth handling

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

## 11. Source of truth (server)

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

## 12. Quick verification recipes — force a card to fire on demand

The fastest way to develop the renderer is to make the server emit a card at will and watch it land in the chat. Two paths:

### A. Use a smoke harness (recommended for ritual cards)

Each ritual has a smoke script that bypasses the cadence gate via a synthetic `now`:

```bash
# From the persona-characters repo:
deno run --allow-env --allow-net --allow-read \
  scripts/smoke_friday_watchlist.ts <user_id> <character_id> [tz]

deno run --allow-env --allow-net --allow-read \
  scripts/smoke_city_radar.ts <user_id> <character_id> [tz] [date_iso]
```

These INSERT a real `messages` row, so any client subscribed to that conversation picks up the bubble immediately. Cleanup queries are documented inline in each script — run them after testing so you don't pollute the user's chat history with synthetic cards.

Smoke scripts for `daily_look` and `weekly_playlist` aren't built yet but the same pattern applies — file an ask if you need one.

### B. Direct INSERT for renderer testing (any card kind)

If you just want to test the renderer with a specific payload shape and don't care about the server logic, INSERT a hand-crafted `messages` row:

```sql
-- Find the conversation id you want to inject into
SELECT id FROM conversations
WHERE user_id = '<your_user_id>' AND character_id = '<character_id>'
ORDER BY last_message_at DESC LIMIT 1;

-- Inject a synthetic card (substitute your conversation_id + payload)
INSERT INTO messages (conversation_id, role, content, metadata)
VALUES (
  '<conversation_id>',
  'assistant',
  '',
  jsonb_build_object(
    'kind', 'card',
    'card_kind', 'city_radar',
    'version', 1,
    'payload', jsonb_build_object(
      'title', 'City Radar',
      'text', 'тестовый карточка чтобы проверить рендер',
      'events', jsonb_build_array(
        jsonb_build_object(
          'name', 'Justice (Live)',
          'date', '2026-09-14',
          'venue', 'Ziggo Dome',
          'reason', 'те самые',
          'url', 'https://www.ticketmaster.com/'
        )
      ),
      'actions', jsonb_build_array(
        jsonb_build_object('label', 'Open Ticketmaster', 'type', 'ticketmaster'),
        jsonb_build_object('label', 'Discuss', 'type', 'chat', 'content', 'почему такой выбор?')
      )
    )
  )
);
```

The realtime subscription delivers it to the client like any other message.

### Inspect already-delivered cards

```sql
SELECT m.created_at, m.metadata->>'card_kind' AS kind, m.metadata->'payload' AS payload
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE c.user_id = '<user_id>'
  AND m.metadata->>'kind' = 'card'
ORDER BY m.created_at DESC
LIMIT 10;
```

19 cards have already been delivered to real users on remote — those are real renderable test data right now without firing anything new.

---

## 13. Suggested implementation order for the client

1. **Detection layer.** In your existing message-list rendering pipeline, add a branch: if `metadata.kind == "card"`, route to a `CardRenderer` instead of the text bubble. Unknown `card_kind` → fall back gracefully (placeholder, never crash).
2. **Action dispatcher.** Build a single `dispatchCardAction(type, content?, payload)` that maps every `type` from § 8 to a handler. The thread mentioned reusing `PulseAction` and existing dispatch helpers — that's the right shape; cards' actions are the same kind of thing as Pulse CTAs.
3. **Render the existing G cards first.** `mode_unlock` is the only card kind with verified production deliveries beyond the rituals. If your client is already wired for level-up moments, this is one row to fetch and render. Use it to prove the dispatch pipeline before tackling the more complex ritual cards.
4. **Then the rituals.** `daily_look` is the highest-volume — 16 already in production, perfect end-to-end test fodder. `weekly_playlist` and `friday_watchlist` are structural twins. `city_radar` has the most variants (3 states) — do it last.
5. **Smoke each one** via § 12 recipes before considering it done. The synthetic INSERT lets you test edge cases (empty events, unknown action type, missing `url`) without waiting for a real server fire.
6. **Empty/error states** — § 10 covers them. Don't over-engineer; the character voice in `payload.text` already handles "nothing this week" framing.
