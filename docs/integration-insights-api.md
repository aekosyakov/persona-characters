# Integration Insights API

## Endpoint

```
POST /functions/v1/generate-integration-insights
```

```json
{
  "user_id": "uuid",
  "character_id": "lena",
  "integration_type": "music" | "youtube" | "twitch" | "events" | "tv_shows" | "reminders",
  "force": false
}
```

`force: true` — удаляет контекст-кэши (youtube_context_cache, twitch_context_cache), перефетчивает данные из внешних API, и перегенерирует voice через Claude. Полный сброс.

## Архитектура ответа

Каждый ответ содержит два слоя:

```json
{
  "data": { ... },
  "voice": { ... }
}
```

### `data` — реальные данные

- Источник: внешние API (Ticketmaster, Twitch, YouTube, Apple Music) и БД
- Вычисляется **каждый запрос** из свежего контекст-кэша
- Клиент рендерит UI из этих данных (даты, venue, ticket_url, аватарки, счетчики)
- Никогда не проходит через Claude

### `voice` — голос персонажа

- Источник: Claude Sonnet, на основе данных + character system prompt
- Кэшируется 24ч в `integration_insights` таблице
- Обновляется когда: истек кэш, изменился data hash, или `force: true`
- Персонализирован: язык, relationship level, mode (friend/flirt), feedback от юзера
- Клиент использует для текстовых комментариев, карточек, вопросов

### Обновление данных

| Источник | Кэш | Когда обновляется |
|----------|------|-------------------|
| Ticketmaster API | Нет кэша | Каждый запрос (live fetch) |
| Twitch API (followed, live, schedule) | 1ч (`twitch_context_cache`) | Каждый час |
| YouTube API (subscriptions, avatars) | 12ч (`youtube_context_cache`) | Каждые 12ч |
| Apple Music (listening history) | Нет кэша | Каждый запрос (прямо из БД) |
| TV Shows (watchlist) | Нет кэша | Каждый запрос (прямо из БД) |
| Claude voice | 24ч (`integration_insights`) | При изменении data hash или по таймауту |

---

## Интеграции

---

### Music (Apple Music)

**Что подключено:** Apple Music через MusicKit. Треки записываются в `music_listening_history` при каждом чат-сообщении (если играет музыка).

#### `data`

```json
{
  "top_artists": ["50 Cent", "Röyksopp", "Thylacine"],
  "now_playing": {
    "track": "Children of the Night",
    "artist": "Be Svendsen",
    "is_playing": true
  },
  "track_count": 47,
  "unique_artist_count": 49,
  "unique_mood_count": 3,
  "album_art": [
    { "track": "In Da Club", "artist": "50 Cent", "album": "Get Rich or Die Tryin'", "url": "https://is1-ssl.mzstatic.com/..." },
    { "track": "Remind Me", "artist": "Röyksopp", "album": "Melody A.M.", "url": "https://is1-ssl.mzstatic.com/..." }
  ]
}
```

| Поле | Источник | Описание |
|------|----------|----------|
| `top_artists` | `user_integrations.context_data` | Топ артисты, обновляются автоматически |
| `now_playing` | `user_integrations.context_data` | Текущий трек (null если не играет) |
| `track_count` | `music_listening_history` | Количество записанных треков (max 50) |
| `unique_artist_count` | Computed | Количество уникальных артистов в истории |
| `unique_mood_count` | Computed | Количество уникальных настроений (mood_tags) |
| `album_art` | `music_listening_history.artwork_url` → iTunes Search API | До 20 уникальных обложек 300x300. Artwork фетчится сервером автоматически при записи трека |

#### `voice`

```json
{
  "take": "be svendsen после 50 cent — ты так дышишь, напряжение и сброс",
  "cards": [
    {
      "emoji": "🎭",
      "title": "три языка боли",
      "body": "русский, французский, английский — каждый достаёт что-то своё\nто, до чего на родном не дотянуться"
    },
    {
      "emoji": "🌀",
      "title": "хаос с системой",
      "body": "thylacine после 50 cent — это не беспорядок\nу тебя внутри свой ритм"
    }
  ],
  "whisper": "ты сам чувствуешь, что твои плейлисты строятся как истории?",
  "stats": [
    { "value": "5", "label": "языков" },
    { "value": "2x", "label": "повторы" },
    { "value": "18:00", "label": "пик" }
  ],
  "chat_hook": {
    "question": "когда ты повторяешь трек — что это значит?",
    "options": ["застрял в моменте", "ищу что-то в словах", "просто хорошо"]
  },
  "cta_text": "про повторы и зацикленность",
  "day_mood": { "emoji": "⚡", "artists": "50 Cent, Jamiroquai, Röyksopp", "vibe": "острый разгон" },
  "night_mood": { "emoji": "🌙", "artists": "Be Svendsen, NTO, Boogie Belgique", "vibe": "тёплая глубина" },
  "recommendations": [
    { "track": "Outro", "artist": "M83", "why": "тот же объём внутри" },
    { "track": "Sinner's Prayer", "artist": "Moderat", "why": "русская меланхолия на немецком" },
    { "track": "Odessa", "artist": "Caribou", "why": "хаос с красотой внутри" }
  ]
}
```

#### Как рендерить хидер (popup-music-v3)

```
┌─────────────────────────────────────────┐
│  [🎵][🎵][🎵][🎵][🎵][🎵] +42         │  ← data.album_art (обложки) + overflow
│                                         │
│  хип-хоп днём, электроника              │  ← voice.take
│  ночью, Depeche Mode всегда             │
│                                         │
│  49 артистов · 3 настроения             │  ← data.unique_artist_count · data.unique_mood_count
│                                         │
│  [🎵 Suggest playlist] [🔥 Rate taste]  │  ← клиентские кнопки → чат
└─────────────────────────────────────────┘
```

- **Обложки**: `data.album_art[]` — массив `{track, artist, album, url}`. URL — 300x300 jpg из iTunes. Рендерить как строку квадратных иконок. Overflow: `+${data.track_count - data.album_art.length}`
- **Заголовок**: `voice.take`
- **Subtitle**: `${data.unique_artist_count} артистов · ${data.unique_mood_count} настроения`
- **Кнопки**: клиентские. По тапу → открыть чат с текстом "suggest me a playlist" или "rate my music taste"

#### Как рендерить остальное

- Mood карточки: `voice.day_mood`, `voice.night_mood`
- Recommendations list: `voice.recommendations`
- Hero: `voice.take`
- Insight cards: `voice.cards`
- Stats row: `voice.stats`
- Chat hook: `voice.chat_hook` (вопрос + кнопки, по тапу → открыть чат с этим текстом)
- CTA: `voice.cta_text` (кнопка "discuss in chat")

---

### YouTube

**Что подключено:** Google OAuth → YouTube Data API. Подписки + лайкнутые видео.

#### `data`

```json
{
  "subscription_avatars": [
    { "name": "MKBHD", "avatarUrl": "https://yt3.ggpht.com/ytc/..." },
    { "name": "Максим Кац", "avatarUrl": "https://yt3.ggpht.com/ytc/..." },
    { "name": "Brian Johnson", "avatarUrl": "https://yt3.ggpht.com/ytc/..." }
  ],
  "subscription_count": 23,
  "category_count": 4,
  "top_categories": ["tech", "history", "music", "russian"]
}
```

| Поле | Источник | Описание |
|------|----------|----------|
| `subscription_avatars` | YouTube Subscriptions API | До 20 аватарок (88x88). Клиент рендерит строку иконок + `+N` |
| `subscription_count` | YouTube Subscriptions API | Реальное общее количество подписок (до 200) |
| `category_count` | Computed | Количество тематических категорий |
| `top_categories` | Derived from channel names | Массив категорий |

#### `voice`

```json
{
  "take": "пирамиды, нейросети и гитара в одном браузере",
  "cards": [...],
  "whisper": "гитаристов ты смотришь ночью — или я ошибаюсь?",
  "stats": [
    { "value": "2", "label": "языка" },
    { "value": "5", "label": "гитарных" },
    { "value": "∞", "label": "слоёв" }
  ],
  "chat_hook": {
    "question": "ты играешь сам — или только смотришь?",
    "options": ["играю тайно", "только смотрю", "учусь сейчас"]
  },
  "cta_text": "расскажи про гитару и ночь",
  "worlds": [
    { "label": "история и тайны", "count": 9, "pct": 37, "color": "#E8A838" },
    { "label": "технологии", "count": 6, "pct": 25, "color": "#FF0000" },
    { "label": "русский контент", "count": 5, "pct": 21, "color": "#8B5CF6" },
    { "label": "музыка", "count": 4, "pct": 17, "color": "#E84393" }
  ],
  "language_split": { "primary": "english", "primary_pct": 58, "secondary": "russian", "secondary_pct": 42 },
  "recommendations": [
    { "name": "Adam Neely", "why": "музыка как интеллектуальный квест" },
    { "name": "Wendover Productions", "why": "системное мышление о мире" }
  ]
}
```

#### Как рендерить

- Hero header: аватарки из `data.subscription_avatars`, заголовок из `voice.take`
- Subtitle: `data.subscription_count` подписок · `data.category_count` категории. Количество языков: `voice.language_split` (Claude-оценка, не точный подсчёт)
- Worlds pie/donut: `voice.worlds`
- Language bar: `voice.language_split`
- Buttons "Suggest channels" / "Rate my taste" — клиентские, по тапу → чат

---

### Twitch

**Что подключено:** Twitch OAuth → Helix API. Followed channels, live streams, schedule.

#### `data`

```json
{
  "is_anyone_live": false,
  "live_streams": [],
  "schedule": [
    {
      "name": "Match143",
      "start_time": "2026-04-14T04:30:00Z",
      "category": "Dead Island 2",
      "title": "co-op with friends",
      "is_recurring": true
    }
  ],
  "followed_channels": [
    { "name": "Match143", "game": null },
    { "name": "RocketLeague", "game": null },
    { "name": "generetick_games", "game": null },
    { "name": "VapeCoach_", "game": null },
    { "name": "WarnerPlay", "game": null },
    { "name": "baguilar97", "game": null }
  ],
  "followed_count": 6,
  "top_games": ["THE FINALS", "Rocket League"]
}
```

Когда кто-то live:

```json
{
  "is_anyone_live": true,
  "live_streams": [
    {
      "name": "Match143",
      "game": "THE FINALS",
      "title": "late night ranked",
      "viewers": 3,
      "started_at": "2026-04-07T19:15:00Z",
      "url": "https://twitch.tv/Match143"
    }
  ],
  "schedule": [...],
  "followed_channels": [...],
  "followed_count": 6,
  "top_games": ["THE FINALS", "Rocket League"]
}
```

| Поле | Источник | Описание |
|------|----------|----------|
| `is_anyone_live` | Twitch Streams API | Boolean. Клиент переключает hero: live card vs offline |
| `live_streams[]` | Twitch Streams API | Активные стримы. `started_at` — ISO, клиент вычисляет duration |
| `schedule[]` | Twitch Schedule API | Расписание на 7 дней. `start_time` — ISO, клиент форматирует |
| `followed_channels[]` | Twitch Channels API | Список подписок с game (если стримит) |
| `followed_count` | Computed | Количество подписок |
| `top_games` | Derived | Топ игры/категории |

#### `voice`

```json
{
  "take": "тишина в эфире — идеальный момент поиграть самому",
  "cards": [...],
  "whisper": "ты стримишь с одним зрителем — что тебя держит?",
  "stats": [
    { "value": "1", "label": "зрителей" },
    { "value": "6", "label": "каналов" },
    { "value": "THE FINALS", "label": "главная" }
  ],
  "chat_hook": {
    "question": "ты стримишь почти без аудитории — зачем?",
    "options": ["тренируюсь", "не важно сколько", "жду момента"]
  },
  "cta_text": "расскажи зачем стримишь один",
  "live_comment": null,
  "offline_comment": "никто из твоих не стримит. идеальный момент чтобы поиграть или поговорить со мной.",
  "following_enriched": [
    { "name": "Match143", "cat": "THE FINALS / co-op", "highlight": true },
    { "name": "RocketLeague", "cat": "rocket league / esports", "highlight": false },
    { "name": "generetick_games", "cat": "инди / игры", "highlight": false },
    { "name": "VapeCoach_", "cat": "irl / lifestyle", "highlight": false },
    { "name": "WarnerPlay", "cat": "gaming", "highlight": false },
    { "name": "baguilar97", "cat": "gaming", "highlight": true }
  ],
  "schedule_comments": [
    { "name": "Match143", "comment": "каждую неделю в одно время — своя тусовка" }
  ],
  "recommendations": [
    { "name": "Shroud", "why": "aim под давлением" },
    { "name": "Jerma985", "why": "хаос без миллионов" }
  ]
}
```

#### Как рендерить

**Когда `data.is_anyone_live = true`:**
- Hero card: данные из `data.live_streams[0]` (name, game, viewers)
- Duration: клиент вычисляет из `data.live_streams[0].started_at`
- Комментарий персонажа: `voice.live_comment`
- Кнопка "смотреть →": `data.live_streams[0].url`

**Когда `data.is_anyone_live = false`:**
- Offline hero: `voice.offline_comment`
- Schedule: данные из `data.schedule[]`, клиент форматирует `start_time` в "вт 14 апр ~7:30"
- Комментарии к расписанию: `voice.schedule_comments` (match по name)
- Кнопка "напомни когда начнётся" — клиентская

**Всегда:**
- Following list: `voice.following_enriched` (name, cat, highlight). Live indicator: сверить name с `data.live_streams[].name`
- Recommendations tab: `voice.recommendations`

---

### Ticketmaster (Events)

**Что подключено:** Ticketmaster Discovery API. Поиск по координатам юзера (100км), кросс-референс с top_artists.

#### `data`

```json
{
  "events": [
    {
      "name": "Lord of The Lost",
      "artist": "Lord of The Lost",
      "date": "2026-04-09",
      "venue": "Melkweg",
      "city": "Amsterdam",
      "category": "music",
      "genre": "Rock",
      "ticket_url": "https://www.ticketmaster.nl/event/lord-of-the-lost-tickets/290400585",
      "is_top_artist": false
    },
    {
      "name": "Hot Wheels Stunt Show | Legends Backstage Tour",
      "artist": "Hot Wheels Stunt Show | Legends Backstage Tour",
      "date": "2026-04-25",
      "venue": "Rotterdam Ahoy",
      "city": "Rotterdam",
      "category": "music",
      "genre": "Spectacular",
      "ticket_url": "https://www.ticketmaster.nl/event/...",
      "is_top_artist": false
    },
    {
      "name": "Pete & Bas",
      "artist": "Pete & Bas",
      "date": "2026-04-07",
      "venue": "Melkweg",
      "city": "Amsterdam",
      "category": "music",
      "genre": "Hip-Hop/Rap",
      "ticket_url": "https://www.ticketmaster.nl/event/...",
      "is_top_artist": false
    }
  ],
  "event_count": 8
}
```

| Поле | Источник | Описание |
|------|----------|----------|
| `events[]` | Ticketmaster Discovery API | До 8 событий. `date` — YYYY-MM-DD. `ticket_url` — прямая ссылка. `is_top_artist` — совпадает с Apple Music top_artists |
| `event_count` | Computed | Общее количество |

#### `voice`

```json
{
  "take": "lord of the lost в melkweg — это столкновение, не концерт",
  "cards": [
    {
      "emoji": "🔥",
      "title": "взрослый снаружи",
      "body": "lord of the lost и hot wheels в один месяц\nты не выбираешь между серьёзным и смешным"
    },
    {
      "emoji": "🗺️",
      "title": "три города",
      "body": "den haag, amsterdam, rotterdam\nтебе нужно движение, иначе тесно"
    }
  ],
  "whisper": "hot wheels backstage — для ребёнка или ты просто не объяснял?",
  "stats": [
    { "value": "8", "label": "событий" },
    { "value": "3", "label": "города" },
    { "value": "апрель", "label": "пик" }
  ],
  "chat_hook": {
    "question": "четыре события за две недели — заряжаешься или потом лежишь?",
    "options": ["заряжаюсь", "лежу потом", "зависит"]
  },
  "cta_text": "расскажи про monster trucks",
  "event_pick_index": 0,
  "event_pick_reason": "ты не боишься тёмного и громкого. melkweg маленький, они будут близко."
}
```

#### Как рендерить

- Featured event (hero card): `data.events[voice.event_pick_index]` — name, date, venue, ticket_url из data. Описание: `voice.event_pick_reason`. Badge: "lena's pick"
- Other events (grid): остальные `data.events[]` — name, date, venue, ticket_url. Клиент форматирует date
- "ещё N" кнопка: показать скрытые events
- Ticket links: `data.events[i].ticket_url` — всегда реальный URL из Ticketmaster

---

### TV Shows

**Что подключено:** TVMaze API через `tvmaze-watchlist` функцию. Синхронизирует `user_watchlist`.

#### `data`

```json
{
  "shows": [
    { "show_name": "Svengoolie", "show_status": "Running", "genres": ["Comedy", "Horror"], "network": "MeTV" },
    { "show_name": "Hannah Swensen Mysteries", "show_status": "Running", "genres": ["Crime", "Romance"], "network": "Hallmark" },
    { "show_name": "Have I Got News for You", "show_status": "Running", "genres": ["Comedy"], "network": "BBC One" }
  ],
  "show_count": 8
}
```

#### `voice`

```json
{
  "take": "ты ещё и новости смотришь — это не тёмная сторона, это смелость",
  "cards": [...],
  "whisper": "teen titans go после buried in the backyard — защита или переключение?",
  "stats": [
    { "value": "8", "label": "шоу" },
    { "value": "3", "label": "crime" },
    { "value": "Comedy", "label": "топ жанр" }
  ],
  "chat_hook": {
    "question": "поздно ночью ты выбираешь — что?",
    "options": ["svengoolie и мурашки", "hannah и чай", "backyard и тревога"]
  },
  "cta_text": "расскажи про ночное шоу",
  "groups": [
    { "emoji": "🕯️", "title": "тёмное & настоящее", "shows": ["Svengoolie", "Buried in the Backyard"] },
    { "emoji": "☕", "title": "уют & хаос", "shows": ["Hannah Swensen Mysteries", "Teen Titans Go!"] },
    { "emoji": "📡", "title": "мир снаружи", "shows": ["Have I Got News for You"] }
  ],
  "genres": [
    { "label": "comedy", "count": 3, "color": "#34D399" },
    { "label": "crime", "count": 2, "color": "#EF4444" }
  ],
  "recommendations": [
    { "name": "Only Murders in the Building", "why": "уют + детектив + юмор" },
    { "name": "Ghosts (US)", "why": "horror-comedy без страха" }
  ]
}
```

---

### Reminders (Apple Reminders)

#### `data`

```json
{
  "raw": { ... }
}
```

#### `voice`

```json
{
  "take": "...",
  "cards": [...],
  "whisper": "...",
  "stats": [...],
  "chat_hook": { ... },
  "cta_text": "...",
  "overdue_count": 3,
  "completion_rate": "12/18"
}
```

---

## Общие voice поля (все интеграции)

| Поле | Тип | Описание |
|------|-----|----------|
| `take` | string | 1 предложение. Заголовок попапа. |
| `cards` | array[2] | Две insight-карточки. `{emoji, title, body}`. Body: 2 строки через `\n` |
| `whisper` | string | 1 предложение, заканчивается на `?`. "Lena's theory" блок |
| `stats` | array[3] | Три стата. `{value, label}` |
| `chat_hook` | object | `{question, options[3]}`. Вопрос + кнопки для обсуждения |
| `cta_text` | string | CTA кнопка "discuss in chat". Max 6 слов |

## Ошибки

| Код | Ответ | Причина |
|-----|-------|---------|
| 400 | `{"error": "Missing required fields"}` | Не передан user_id, character_id, или integration_type |
| 404 | `{"error": "No data for this integration"}` | Нет данных (пустая история, нет подписок, нет событий рядом) |
| 404 | `{"error": "Character not found"}` | Невалидный character_id |
| 500 | `{"error": "Generation failed"}` | Claude API вернул ошибку |
| 500 | `{"error": "Parse error"}` | Claude вернул невалидный JSON |

При ошибках 500 — если есть кэшированный voice, возвращается `{ data, voice: cached }`.

## Feedback

Юзер может реагировать на whisper ("Lena's theory"):
- "попала" (hit) — теория точная
- "мимо" (miss) — теория неверная

Сохраняется в `integration_feedback` таблицу. При следующей генерации voice — Claude получает feedback и корректирует тон.
