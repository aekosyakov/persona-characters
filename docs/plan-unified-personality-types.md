# Plan: Unified Personality Types

## Problem

4 separate overlapping systems confuse users:

| System | Values | Where |
|---|---|---|
| MoodCategory enum | spicy, chill, chaos, comfort, deep | Home/Explore filters |
| CreationPreset enum | supportive, intellectual, mysterious, chaotic, provocative, chill | Character creation |
| CommunicationStyle DB | 15 styles | Chat picker |
| CharacterTag enum | 44 tags (shy, caring, loyal...) | Card badges |

Users see "Provocative" at creation, "Spicy" on Home, "Sarcastic" in chat picker — all related but different names.

## Goal

One unified list of 6 personality types everywhere:
**Supportive, Intellectual, Mysterious, Chaotic, Provocative, Chill**

## Target State

| Place | Current | Target |
|---|---|---|
| Creation | 6 presets | No change |
| Chat picker | 15 styles (confusing) | 6 presets (free) + premium voices |
| Home filters | 5 moods (spicy, chill, chaos, comfort, deep) | 6 presets |
| Explore filters | 5 moods + community | 6 presets + community |
| Card badges | 44 character tags | No change (traits, not types) |

## Mood → Preset Mapping

| Old mood | New preset | Notes |
|---|---|---|
| spicy | provocative | 1:1 |
| chill | chill | 1:1 |
| chaos | chaotic | 1:1 |
| comfort | supportive | 1:1 |
| deep | mysterious OR intellectual | Split — need to assign per character |

## Changes Required

### Client (Flutter)

1. **`MoodCategory` enum** (`lib/data/models/mood_category.dart`)
   - Replace 5 moods with 6 presets, or reuse `CreationPreset` enum directly
   - Update emoji, label, color for each

2. **`mood_bar.dart`** (`lib/features/home/widgets/mood_bar.dart`)
   - Update chips to show 6 preset types instead of 5 moods

3. **`ExploreFilter` enum** (`lib/features/browse/bloc/browse_state.dart`)
   - Replace 5 moods with 6 presets + community

4. **`explore_filter_chips.dart`** (`lib/features/browse/widgets/explore_filter_chips.dart`)
   - Update chips

5. **HomeBloc filtering** (`lib/features/home/bloc/home_bloc.dart` lines 235-258)
   - Filter by new mood_categories values (preset names instead of mood names)

6. **BrowseBloc filtering** (`lib/features/browse/bloc/browse_bloc.dart` lines 189-214)
   - Same update

7. **Chat picker** (`lib/features/chat/widgets/communication_style_sheet.dart`)
   - FREE section: show only the 6 preset types
   - PREMIUM section: keep voice styles (Poet, Rapper, Anime, etc.)
   - Title already renamed to "Personality"

8. **HomeFeedCard model** (`lib/data/models/home_feed_card.dart`)
   - Update mood_categories parsing to use new values

### Server (Supabase)

9. **Update `mood_categories`** on all characters
   ```sql
   UPDATE characters SET mood_categories = 
     array_replace(mood_categories, 'spicy', 'provocative');
   UPDATE characters SET mood_categories = 
     array_replace(mood_categories, 'comfort', 'supportive');
   UPDATE characters SET mood_categories = 
     array_replace(mood_categories, 'chaos', 'chaotic');
   -- 'deep' → manually assign 'mysterious' or 'intellectual' per character
   -- 'chill' stays 'chill'
   ```

10. **`assignMoodFromPreset()`** in `creation_taxonomy.ts`
    - Return preset name directly instead of mapping to mood
    ```
    supportive → ['supportive']  (was: ['comfort'])
    intellectual → ['intellectual']  (was: ['deep'])
    mysterious → ['mysterious']  (was: ['deep'])
    chaotic → ['chaotic']  (was: ['chaos'])
    provocative → ['provocative']  (was: ['spicy'])
    chill → ['chill']  (was: ['chill'])
    ```

11. **Home feed edge function** — if it filters by mood_categories, update filter values

12. **DB: hide duplicate communication_styles**
    - Already done: Natural and Tender are `is_active = false`
    - Consider hiding Philosopher and Flirty if they overlap with preset types

### Data Migration

13. **Curated characters (16)** — manually assign correct preset type as mood_category
    - Characters currently tagged 'deep' need split into 'mysterious' vs 'intellectual'
    
14. **UGC characters** — auto-assigned from preset at creation, should already have correct values after `assignMoodFromPreset()` is updated

## Not Changing

- **CharacterTag** (44 tags on cards) — these are personality traits, not types. Different purpose.
- **Premium voice styles** (Poet, Rapper, Anime, etc.) — stay as separate "fun" layer
- **conversation_styles/ JSON files** — examples stay tied to the 7 base styles

## Order of Operations

1. Update server: `assignMoodFromPreset()` + migrate mood_categories on existing characters
2. Update client: MoodCategory enum → 6 presets
3. Update client: Home/Explore filter chips
4. Update client: Chat picker (hide duplicates, show 6 presets in FREE)
5. Deploy + test
