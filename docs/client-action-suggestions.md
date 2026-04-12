# Action Suggestions — Client Guide

## What Changed

Suggestions in SSE `done` event are now **objects** instead of strings:

### Before:
```json
{
  "suggestions": ["Серьёзно?!", "А что дальше было?", "Покажи фотку"]
}
```

### After:
```json
{
  "suggestions": [
    {"text": "Серьёзно?!", "type": "text"},
    {"text": "А что дальше было?", "type": "text"},
    {"text": "Расскажи подробнее", "type": "text"},
    {"text": "Это было круто", "type": "text"},
    {"text": "скинь селфи", "type": "photo"},
    {"text": "что слушаешь?", "type": "music"}
  ]
}
```

## Types

| Type | Icon | Behavior on tap |
|------|------|-----------------|
| `text` | none | Send as regular message |
| `photo` | camera icon | Send with `photo_request: {category: "selfie", subcategory: "selfie_default"}` |
| `music` | music note | Send with `integration_context: {type: "music_taste", data: JSON of user's top artists/recent tracks}` |
| `events` | ticket | Send with `trigger: "concert_search"` |
| `youtube` | play | Send with `integration_context: {type: "youtube_recs", data: JSON of user's recent/liked videos}` |
| `twitch` | twitch | Send with `integration_context: {type: "twitch_live", data: JSON of currently live followed streams}` |

Each action type sends REAL data from the user's connected integrations. The character responds with specific recommendations, not generic text.

## How It Works (Server)

1. Claude generates 6 text suggestions (no photo/music — told not to)
2. Server removes any that accidentally match photo/music keywords
3. Server adds 1-2 hardcoded action suggestions:
   - **Always 1 photo** suggestion (localized by response language)
   - **1 contextual** from: music (if Apple Music/Spotify connected), events (if city set), youtube (if YouTube connected), twitch (if Twitch connected)
4. Final: 4-5 text + 1-2 action = 6 suggestions

## Client Implementation

### 1. Parse new format

```dart
class Suggestion {
  final String text;
  final String type; // "text", "photo", "music", "events", "youtube", "twitch"

  Suggestion({required this.text, required this.type});

  factory Suggestion.fromJson(dynamic json) {
    // Backward compat: if server sends string (old format)
    if (json is String) {
      return Suggestion(text: json, type: 'text');
    }
    return Suggestion(
      text: json['text'] as String,
      type: (json['type'] as String?) ?? 'text',
    );
  }
}
```

### 2. Render with icons

```dart
Widget _buildSuggestionChip(Suggestion suggestion) {
  IconData? icon;
  Color? iconColor;
  
  switch (suggestion.type) {
    case 'photo':
      icon = Icons.camera_alt;
      iconColor = Colors.pink;
      break;
    case 'music':
      icon = Icons.music_note;
      iconColor = Colors.green;
      break;
    case 'events':
      icon = Icons.confirmation_number;
      iconColor = Colors.orange;
      break;
    case 'youtube':
      icon = Icons.play_circle;
      iconColor = Colors.red;
      break;
    case 'twitch':
      icon = Icons.videogame_asset;
      iconColor = Colors.purple;
      break;
  }

  return ActionChip(
    avatar: icon != null ? Icon(icon, size: 16, color: iconColor) : null,
    label: Text(suggestion.text),
    onPressed: () => _onSuggestionTap(suggestion),
  );
}
```

### 3. Handle tap by type

```dart
void _onSuggestionTap(Suggestion suggestion) {
  switch (suggestion.type) {
    case 'photo':
      chatBloc.add(SendMessage(
        content: suggestion.text,
        photoRequest: PhotoRequest(
          category: 'selfie',
          subcategory: 'selfie_default',
        ),
      ));
      break;
      
    case 'music':
      // Get user's music data from local cache/repository
      final musicData = musicRepository.getTopArtistsJson();
      chatBloc.add(SendMessage(
        content: suggestion.text,
        integrationContext: IntegrationContext(
          type: 'music_taste',
          data: musicData, // JSON string of top artists, recent tracks
        ),
      ));
      break;
      
    case 'youtube':
      final youtubeData = youtubeRepository.getRecentVideosJson();
      chatBloc.add(SendMessage(
        content: suggestion.text,
        integrationContext: IntegrationContext(
          type: 'youtube_recs',
          data: youtubeData, // JSON string of recent/liked videos
        ),
      ));
      break;
      
    case 'events':
      chatBloc.add(SendMessage(
        content: suggestion.text,
        trigger: 'concert_search',
      ));
      break;
      
    case 'twitch':
      final twitchData = twitchRepository.getLiveStreamsJson();
      chatBloc.add(SendMessage(
        content: suggestion.text,
        integrationContext: IntegrationContext(
          type: 'twitch_live',
          data: twitchData,
        ),
      ));
      break;
      
    default:
      chatBloc.add(SendMessage(content: suggestion.text));
      break;
  }
}
```

**Important:** Each action type sends REAL user data from connected integrations. The character sees the actual music/videos/streams and responds specifically — "oh you've been listening to Frank Ocean a lot, have you heard his new EP?" instead of generic "I like indie music".
```

### 4. Layout

Action suggestions (photo/music/etc) can be visually distinct:
- Slightly different border color matching the icon
- Or grouped at the end of the suggestion row
- Or interleaved naturally (server already orders them: text first, actions last)

## Backward Compatibility

The `Suggestion.fromJson` factory handles both formats:
- Old server: `["string1", "string2"]` → all type "text"
- New server: `[{"text": "...", "type": "..."}]` → proper types

No breaking change if client handles both.

## Checklist

- [ ] Update Suggestion model to parse `{text, type}` objects
- [ ] Add backward compat for string format
- [ ] Render icons for photo/music/events/youtube/twitch types
- [ ] Photo suggestions: send with `photo_request` on tap
- [ ] Other action types: send as regular text
- [ ] Optional: visual distinction for action chips (colored border/icon)
