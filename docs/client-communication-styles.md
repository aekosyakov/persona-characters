# Communication Styles v3 — Client Guide

## Overview

Users can change how a character communicates — flirty, anime, yoda, noir, mafia, samurai, etc.
Per user+character pair. One style at a time. Server injects style examples into Claude's system prompt.

## What Changed (v3)

- **19 styles** (was 10) — Wave 2 adds 9 new archetype-based styles
- **3-tier gating** via `required_tier` column: `free`, `plus`, `unlimited`
- Old `is_premium` boolean still works but `required_tier` is the source of truth
- Wave 1: Astrology, Bollywood, Yoda, Shakespeare, Pirate, Vampire
- Wave 2: Nerd, Boss, Rockstar, Detective, Royalty, Cowboy, Mentor, Mafia, Samurai

## Server Status: DONE

- DB: `communication_styles` — 19 active styles with `required_tier` column (migration 00124)
- DB: `user_character_styles` — user_id + character_id -> style_id
- RLS: users can read catalog, read/write own styles
- chat-stream: randomly samples 8 examples from the style's `examples` JSONB, language/gender-aware
- History auto-cleared when style changes (prevents Claude from copying old patterns)
- All 19 styles have 50 examples × 3 variants (en, ru_f, ru_m) = 2850 total phrases

## Active Styles Catalog

```
FREE (no subscription needed):
  😘 Flirty        — Playful, teasing, charming
  🤓 Nerd          — Geeky metaphors from games, sci-fi, anime, tech
  💼 Boss          — Cold corporate confidence, productivity jargon
  🎸 Rockstar      — Stage swagger, rebellious charm, magnetic confidence

PLUS (required_tier = 'plus'):
  ✨ Anime          — Kawaii, dramatic reactions, tropes
  💀 Gen Z          — No cap, bestie, it's giving
  🔮 Astrology      — Zodiac signs, retrogrades, cosmic blame
  💃 Bollywood      — Grand romantic drama, destiny, dramatic weather
  🔍 Detective      — Sharp investigator, reads people like evidence
  👑 Royalty        — Noble, graciously condescending, regal warmth
  🤠 Cowboy         — Old western warmth, dry humor, campfire wisdom
  🧭 Mentor         — Firm guidance, tough love, earned praise

PRO (required_tier = 'unlimited'):
  🟢 Yoda           — Inverted speech, wise observations, padawan energy
  ⚔️ Shakespeare    — Elizabethan English, thou and thee
  🕵️ Film Noir     — Hard-boiled detective narration, moody city poetry
  🏴‍☠️ Pirate         — Arr, nautical swagger, treasure and rum
  🧛 Vampire        — Immortal elegance, centuries-old perspective
  🖤 Mafia          — Dangerously calm mob boss, Italian cinema vibes
  🏯 Samurai        — Stoic warrior code, minimal words, maximum weight
```

## Data: Read Catalog

```dart
final styles = await supabase
  .from('communication_styles')
  .select('id, slug, name, name_ru, description, description_ru, icon_emoji, required_tier, is_premium, sort_order')
  .eq('is_active', true)
  .order('sort_order');
```

Response shape (19 styles, sorted by sort_order):
```json
[
  {"id": "uuid", "slug": "flirty", "name": "Flirty", "name_ru": "Флиртующий", "icon_emoji": "😘", "required_tier": "free", "is_premium": false, "sort_order": 5},
  {"id": "uuid", "slug": "nerd", "name": "Nerd", "name_ru": "Нёрд", "icon_emoji": "🤓", "required_tier": "free", "is_premium": false, "sort_order": 6},
  {"id": "uuid", "slug": "boss", "name": "Boss", "name_ru": "Босс", "icon_emoji": "💼", "required_tier": "free", "is_premium": false, "sort_order": 7},
  {"id": "uuid", "slug": "rockstar", "name": "Rockstar", "name_ru": "Рокстар", "icon_emoji": "🎸", "required_tier": "free", "is_premium": false, "sort_order": 8},
  {"id": "uuid", "slug": "anime", "name": "Anime", "name_ru": "Аниме", "icon_emoji": "✨", "required_tier": "plus", "is_premium": true, "sort_order": 20},
  {"id": "uuid", "slug": "gen_z", "name": "Gen Z", "name_ru": "Зумер", "icon_emoji": "💀", "required_tier": "plus", "is_premium": true, "sort_order": 21},
  {"id": "uuid", "slug": "astrology", "name": "Astrology", "name_ru": "Астрология", "icon_emoji": "🔮", "required_tier": "plus", "is_premium": true, "sort_order": 30},
  {"id": "uuid", "slug": "bollywood", "name": "Bollywood", "name_ru": "Болливуд", "icon_emoji": "💃", "required_tier": "plus", "is_premium": true, "sort_order": 31},
  {"id": "uuid", "slug": "detective", "name": "Detective", "name_ru": "Детектив", "icon_emoji": "🔍", "required_tier": "plus", "is_premium": true, "sort_order": 32},
  {"id": "uuid", "slug": "royalty", "name": "Royalty", "name_ru": "Королевская особа", "icon_emoji": "👑", "required_tier": "plus", "is_premium": true, "sort_order": 33},
  {"id": "uuid", "slug": "cowboy", "name": "Cowboy", "name_ru": "Ковбой", "icon_emoji": "🤠", "required_tier": "plus", "is_premium": true, "sort_order": 34},
  {"id": "uuid", "slug": "mentor", "name": "Mentor", "name_ru": "Наставник", "icon_emoji": "🧭", "required_tier": "plus", "is_premium": true, "sort_order": 35},
  {"id": "uuid", "slug": "noir", "name": "Film Noir", "name_ru": "Нуар", "icon_emoji": "🕵️", "required_tier": "unlimited", "is_premium": true, "sort_order": 36},
  {"id": "uuid", "slug": "yoda", "name": "Yoda", "name_ru": "Йода", "icon_emoji": "🟢", "required_tier": "unlimited", "is_premium": true, "sort_order": 40},
  {"id": "uuid", "slug": "shakespeare", "name": "Shakespeare", "name_ru": "Шекспир", "icon_emoji": "⚔️", "required_tier": "unlimited", "is_premium": true, "sort_order": 41},
  {"id": "uuid", "slug": "pirate", "name": "Pirate", "name_ru": "Пират", "icon_emoji": "🏴‍☠️", "required_tier": "unlimited", "is_premium": true, "sort_order": 42},
  {"id": "uuid", "slug": "vampire", "name": "Vampire", "name_ru": "Вампир", "icon_emoji": "🧛", "required_tier": "unlimited", "is_premium": true, "sort_order": 43},
  {"id": "uuid", "slug": "mafia", "name": "Mafia", "name_ru": "Мафия", "icon_emoji": "🖤", "required_tier": "unlimited", "is_premium": true, "sort_order": 44},
  {"id": "uuid", "slug": "samurai", "name": "Samurai", "name_ru": "Самурай", "icon_emoji": "🏯", "required_tier": "unlimited", "is_premium": true, "sort_order": 45}
]
```

## Set / Get Style

**UPSERT** (RLS allows user to write own rows):
```dart
await supabase.from('user_character_styles').upsert({
  'user_id': userId,
  'character_id': characterId,
  'style_id': selectedStyleId,
  'updated_at': DateTime.now().toIso8601String(),
});
```

**Read current**:
```dart
final current = await supabase
  .from('user_character_styles')
  .select('style_id, communication_styles(slug, name, name_ru, icon_emoji)')
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .maybeSingle();

// If null → no style active (character uses its default voice)
```

## 3-Tier Gating Logic

Use `required_tier` to determine access:

```dart
bool canUseStyle(String requiredTier, String userTier) {
  const tierOrder = {'free': 0, 'plus': 1, 'unlimited': 2};
  return (tierOrder[userTier] ?? 0) >= (tierOrder[requiredTier] ?? 0);
}
```

| `required_tier` | Free user | Plus user | Pro user |
|-----------------|-----------|-----------|----------|
| `free`          | unlocked  | unlocked  | unlocked |
| `plus`          | locked    | unlocked  | unlocked |
| `unlimited`     | locked    | locked    | unlocked |

**Downgrade behavior**: if user had Pro, selected a Pro style, then downgraded to Plus — style stays active. They can't select NEW Pro styles but keep what they had.

## UI: Style Picker Bottom Sheet

Tap style emoji in chat header → opens bottom sheet:

```
┌─────────────────────────────────────────────┐
│  🎭 Communication Style                     │
│                                             │
│  FREE                                       │
│  [🗨️ Natural] [😘 Flirty ✓]                │
│  [🤓 Nerd] [💼 Boss] [🎸 Rockstar]          │
│                                             │
│  PLUS                                       │
│  [✨ Anime 🔒] [💀 Gen Z 🔒]               │
│  [🔮 Astrology 🔒] [💃 Bollywood 🔒]       │
│  [🔍 Detective 🔒] [👑 Royalty 🔒]          │
│  [🤠 Cowboy 🔒] [🧭 Mentor 🔒]             │
│                                             │
│  PRO                                        │
│  [🟢 Yoda 🔒] [⚔️ Shakespeare 🔒]          │
│  [🕵️ Noir 🔒] [🏴‍☠️ Pirate 🔒]              │
│  [🧛 Vampire 🔒] [🖤 Mafia 🔒]             │
│  [🏯 Samurai 🔒]                            │
│                                             │
│  🔒 = tap shows upgrade paywall             │
│  ✓ = currently active style                 │
└─────────────────────────────────────────────┘
```

- Group by `required_tier` with section headers
- Current style has checkmark
- Locked styles show lock icon based on user's tier vs `required_tier`
- Tap unlocked style → instant switch (UPSERT) → no transition message, next message uses new style
- Tap locked style → paywall (show Plus or Pro upgrade depending on `required_tier`)
- "Reset" option → delete row from `user_character_styles` → character uses default voice

## UI: Chat Header Badge

Show current style emoji next to character name:

```
┌─────────────────────────────────┐
│ [Avatar] Nadia         🔮 [X]  │  ← current style emoji (tap to change)
│ Lvl 60 ━━━━━━━━━━              │
└─────────────────────────────────┘
```

If no style set → no badge (or subtle "🎭" icon to hint the feature exists).

## UI: Style Preview

Each style has example phrases in the DB (`examples` JSONB column). Client can show 3-4 preview phrases in the picker to help users understand the vibe:

```dart
final styles = await supabase
  .from('communication_styles')
  .select('id, slug, name, name_ru, icon_emoji, required_tier, examples')
  .eq('is_active', true)
  .order('sort_order');

// Extract preview examples (language-aware)
final isRussian = locale.languageCode == 'ru';
final gender = characterGender == 'male' ? 'm' : 'f';
final key = isRussian ? 'ru_$gender' : 'en';
final examples = (style['examples'][key] as List).take(4).toList();
```

Display 3-4 short phrases under each style name in the picker. This helps users preview the vibe before selecting.

## Caching

Cache the catalog locally — it changes rarely:

```dart
class StylesRepository {
  List<CommunicationStyle>? _cachedStyles;
  
  Future<List<CommunicationStyle>> getCatalog() async {
    if (_cachedStyles != null) return _cachedStyles!;
    final data = await supabase
      .from('communication_styles')
      .select()
      .eq('is_active', true)
      .order('sort_order');
    _cachedStyles = data.map(CommunicationStyle.fromJson).toList();
    return _cachedStyles!;
  }
  
  void invalidate() => _cachedStyles = null;
}
```

## Localization

Use `name_ru` / `description_ru` when locale is Russian, otherwise `name` / `description`.
Example previews use language+gender key from `examples` JSONB: `en`, `ru_f`, `ru_m`.

## Client Implementation Status

Already implemented (no changes needed for Wave 2):
- [x] Model: `CommunicationStyle` with `required_tier` field + `canUse(userTier)` method
- [x] Repository: `CommunicationStyleRepository` — fetch catalog, cache, get/set user style
- [x] BLoC: `ChatBloc` handles style changes via `communicationStyleChanged` event
- [x] UI: Style picker bottom sheet (grouped by tier, lock icons, Wrap layout)
- [x] UI: Chat header style badge (emoji + name pill, tap to open picker)
- [x] Gating: `required_tier` check against user's subscription tier
- [x] Gating: Paywall for locked styles (Plus or Pro depending on tier)
- [x] Localization: EN/RU names from DB, example phrases with language+gender keys
- [x] "Natural" pseudo-style as default (deletes `user_character_styles` row)

Wave 2 requires no client changes — all 19 styles auto-discovered from DB.

Optional enhancements:
- [ ] Style preview phrases (3-4 examples on tap-and-hold from `examples` JSONB)
- [ ] Style picker in character creation wizard (UGC)
- [ ] Style badge on character profile card
