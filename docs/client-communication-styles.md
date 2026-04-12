# Communication Styles — Client Guide

## Overview

Users can change how a character communicates — sarcastic, poetic, flirty, etc.
Per user+character pair. One style at a time. Server injects style prompt into Claude.

## Server Status: DONE
- DB: `communication_styles` (12 styles, 5 free + 7 premium) 
- DB: `user_character_styles` (user_id + character_id → style_id)
- RLS: users can read catalog, read/write own styles
- chat-stream: injects `prompt_text` into system prompt when style is set
- No separate edge functions needed — client uses Supabase SDK directly

## Data: Styles Catalog

Read directly from Supabase:

```dart
final styles = await supabase
  .from('communication_styles')
  .select('id, slug, name, name_ru, description, description_ru, icon_emoji, is_premium, sort_order')
  .eq('is_active', true)
  .order('sort_order');
```

Response:
```json
[
  {"id": "uuid", "slug": "natural", "name": "Natural", "name_ru": "Обычный", "icon_emoji": "💬", "is_premium": false, "sort_order": 0},
  {"id": "uuid", "slug": "tender", "name": "Tender", "name_ru": "Нежный", "icon_emoji": "🌸", "is_premium": false, "sort_order": 1},
  {"id": "uuid", "slug": "sarcastic", "name": "Sarcastic", "name_ru": "Саркастичный", "icon_emoji": "😏", "is_premium": false, "sort_order": 2},
  {"id": "uuid", "slug": "philosopher", "name": "Philosopher", "name_ru": "Философ", "icon_emoji": "🤔", "is_premium": false, "sort_order": 3},
  {"id": "uuid", "slug": "flirty", "name": "Flirty", "name_ru": "Флиртующий", "icon_emoji": "😘", "is_premium": false, "sort_order": 4},
  {"id": "uuid", "slug": "poet", "name": "Poet", "name_ru": "Поэт", "icon_emoji": "📜", "is_premium": true, "sort_order": 10},
  {"id": "uuid", "slug": "rapper", "name": "Rapper", "name_ru": "Рэпер", "icon_emoji": "🎤", "is_premium": true, "sort_order": 11},
  {"id": "uuid", "slug": "anime", "name": "Anime", "name_ru": "Аниме", "icon_emoji": "✨", "is_premium": true, "sort_order": 12},
  {"id": "uuid", "slug": "lovecraft", "name": "Lovecraftian", "name_ru": "Лавкрафтианский", "icon_emoji": "🐙", "is_premium": true, "sort_order": 13},
  {"id": "uuid", "slug": "gen_z", "name": "Gen Z", "name_ru": "Зумер", "icon_emoji": "💅", "is_premium": true, "sort_order": 14},
  {"id": "uuid", "slug": "noir", "name": "Film Noir", "name_ru": "Нуар", "icon_emoji": "🕵️", "is_premium": true, "sort_order": 15},
  {"id": "uuid", "slug": "royal", "name": "Royal Court", "name_ru": "Королевский двор", "icon_emoji": "👑", "is_premium": true, "sort_order": 16}
]
```

## Set Style

UPSERT via Supabase SDK (RLS allows user to write own rows):

```dart
await supabase.from('user_character_styles').upsert({
  'user_id': userId,
  'character_id': characterId,
  'style_id': selectedStyleId,
});
```

No separate API call needed. RLS handles auth.

## Get Current Style

```dart
final current = await supabase
  .from('user_character_styles')
  .select('style_id, communication_styles(slug, name, name_ru, icon_emoji)')
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .maybeSingle();

// If null → "natural" (default, no style set)
```

## Where to Show

### 1. Chat Screen — Style Picker Button

In the chat header or as a floating button. Shows current style emoji.

```
┌─────────────────────────────────┐
│ [Avatar] Nadia 💗    😏 [X]    │  ← 😏 = current style emoji
│ Lvl 60 ━━━━━━━━━━              │
└─────────────────────────────────┘
```

Tap → bottom sheet with style grid.

### 2. Style Picker Bottom Sheet

```
┌─────────────────────────────────────┐
│  🎭 Communication Style             │
│                                     │
│  FREE:                              │
│  [💬 Natural ✓] [🌸 Tender]        │
│  [😏 Sarcastic] [🤔 Philosopher]   │
│  [😘 Flirty]                        │
│                                     │
│  PREMIUM:                           │
│  [📜 Poet 🔒] [🎤 Rapper 🔒]      │
│  [✨ Anime 🔒] [🐙 Lovecraft 🔒]  │
│  [💅 Gen Z 🔒] [🕵️ Noir 🔒]      │
│  [👑 Royal 🔒]                      │
│                                     │
│  🔒 = tap shows upgrade paywall     │
└─────────────────────────────────────┘
```

- Current style has checkmark
- Premium styles show lock for free users
- Tap free style → instant switch (UPSERT)
- Tap locked style → paywall
- No transition message — next message uses new style

### 3. Character Creation (UGC) — Default Style

During character creation wizard, after personality step, optionally let user pick a starting style:

```
┌─────────────────────────────────────┐
│  How should they talk?              │
│                                     │
│  [💬 Natural] [🌸 Tender]          │
│  [😏 Sarcastic] [🤔 Deep]         │
│  [😘 Flirty]                        │
│                                     │
│  (can change anytime in chat)       │
└─────────────────────────────────────┘
```

On character creation, if style selected:
```dart
// After character is created:
await supabase.from('user_character_styles').insert({
  'user_id': userId,
  'character_id': newCharacterId,
  'style_id': selectedStyleId,
});
```

### 4. Character Profile Card

Show current style badge on profile:

```
┌──────────────────────┐
│  [Avatar]            │
│  Nadia 💗            │
│  😏 Sarcastic        │  ← style badge
│  Travel Journalist   │
└──────────────────────┘
```

## Tier Gating

| Tier | Access |
|------|--------|
| Free | 5 styles: natural, tender, sarcastic, philosopher, flirty |
| Plus | All 12 styles |
| Pro | All 12 styles |

Check `is_premium` field. If `true` and user is free → show lock icon.

If user had premium, selected a premium style, then downgraded: style stays active. They can't select NEW premium styles but keep what they had.

## Caching

Cache the catalog locally — it changes rarely (new styles = app update level event).

```dart
// Load once on app start, cache in memory
class StylesRepository {
  List<CommunicationStyle>? _cachedStyles;
  
  Future<List<CommunicationStyle>> getCatalog() async {
    if (_cachedStyles != null) return _cachedStyles!;
    final data = await supabase.from('communication_styles')...;
    _cachedStyles = data.map(CommunicationStyle.fromJson).toList();
    return _cachedStyles!;
  }
}
```

## Localization

Use `name_ru` / `description_ru` when locale is Russian, otherwise `name` / `description`.

## Checklist

- [ ] Style picker bottom sheet UI (chat screen)
- [ ] Current style indicator in chat header (emoji badge)
- [ ] Read catalog from `communication_styles` table
- [ ] UPSERT style via `user_character_styles` table
- [ ] Read current style on chat open
- [ ] Lock icon + paywall for premium styles
- [ ] Optional: style picker in character creation wizard
- [ ] Optional: style badge on character profile card
- [ ] Cache catalog in memory
- [ ] Localize names/descriptions (EN/RU)
