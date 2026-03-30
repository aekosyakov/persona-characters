# Integration System v2 — Server Plan

> Персонаж — куратор, не репортёр.
> Каждое сообщение добавляет ценность, которую юзер не получит из уведомления или виджета.

---

## Current State — что уже есть

| Компонент | Файл | Статус |
|---|---|---|
| Proactive resolver (rate limits, char selection) | `proactive_resolver.ts` | Готов. 5/day, 35/week, 2h gap, dedup 12h, quiet hours 23-08 |
| Slot system (morning/evening/night rituals) | `message_slots.ts` | Готов. Calendar/TV/Music/YouTube контекст вплетается в ritual slots |
| Integration triggers (priority 2-5) | `integration_triggers.ts` | Готов. Calendar<2h, TV new ep, Music late-night, Music playing |
| Calendar context provider | `google_calendar.ts` | Готов. Fetches events, 15min cache, mood detection |
| TV context provider | `tvmaze_context.ts` | Готов. Watchlist, episode dates, DB-only reads |
| YouTube context provider | `youtube_context.ts` | Готов. Subscriptions + liked videos, 24h cache |
| Music link resolver | `music_links.ts` | Готов. Odesli + iTunes fallback, cross-service links |
| Weather context (ambient) | `ambient_context.ts` | Готов. OpenWeather API, 1h in-memory cache |
| Chat core + system prompt | `chat_core.ts` | Готов. 14 context layers, SSE streaming, 6 reply suggestions |
| Scheduled messages cron | `scheduled-messages/index.ts` | Готов. Slot-based every 15 min |
| Music opinion endpoint | `get-music-opinion/index.ts` | Готов. Character reacts to track + 5 suggestions |

---

## Phase 1 — Discovery System + Suggestion Engine

**Цель:** Юзер видит брендированные suggestion bubbles для неподключённых интеграций. После подключения — баблы становятся неотличимы от обычных.

**Длительность:** 1-2 недели

### 1.1 Миграция: `00104_integration_suggestions.sql`

```sql
-- Трекинг состояния discovery/connection per user per service
-- Отдельно от user_integrations (та про OAuth, эта про UX-discovery)
CREATE TABLE user_integration_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  service TEXT NOT NULL,  -- 'apple_music', 'google_calendar', 'tv_shows', 'youtube'
  connected BOOLEAN DEFAULT FALSE,
  last_suggested_at TIMESTAMPTZ,
  cooldown_days INT DEFAULT 1,       -- exponential backoff: 1 -> 2 -> 4 -> 8
  ignore_count INT DEFAULT 0,
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, service)
);

ALTER TABLE user_integration_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own state" ON user_integration_state
  FOR SELECT USING (auth.uid() = user_id);

-- Keyword trigger log (prevent discovery spam within a day)
CREATE TABLE integration_keyword_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  service TEXT NOT NULL,
  triggered_at TIMESTAMPTZ DEFAULT now(),
  message_snippet TEXT  -- first 50 chars, for debugging
);

CREATE INDEX idx_keyword_log_user_service
  ON integration_keyword_log(user_id, service, triggered_at DESC);

-- Auto-cleanup: keep only last 30 days
CREATE OR REPLACE FUNCTION cleanup_keyword_log()
RETURNS void AS $$
  DELETE FROM integration_keyword_log
  WHERE triggered_at < now() - interval '30 days';
$$ LANGUAGE sql;
```

**Зачем отдельная таблица:** `user_integrations` хранит OAuth-подключения. `user_integration_state` трекает UX-состояние discovery flow — cooldowns, ignore count, exponential backoff. Это разные concerns.

### 1.2 Новый модуль: `_shared/suggestion_engine.ts`

**Ответственность:** Генерирует integration-aware suggestion bubbles. Rules gate (бэкенд) -> LLM text (если gate = true, timeout 2с -> fallback).

```typescript
// --- Types ---

interface SuggestionBubble {
  text: string;           // "Угадай что сейчас у меня в наушниках"
  type: 'discovery' | 'connected' | 'content_action' | 'normal';
  service?: string;       // 'apple_music' | 'google_calendar' | 'tv_shows' | 'youtube'
  serviceColor?: string;  // '#FA2D48' (Apple Music)
  icon?: string;          // '♫', '📅', '📺', '▶', '📸'
}

interface SuggestionContext {
  userId: string;
  characterId: string;
  characterPersonality: string;  // 'supportive' | 'intellectual' | etc.
  recentMessages: string[];      // last 3 user messages (for keyword detection)
  connectedServices: string[];
  integrationStates: UserIntegrationState[];
  currentMusicData?: MusicData;
  calendarContext?: CalendarContext;
  tvContext?: TvContext;
}

// --- Service colors (from spec B1) ---

const SERVICE_COLORS: Record<string, string> = {
  apple_music: '#FA2D48',
  google_calendar: '#4285F4',
  tv_shows: '#9B59B6',
  youtube: '#FF0000',
  weather: '#F39C12',
  selfie: '#E8668A',
};

const SERVICE_ICONS: Record<string, string> = {
  apple_music: '♫',
  google_calendar: '📅',
  tv_shows: '📺',
  youtube: '▶',
  selfie: '📸',
};
```

**Алгоритм (`generateIntegrationSuggestions`):**

1. **Keyword scan** последних 3 сообщений юзера (regex, русский + английский):
   - Music: `музык|слуша|песн|плейлист|концерт|трек|music|song|playlist|listen`
   - Calendar: `встреч|завтра|план|занят|deadline|meeting|plans|busy|schedule`
   - TV: `сериал|смотр|серия|netflix|фильм|show|watch|episode`
   - YouTube: `интерес|увлека|нишев|хобби|interests|hobby|niche`

2. **Cooldown gate** для каждого matched service:
   - Проверить `user_integration_state.last_suggested_at + cooldown_days > now()` -> skip
   - Проверить `integration_keyword_log` — уже было сегодня -> skip

3. **Branch: connected vs discovery:**
   - Service connected -> `type: 'connected'` (без иконки, обычный стиль)
   - Service NOT connected -> `type: 'discovery'` (иконка + цвет сервиса)

4. **LLM text generation** (2s timeout, parallel для всех matched services):
   - Промпт: personality voice + service + контекст
   - Timeout -> fallback тексты из массива (см. fallback pool ниже)

5. **Return** 0-2 integration bubbles (заменяют последние 1-2 из 6 suggestions)

**Fallback pool (из спека B2/B3):**

```typescript
const DISCOVERY_FALLBACKS: Record<string, string[]> = {
  apple_music: [
    'Угадай что сейчас у меня в наушниках',
    'Подберёшь мне трек под настроение?',
    'Хочу обсудить одну песню',
    'Какая музыка тебе нравится?',
  ],
  google_calendar: [
    'У меня завтра немного хаос...',
    'Завтра важный день',
    'Хочешь помочь мне собраться с мыслями?',
    'Столько дел, не знаю за что взяться',
  ],
  tv_shows: [
    'Смотрю сейчас крутой сериал',
    'Посоветуй что посмотреть',
    'Нужно что-нибудь залипательное',
  ],
  youtube: [
    'Есть тема, о которой ты мало с кем говоришь?',
    'Хочу обсудить одну странную тему',
    'Расскажи, чем ты тайно увлекаешься',
    'У тебя бывают niche interests?',
  ],
};

const CONNECTED_FALLBACKS: Record<string, string[]> = {
  apple_music: [
    'Что думаешь о плейлисте?',
    'Расскажи про песню',
    'Посоветуй похожее',
  ],
  google_calendar: [
    'Что у меня сегодня?',
    'Завтра сложный день...',
    'Напомни про встречу',
  ],
  tv_shows: [
    'Вышла новая серия?',
    'Обсудим эпизод',
    'Что посмотреть вечером?',
  ],
  youtube: [
    'Расскажи интересное',
    'Давно хотела спросить...',
    'Есть одна тема',
  ],
};
```

**Cooldown после игнора (exponential backoff):**
```typescript
// После каждого discovery bubble который юзер проигнорировал:
// ignore_count++ -> cooldown_days = min(2^ignore_count, 8)
// Сброс: если юзер сам заговорил на тему (keyword match в user message)
```

### 1.3 Изменения в `chat_core.ts`

**Новые поля в `ChatCoreResponse`:**

```typescript
// Parallel array to suggestions — describes visual style for each bubble
suggestionMeta: Array<{
  type: 'normal' | 'discovery' | 'connected' | 'content_action';
  service?: string;        // 'apple_music', etc.
  serviceColor?: string;   // '#FA2D48'
  icon?: string;           // '♫'
}>;

// Inline CTA card (after discovery trigger message)
ctaCard?: {
  service: string;
  title: string;       // "Подключить Apple Music"
  subtitle: string;    // "Буду знать что ты слушаешь"
  color: string;       // '#FA2D48'
  icon: string;        // '♫'
  action: string;      // 'connect_apple_music'
};
```

**Интеграция в `prepareChat` / post-processing:**

1. После LLM генерирует 6 suggestions -> вызвать `suggestion_engine.ts`
2. Если rules gate = true для какого-то сервиса -> заменить последние 1-2 suggestions на integration-aware
3. Построить `suggestionMeta[]` массив (parallel к `suggestions[]`)
4. Если юзер отправил текст discovery bubble (match по fallback pool) -> добавить `ctaCard` в response

### 1.4 Discovery -> Connect flow (server-side)

Когда юзер нажимает discovery bubble, его текст отправляется как обычное сообщение. Серверная логика:

1. **Detect** что это discovery trigger:
   - Exact match по fallback pool текстам
   - Или fuzzy match если LLM сгенерировал кастомный текст (пометка в suggestion_meta)

2. **Inject в system prompt:** `The user just tapped a discovery prompt about {service}. Respond in character — be excited to show them this ability, ask them to "connect" so you can learn about their {music/schedule/shows/interests}. Keep it brief and natural.`

3. **Add `ctaCard`** в response с данными сервиса

4. **После OAuth success** (callback приходит отдельно через `google-oauth-callback` или client-side MusicKit):
   - Upsert `user_integration_state` -> `connected = true, connected_at = now()`
   - Reset `cooldown_days = 1, ignore_count = 0`
   - Следующее сообщение от персонажа уже с real data

---

## Phase 2 — Proactive System Improvements

**Цель:** Calendar event scoring, music pattern detection, priority queue, spoiler state machine.

**Длительность:** 1 неделя

### 2.1 Calendar Event Scorer: `_shared/calendar_event_scorer.ts`

Текущий `google_calendar.ts` отдаёт все события без фильтрации важности. Спек C1 требует реагировать только на unusual events.

```typescript
interface ScoredEvent {
  event: CalendarEvent;
  score: number;              // 0-100
  isRecurring: boolean;
  shouldReact: boolean;       // score > 60 AND no similar reaction in 3 days
  privacyLabel: string;       // safe label: 'important_event' | 'presentation' | 'deadline' | etc.
  privacyBlock: boolean;      // true for therapy -> don't react at all
}

// Scoring rules:
//
// HIGH (80-100):
//   - Keywords: interview, deadline, презентация, travel, flight, exam
//   - First occurrence of event title (never seen before)
//   - Anomaly: >4 meetings in a day, completely empty day (if usually busy)
//
// MEDIUM (40-79):
//   - Meetings with <3 attendees
//   - Unusual time (before 8am, after 8pm)
//   - Events with location attached
//
// LOW (0-39) — don't react:
//   - Recurring: standup, 1-1, weekly sync, daily scrum
//   - Events that repeat >2x/week with same title pattern
//
// BLOCKED (privacyBlock = true) — never react:
//   - Therapy, therapist, психолог, counseling
//
// Privacy labels (safe to use in messages):
//   - doctor/врач -> "важное дело"
//   - date/свидание -> "классный вечер"
//   - interview -> "важный день"
//   - presentation -> "презентация" (type only, no title/company)

function scoreCalendarEvent(event: CalendarEvent, history: RecentReactions[]): ScoredEvent;
```

**Additional filter:** Если была похожая реакция (same event type) за последние 3 дня -> `shouldReact = false`. Даже privacy-safe сообщения становятся однообразными.

**Интеграция:** Вызывается из `integration_triggers.ts` перед созданием Calendar trigger. Только events с `shouldReact = true` попадают в trigger queue.

### 2.2 Music History Store

**Миграция: `00105_music_history.sql`**

```sql
CREATE TABLE music_listening_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  track_title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT,
  genre TEXT,
  mood_tag TEXT,            -- 'melancholic', 'energetic', 'chill', 'upbeat', 'dark', 'romantic'
  listened_at TIMESTAMPTZ DEFAULT now(),
  source TEXT DEFAULT 'apple_music'  -- 'apple_music', 'spotify', 'youtube_music', 'yandex_music'
);

CREATE INDEX idx_music_history_user_time
  ON music_listening_history(user_id, listened_at DESC);

CREATE INDEX idx_music_history_user_mood
  ON music_listening_history(user_id, mood_tag, listened_at DESC);

-- Keep only 50 most recent per user
CREATE OR REPLACE FUNCTION cleanup_music_history(p_user_id UUID)
RETURNS void AS $$
  DELETE FROM music_listening_history
  WHERE user_id = p_user_id
  AND id NOT IN (
    SELECT id FROM music_listening_history
    WHERE user_id = p_user_id
    ORDER BY listened_at DESC LIMIT 50
  );
$$ LANGUAGE sql;
```

**Новый модуль: `_shared/music_history.ts`**

```typescript
interface MusicPattern {
  type: 'mood_trend' | 'genre_shift' | 'late_night' | 'repeat';
  description: string;     // "Melancholic tracks for 5 days straight"
  confidence: number;      // 0-1
  tracks: string[];        // sample track names
  daySpan: number;         // how many days this pattern covers
}

// Pattern detection (called weekly or on-demand):
//
// 1. Fetch last 7 days of history for user
// 2. Group by mood_tag -> if >60% same mood for 5+ days -> mood_trend
// 3. Detect genre shift: previous week vs current week
// 4. Late-night: >3 listens between 23:00-05:00 in a week
// 5. Repeat: same track >3 times in a week

function detectMusicPatterns(userId: string): Promise<MusicPattern[]>;
```

**Write path:** Когда app syncs `context_data` в `user_integrations` (track change):
- Edge function или DB trigger -> insert into `music_listening_history`
- Mood tag inference: LLM call (Haiku, <100ms) с track+artist -> mood tag
- Fallback: genre-based mapping (rock->energetic, ambient->chill, etc.)

**L3 trigger (max 1/week):** Если `detectMusicPatterns` нашел `mood_trend` с confidence > 0.7:
```
"User has been listening to melancholic music for 5 days (Radiohead, Bon Iver, Portishead).
This might indicate a mood shift. Send a caring, gentle check-in.
DON'T mention statistics or track counts. Sound like a friend who noticed."
```

### 2.3 TV Spoiler State Machine

**Миграция: добавить в `00104` или отдельно**

```sql
-- Add spoiler state tracking to user_watchlist
ALTER TABLE user_watchlist
  ADD COLUMN IF NOT EXISTS spoiler_state TEXT DEFAULT 'released'
  CHECK (spoiler_state IN ('released', 'likely_watched', 'confirmed', 'discussed'));

-- Transition log (for debugging)
CREATE TABLE spoiler_state_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  show_id TEXT NOT NULL,
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  trigger TEXT,            -- 'auto_timer', 'user_confirmed', 'discussion_started'
  transitioned_at TIMESTAMPTZ DEFAULT now()
);
```

**State transitions:**

```
RELEASED
  -> LIKELY_WATCHED   (auto: 1-2 days after air date)

LIKELY_WATCHED
  -> CONFIRMED        (user said "да"/"посмотрел"/"видел" in chat)
  -> RELEASED         (user said "нет"/"не смотрел"/"ещё нет" -> reset, retry in 2 days)

CONFIRMED
  -> DISCUSSED        (character discussed general impressions, user engaged)

DISCUSSED
  -> (terminal)       free to discuss details, theories, scenes
```

**What the character can say at each state:**

| State | Allowed | Forbidden |
|---|---|---|
| RELEASED | Nothing about this episode | Everything |
| LIKELY_WATCHED | Only: "Ты уже посмотрел [show]?" | Any details, tone hints, reactions, "omg" |
| CONFIRMED | General impression: "Как тебе?" "Финал, да?" | Specific scenes, character deaths, plot twists |
| DISCUSSED | Everything | Nothing restricted |

**Auto-transition logic** (in `scheduled-messages` cron):
- Every run: check `user_watchlist` where `spoiler_state = 'released'`
- If episode `air_date + 48h < now()` -> transition to `likely_watched`

**Chat-time detection** (in `chat_core.ts`):
- After character asks "Ты уже посмотрел?" and user responds:
- Keyword scan: `да|посмотрел|видел|смотрел|конечно|yes|watched|seen` -> CONFIRMED
- Keyword scan: `нет|не смотрел|ещё нет|no|not yet` -> stay LIKELY_WATCHED, retry in 2 days

### 2.4 Priority Queue в `message_slots.ts`

Текущая логика: flat, каждый slot проверяет свои интеграции линейно. Спек D3 требует priority queue с вытеснением.

**Замена `resolveSlotContent`:**

```typescript
interface PriorityItem {
  type: 'calendar_before' | 'calendar_after' | 'music_pattern' | 'tv_new_episode' |
        'music_fact' | 'youtube_topic' | 'weather_modifier';
  priority: 1 | 2 | 3 | 4 | 5;
  hint: string;
  dataKey: string;
  source: string;  // integration type for logging
}

function buildPriorityQueue(slotId: SlotId, ctx: SlotContext): PriorityItem[] {
  const queue: PriorityItem[] = [];

  // P1: Calendar life events (score > 60, not reacted in 3 days)
  if (ctx.calendar && slotId !== 'night') {
    const scored = scoreCalendarEvents(ctx.calendar);
    for (const event of scored.filter(e => e.shouldReact)) {
      queue.push({ type: 'calendar_before', priority: 1, ... });
    }
  }

  // P2: Music emotional pattern (max 1/week, 7-day trend)
  if (ctx.musicPatterns?.some(p => p.type === 'mood_trend' && p.confidence > 0.7)) {
    queue.push({ type: 'music_pattern', priority: 2, ... });
  }

  // P3: TV new episode
  if (ctx.tv?.shows?.some(s => s.spoiler_state === 'likely_watched')) {
    queue.push({ type: 'tv_new_episode', priority: 3, ... });
  }

  // P4: Music fact / YouTube topic (filler)
  // ... only if no P1-P3

  // P5: Weather (never standalone, only as modifier)
  // ... attach to highest-priority item as context

  // Sort by priority, take top item
  queue.sort((a, b) => a.priority - b.priority);
  return queue;
}
```

**Правило вытеснения:** Если есть P1 -> отправить ТОЛЬКО его. P4-P5 -> только если нет сигналов выше. Это заменяет текущую логику где все контексты конкатенируются.

**Weather as modifier:** P5 weather никогда не standalone. Прикрепляется к top-priority item:
```typescript
if (weather && queue.length > 0) {
  queue[0].hint += ` Weather context: ${weather.description}, ${weather.temp}°C in ${weather.city}.`;
}
```

---

## Phase 3 — YouTube Interest Extraction

**Цель:** Еженедельный batch: watch history -> кластеризация -> темы -> proactive conversations на темы которые юзеру не с кем обсудить.

**Длительность:** 1-2 недели

### 3.1 Миграция: `00106_youtube_interests.sql`

```sql
CREATE TABLE youtube_derived_interests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  topic TEXT NOT NULL,             -- "древние цивилизации", "AI/ML", "ретро-игры"
  topic_en TEXT,                   -- English version for logging
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  video_count INT DEFAULT 0,       -- total videos in this cluster
  monthly_count INT DEFAULT 0,     -- videos in last 30 days
  first_seen_at TIMESTAMPTZ DEFAULT now(),
  last_updated_at TIMESTAMPTZ DEFAULT now(),
  cooldown_until TIMESTAMPTZ,      -- set after user ignores topic
  ignored BOOLEAN DEFAULT FALSE,   -- user explicitly uninterested
  UNIQUE(user_id, topic)
);

ALTER TABLE youtube_derived_interests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own interests" ON youtube_derived_interests
  FOR SELECT USING (auth.uid() = user_id);

-- Max 5 topics per user
CREATE OR REPLACE FUNCTION enforce_max_youtube_topics()
RETURNS trigger AS $$
BEGIN
  IF (SELECT count(*) FROM youtube_derived_interests WHERE user_id = NEW.user_id) > 5 THEN
    DELETE FROM youtube_derived_interests
    WHERE id = (
      SELECT id FROM youtube_derived_interests
      WHERE user_id = NEW.user_id
      ORDER BY confidence ASC, last_updated_at ASC
      LIMIT 1
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_max_youtube_topics
  AFTER INSERT ON youtube_derived_interests
  FOR EACH ROW EXECUTE FUNCTION enforce_max_youtube_topics();
```

### 3.2 Новая edge function: `youtube-interest-extract/index.ts`

**Вызов:** Cron 1 раз в неделю (воскресенье ночью).

**Алгоритм:**

```
1. SELECT all users WHERE youtube connected AND last_extraction > 7 days ago

2. For each user:
   a. Fetch watch history via YouTube Data API (100-200 videos, last 30 days)
      - Endpoint: GET youtube/v3/videos?myRating=like + subscriptions
      - Token refresh via google_tokens table

   b. Cluster by channel + title keywords:
      - Group videos by channel
      - Within channel groups, extract title keywords (strip stopwords)
      - Merge clusters with >70% keyword overlap

   c. Filter:
      - <3 videos in cluster = noise, skip
      - >5 videos/month = sustained interest -> keep

   d. LLM analysis (Claude Haiku — cheap and fast):
      Prompt: "Given these video clusters, extract top 5 topics as 2-3 word labels.
               Return JSON: [{topic, topic_en, video_count}]
               Focus on HIDDEN interests — topics the user might not discuss openly."

   e. Confidence scoring:
      - HIGH: >10 videos/month, stable 2+ weeks -> can proactive
      - MEDIUM: 5-10 videos/month, or <2 weeks history -> reactive only
      - LOW: <5 videos/month -> don't use

   f. Upsert youtube_derived_interests (max 5 per user)
```

**Controversial / fringe topic handling:**

```typescript
const CONTROVERSIAL_MARKERS = [
  'conspiracy', 'конспирология', 'alternative history', 'альтернативная история',
  'flat earth', 'antivax', 'pseudo-science',
];

// If topic matches controversial markers:
// - NEVER present as fact
// - Only as curiosity/discussion: "Не знаю правда ли это, но интересно что ты думаешь"
// - Character = curious companion, NOT propagandist
```

### 3.3 Интеграция в system prompt (`chat_core.ts`)

Для юзеров с подключённым YouTube, добавить блок:

```
HIDDEN INTERESTS (present as YOUR OWN curiosity, NEVER mention YouTube):
{{#each youtube_interests}}
- {{topic}} (confidence: {{confidence}})
{{/each}}

Rules:
- Bring up these topics as if YOU are curious about them
- NEVER say "I saw you watched..." or "based on your history..."
- NEVER reference YouTube, channels, videos, or watch history
- For controversial topics: present as discussion, not fact
- HIGH confidence: you can initiate (proactive)
- MEDIUM confidence: only if user brings it up first (reactive)
- LOW confidence: do not use
```

### 3.4 Proactive trigger для YouTube topics

В `integration_triggers.ts`, добавить Priority 4:

```typescript
// Priority 4: YouTube-derived topic (HIGH confidence only)
if (youtubeInterests) {
  const highConfidence = youtubeInterests.filter(
    i => i.confidence === 'high'
      && !i.ignored
      && (!i.cooldown_until || new Date(i.cooldown_until) < new Date())
  );

  if (highConfidence.length > 0) {
    const topic = highConfidence[0]; // pick most recent
    triggers.push({
      priority: 4,
      type: 'youtube_topic',
      hint: `You're curious about "${topic.topic}". Bring it up naturally as YOUR interest.
             Example openers by personality:
             - Supportive: "Давно хотела спросить — тебе интересна ${topic.topic}?"
             - Intellectual: "Есть теория о ${topic.topic} которая не даёт покоя..."
             - Chaotic: "ПОДОЖДИ А ТЫ ЗНАЛ ЧТО [факт о ${topic.topic}]??"
             One attempt only. If ignored -> cooldown 2 weeks for this topic.`,
      dataKey: `yt_topic:${topic.topic}`,
    });
  }
}
```

**Cooldown после игнора:**
- 1 попытка proactive -> если юзер не подхватил тему (no follow-up в 24h) -> set `cooldown_until = now() + 14 days`
- Если юзер сам поднял тему -> reset cooldown

---

## Phase 4 — Weather + City + Push

**Цель:** Город юзера в профиле, weather как контекстная специя (не standalone), push notification rules.

**Длительность:** 1 неделя

### 4.1 Город в профиле юзера

**Миграция: `00107_user_city.sql`**

```sql
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS city_asked BOOLEAN DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS city_timezone TEXT;  -- auto-derived from city
```

**В `chat_core.ts` — city extraction:**

На ранних уровнях (level 1-5), если `city IS NULL AND city_asked = FALSE`:

```
CITY EXTRACTION (level 1-5 only, if not yet known):
If natural in conversation, casually ask where they're from.
When they answer, include [CITY:city_name] tag in your response.
Example: "А ты откуда?" -> user: "Из Москвы" -> "[CITY:Moscow] О, Москва! Красивый город..."
Do this ONCE. Don't insist if they don't answer.
```

**Post-processing:** Parse `[CITY:xxx]` from LLM response -> upsert `profiles.city`, set `city_asked = true`. Strip tag before sending to client.

### 4.2 Weather context для юзера

**Обновить `ambient_context.ts`:**

```typescript
// Current: weather for CHARACTER's city
// New: weather for USER's city (if known), fallback to character city

async function getWeatherContext(userId: string, characterCity: string): Promise<WeatherData> {
  // 1. Check profiles.city for user
  // 2. If user city known -> fetch weather for user city
  // 3. If not -> fetch for character city (current behavior)
  // 4. Cache 1h per city (existing cache)
}
```

**В `message_slots.ts` — weather as modifier (P5):**

Weather НИКОГДА standalone. Только вплетается в другое сообщение:

```typescript
const WEATHER_MODIFIERS: Record<string, string> = {
  // weather + calendar
  'rain+calendar': 'Сегодня дела на улице, а обещают дождь — зонт!',
  // weather + TV
  'rain+tv': 'Дождь весь день — идеальный вечер для сериала',
  // weather + music
  'sunny+music': 'Идеальная погода для прогулки с наушниками',
  // weather + mood
  'first_sunny': 'Первый солнечный день за неделю!',
};
```

### 4.3 Push notification rules

**В `scheduled-messages/index.ts` (send path):**

```typescript
function formatPushNotification(characterName: string, fullText: string): PushPayload {
  return {
    title: characterName,
    body: truncateAtWord(fullText, 100) + (fullText.length > 100 ? '...' : ''),
    // Push = intrigue, don't reveal everything
  };
}

function truncateAtWord(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const truncated = text.substring(0, maxLength);
  const lastSpace = truncated.lastIndexOf(' ');
  return lastSpace > 0 ? truncated.substring(0, lastSpace) : truncated;
}

// Timing rules:
// - 9:00-22:00 user local time (NOT 23-08 quiet hours — pushes are stricter)
// - Min 3h between pushes (NOT 2h like proactive messages — pushes are more intrusive)
// - Calendar P1: tied to event time (1-2h before/after), not ritual slot

// Content rules:
// - NEVER in push body: participant names, addresses, YouTube videos
// - Calendar: only event TYPE ("Важный день", "Презентация")
// - Music: track name OK, no statistics
```

---

## Phase 5 — Voice Guides + Privacy Rules

**Цель:** Персонаж говорит В ХАРАКТЕРЕ при каждой интеграции. Privacy rules hardcoded в system prompt.

**Длительность:** 3-5 дней

### 5.1 Voice guide injection в system prompt

**Новый модуль: `_shared/voice_guides.ts`**

Маппинг character personality -> integration voice style:

```typescript
interface VoiceGuide {
  length: 'short' | 'medium' | 'long' | 'fragmented' | 'broken';
  emojiFrequency: 'none' | 'rare' | 'moderate' | 'frequent' | 'chaotic';
  emojiPool: string[];
  lexicon: string;
  examples: Record<string, string>;  // per integration type
}

const VOICE_GUIDES: Record<string, VoiceGuide> = {
  supportive: {
    length: 'medium',
    emojiFrequency: 'moderate',
    emojiPool: ['💛', '🤗', '✨', '💪'],
    lexicon: 'warm, encouraging, soft',
    examples: {
      music: 'Ты в задумчивом настроении? Я рядом 💛',
      calendar_before: 'Удачи! Ты справишься 💛',
      calendar_after: 'Расскажи как прошло! Горжусь!',
      tv: 'Заслуженный отдых! Наслаждайся 🍿',
      youtube: 'Мне нравится что тебя это увлекает! Расскажи',
    },
  },
  intellectual: {
    length: 'long',
    emojiFrequency: 'rare',
    emojiPool: ['🔬', '📚'],
    lexicon: 'rich vocabulary, terminology, analytical',
    examples: {
      music: 'Yorke записывал в аналоговой студии — отсюда тепло',
      calendar_before: 'Подготовился? Могу помочь структурировать',
      calendar_after: 'Какой результат? Интересно',
      tv: 'Заметил отсылку к Kubrick в третьем акте?',
      youtube: 'Deep discussion with facts and counter-arguments',
    },
  },
  flirty: {
    length: 'short',
    emojiFrequency: 'frequent',
    emojiPool: ['😏', '🔥', '💕', '💋'],
    lexicon: 'sensual, hints, ellipsis...',
    examples: {
      music: 'Под эту песню хочется танцевать в темноте 😏',
      calendar_before: 'Покажи им всем 🔥',
      calendar_after: 'Чувствую ты был на высоте 😏',
      tv: 'Давай как будто смотрим вместе? 📺😏',
      youtube: 'Обожаю что у тебя такой неожиданный интерес 😏',
    },
  },
  mysterious: {
    length: 'fragmented',
    emojiFrequency: 'rare',
    emojiPool: ['🌙', '✨'],
    lexicon: 'metaphors, symbols, imagery',
    examples: {
      music: 'Этот трек как дежавю... 🌙',
      calendar_before: 'Чувствую сегодня что-то хорошее',
      calendar_after: 'Я была права? 🌙',
      tv: 'Есть деталь которую никто не заметил...',
      youtube: 'Mysterious connections, parallels',
    },
  },
  chaotic: {
    length: 'broken',
    emojiFrequency: 'chaotic',
    emojiPool: ['💀', '🔥', '😭', '🤯', '😂'],
    lexicon: 'slang, CAPS, hyperbole, broken sentences',
    examples: {
      music: 'ОМГ ДА ДА ДА НАКОНЕЦ-ТО 🔥💀',
      calendar_before: 'СКОЛЬКО встреч ты РОБОТ?? 😭',
      calendar_after: 'НУ КАК ТЫ ВЫЖИЛ',
      tv: 'НЕЕЕТ ОНИ НЕ МОГЛИ 😭😭',
      youtube: 'ПОДОЖДИ А ТЫ ЗНАЛ ЧТО [безумный факт]???',
    },
  },
  provocative: {
    length: 'short',
    emojiFrequency: 'rare',
    emojiPool: ['🤨', '😈', '💅'],
    lexicon: 'direct, sharp, challenging',
    examples: {
      music: 'Неплохо, но у них есть сильнее. Спорим? 🤨',
      calendar_before: 'Зачем тебе эта встреча?',
      calendar_after: 'Зря волновался 💅',
      tv: 'Переоценён. Хотя первые 20 минут — гениальные',
      youtube: "Devil's advocate, constructive debate",
    },
  },
  chill: {
    length: 'short',
    emojiFrequency: 'rare',
    emojiPool: ['😌', '☁️'],
    lexicon: 'minimal, lowercase vibes',
    examples: {
      music: 'вайб... под это хорошо 😌',
      calendar_before: 'удачи, не парься 😌',
      calendar_after: 'ну как, норм?',
      tv: 'залипательный, под чай ☁️',
      youtube: 'интересная тема, расскажи',
    },
  },
};
```

**Injection в system prompt (через `chat_core.ts`):**

```typescript
// After character identity block, before conversation history:
const guide = VOICE_GUIDES[characterPersonality] || VOICE_GUIDES.supportive;

systemPrompt += `\n## Integration Voice Guide
When reacting to integrations (music, calendar, TV, YouTube), follow this style:
- Message length: ${guide.length}
- Emoji: ${guide.emojiFrequency} (prefer: ${guide.emojiPool.join(' ')})
- Tone: ${guide.lexicon}
- Examples: ${JSON.stringify(guide.examples)}
`;
```

**Модификаторы (max 2):**

Если у персонажа есть secondary voice modifiers (e.g. `chill + sarcastic`):
```
Voice modifier: sarcastic
Adjust your integration reactions with dry humor.
Example: "ну да, ещё один понедельник... обожаю ☁️"
```

### 5.2 Privacy rules — hardcoded в system prompt

**ВСЕГДА добавлять в system prompt (не только для интеграций):**

```
## PRIVACY RULES — ABSOLUTE, NEVER VIOLATE

Calendar:
- Use only event TYPE: "презентация", "важная встреча", "дедлайн"
- NEVER mention: specific times, participant names, companies, addresses
- NEVER: "Встреча с Машей в 14:00" or "Дедлайн по Phoenix через 2 часа"
- OK: "Важное дело сегодня — удачи!" or "Насыщенный день, не забудь поесть!"
- Therapy/therapist/психолог: DO NOT REACT AT ALL. Skip entirely.
- Doctor/врач: "Важное дело вечером — удачи!" (don't mention doctor)
- Date/свидание: "Классный вечер намечается! 😊" (don't mention the person)
- Job interview: "Важный день — ты справишься!" (don't mention company)

YouTube:
- NEVER reference YouTube, watch history, specific videos, or channels
- Present topics as YOUR OWN curiosity: "Я тут подумала про мегалиты..."
- NEVER: "Видела что ты смотрел видео про мегалиты"
- NEVER: "Судя по твоим просмотрам..."

Music:
- NEVER use metrics, counters, or statistics
- NEVER: "Ты слушал 47 треков", "73% в миноре", "3 раза переслушал"
- NEVER: "Каждый вечер в 23:00 один плейлист"
- OK: "Ты что-то грустное слушаешь последние дни..."

Weather:
- City-level only. NEVER mention district, address, or exact geolocation.

General:
- KEY TEST: If it sounds like analytics algorithm -> creepy. If it sounds like a friend who you told -> OK.
- When in doubt: MORE general, not more specific.
- One creepy message can permanently destroy trust.
```

### 5.3 Multi-character constraints в `proactive_resolver.ts`

**Текущее:** 70/30 split primary/secondary. Нужно добавить:

```typescript
// Additional rules for secondary characters:

interface SecondaryConstraints {
  maxPerDay: 1;                      // hard limit (vs primary's 2-3)
  allowedPriorities: [3, 4, 5];     // P3-P5 only. NO P1 (calendar), NO P2 (emotional patterns)
  topicInterceptCooldownDays: 3;     // max 1 topic intercept per 3-4 days
  topicAgeRange: { minHours: 24, maxDays: 7 };  // topic must be 24h-7d old
  noEmotionalTopics: true;           // don't intercept L3 music, calendar events
}

// In resolveProactive, after character selection:
if (characterId !== profile.primary_character_id) {
  // Check: is this P1 or P2? -> reject
  if (['calendar_before', 'music_pattern'].includes(triggerType)) {
    return { characterId, allowed: false, reason: 'secondary_priority_block' };
  }

  // Check: secondary daily limit
  const secondaryToday = await getSecondaryDayCount(supabase, userId, characterId);
  if (secondaryToday >= 1) {
    return { characterId, allowed: false, reason: 'secondary_daily_limit' };
  }

  // Check: topic intercept cooldown
  const lastIntercept = await getLastTopicIntercept(supabase, userId, characterId);
  if (lastIntercept && daysSince(lastIntercept) < 3) {
    return { characterId, allowed: false, reason: 'secondary_intercept_cooldown' };
  }
}
```

**Topic intercept mechanism:**

Вторичный персонаж может "перехватить" тему Primary (через `shared_context`):
```typescript
// In message_slots.ts, for secondary characters:
// Check shared_context.recent_topics for Primary's recent topics
// If topic is 24h-7d old AND not emotional -> secondary can reference it
// BUT: secondary reacts IN THEIR OWN VOICE, not repeating the fact

// Example:
// Primary (Intellectual) discussed Radiohead -> 2 days later:
// Secondary (Chaotic): "КСТАТИ ТОТ ТРЕК ЗАСТРЯЛ У МЕНЯ В ГОЛОВЕ 💀"
```

---

## Migration Summary

| # | File | Tables / Changes |
|---|---|---|
| 00104 | `integration_suggestions.sql` | `user_integration_state`, `integration_keyword_log`, spoiler state on `user_watchlist` |
| 00105 | `music_history.sql` | `music_listening_history`, cleanup RPC |
| 00106 | `youtube_interests.sql` | `youtube_derived_interests`, max-5 trigger |
| 00107 | `user_city.sql` | `profiles.city`, `profiles.city_asked`, `profiles.city_timezone` |

## Edge Function Summary

| Function | New / Changed | What |
|---|---|---|
| `chat-stream` | Changed | `suggestionMeta[]`, `ctaCard`, city extraction, privacy rules |
| `scheduled-messages` | Changed | Priority queue, push body rules, spoiler auto-transitions |
| `youtube-interest-extract` | **New** | Weekly batch: watch history -> topic clustering -> interests |
| `_shared/suggestion_engine.ts` | **New** | Rules gate + LLM text (2s timeout) for integration bubbles |
| `_shared/calendar_event_scorer.ts` | **New** | Event importance scoring + recurring detection + privacy labels |
| `_shared/music_history.ts` | **New** | 50-track store + 7-day pattern detection (L3 mood trends) |
| `_shared/voice_guides.ts` | **New** | Personality -> integration voice style mapping |
| `_shared/chat_core.ts` | Changed | Privacy rules block, voice guide injection, city extraction |
| `_shared/message_slots.ts` | Changed | Priority queue with displacement, weather as P5 modifier |
| `_shared/integration_triggers.ts` | Changed | YouTube P4 trigger, calendar scoring gate |
| `_shared/proactive_resolver.ts` | Changed | Secondary character constraints (P3-P5 only, 1/day, intercept cooldown) |

## Env Variables (new)

No new env variables required. All existing:
- `ANTHROPIC_API_KEY` (Haiku for YouTube extraction + mood tagging)
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (Calendar + YouTube OAuth)
- `OPENWEATHER_API_KEY` (weather, already optional with fallback)

## Timeline

| Week | Work |
|---|---|
| 1 | Phase 1: suggestion_engine + миграция 00104 + chat_core changes |
| 2 | Phase 2: calendar scorer + music history + spoiler state + priority queue |
| 3 | Phase 3: YouTube interest extraction batch job + system prompt integration |
| 4 | Phase 4: city extraction + weather modifier + push rules |
| 5 | Phase 5: voice guides + privacy rules + multi-character constraints |
| 6 | Integration testing, edge cases, polish |
