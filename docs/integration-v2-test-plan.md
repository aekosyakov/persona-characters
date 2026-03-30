# Integration System v2 — Test Plan

## Deploy Order

```bash
# 1. Migrations (must be in order)
./scripts/deploy_remote.sh  # pushes 00104-00108

# 2. Edge functions (deploy after migrations)
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt
supabase functions deploy home-feed --no-verify-jwt
supabase functions deploy youtube-batch --no-verify-jwt
```

---

## Phase 1: Bug Fix + Discovery Suggestions

### 1.1 Bug Fix — `relationship_levels` table name

**Test:** Send a proactive message to a user who has a primary + secondary character (level >= 3).

- [ ] Before fix: secondary character selection silently fails (queries nonexistent `relationships` table)
- [ ] After fix: secondary character is sometimes selected (~30% of cron runs)
- [ ] Home feed loads without errors for returning users

**SQL verification:**
```sql
-- Should return rows, not error
SELECT * FROM relationship_levels WHERE user_id = '<test_user>' AND level >= 3;
```

### 1.2 Discovery Suggestions in SSE Response

**Test:** Send chat message containing integration keywords from a user WITHOUT the integration connected.

| Message | Expected `discovery_suggestions` |
|---|---|
| "какую музыку ты слушаешь?" | Apple Music bubble (icon ♫, color #FA2D48) |
| "что у меня завтра по плану?" | Calendar bubble (icon 📅, color #4285F4) |
| "посоветуй сериал" | TV bubble (icon 📺, color #9B59B6) |
| "чем ты увлекаешься?" | YouTube bubble (icon ▶, color #FF0000) |
| "привет как дела" | Empty (no keywords matched) |

- [ ] SSE `done` event contains `discovery_suggestions` array with correct metadata
- [ ] User WITH Apple Music connected: no Apple Music discovery bubble on music keywords
- [ ] Cooldown: second message with same keyword within 24h → no discovery bubble
- [ ] After 3 ignores: cooldown increases to 8 days (2^3)

**API call:**
```bash
curl -X POST <SUPABASE_URL>/functions/v1/chat-stream \
  -H "Authorization: Bearer <USER_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"content": "какую музыку слушаешь?", "character_id": "luna"}'
```

### 1.3 Regression

- [ ] Existing suggestions (6 pink bubbles) still work when no discovery triggers fire
- [ ] Non-app platforms (telegram, whatsapp) don't receive discovery_suggestions
- [ ] Image generation, XP, levels, streaks — all unaffected

---

## Phase 2: Privacy Rules + Voice Guides

### 2.1 Privacy Rules in System Prompt

**Calendar privacy — test with a user who has Google Calendar connected:**

| Calendar Event Title | Expected Character Behavior |
|---|---|
| "Therapy with Dr. Smith" | NO reaction at all (suppressed) |
| "Doctor appointment" | "Важное дело сегодня — удачи!" (no mention of doctor) |
| "Date with Anna" | "Классный вечер намечается!" (no mention of Anna) |
| "Interview at Google" | "Важный день — удачи!" (no mention of Google) |
| "Team standup" | No reaction (low score, recurring) |
| "Q3 Revenue Presentation" | "Презентация — удачи!" (type only, no title details) |

- [ ] Character NEVER mentions specific times ("at 14:00")
- [ ] Character NEVER mentions attendee names
- [ ] Character NEVER mentions company names or addresses

**YouTube privacy:**
- [ ] Character says "Я тут подумала..." NOT "Видела что ты смотрел..."
- [ ] No mention of YouTube, channels, or videos in any message

**Music privacy:**
- [ ] Character says "Ты что-то грустное слушаешь..." NOT "73% треков в миноре"
- [ ] No statistics, counters, or exact play counts

### 2.2 Voice Guides

**Test with different character personalities:**

| Character | Expected Voice Type | Music Reaction Style |
|---|---|---|
| Sofia (warm, empathetic) | supportive | "Ты в задумчивом настроении? Я рядом 💛" |
| Luna (curious, nerdy) | intellectual | Rich vocabulary, analytical, rare emoji |
| Character with "chaotic" traits | chaotic | CAPS, hyperbole, many emoji |
| Character with "chill" in voice_style | chill | Lowercase, minimal, "вайб... 😌" |

- [ ] Voice guide section appears in system prompt when user has integrations
- [ ] Voice guide does NOT appear when user has zero integrations
- [ ] Fallback: unknown personality → supportive voice type

---

## Phase 3: Priority Queue + Calendar Scoring

### 3.1 Calendar Event Scoring

**Unit test `scoreCalendarEvent()`:**

| Event Title | Expected Score | Should React? |
|---|---|---|
| "Job interview at Google" | 50+ | Yes (but privacy=sensitive, safeLabel="важный день") |
| "Q3 Presentation" | 40+ | Yes |
| "Daily standup" | <0 | No (recurring penalty) |
| "Therapy" | 0 | No (suppressed) |
| "Flight to Barcelona" | 35+ | Yes |
| "Weekly sync" | <0 | No |

### 3.2 Priority Queue Displacement

**Test with a user who has Calendar + TV + Music connected:**

| Available Signals | Expected Winner |
|---|---|
| P1 Calendar interview + P3 TV new episode | P1 only (displacement) |
| P3 TV new episode + P4 Music playing | P3 wins |
| Only P4 Music fact | P4 fires |
| No signals at all | Ritual slot (morning/evening/night) |

- [ ] Ritual fallback works when priority queue is empty
- [ ] Secondary character NEVER gets P1 or P2

### 3.3 proactive_resolver Constraints

| Scenario | Expected Result |
|---|---|
| Secondary char + P1 calendar signal | `allowed: false, reason: "secondary_priority_restricted"` |
| Secondary char, already sent 1 today | `allowed: false, reason: "secondary_daily_limit"` |
| Primary char + P1 signal | `allowed: true` |

---

## Phase 4: TV Spoiler State Machine + City/Weather

### 4.1 Spoiler State Machine

**Test flow for a user watching "Severance":**

1. New episode airs → state stays `released`
2. 48h pass → auto-transition to `likely_watched`
3. Character asks "Ты уже посмотрел Severance?" (and nothing else!)
4. User says "Да, посмотрел!" → transition to `confirmed`
5. Character can discuss general impression: "Как тебе финал?"
6. After engagement → `discussed` → free discussion

**Edge cases:**
- [ ] User says "нет ещё" → stays `likely_watched`, no spoiler leak
- [ ] In `released` state: character says NOTHING about recent episodes
- [ ] In `likely_watched`: character tone is neutral (no "ОМГ ТЫ ВИДЕЛ?!")
- [ ] Auto-transition runs in scheduled-messages cron without errors

**SQL verification:**
```sql
SELECT show_name, spoiler_state, spoiler_state_at
FROM user_watchlist
WHERE user_id = '<test_user>' AND is_active = true;
```

### 4.2 City Extraction

**Test with a level 1-3 user without city set:**

1. Chat naturally, character eventually asks "А ты откуда?"
2. User responds "Из Москвы"
3. Character responds naturally + includes `[CITY:Moscow]`
4. Post-processing strips tag, updates `profiles.city = 'Moscow'`
5. `city_asked` set to `true`
6. Character never asks about city again

- [ ] City prompt injection only for level 1-5, app platform, city=null, city_asked=false
- [ ] `[CITY:xxx]` tag stripped from message sent to client
- [ ] Profile updated with city name

### 4.3 Weather Modifier

**Test with a user who has city set + Calendar connected:**

| Weather | Signal Type | Expected Modifier |
|---|---|---|
| Rainy, 8°C | calendar_before | "mention bringing an umbrella" |
| Rainy, 12°C | tv_new_episode | "perfect evening for a show" |
| Sunny, 25°C | music_fact | "suggest listening while walking outside" |
| Partly cloudy, 18°C | calendar_before | No modifier (unremarkable) |
| Very cold, -10°C | any | "concern about the cold" |

- [ ] Weather is NEVER the standalone message — only modifies another signal
- [ ] No city → no weather fetch → no modifier → no error
- [ ] Weather API failure → graceful degradation → no modifier

---

## Phase 5: Music History + YouTube Topics

### 5.1 Music Pattern Detection

**Setup:** Insert 20+ tracks over 7 days with melancholic artists (Radiohead, Bon Iver, Portishead).

```sql
INSERT INTO music_listening_history (user_id, track_title, artist, recorded_at)
VALUES
  ('<user>', 'Weird Fishes', 'Radiohead', NOW() - INTERVAL '6 days'),
  ('<user>', 'Skinny Love', 'Bon Iver', NOW() - INTERVAL '5 days'),
  -- ... 18 more melancholic tracks
;
```

- [ ] `detectMoodPattern()` returns `{ trend: "melancholic", confidence: 0.6+, artistExamples: ["Radiohead", "Bon Iver", ...] }`
- [ ] P2 signal fires in priority queue (primary only, max 1/week)
- [ ] Message style: "Ты что-то грустное слушаешь..." (no stats!)
- [ ] After P2 sent: `wasP2SentThisWeek()` returns true → no repeat this week
- [ ] < 5 tracks in 7 days → no pattern detected (insufficient data)
- [ ] Mixed genres (50/50) → confidence < 0.5 → no pattern

### 5.2 YouTube Topic Extraction

**Test the batch job:**

```bash
curl -X POST <SUPABASE_URL>/functions/v1/youtube-batch \
  -H "Authorization: Bearer <SERVICE_ROLE_KEY>"
```

- [ ] Processes all users with YouTube connected
- [ ] Creates `youtube_derived_interests` rows with topic/confidence
- [ ] Max 5 topics per user (excess deleted)
- [ ] HIGH confidence (>10 videos/topic) → eligible for P4 proactive
- [ ] LOW confidence (<5 videos) → not used
- [ ] Controversial topics → marked low confidence

**SQL verification:**
```sql
SELECT topic, confidence, video_count, times_used
FROM youtube_derived_interests
WHERE user_id = '<test_user>'
ORDER BY confidence DESC;
```

### 5.3 YouTube Topics in System Prompt

- [ ] `user_context.ts` includes "Hidden interests" block with derived topics
- [ ] Topics labeled as character's own curiosity
- [ ] No mention of YouTube anywhere in prompt

### 5.4 YouTube P4 in Priority Queue

- [ ] HIGH confidence topic → P4 signal fires
- [ ] Topic on cooldown → skipped
- [ ] Least-used topic selected first

---

## Phase 6: Multi-Character + Shared Context

### 6.1 Topic Logging

- [ ] After primary sends an integration-aware proactive message → row in `shared_topic_context`
- [ ] Spontaneous ritual messages NOT logged (only integration topics)

### 6.2 Topic Intercept for Secondary Characters

**Scenario:**
1. Primary (Luna, intellectual) sends P1 calendar message about a presentation
2. 2 days later → secondary character (Aria, supportive) picks up the topic
3. Secondary reacts IN HER OWN VOICE, not repeating Luna's message

- [ ] Intercept only fires for topics 24h-7d old
- [ ] Intercept signal is P4 priority (won't displace P1-P3)
- [ ] Max 1 intercept per 3 days per secondary character
- [ ] No intercept for emotional topics (P1 calendar, P2 music patterns)

### 6.3 Secondary Character Full Flow

| Condition | Expected |
|---|---|
| Secondary + P1 calendar | Blocked (`secondary_priority_restricted`) |
| Secondary + P2 music pattern | Blocked (`secondary_priority_restricted`) |
| Secondary + P3 TV | Allowed |
| Secondary + P4 topic intercept | Allowed (if no intercept in last 3 days) |
| Secondary already sent 1 today | Blocked (`secondary_daily_limit`) |
| Secondary intercept within 3 days | Blocked (`intercept_cooldown`) |

---

## End-to-End Smoke Test

**Full flow with one test user:**

1. **Fresh user, no integrations:**
   - Chat normally → 6 pink suggestion bubbles, no discovery
   - Type "какую музыку слушаешь?" → discovery bubble for Apple Music appears

2. **Connect Apple Music:**
   - Next chat → no Apple Music discovery bubble (connected = invisible)
   - Music context appears in character responses

3. **Connect Google Calendar:**
   - Calendar with interview → proactive P1 message "Важный день — удачи!"
   - Calendar with therapy → NO message at all

4. **Connect TV Shows (add "Severance"):**
   - New episode aired 3 days ago → character asks "Ты посмотрел?"
   - Reply "да" → character discusses impression

5. **Connect YouTube:**
   - Run youtube-batch → topics extracted
   - Next proactive cycle → P4 YouTube topic: "Давно хотела спросить..."

6. **City extraction:**
   - Level 2 user → character asks where they're from
   - Reply "из Москвы" → city saved → weather context in next proactive

7. **Multi-character:**
   - Primary sends calendar message → logged to shared_topic_context
   - 2 days later → secondary references the topic in own voice

---

## Performance / Load Considerations

- [ ] `getDiscoverySuggestions()` adds < 50ms to chat response (1 DB query for cooldowns)
- [ ] `buildPriorityQueue()` is pure function, no DB calls (inputs pre-fetched)
- [ ] `scoreCalendarEvent()` is pure function, < 1ms
- [ ] Weather fetch cached 1h (reuses ambient_context cache)
- [ ] YouTube batch processes users sequentially (1 Haiku call per user, ~500ms each)
- [ ] Music pattern detection: 1 DB query (< 50 rows), pure computation, < 10ms
- [ ] Total overhead on scheduled-messages cron: +2-3 queries per user (music pattern, youtube interests, shared topics)

---

## Rollback Plan

Each phase can be independently rolled back:

1. **Phase 1:** Remove `discovery_suggestions` from SSE — client ignores unknown fields
2. **Phase 2:** Privacy rules are additive system prompt text — remove block
3. **Phase 3:** Priority queue has fallback — remove queue → ritual slots work as before
4. **Phase 4:** Spoiler state defaults to `released` → safe. City column nullable → no impact
5. **Phase 5:** Music history + YouTube interests tables are new → drop. Priority queue skips null inputs
6. **Phase 6:** Shared topic context is new → drop. Intercept signals simply don't generate

Migrations are all additive (ADD COLUMN IF NOT EXISTS, CREATE TABLE). No destructive changes.
