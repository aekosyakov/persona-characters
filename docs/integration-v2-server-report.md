# Integration System v2 — Server Implementation Report

> Дата: 2026-03-29
> Статус: Все 6 фаз реализованы, готово к деплою и тестированию.

---

## Контекст

Реализована серверная часть системы интеграций по спеку `integration-spec-v2.md`. Персонажи реагируют на Apple Music, Google Calendar, TV Shows, YouTube и погоду. Ключевой UX-принцип: "невидимые интеграции" — не подключено → брендированные discovery-баблы; подключено → интеграция исчезает в поведении персонажа.

Работа велась поверх существующего фундамента: slot-based proactive messages (`message_slots.ts`), integration context providers (`google_calendar.ts`, `tvmaze_context.ts`, `youtube_context.ts`), OAuth flows, rate limiting (`proactive_resolver.ts`).

---

## Что было до начала работы

- Proactive messages: 3 ritual slots (morning/evening/night) с вплетением контекста интеграций
- Integration context: Calendar, TV, YouTube, Steam, Music — данные загружаются и инжектятся в system prompt
- Rate limiting: 5/day, 35/week, 2h gap, quiet hours 23-08
- Suggestions: 6 одинаковых розовых баблов без метаданных
- `integration_triggers.ts`: мёртвый код (priority system написан, но не подключён)
- Баг: `proactive_resolver.ts` и `home-feed/index.ts` запрашивали несуществующую таблицу `relationships`

## Что отсутствовало

- Discovery suggestion metadata (тип, цвет, иконка сервиса)
- Priority queue для proactive messages (P1 Calendar > P2 Music > P3 TV > P4 filler)
- Calendar event scoring (важные vs recurring, privacy filtering)
- Music L3 pattern detection (7-дневные тренды настроения)
- YouTube topic clustering (скрытые интересы из watch history)
- TV spoiler state machine (released → likely_watched → confirmed → discussed)
- Weather на основе города юзера (а не персонажа)
- City extraction из чата
- Privacy rules в system prompt
- Voice guides по типу personality
- Multi-character topic intercept

---

## Реализовано: 6 фаз

### Phase 1 — Bug Fix + Discovery Suggestions

**Исправлен баг:** `proactive_resolver.ts:162` и `home-feed/index.ts:151` запрашивали `.from("relationships")`, но таблица называется `relationship_levels`. Ломало secondary character selection и home feed для всех юзеров.

**Discovery Suggestion Engine** (`discovery_suggestions.ts`):
- Keyword detection в сообщениях юзера (русский + английский) по 4 интеграциям
- Cooldown: 1/day base, exponential backoff после игнора (1→2→4→8 дней)
- Fallback pool текстов из спека B2 (branded баблы с иконками и цветами сервисов)
- Connected service → bubble неотличим от обычного (интеграция невидима)

**SSE Response:** Новое поле `discovery_suggestions` в `done` event — массив объектов с `text`, `integration_type`, `service_color`, `icon`. Клиент может игнорировать (backward compatible).

**Файлы:**
- `supabase/migrations/00104_integration_discovery.sql` — таблица `integration_discovery_state`
- `supabase/functions/_shared/discovery_suggestions.ts` — новый модуль
- `supabase/functions/_shared/chat_core.ts` — загрузка connected integrations, вызов discovery engine, новые поля в response
- `supabase/functions/chat-stream/index.ts` — `discovery_suggestions` в SSE
- `supabase/functions/_shared/proactive_resolver.ts` — bug fix
- `supabase/functions/home-feed/index.ts` — bug fix

### Phase 2 — Privacy Rules + Voice Guides

**Privacy Rules** — hardcoded в system prompt через `user_context.ts`:
- Calendar: НИКОГДА не упоминать время, имена, компании, адреса. Therapy → полное подавление. Doctor/date/interview → generic phrasing ("важное дело", "классный вечер", "важный день").
- YouTube: НИКОГДА не ссылаться на YouTube, видео, каналы. Подавать темы как собственное любопытство.
- Music: НИКОГДА не использовать метрики, счётчики, статистику. Не Spotify Wrapped.
- TV: Spoiler safety — нейтральный тон пока юзер не подтвердил что смотрел.

**Voice Guides** (`voice_guides.ts`):
- 7 типов голоса: Supportive, Intellectual, Flirty, Mysterious, Chaotic, Provocative, Chill
- `resolveVoiceType()` маппит `voice_style` + `personality.core_traits` через keyword-matching
- `buildVoiceIntegrationPrompt()` генерирует примеры реакций по каждой интеграции в стиле personality
- Инжектится в system prompt после user context

**Файлы:**
- `supabase/functions/_shared/voice_guides.ts` — новый модуль
- `supabase/functions/_shared/user_context.ts` — privacy rules в блоках Calendar/YouTube/Music/TV
- `supabase/functions/_shared/chat_core.ts` — voice guide injection

### Phase 3 — Priority Queue + Calendar Scoring

**Priority Queue** — полная перезапись мёртвого `integration_triggers.ts`:
- `buildPriorityQueue(input)` → массив `PrioritySignal[]` sorted by priority
- P1: Calendar life events (score > 30, no similar reaction in 3 days)
- P2: Music emotional patterns (7-day mood trend, max 1/week, primary only)
- P3: TV new episode (spoiler_state = likely_watched)
- P4: Music fact / YouTube topic / Topic intercept (filler)
- P5: Weather modifier (never standalone — прикрепляется к top signal)
- Правило вытеснения: если есть P1 → отправить только его

**Calendar Event Scoring** (`scoreCalendarEvent()`):
- HIGH (80+): interview, deadline, presentation, travel, first occurrence
- MEDIUM (40-79): meetings with unusual time, doctor
- LOW (<30): recurring standup, 1-1, weekly sync → не реагировать
- SUPPRESS: therapy → не реагировать вообще
- Privacy labels: safe / sensitive / suppress с generic safe labels

**Интеграция в `scheduled-messages/index.ts`:** Перед ritual slot — try priority queue. Если signals есть → top signal hint. Если пусто → fallback на ritual (backward compatible).

**Secondary character constraints:**
- `signalPriority` param на `resolveProactive()`
- Secondary + P1/P2 → blocked
- Secondary daily limit: 1 message/day per character
- `getCharacterDayCount()` helper

**Файлы:**
- `supabase/migrations/00105_widen_proactive_types.sql` — расширение CHECK constraint
- `supabase/functions/_shared/integration_triggers.ts` — полная перезапись
- `supabase/functions/scheduled-messages/index.ts` — priority queue integration
- `supabase/functions/_shared/proactive_resolver.ts` — signalPriority, secondary limits

### Phase 4 — TV Spoiler State Machine + City/Weather

**Spoiler State Machine** (`spoiler_state.ts`):
- 4 состояния: `released` → `likely_watched` → `confirmed` → `discussed`
- Auto-transition: `released` → `likely_watched` через 48h после air date
- User confirmation detection: regex для "да"/"посмотрел" vs "нет"/"ещё нет"
- Allowed actions per state: canAsk / canDiscussGeneral / canDiscussDetails
- `formatSpoilerForPrompt()` — per-show instructions в system prompt
- Интеграция в `tvmaze_context.ts`: spoiler_state в SELECT, output, и formatTvForPrompt

**City Extraction:**
- `profiles.city` + `city_lat` + `city_lon` + `city_asked` columns
- System prompt injection для level 1-5 юзеров: "casually ask where they're from"
- `[CITY:xxx]` tag parsing в postProcess — strip tag, update profile (fire-and-forget)

**Weather for User** (`user_weather.ts`):
- `getUserWeather()` — fetch по `profiles.city_lat/lon`, reuse `getWeather()` cache
- `buildWeatherModifier()` — контекстные связки: rain+calendar→зонт, rain+TV→уютный вечер, sunny+music→прогулка
- НИКОГДА standalone — только modifier на P1-P4 signals
- Graceful degradation: no city → null → no modifier → no error

**Файлы:**
- `supabase/migrations/00106_spoiler_city.sql` — spoiler_state на user_watchlist, city на profiles
- `supabase/functions/_shared/spoiler_state.ts` — новый модуль
- `supabase/functions/_shared/user_weather.ts` — новый модуль
- `supabase/functions/_shared/tvmaze_context.ts` — spoiler state integration
- `supabase/functions/_shared/chat_core.ts` — city prompt + parsing
- `supabase/functions/scheduled-messages/index.ts` — spoiler auto-transition, weather modifier

### Phase 5 — Music History + YouTube Topics

**Music L3 Pattern Detection** (`music_patterns.ts`):
- `recordTrack()` — запись в `music_listening_history` (max 50 per user, auto-cleanup)
- `detectMoodPattern()` — анализ 7 дней: classify tracks по artist/title keywords → dominant mood
- 6 mood categories: melancholic, energetic, chill, dark, romantic, nostalgic
- Confidence threshold: >= 50% tracks одного mood → pattern detected
- `wasP2SentThisWeek()` — dedup (max 1 P2/week)
- P2 signal в priority queue: "Ты что-то грустное слушаешь..." (no stats!)

**YouTube Topic Extraction** (`youtube-batch/index.ts`):
- Новая edge function, weekly cron
- Reads `youtube_context_cache` (liked videos + subscriptions)
- Clusters by channel → significant (3+ videos)
- LLM extraction (Claude Haiku): top 3-5 hidden interest topics as 2-3 word labels
- Confidence scoring: HIGH (>10 videos) / MEDIUM (5-10) / LOW (<5)
- Upsert в `youtube_derived_interests` (max 5/user, excess deleted)
- Controversial topics → low confidence

**System Prompt Integration:**
- `user_context.ts`: YouTube section includes "Hidden interests" block с derived topics
- P4 YouTube topic signal: pick least-used HIGH confidence topic, frame as own curiosity
- Topic cooldown: if user ignores → 2 week cooldown for that topic

**Файлы:**
- `supabase/migrations/00107_music_youtube.sql` — music_listening_history + youtube_derived_interests
- `supabase/functions/_shared/music_patterns.ts` — новый модуль
- `supabase/functions/youtube-batch/index.ts` — новая edge function
- `supabase/functions/_shared/integration_triggers.ts` — P2 music pattern + P4 YouTube topic
- `supabase/functions/scheduled-messages/index.ts` — music pattern fetch, YouTube interests fetch
- `supabase/functions/_shared/user_context.ts` — derived interests в prompt

### Phase 6 — Multi-Character + Shared Context

**Shared Topic Context:**
- Таблица `shared_topic_context`: user_id, topic, source_character_id, integration_type, created_at
- После отправки integration-aware proactive message → log topic (fire-and-forget)
- Spontaneous ritual messages НЕ логируются

**Topic Intercept:**
- Secondary characters запрашивают `shared_topic_context` для topics 24h-7d давности
- P4 intercept signal: "Another character discussed X. React IN YOUR OWN VOICE."
- Ограничения: max 1 intercept per 3 days per secondary, P1/P2 topics excluded
- `proactive_resolver.ts`: intercept cooldown check через `proactive_message_log` с `data_key LIKE 'intercept:%'`

**Файлы:**
- `supabase/migrations/00108_shared_context.sql` — shared_topic_context + cleanup function
- `supabase/functions/_shared/integration_triggers.ts` — topic intercept signal
- `supabase/functions/scheduled-messages/index.ts` — topic logging + intercept fetch
- `supabase/functions/_shared/proactive_resolver.ts` — intercept cooldown

---

## Полный реестр изменений

### Новые файлы (11)

| Файл | Тип | Описание |
|---|---|---|
| `migrations/00104_integration_discovery.sql` | Migration | integration_discovery_state table |
| `migrations/00105_widen_proactive_types.sql` | Migration | CHECK constraint расширение |
| `migrations/00106_spoiler_city.sql` | Migration | spoiler_state + user city |
| `migrations/00107_music_youtube.sql` | Migration | music_listening_history + youtube_derived_interests |
| `migrations/00108_shared_context.sql` | Migration | shared_topic_context |
| `_shared/discovery_suggestions.ts` | Module | Discovery suggestion engine |
| `_shared/voice_guides.ts` | Module | 7 voice types, personality mapping |
| `_shared/spoiler_state.ts` | Module | TV spoiler state machine |
| `_shared/user_weather.ts` | Module | Weather для города юзера |
| `_shared/music_patterns.ts` | Module | Music L3 mood pattern detection |
| `youtube-batch/index.ts` | Edge Function | Weekly YouTube topic extraction |

### Изменённые файлы (8)

| Файл | Фазы | Ключевые изменения |
|---|---|---|
| `_shared/chat_core.ts` | 1,2,4 | +import discovery_suggestions, voice_guides. +connectedIntegrations, userCity, cityAsked в PreparedChat. +discoverySuggestions в ChatCoreResponse. Voice guide injection. City prompt + [CITY:xxx] parsing. Discovery engine call в postProcess. |
| `chat-stream/index.ts` | 1 | +discovery_suggestions в SSE done event |
| `_shared/user_context.ts` | 2,5 | Privacy rules для Calendar/YouTube/Music/TV. YouTube derived interests в prompt. |
| `_shared/integration_triggers.ts` | 3,5,6 | Полная перезапись: buildPriorityQueue() P1-P5, scoreCalendarEvent(), YouTubeDerivedInterest, TopicIntercept, P2 music pattern, P4 youtube topic, P4 topic intercept |
| `scheduled-messages/index.ts` | 3,4,5,6 | +imports (5 новых модулей). Priority queue перед ritual slot. Spoiler auto-transition. Weather modifier. Music pattern + YouTube interests fetch. Topic intercept fetch. Topic logging after send. |
| `_shared/proactive_resolver.ts` | 1,3,6 | Bug fix relationships→relationship_levels. +signalPriority param. isSecondary tracking. Secondary P1/P2 block. Secondary daily limit (getCharacterDayCount). Intercept cooldown (3 days). |
| `_shared/tvmaze_context.ts` | 4 | +import spoiler_state. +spoiler_state в interface, SELECT, output. formatSpoilerForPrompt() в formatTvForPrompt(). |
| `home-feed/index.ts` | 1 | Bug fix relationships→relationship_levels |

### Новые DB таблицы (4)

| Таблица | Колонки | Назначение |
|---|---|---|
| `integration_discovery_state` | user_id, integration_type, last_shown_at, ignore_count, last_interacted_at | Cooldown tracking для discovery баблов |
| `music_listening_history` | user_id, track_title, artist, album, mood_tags[], recorded_at | 50-track history для L3 pattern detection |
| `youtube_derived_interests` | user_id, topic, topic_en, confidence, video_count, cooldown_until, times_used | Скрытые интересы из YouTube (max 5/user) |
| `shared_topic_context` | user_id, topic, source_character_id, integration_type, created_at | Multi-character topic intercept |

### Изменённые DB таблицы (3)

| Таблица | Изменения |
|---|---|
| `proactive_message_log` | CHECK constraint расширен: +weather, music_pattern, youtube_topic, discovery |
| `user_watchlist` | +spoiler_state (released/likely_watched/confirmed/discussed), +spoiler_state_at |
| `profiles` | +city, +city_lat, +city_lon, +city_asked |

---

## Hotfix: Синхронизация серверного API с клиентом

При интеграции обнаружено 5 расхождений. Исправлено на сервере:

**Уже было корректно (клиент адаптировался):**
1. Поле `discovery_suggestions` (не `suggestion_meta`) — отдельный массив, не parallel array
2. `integration_type` (не `service`) — snake_case
3. `service_color` (не `serviceColor`) — snake_case
4. `is_discovery: true` (не `type: 'discovery'`) — boolean flag

**Добавлены 3 недостающих поля в SSE done event:**

| Поле | Тип | Когда шлётся | Назначение |
|---|---|---|---|
| `cta_card` | `{service, title, subtitle, color, icon, action}` | Юзер нажал discovery bubble | Inline OAuth prompt |
| `city_extracted` | `string` | LLM вернул `[CITY:xxx]` | Confirmation chip на клиенте |
| `spoiler_check` | `{show, state}` | Ассистент упомянул шоу в `likely_watched` | Quick-reply buttons "Да/Нет" |

**Файлы затронуты:**
- `_shared/discovery_suggestions.ts` — добавлены `CtaCard` interface + `detectDiscoveryTap()` (match discovery fallback texts)
- `_shared/chat_core.ts` — 3 новых поля в `ChatCoreResponse`, computation в `postProcess()`
- `chat-stream/index.ts` — 3 поля в SSE done event (snake_case: `cta_card`, `city_extracted`, `spoiler_check`)

**Полный SSE API контракт:**
```json
{
  "type": "done",
  "suggestions": ["text1", "text2", ...],
  "discovery_suggestions": [
    {
      "text": "♫ Угадай что сейчас у меня в наушниках",
      "integration_type": "apple_music",
      "service_color": "#FA2D48",
      "icon": "♫",
      "is_discovery": true
    }
  ],
  "cta_card": {
    "service": "apple_music",
    "title": "Подключить Apple Music",
    "subtitle": "Буду знать что ты слушаешь",
    "color": "#FA2D48",
    "icon": "♫",
    "action": "connect_apple_music"
  },
  "city_extracted": "Moscow",
  "spoiler_check": {
    "show": "Severance",
    "state": "likely_watched"
  }
}
```

Все 3 поля optional (отсутствуют если не применимы). Клиент безопасно игнорирует null/undefined.

---

## Деплой

```bash
# 1. Миграции
./scripts/deploy_remote.sh

# 2. Edge functions
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt
supabase functions deploy home-feed --no-verify-jwt
supabase functions deploy youtube-batch --no-verify-jwt

# 3. Настроить cron для youtube-batch (weekly, Sunday 3am UTC)
```

## Тест-план

Полный тест-план: `docs/integration-v2-test-plan.md`

## Что осталось на клиенте

Клиентский план: `docs/integration-plan-client.md` — 7 фаз Flutter работы:
- `IntegrationSuggestionBubble` (визуальные типы: discovery/connected/content_action)
- `IntegrationCTACard` + `IntegrationBottomSheet` (inline OAuth flow)
- `IntegrationBloc` + Settings page
- Push notification improvements
- Music real-time background sync
- TV spoiler quick-reply buttons
- City confirmation chip

Серверный API контракт готов — клиент может начинать параллельно.
