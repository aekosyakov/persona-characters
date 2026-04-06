# Music Listening History — Client Guide

## Overview

The server records every track the user listens to during chat sessions into `music_listening_history`. This data can be displayed in the app as "Listened Together" — a shared music history between user and character.

Max 50 tracks per user (older auto-cleaned). Tracks are deduplicated (same track+artist within 3 min = 1 entry).

## Table: `music_listening_history`

| Column | Type | Description |
|--------|------|-------------|
| `id` | uuid | Primary key |
| `user_id` | uuid | Owner |
| `track_title` | text | Song name |
| `artist` | text | Artist name |
| `album` | text? | Album (nullable) |
| `mood_tags` | text[] | Server-assigned mood tags (e.g. `["melancholic"]`) |
| `recorded_at` | timestamptz | When the track was playing |

## RLS

- Users can **read** their own history (`auth.uid() = user_id`)
- Only service_role can **write** (server records from chat context)

## Queries

### Full history (newest first)

```dart
final response = await supabase
  .from('music_listening_history')
  .select('track_title, artist, album, mood_tags, recorded_at')
  .order('recorded_at', ascending: false)
  .limit(50);
```

RLS auto-filters to current user.

### Top artists (by play count)

Already computed server-side and stored in `user_integrations.context_data.top_artists` (array of up to 8 artist names). Updated automatically after each chat message with music playing.

```dart
final response = await supabase
  .from('user_integrations')
  .select('context_data')
  .eq('integration_type', 'apple_music')
  .maybeSingle();

final topArtists = (response?['context_data']?['top_artists'] as List?)
  ?.cast<String>() ?? [];
```

### Tracks grouped by day (for timeline view)

```dart
final response = await supabase
  .from('music_listening_history')
  .select('track_title, artist, album, recorded_at')
  .order('recorded_at', ascending: false)
  .limit(50);

// Group in Dart:
final byDay = <String, List<Map>>{};
for (final track in response) {
  final day = DateTime.parse(track['recorded_at']).toLocal().toString().substring(0, 10);
  byDay.putIfAbsent(day, () => []).add(track);
}
```

### Unique artists count

```dart
final artists = response.map((t) => t['artist'] as String).toSet();
// artists.length = number of unique artists
```

## UI Suggestions

### "Listened Together" popup (from music bar)

```
┌─────────────────────────────┐
│  🎵 Listened Together       │
│                             │
│  Top Artists                │
│  ┌───┐ ┌───┐ ┌───┐ ┌───┐  │
│  │50C│ │NTO│ │Zem│ │Roy│  │
│  └───┘ └───┘ └───┘ └───┘  │
│                             │
│  Recent                     │
│  Август — Intelligency      │
│  Back Down — 50 Cent        │
│  Фотоплёнка — Тима Бел.    │
│  Triumphant — Röyksopp      │
│  ...                        │
│                             │
│  13 tracks · 9 artists      │
└─────────────────────────────┘
```

### Mood breakdown (if mood_tags populated)

```dart
final moodCounts = <String, int>{};
for (final track in response) {
  for (final tag in (track['mood_tags'] as List? ?? [])) {
    moodCounts[tag] = (moodCounts[tag] ?? 0) + 1;
  }
}
// e.g. {"chill": 5, "energetic": 3, "nostalgic": 2}
```

### Stats for profile card

- Total tracks listened together
- Top 3 artists
- Most common mood
- "Listening since" (earliest `recorded_at`)

## How Data Gets Recorded

1. User listens to music (Apple Music via MusicKit)
2. Client updates `user_integrations.context_data.now_playing` via direct upsert
3. User sends any chat message
4. Server (`chat_core.ts`) reads `now_playing`, checks `is_playing=true` and `synced_at < 5min`
5. Calls `recordTrack()` → inserts into `music_listening_history` (deduped)
6. Calls `deriveTopArtists()` → updates `context_data.top_artists` if 5+ tracks

**Note:** Tracks are only recorded when user actively chats. Background listening without chat is not tracked (would require client-side changes to push history periodically).

## Future: Richer Data from MusicKit

MusicKit on iOS can provide more data that we don't currently use:

| MusicKit API | What it gives | Status |
|---|---|---|
| `recentlyPlayed` | Last ~30 tracks with timestamps | Not used |
| `heavyRotation` | Most-played artists/albums/playlists | Not used |
| `userLibrary` | Full library access | Not used |

To enable: client would need to call these APIs periodically and push to `user_integrations.context_data.recent_tracks`. This would give full listening history even without active chat.
