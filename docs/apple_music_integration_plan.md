# Apple Music Integration — Context-Aware Characters

## Context

The app already has `ambient_context.ts` which injects weather/time/season/holidays into every Claude prompt (chat + spontaneous messages). This gives characters awareness of their own world. The next step is giving characters awareness of the **user's** world — starting with music.

Apple Music data flows from the device (MusicKit SDK) → stored in Supabase → injected into Claude prompts. Characters can then react naturally: "You've been listening to Radiohead at 2am... everything okay?"

This is the server-side infrastructure. Flutter changes are a separate task.

## What gets built

1. **New DB table** `user_integrations` — stores latest context data from each connected service
2. **New shared module** `_shared/user_context.ts` — reads user integrations and builds a context string
3. **Inject user context** into `chat-stream` system prompts (both V1 and V2 paths)
4. **Inject user context** into `scheduled-messages` Haiku prompts (so spontaneous messages can reference music)

## Design decisions

- **Generic table, not music-specific** — `user_integrations` stores `integration_type` + `context_data` (JSONB). Same table works for Calendar, Health, Location later.
- **Client pushes, server reads** — Flutter app upserts to `user_integrations` directly via Supabase client. No custom API endpoint needed.
- **Separate from ambient context** — Ambient = character's world (Lisbon weather). User context = user's world (what they're listening to). Two distinct blocks in the system prompt.
- **Graceful degradation** — If no integrations connected, nothing changes. Zero impact on existing behavior.

## Files to modify/create

| File | Action |
|------|--------|
| `supabase/migrations/00046_user_integrations.sql` | **Create** — new table + RLS |
| `supabase/functions/_shared/user_context.ts` | **Create** — build user context string |
| `supabase/functions/chat-stream/index.ts` | **Modify** — inject user context after ambient context |
| `supabase/functions/scheduled-messages/index.ts` | **Modify** — inject user context into Haiku prompts |

## Changes

### 1. Migration: `00046_user_integrations.sql`

```sql
CREATE TABLE user_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  integration_type text NOT NULL,  -- 'apple_music', 'spotify', 'calendar', 'health', 'location'
  enabled boolean NOT NULL DEFAULT true,
  context_data jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, integration_type)
);

ALTER TABLE user_integrations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own integrations"
  ON user_integrations FOR ALL
  USING (auth.uid() = user_id);

CREATE INDEX idx_user_integrations_user
  ON user_integrations(user_id) WHERE enabled = true;
```

### 2. Apple Music `context_data` shape

```json
{
  "now_playing": {
    "title": "Blinding Lights",
    "artist": "The Weeknd",
    "album": "After Hours"
  },
  "recent_tracks": [
    {"title": "Save Your Tears", "artist": "The Weeknd", "played_at": "2026-03-01T01:30:00Z"},
    {"title": "Creep", "artist": "Radiohead", "played_at": "2026-03-01T01:15:00Z"}
  ],
  "top_artists": ["The Weeknd", "Radiohead", "Daft Punk"],
  "is_playing": true,
  "synced_at": "2026-03-01T01:45:00Z"
}
```

### 3. New shared module: `_shared/user_context.ts`

- `buildUserContext(supabaseClient, userId)` — queries `user_integrations` for all enabled integrations
- For each integration type, formats a natural language snippet
- Returns a combined context block like:

```
[User's World:
Music: Listening to "Blinding Lights" by The Weeknd. Recently played a lot of The Weeknd and Radiohead tonight.
React to this naturally when it fits — a brief comment, curiosity about their taste, or noticing their mood from the music. Don't force it.]
```

- Handles stale data: if `synced_at` is >2 hours old, downgrades to "was recently listening to..." instead of "is listening to..."
- If no integrations or all disabled, returns empty string (zero cost)

### 4. Modify `chat-stream/index.ts`

After the existing ambient context injection (lines 381-384 and 415-418):

```typescript
import { buildUserContext } from "../_shared/user_context.ts";

// ... after ambientCtx injection ...
const userCtx = await buildUserContext(supabase, userId);
if (userCtx) {
  systemPrompt += "\n\n" + userCtx;
}
```

Both V2 (line ~384) and V1 fallback (line ~418) paths get this addition.

### 5. Modify `scheduled-messages/index.ts`

In the Haiku prompt for spontaneous messages (around line 279-294), add user context alongside ambient context. Also in the reminder section (around line 573).

## UI Features (Flutter-side, data contract)

The backend must produce data that supports these three UI components:

### A. Now Playing bar (chat header)
- Red/gradient strip at top of chat: "The Less I Know The Better · Tame Impala"
- **Data source**: `user_integrations.context_data.now_playing` — Flutter reads this directly from Supabase (real-time subscription or poll)
- Works for both Apple Music and Spotify — same `now_playing` shape
- Shows only when `is_playing: true` and `synced_at` is recent (<5 min)

### B. Music-aware messages (chat + spontaneous)
- Character reacts to music: "Вижу! У тебя Tame Impala в топе"
- Character notices patterns: "Ты часто слушаешь грустную музыку поздно ночью"
- **Data source**: Claude sees music context in system prompt and reacts naturally
- No special message type — just normal assistant messages informed by context

### C. AI-generated playlist cards (rich message type)
- Character sends a playlist: "Плейлист от Sofia — Для хорошего вечера"
- Card with explanation + track list (title, artist, play button)
- **Message metadata**: `{ type: "playlist", playlist: { title, description, tracks: [{title, artist, apple_music_id?, spotify_id?}] } }`
- Flutter renders this metadata as a rich card instead of plain text
- Claude generates the playlist as structured JSON when it decides to recommend music
- Reusable for both Apple Music and Spotify (generic track IDs)

### `context_data` shape (works for Apple Music AND Spotify)

```json
{
  "service": "apple_music",
  "now_playing": {
    "title": "The Less I Know The Better",
    "artist": "Tame Impala",
    "album": "Currents",
    "artwork_url": "https://...",
    "track_id": "apple:1440833098"
  },
  "recent_tracks": [
    {"title": "Breathe Deeper", "artist": "Tame Impala", "played_at": "2026-03-01T01:30:00Z"},
    {"title": "505", "artist": "Arctic Monkeys", "played_at": "2026-03-01T01:15:00Z"}
  ],
  "top_artists": ["Tame Impala", "Arctic Monkeys", "Mac DeMarco", "Cigarettes After Sex"],
  "listening_patterns": {
    "current_mood": "dreamy/introspective",
    "time_pattern": "late_night_listener"
  },
  "is_playing": true,
  "synced_at": "2026-03-01T01:45:00Z"
}
```

## Data flow

```
iPhone (MusicKit SDK)
  → onNowPlayingChanged / recently played
  → Flutter app collects music state
  → supabase.from('user_integrations').upsert({
      user_id, integration_type: 'apple_music',
      context_data: { now_playing, recent_tracks, ... }
    })
  → Edge Function reads at chat time
  → Injected into Claude system prompt
  → Character reacts naturally
```

## Verification

1. Apply migration locally: `supabase db reset`
2. Insert test data into `user_integrations`
3. Send a chat message — verify the system prompt includes music context
4. Check that characters react to the music naturally (not forced)
5. Test with no integrations — verify zero impact on existing behavior
6. Deploy: `./scripts/deploy_remote.sh` then `supabase functions deploy chat-stream --no-verify-jwt && supabase functions deploy scheduled-messages --no-verify-jwt`

## Future integrations (same pattern)

| Service | `integration_type` | Key context data |
|---------|-------------------|------------------|
| Apple Music | `apple_music` | now_playing, recent_tracks, top_artists |
| Calendar | `calendar` | today's events, next event, free/busy |
| Health/Fitness | `health` | steps, sleep hours, last workout |
| Location | `location` | city, place type (airport, cafe, home) |
| Photos | `photos` | (sent inline in chat, not stored here) |
