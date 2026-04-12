# Character Creation v2 — Client Guide

## 1. New Flow: Instant "Meet Your Character"

### Problem
Client waits 20 seconds on loading screen for avatar generation before showing "Meet your character".

### Fix
Server already does fire-and-forget avatar gen. Client should show results immediately.

### Current Flow (slow):
```
1. POST /generate-character → wait ~3s
2. Show loading "Creating your character..."
3. Poll/wait for avatar → wait ~15-20s
4. Show "Meet your character" with avatar
Total: ~20 seconds blocking
```

### New Flow (instant):
```
1. POST /generate-character → wait ~3s
2. IMMEDIATELY show "Meet your character" with:
   - name, bio, tagline, opening_line from response
   - avatar = PLACEHOLDER (gradient + spinner)
3. Subscribe to Realtime on character_generation_jobs
4. When job completes → fade in avatar
Total: ~3 seconds to content
```

### What to change:

**A. Remove avatar blocking wait**

After `POST /generate-character` returns, navigate immediately:

```dart
final result = await repository.createCharacter(params);

// DON'T wait for avatar
// DON'T call generate-character-avatar (server does it)

// Navigate immediately with profile data from response
navigator.push(MeetCharacterScreen(
  characterId: result.characterId,
  jobId: result.jobId,
  name: result.profile.name,
  bio: result.profile.bioShort,
  tagline: result.profile.tagline,
  openingLine: result.profile.openingLine,
  accentColor: result.profile.accentColor,
  avatarUrl: null, // placeholder until ready
));
```

**B. DO NOT call generate-character-avatar from client**

Server already triggers it via fire-and-forget. Remove any client-side call to this endpoint.

**C. MeetCharacterScreen — Realtime avatar loading**

```dart
class _MeetCharacterScreenState extends State<MeetCharacterScreen> {
  String? _avatarUrl;
  RealtimeChannel? _channel;

  @override
  void initState() {
    super.initState();
    _listenForAvatar();
  }

  void _listenForAvatar() {
    _channel = supabase.channel('job-${widget.jobId}')
      .onPostgresChanges(
        event: PostgresChangeEvent.update,
        schema: 'public',
        table: 'character_generation_jobs',
        filter: PostgresChangeFilter(
          type: PostgresChangeFilterType.eq,
          column: 'id',
          value: widget.jobId,
        ),
        callback: (payload) {
          final status = payload.newRecord['status'];
          if (status == 'completed') {
            final results = payload.newRecord['results'] as List?;
            if (results != null && results.isNotEmpty) {
              setState(() => _avatarUrl = results[0]['image_url']);
            }
            _channel?.unsubscribe();
          }
        },
      )
      .subscribe();
  }

  @override
  void dispose() {
    _channel?.unsubscribe();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      // Avatar area
      AnimatedSwitcher(
        duration: Duration(milliseconds: 500),
        child: _avatarUrl != null
          ? CachedNetworkImage(imageUrl: _avatarUrl!, key: ValueKey('avatar'))
          : _AvatarPlaceholder(
              name: widget.name,
              color: widget.accentColor,
              key: ValueKey('placeholder'),
            ),
      ),
      // Everything else renders immediately
      Text(widget.name),
      Text(widget.tagline),
      Text(widget.bio),
      // Regenerate only when avatar loaded
      if (_avatarUrl != null)
        TextButton(onPressed: _regenerate, child: Text("Regenerate (2 left)")),
    ]);
  }
}
```

**D. Placeholder widget**

```dart
class _AvatarPlaceholder extends StatelessWidget {
  final String name;
  final Color color;

  Widget build(BuildContext context) {
    return Container(
      height: 300,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [color.withOpacity(0.3), color.withOpacity(0.05)],
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
        ),
      ),
      child: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          SizedBox(
            width: 40, height: 40,
            child: CircularProgressIndicator(color: color, strokeWidth: 3),
          ),
          SizedBox(height: 12),
          Text("Generating avatar...",
            style: TextStyle(color: color.withOpacity(0.6), fontSize: 14)),
        ]),
      ),
    );
  }
}
```

---

## 2. Accent Color Picker

### Problem
No UI for choosing character's main color. Server uses preset default.

### Server support
Already implemented. Server reads `accent_color` from request body. Falls back to preset color if not sent.

Preset defaults:
| Preset | Default Color |
|--------|--------------|
| supportive | #F59E0B (amber) |
| intellectual | #8B5CF6 (violet) |
| flirty | #F43F5E (rose) |
| mysterious | #6366F1 (indigo) |
| chaotic | #EC4899 (pink) |
| provocative | #EF4444 (red) |
| chill | #06B6D4 (cyan) |

### Client implementation

Add color picker to the visual step (step 4) of the wizard, after "One distinctive detail".

**Color palette (10 options):**
```dart
const accentColors = [
  '#F59E0B', // Amber
  '#EF4444', // Red
  '#EC4899', // Pink
  '#F43F5E', // Rose
  '#8B5CF6', // Violet
  '#6366F1', // Indigo
  '#3B82F6', // Blue
  '#06B6D4', // Cyan
  '#10B981', // Emerald
  '#F97316', // Orange
];
```

**UI:** Row of colored circles, selected one has a white checkmark.

**Default:** Pre-select the preset's default color. User can change it.

**Send in request:**
```dart
// In createCharacter params:
{
  ...
  "accent_color": selectedAccentColor, // e.g. "#EC4899"
}
```

---

## 3. Skin Tone + Hair Color (already in wizard, fix server mapping)

### Problem
Client sends hex values, server was not reading them from raw body.

### Status: FIXED on server
- `skin_tone` — arrives as text ("light", "medium", "tan", "dark"). Server reads it directly.
- `hair_color` — arrives as hex (e.g. "#4169E1"). Server converts to name ("blue") via `hexToHairName()`.

### Hair color hex → name mapping on server:
```
#111111 → black       #4A2F1A → dark brown
#8B5E3C → auburn      #D4A664 → golden brown
#E8D5B7 → platinum    #C0392B → red
#8E44AD → purple      #E075C0 → pink
#4169E1 → blue        #00BCD4 → teal
#4CAF50 → green       #FF9800 → orange
#9E9E9E → gray
```

If hex not in map, server guesses from RGB values (blue channel dominant → "blue", etc.)

### What client sends:
```dart
{
  ...
  "skin_tone": "dark",        // text, not hex
  "hair_color": "#4169E1",    // hex from color picker
}
```

Both `snake_case` and `camelCase` are accepted by server.

### Saved in DB:
- `ugc_params.skin_tone` — as-is ("dark")
- `ugc_params.hair_color` — hex ("#4169E1")
- `ugc_params.hair_color_name` — converted ("blue")
- `visual_identity.physical_description` — "male, forties age appearance, dark skin, blue hair."

---

## 4. Server Response from POST /generate-character

```json
{
  "character_id": "a8e7ece0-...",
  "job_id": "f6ebd787-...",
  "profile": {
    "name": "Erin",
    "bio_short": "Freelancer by day, overqualified barista by necessity...",
    "tagline": "I make bad decisions and they're all worth it.",
    "opening_line": "OKAY so I just did something incredibly stupid...",
    "accent_color": "#EC4899",
    "conversation_starters": ["Worst decision you don't regret?", ...]
  }
}
```

All fields available immediately — no need to wait for avatar.

---

## 5. Avatar Job Status (Realtime)

Table: `character_generation_jobs`

| Status | Meaning |
|--------|---------|
| `pending` | Job created, avatar gen not started yet |
| `processing` | Gemini generating variants |
| `completed` | Variants ready in `results` array |
| `failed` | Generation failed, `error` field has details |

`results` array when completed:
```json
[
  {"variant_index": 0, "image_url": "https://...ugc-avatars/.../variant_0.png", "selected": false},
  {"variant_index": 1, "image_url": "https://...ugc-avatars/.../variant_1.png", "selected": false},
  {"variant_index": 2, "image_url": "https://...ugc-avatars/.../variant_2.png", "selected": false}
]
```

---

## 6. Checklist

- [ ] Remove blocking avatar wait from creation flow
- [ ] Remove client-side `generate-character-avatar` call (server does it)
- [ ] Show "Meet your character" immediately with placeholder
- [ ] Subscribe to Realtime `character_generation_jobs` for avatar updates
- [ ] Fade in avatar when ready (AnimatedSwitcher)
- [ ] Add accent color picker to wizard step 4
- [ ] Send `accent_color` in generate-character request
- [ ] Verify `skin_tone` and `hair_color` arrive in request body
