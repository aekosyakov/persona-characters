# Character Profile — Redesign Spec

**Status:** Backend ready, frontend implementation pending
**Problem:** Current profile is a wall-of-text backstory that nobody reads
**Solution:** Two-tab layout with scannable structured data + opt-in deep story
**Prototype:** `character-profile-v5.jsx`, `diary-redesign.jsx`

---

## 0. What's Already Done (Backend)

All profile data is **generated and deployed** to Supabase. No backend work needed — just read the fields.

| Field | DB Column | Type | Status |
|---|---|---|---|
| Bio (2 sentences) | `characters.bio_short` | TEXT | Populated for all 16 characters |
| Interests (6 chips) | `characters.interests` | JSONB array of strings | Populated |
| Favorites | `characters.favorites` | JSONB object | Populated |
| Personality bars | `characters.personality_traits` | JSONB array of {trait, value} | Populated |
| Accent color | `characters.accent_color` | TEXT (hex) | Populated |
| Chip palette | `characters.chip_palette` | JSONB array of 6 hex strings | Populated |
| Tagline | `characters.tagline` | TEXT | Already existed |
| Backstory | `characters.backstory` | TEXT | Already existed |
| Name / Age | `characters.name` / `characters.age` | TEXT / INT | Already existed |

**Migration:** `00080_taste_profile_columns` (already applied to production)

**Generation command:** `python characters/scripts/generate_text.py generate-taste-profile --characters all --force`

---

## 1. Header (Always Visible)

### Name Row
```
Nadia  28
```
- **Name:** 26px, weight 800
- **Age:** 18px, muted color, inline after name

> **Note:** `country_of_birth` column does not exist yet. Flag emoji is deferred — origin city is available in `backstory_data.origin` inside `v2_data` JSONB but not as a top-level field. Add later if needed.

### Tagline
```
+--------------------------------------+
| | "Every place has a story worth     |
| |  telling"                          |
+--------------------------------------+
```
- Accent-colored left border (3px) — use `accent_color` from DB
- Background: `accent_color` at 10% opacity
- Italic, 14px
- Source: `characters.tagline`

### Tab Switcher
```
+--------------------------------------+
|  [ * About ]     [   Story   ]       |
+--------------------------------------+
```
- iOS-style segmented control
- Active tab filled with `accent_color`
- Two tabs only: About and Story

---

## 2. Tab: About (Default)

What the user sees first. Must answer "do I want to talk to this person?" in 10 seconds.

### Bio
- Source: `characters.bio_short`
- Max 2 sentences, ~150 chars
- 14px, normal weight, slightly muted color

**Live examples from DB:**
- Nadia: "Travel journalist collecting stories and tiny hotel soaps from 47 countries. Currently writing between cafes, chasing golden hour light, and trying to perfect Georgian khachapuri."
- Luna: "Astronomy PhD student who guides visitors through the universe at the local planetarium. Still cries when she sees Saturn's rings through a telescope."
- Leo: "Firefighter who runs toward danger during the day and builds wooden furniture at 2am when he can't sleep. Big Italian family, bigger heart, and a black cat named Fig who follows him everywhere."

### Interests (Colored Chips)
```
[Film photography] [Sunrise climbing] [Local bakeries]
[Airport novels] [Cultural journalism] [Recipe hunting]
```
- Source: `characters.interests` — JSON array of 6 strings
- Source: `characters.chip_palette` — JSON array of 6 hex color strings

**How to render each chip:**
```dart
// chip_palette is ["#D4A574", "#B8956A", "#E6C9A3", "#A67C5A", "#F2E4D3", "#8B6F47"]
// interests is ["Film photography", "Sunrise climbing", ...]
// Chip i uses color chip_palette[i]

Container(
  padding: EdgeInsets.symmetric(horizontal: 10, vertical: 4),
  decoration: BoxDecoration(
    color: chipColor.withOpacity(0.10),        // 10% bg
    border: Border.all(color: chipColor.withOpacity(0.20)),  // 20% border
    borderRadius: BorderRadius.circular(12),
  ),
  child: Text(interests[i], style: TextStyle(color: chipColor, fontSize: 12)),
)
```

### Favorites (2-Column Grid)

- Source: `characters.favorites` — JSONB object

**Actual DB structure** (example: Nadia):
```json
{
  "music": ["Frank Ocean", "Alt-J", "Rosalia", "Glass Animals"],
  "film_or_show": ["Emily in Paris", "Call Me By Your Name"],
  "book": ["Educated — Tara Westover"],
  "podcast_or_youtube": ["Conan O'Brien Needs a Friend"],
  "game": null,
  "comfort_drink": "cortado with oat milk",
  "comfort_food": "fresh stroopwafels from Amsterdam street vendors",
  "place": "sunrise from any rooftop, anywhere in the world"
}
```

**Display as 2-column grid, 5 visible items:**

| Position | Category | Icon | What to show |
|---|---|---|---|
| 1 | Music | `music_note` | Join first 2-3 artists with comma |
| 2 | Film/Show | `movie` | Join first 1-2 titles |
| 3 | Book | `menu_book` | First book title (truncate author if long) |
| 4 | Drink | `local_cafe` | `comfort_drink` string |
| 5 | Place | `place` | `place` string |

**Optional row 6** (show only if non-null): `game` or `podcast_or_youtube`

**Card styling:**
```dart
Container(
  padding: EdgeInsets.all(10),
  decoration: BoxDecoration(
    color: Colors.white.withOpacity(0.03),   // very subtle card bg
    borderRadius: BorderRadius.circular(8),
  ),
  child: Row(children: [
    Icon(icon, size: 16, color: accentColor),
    SizedBox(width: 8),
    Expanded(child: Text(value, style: TextStyle(fontSize: 13, color: Colors.white70))),
  ]),
)
```

---

## 3. Tab: Story (Opt-In)

For users who are already interested and want depth.

### Personality Bars
- Source: `characters.personality_traits` — JSONB array

**Actual DB structure** (example: Nadia):
```json
[
  {"trait": "Adventurous", "value": 92},
  {"trait": "Vulnerable", "value": 35},
  {"trait": "Spontaneous", "value": 87},
  {"trait": "Homebody", "value": 18}
]
```

```
Adventurous                     92%
============================----

Vulnerable                      35%
===========-----------------

Spontaneous                     87%
==========================------

Homebody                        18%
=====------------------------
```

- 4 traits per character
- Gradient fill using `accent_color`
- The **shape** matters — not all bars should be high. Low values are interesting (Nadia: Vulnerable 35%, Homebody 18%)
- Trait label left-aligned, percentage right-aligned
- Bar height: 6px, border-radius: 3px

### Backstory
- Source: `characters.backstory`
- Split by `\n\n` into `<p>` blocks
- Muted text color (not bright white)
- 13px font, 1.65 line height

---

## 4. Complete Data Source Reference

### Fields from `characters` table (all populated):

```sql
SELECT
  name,                    -- "Nadia"
  age,                     -- 28
  tagline,                 -- "Every place has a story worth telling"
  bio_short,               -- 2-sentence bio (TEXT)
  interests,               -- ["Film photography", ...] (JSONB, 6 items)
  favorites,               -- {music: [...], film_or_show: [...], ...} (JSONB)
  personality_traits,       -- [{trait: "Adventurous", value: 92}, ...] (JSONB, 4 items)
  accent_color,            -- "#D4A574" (TEXT)
  chip_palette,            -- ["#D4A574", "#B8956A", ...] (JSONB, 6 hex strings)
  backstory,               -- Full text (TEXT)
  color_primary            -- "#D4A574" (legacy, use accent_color instead)
FROM characters
WHERE id = 'nadia';
```

### Field formats cheat sheet:

| Field | Type | Example |
|---|---|---|
| `bio_short` | string | "Travel journalist collecting stories..." |
| `interests` | string[] | `["Film photography", "Sunrise climbing", ...]` |
| `favorites.music` | string[] | `["Frank Ocean", "Alt-J", "Rosalia"]` |
| `favorites.film_or_show` | string[] | `["Emily in Paris", "Call Me By Your Name"]` |
| `favorites.book` | string[] | `["Educated — Tara Westover"]` |
| `favorites.comfort_drink` | string | `"cortado with oat milk"` |
| `favorites.comfort_food` | string | `"fresh stroopwafels from Amsterdam street vendors"` |
| `favorites.place` | string | `"sunrise from any rooftop, anywhere in the world"` |
| `favorites.podcast_or_youtube` | string[] or null | `["Conan O'Brien Needs a Friend"]` |
| `favorites.game` | string[] or null | `null` (most characters) |
| `personality_traits` | {trait, value}[] | `[{"trait": "Adventurous", "value": 92}, ...]` |
| `accent_color` | string (hex) | `"#D4A574"` |
| `chip_palette` | string[] (6 hex) | `["#D4A574", "#B8956A", "#E6C9A3", ...]` |

---

## 5. All Character Accent Colors

Generated per character, stored in `accent_color`:

| Character | Vibe | Hex |
|---|---|---|
| Nadia | Warm sand | `#D4A574` |
| Aria | Purple | `#8B4A9C` |
| Luna | Steel blue | `#4A5D7A` |
| Lena | Hot pink | `#FF6B9D` |
| Leo | Amber | `#D97706` |
| Marcus | Amber | `#D97706` |
| Maya | Ocean blue | `#2E86AB` |
| Meera | Amber | `#D97706` |
| Sasha | Orange | `#FF6B35` |
| Sofia | Warm sand | `#D4A574` |
| Finn | Navy | `#2E5984` |
| Raven | Sienna | `#8B4513` |
| Ren | Steel blue | `#4A5D7A` |
| Victor | Sienna | `#8B4513` |
| Yuki | Orange | `#FF6B35` |
| Zara | Amber | `#D97706` |

> Some colors repeat (amber is popular). Regenerate with `--force` if more variety needed.

CTA button ("Start Talking") uses `accent_color` as gradient fill.

---

## 6. Dart Model Suggestion

```dart
class CharacterProfile {
  final String name;
  final int age;
  final String tagline;
  final String bioShort;
  final List<String> interests;
  final CharacterFavorites favorites;
  final List<PersonalityTrait> personalityTraits;
  final String accentColor;
  final List<String> chipPalette;
  final String backstory;
}

class CharacterFavorites {
  final List<String> music;
  final List<String> filmOrShow;
  final List<String> book;
  final List<String>? podcastOrYoutube;
  final List<String>? game;
  final String comfortDrink;
  final String comfortFood;
  final String place;
}

class PersonalityTrait {
  final String trait;   // "Adventurous"
  final int value;      // 92
}
```

---

## 7. Diary Redesign

The diary is accessed from the character profile or chat menu. Current state: single wall-of-text entry. New design:

### Month Timeline (Horizontal Scroll)
```
[ Mar *6 ]  [ Feb *12 ]  [ Jan *9 ]  [ Dec *4 ]  ...
```
- Active month highlighted with `accent_color`
- Entry count below each month label
- Scrolls horizontally for older months

### Collapsed Entry Cards
```
+--------------------------------------+
| | Day 6 -- Mar 6       [fire] Intense|
|                                      |
| it's past midnight and i'm still     |
| at the mixing desk, chief snoring... |
|                                      |
| tap to read more                     |
+--------------------------------------+
```
- **Default state:** ~1.5 lines of preview text
- **Expanded state:** full entry text, paragraphs separated
- **Tap to toggle** expand/collapse
- Left border in mood color
- Mood badge top-right: emoji + label + colored bg

### Mood Per Entry

| Mood | Emoji | Color |
|---|---|---|
| Dreamy | moon | `#A78BFA` |
| Warm | sun | `#F59E0B` |
| Intense | fire | `#F43F5E` |
| Playful | sparkle | `#38BDF8` |
| Melancholy | cloud | `#6B7280` |
| Excited | bolt | `#10B981` |

### Milestones in Timeline
```
+--------------------------------------+
| [party] Day 8                        |
| Level 25 -- Aria now shares          |
| personal stories                     |
+--------------------------------------+
```

### Diary DB Schema

```sql
CREATE TABLE character_diary_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users NOT NULL,
  character_id UUID REFERENCES characters NOT NULL,
  day_number INT NOT NULL,
  entry_date DATE NOT NULL,
  mood TEXT NOT NULL,          -- dreamy/warm/intense/playful/melancholy/excited
  preview TEXT NOT NULL,       -- first ~100 chars
  full_text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE relationship_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users NOT NULL,
  character_id UUID REFERENCES characters NOT NULL,
  day_number INT NOT NULL,
  milestone_type TEXT NOT NULL,  -- level_up/photo_unlock/name_usage/mode_switch/streak
  title TEXT NOT NULL,
  icon TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
```

---

## 8. Implementation Plan

| Task | Effort | Priority | Notes |
|---|---|---|---|
| **Profile P0** | | | |
| Add `CharacterProfile` / `CharacterFavorites` models | 0.5 day | P0 | Parse new JSONB fields |
| Tab switcher (About/Story) | 0.5 day | P0 | Segmented control with `accent_color` |
| About tab: bio_short + interest chips | 0.5 day | P0 | Use `chip_palette` for colors |
| About tab: favorites grid | 0.5 day | P0 | 2-column, emoji icons |
| Story tab: personality bars | 0.5 day | P0 | Animated fill with `accent_color` |
| Story tab: backstory paragraphs | 0.25 day | P0 | Split on `\n\n`, muted text |
| Accent-colored tagline + CTA button | 0.25 day | P0 | Use `accent_color` |
| **Profile total** | **~3 days** | | |
| **Diary P1** | | | |
| Month timeline horizontal scroll | 1 day | P1 | |
| Collapsed/expandable entry cards | 1 day | P1 | |
| Mood per entry (generation + UI) | 0.5 day | P1 | |
| Milestones in timeline | 0.5 day | P1 | |
| DB schema + Edge Function | 1 day | P1 | |
| **Diary total** | **~4 days** | | |

**DB work: DONE.** Migration 00080 applied, all 16 characters populated. No backend changes needed for P0 profile work.
