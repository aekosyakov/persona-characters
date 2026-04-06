# Integration Popups — Implementation Plan

## Overview

Each integration shows a live popup with real data + character comment. Not just "Connected" — a mini-dashboard.

## Data Sources per Popup

| Popup | Client reads from | Server endpoint needed? |
|---|---|---|
| Music | `music_listening_history` + `user_integrations.context_data` (top_artists, now_playing) | No |
| YouTube | `youtube_context_cache.context_json` | Yes — refresh if > 24h |
| TV Shows | `user_watchlist` (is_active=true) | No |
| Twitch | `twitch_context_cache.context_json` | Yes — refresh if stale |
| Reminders | `user_integrations.context_data` (apple_reminders) | No (client re-pushes) |
| Ticketmaster | Ticketmaster API direct from client (key is read-only safe) | No |
| Calendar | Google Calendar API (needs OAuth token) | **Yes** — mandatory |

## Server: widget-content extension

Extend existing `widget-content` edge function with `type` param:

```
GET /widget-content?type=calendar&user_id=...
GET /widget-content?type=youtube&user_id=...
GET /widget-content?type=twitch&user_id=...
```

Each returns fresh data (refreshes cache/token if needed).

### Calendar response
```json
{
  "todayEvents": [{"title": "Team standup", "time": "10:00"}],
  "tomorrowEvents": [{"title": "Dentist", "time": "14:30"}],
  "busyLevel": "light",
  "freeEveningToday": true
}
```

### YouTube response
```json
{
  "topCategories": ["Music", "Technology", "Education"],
  "recentLiked": [{"title": "...", "channel": "..."}],
  "subscriptionHighlights": ["MKBHD", "OpenAI", "..."],
  "interestProfile": "Music, Technology, Education. 89 subs."
}
```

### Twitch response
```json
{
  "username": "aekosyakov",
  "followedChannels": [{"name": "RocketLeague"}, ...],
  "liveNow": [{"name": "...", "game": "...", "viewers": 1234}],
  "topGames": ["Rocket League"]
}
```

## Client: Dart queries for direct-read popups

### Music
```dart
// History
final history = await supabase
  .from('music_listening_history')
  .select('track_title, artist, album, recorded_at')
  .order('recorded_at', ascending: false)
  .limit(10);

// Top artists + now playing
final musicInt = await supabase
  .from('user_integrations')
  .select('context_data')
  .eq('integration_type', 'apple_music')
  .maybeSingle();
final topArtists = musicInt?['context_data']?['top_artists'] ?? [];
final nowPlaying = musicInt?['context_data']?['now_playing'];
```

### TV Shows
```dart
final shows = await supabase
  .from('user_watchlist')
  .select('show_name, show_image, show_status, genres')
  .eq('is_active', true)
  .order('added_at', ascending: false);
```

### Reminders
```dart
final remInt = await supabase
  .from('user_integrations')
  .select('context_data')
  .eq('integration_type', 'apple_reminders')
  .maybeSingle();
final lists = remInt?['context_data']?['lists'] ?? [];
// Each list has: name, items[{title, due, priority}], total, incomplete
```

### Ticketmaster (direct API call from client)
```dart
const apiKey = 'KzgpLOljBQXHCPVido7IQLAkwpMZ4vhR';
final categories = ['Music', 'Sports', 'Arts & Theatre']; // from user_integrations

for (final cat in categories) {
  final res = await http.get(Uri.parse(
    'https://app.ticketmaster.com/discovery/v2/events.json'
    '?apikey=$apiKey'
    '&classificationName=${Uri.encodeComponent(cat)}'
    '&latlong=${profile.cityLat},${profile.cityLon}'
    '&radius=100&unit=km&size=5&sort=date,asc'
  ));
}
```

## Character Comment

Each popup shows a character comment (yellow text). Two options:

### Option A: Pre-generated (simple)
Server generates a comment when data changes and stores in `user_integrations.context_data.popup_comment`. Cheap, no latency.

### Option B: Live generation (richer)
Client calls chat-stream with `trigger: "integration_popup"` + `triggerContext: {type: "music", data: ...}`. Claude generates a fresh quip. More latency (~2s), but always fresh and contextual.

**Recommendation:** Option A for v1 (pre-generated during scheduled-messages cron), Option B later.

## RLS Notes

Tables the client reads directly (all have user-scoped RLS):
- `music_listening_history` — `auth.uid() = user_id` (SELECT only)
- `user_watchlist` — `auth.uid() = user_id`
- `user_integrations` — `auth.uid() = user_id`
- `youtube_context_cache` — needs SELECT policy added
- `twitch_context_cache` — needs SELECT policy added

## Implementation Order

1. **Add RLS** for youtube_context_cache and twitch_context_cache (user read own)
2. **Extend widget-content** with type=calendar, type=youtube, type=twitch
3. **Client:** Music popup (easiest — all direct reads)
4. **Client:** TV popup (direct read)
5. **Client:** Reminders popup (direct read)
6. **Client:** Ticketmaster popup (direct API)
7. **Client:** YouTube popup (widget-content call)
8. **Client:** Twitch popup (widget-content call)
9. **Client:** Calendar popup (widget-content call)
10. **Character comments** — add popup_comment generation to scheduled-messages
