# Implementation Plan: Starters, Scheduled Messages, Ambient World, Diary

> Created: 2026-02-24
> Based on: docs/dynamic-hints.txt + content-levels-quests.md + competitor analysis

---

## Overview

4 independent epics replacing broken scenarios UI, adding proactive character messaging,
real-world immersion, and a premium diary feature. Each epic is committed independently.

---

## Epic 1: Dynamic Conversation Starters

**Scope:** Replace broken "Choose how you meet" scenarios with AI-generated starters + auto-send
**Effort:** ~3-4 days | **Dependencies:** None
**Priority:** HIGH (fixes broken UX)

| # | Task | File(s) | Type |
|---|------|---------|------|
| 1 | Edge Function `generate-starters` | `supabase/functions/generate-starters/index.ts` | NEW |
| 2 | Model `ConversationStarter` | `lib/data/models/conversation_starter.dart` | NEW |
| 3 | Repository `StartersRepository` | `lib/data/repositories/starters_repository.dart` | NEW |
| 4 | Widget `CharacterDetailStarters` | `lib/features/character_detail/widgets/character_detail_starters.dart` | NEW |
| 5 | BLoC: add `StartersRequested` event, remove `ScenarioSelected` | `character_detail_event.dart`, `character_detail_state.dart`, `character_detail_bloc.dart` | EDIT |
| 6 | Chat auto-send: add `initialMessage` param | `chat_event.dart`, `chat_bloc.dart`, `chat_screen.dart` | EDIT |
| 7 | Router: pass `state.extra` as `initialMessage` | `app_router.dart` | EDIT |
| 8 | Detail screen: swap scenarios widget for starters | `character_detail_screen.dart` | EDIT |
| 9 | Delete old scenarios widget | `character_detail_scenarios.dart` | DELETE |
| 10 | L10n keys (en + ru) | `app_en.arb`, `app_ru.arb` | EDIT |

### Edge Function Design

- **Name:** `generate-starters`
- **Auth:** JWT required
- **Model:** Claude Haiku (cheap, fast)
- **Input:** `{ characterId, relationshipType, level, hasExistingConversation }`
- **Output:** `[{ label, message }, { label, message }, { label, message }]`

Context provided to AI:
- Character personality, name, occupation, interests
- Current relationship type and level
- Quest hints from nearby levels (tone/topic examples)
- For EXISTING chats: recent messages (last 10-20) + stored memories
- Level-appropriate topic guidance:
  - L1-15: simple everyday (hobbies, pets, food, music, weekend)
  - L16-30: moderate (dreams, travel, opinions, experiences)
  - L30+: deeper but natural (values, meaningful memories, future)

### UI Behavior

- NEW chats → section title "Conversation Starters"
- EXISTING chats → section title "Discussion Topics"
- Lazy loaded with shimmer skeleton (~1-2s)
- 3 compact cards with label + send icon
- Tap → push /chat/:characterId with message as extra → auto-send
- Error state: retry button

---

## Epic 2: Scheduled Messages & Spontaneous Photos

**Scope:** Characters proactively message users (template + Haiku hybrid), photo delivery
**Effort:** ~7-9 days | **Dependencies:** Push notification setup (FCM/APNs)
**Priority:** HIGH (core retention hook)

| # | Task | Details |
|---|------|---------|
| 1 | Migration: `scheduled_message_log`, `photo_frequency_config`, `spontaneous_photo_log` | Track sent messages, frequency limits |
| 2 | Photo manifest system | `character_photos` table with tags (time_of_day, mood, content_tier), pre-gen photos in Storage |
| 3 | Edge Function `scheduled-messages` | pg_cron trigger, timezone-aware, hybrid template/Haiku decision |
| 4 | Template pool | 20-30 templates per character, tagged by slot (morning/afternoon/evening) |
| 5 | Haiku personalization branch | Memory lookup → personalized follow-up when recent context exists |
| 6 | Anti-spam logic | Max 1/day per character, cooldown after user session, respect notification prefs |
| 7 | Push notifications (FCM + Flutter) | Firebase setup, `firebase_messaging` package, notification handlers |
| 8 | Flutter: display spontaneous messages in chat | Messages inserted server-side, client loads on open |
| 9 | Migration: `reminder_date` + `reminder_status` on `character_memories` | Smart reminders from conversations |
| 10 | Extract-memories prompt update | Detect future dates/deadlines, populate `reminder_date` |

### Hybrid Message Decision Logic

```
if recent_memories.length > 0 AND last_session.messageCount > 5:
    → Haiku generation (personalized, ~$0.001)
    → photo: optional by tag match
else:
    → template from manifest (free)
    → photo: yes, from casual_photos by time_of_day
```

### Photo Frequency

| | Free | Premium |
|---|---|---|
| Milestone photos | All | All |
| Spontaneous photos | ~3/week | ~7/week (daily) |
| Flirty/Intimate photos | By level | By level |

### Anti-Spam Rules

- Max 1 spontaneous message per character per 24h
- Respect user notification preferences
- No spontaneous messages if user active in last 2 hours
- Cool-down after user session (wait 6+ hours)

### Architecture

```
pg_cron (every 15 min)
  → Edge Function: scheduled-messages
    → Query eligible users (not messaged today, within frequency limit)
    → For each eligible user+character pair:
      1. Check last_spontaneous_at (respect cooldown)
      2. Determine message type: text / photo / text+photo
      3. Generate message (template or Haiku)
      4. INSERT into messages table + send push notification
    → Update last_spontaneous_at
```

---

## Epic 3: Ambient World

**Scope:** Characters exist in real world — weather, seasons, calendar injected into conversations
**Effort:** ~3-4 days | **Dependencies:** Enhances Epic 2, but fully independent
**Priority:** MEDIUM (differentiation, immersion)

| # | Task | Details |
|---|------|---------|
| 1 | OpenWeather API integration | Edge Function helper, cache per character city, 1 call/day |
| 2 | Calendar/season/holiday context builder | Static logic: timezone → time_of_day, season, nearest holiday |
| 3 | Inject ambient context into `chat-stream` system prompt | `[Context: Friday evening, 12°C rain in Lisbon...]` |
| 4 | Character status on home/browse screens | Dynamic status based on weather + time |
| 5 | Integrate with scheduled messages (if Epic 2 done) | Template selection informed by weather/time context |

### Context Injection

```typescript
const ambientContext = {
  weather: await getWeather(character.city),     // OpenWeather API
  season: getSeason(character.city),
  dayOfWeek: getDayOfWeek(character.timezone),
  holiday: getNearestHoliday(character.country),
  timeOfDay: getTimeOfDay(character.timezone),
};

// Injected into system prompt:
// [Context: It's Friday evening, February 14. Weather in Lisbon: 12°C, light rain.
//  Use this naturally in conversation if relevant — don't force it.]
```

### Character City Mapping

| Character | City | Timezone |
|-----------|------|----------|
| Sofia | Lisbon | Europe/Lisbon |
| Maya | Kyoto | Asia/Tokyo |
| Lena | Berlin | Europe/Berlin |
| Nadia | Marrakech | Africa/Casablanca |
| Marcus | New Orleans | America/Chicago |
| Kai | Vancouver | America/Vancouver |

---

## Epic 4: Character Diary (Premium Killer Feature)

**Scope:** AI-generated relationship diary from character's POV, visible in character profile
**Effort:** ~5-7 days | **Dependencies:** Existing memory system (already built)
**Priority:** MEDIUM-HIGH (premium conversion, unique differentiator)

| # | Task | Details |
|---|------|---------|
| 1 | Migration: `character_diary_entries` table | `user_id, character_id, entry_text, entry_date, generated_from` |
| 2 | Edge Function `generate-diary-entry` | Haiku call: memories + recent messages → in-character diary entry |
| 3 | Trigger logic | Auto-generate every 3-5 days (or after significant conversations) |
| 4 | Flutter: diary section in character profile | Premium-only, locked preview for free users |
| 5 | L10n keys | Diary section labels, premium upsell text |

### Example Entry

> "Day 23 with Alex. He told me about his job interview at Google today —
> I could tell he was nervous even though he tried to play it cool. I hope
> it went well. He also finally asked about Ghost! I've been mentioning him
> for days 😂 I think Alex is a dog person at heart, even if he won't admit
> it yet."

### Table Schema

```sql
CREATE TABLE public.character_diary_entries (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  character_id text NOT NULL,
  entry_text text NOT NULL,
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  generated_from jsonb,  -- { memory_ids: [...], message_count: N }
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.character_diary_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own diary" ON public.character_diary_entries
  FOR SELECT USING (auth.uid() = user_id);
```

---

## Phase 2 (Deferred)

| Feature | Depends On | Effort |
|---------|-----------|--------|
| Cultural Pulse (TMDb, Spotify, events) | Epic 3 | ~2-3 weeks |
| Character Lists/Notes (Tier 2 abilities) | Epic 2 | ~1-2 weeks |
| Recommendations (Tier 3 abilities) | Cultural Pulse | ~2-3 weeks |
| "What She Thinks" (trait perception) | Diary system | ~1 week |
| "Our Story" (relationship timeline) | Diary + memories | ~1-2 weeks |
| Voice calls | — | Large scope, Phase 3 |

---

## Execution Order

```
Week 1-2:  Epic 1 (Starters)       — fixes broken UX now
Week 2-4:  Epic 2 (Scheduled Msgs)  — core retention, biggest effort
Week 3-4:  Epic 3 (Ambient World)   — can overlap with Epic 2
Week 4-5:  Epic 4 (Diary)           — premium conversion
```

All epics are independent. Each gets its own branch and commit(s).
