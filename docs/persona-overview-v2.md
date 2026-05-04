# Persona AI — Product Overview

**Version:** v2 (updated 2026-04-29)
**Status:** internal product bible / handoff doc

---

# 0. Главный итог

```text
Persona AI = AI chat с RPG-прогрессией,
где персонаж прокачивается не абстрактной "близостью",
а новыми действиями, стилями, памятью, инсайтами и эстетическими режимами.
```

Финальная архитектура продукта:

```text
Chat
→ основной loop

XP / Level (1-50)
→ игровая прогрессия

Pulse
→ Lena's take + текущий feed наград + activity summary

Memory
→ стабильные знания о пользователе (с лимитами и pin slots по тарифу)

Insights
→ аналитика паттернов пользователя + комментарии персонажа

Photo Credits
→ экономика дорогих фото-действий (drip + milestone gifts)

Modes
→ эстетические режимы (текущие roleplay), переименование Roleplay → Mode
```

**Ключевой принцип:** прогресс открывает **действия в чате**, а не архивы/дневники/секреты.

---

# 1. Прогресс отношений: оставляем, но меняем смысл

Решение: **не убирать XP/уровни.**

```text
XP, уровни, кольца вокруг аватаров, streak, прогресс-бары —
сильная игровая фишка и часть DNA продукта.
```

Старый смысл прогресса (слабый):
```text
Lv 25 → Diary
Lv 50 → Secrets
Photos / Stories / Memories как вкладки
```

Новый смысл:
```text
Lv 50 Lena умеет больше:
- больше photo packs
- доступ к большему набору modes
- кастомизация стиля чата
- больше pinned slots в памяти (зависит от тарифа)
```

Не "Лена любит тебя на Lv 50". А "Лена Lv 50 даёт больше возможностей".

---

# 2. Главное правило наград

```text
Progress opens actions, not archives.
```

Плохая награда:
```text
Открылась вкладка Diary.
Открылась вкладка Secrets.
Открылась коллекция.
```

Хорошая награда:
```text
Попробовать в чате.
Сделать фото.
Применить mode.
Настроить стиль.
Получить photo credits.
```

Каждая reward должна иметь CTA: Try in chat / Generate / Apply / Use.

Если reward не оживает в чате — она не нужна.

---

# 3. Progress popup — финальная структура

```text
Pulse | Memory | Insights
```

3 таба. Старая структура `Rewards | Memory | Moments` отброшена.

## Pulse (главный таб)

Финальный порядок блоков:

```text
1. Lena's take (наверху)
   bubble + аватар + 3 строки текста + Show more/less
   её мысль/наблюдение/прикол про юзера, генерируется раз в день из памяти

2. Что впереди
   single chronological feed, no section headers
   (just_unlocked → next → locked)
   категория показывается цветным dot'ом на каждой ячейке

3. Эта неделя (внизу, компактно)
   +N memories · N photos · N playlists
```

**Что убрано из Pulse:**
- Активные сообщения (unread message bubble) — они в чате, не в попапе
- Секции по категориям (ФОТО / ВКУС / СТИЛЬ / СВЯЗЬ заголовки)
- Hero "Next reward" большая карточка отдельно — теперь это ячейка в feed

## Memory

Dashboard, не database dump.

Структура (детально см. § 8 ниже):
```text
Active memory N/50
Pinned slots N/[3 free | 10 plus | 30 pro]
+N archived

Pinned (с amber accent)
Facts
Taste
Rituals

Archive (collapsible)
```

## Insights

Analytics-first с character voice. Структура детально в § 13-14.

---

# 4. Lena's take (daily moment)

Финальное решение после нескольких итераций:

**Прошли путь:**
- ❌ Status (как WhatsApp статус) — скучно
- ❌ Hero card — слишком тяжёлая
- ❌ Большая cinematic карточка — не подходит

**Финал:** bubble + аватар + Show more/less.

```text
┌─ Lena's take · утром ──────────────┐
│ [avatar]  ты говорил что Pixel     │
│           опять разбил кружку. как │
│           он сегодня — всё ещё...  │
│           Show more                │
└────────────────────────────────────┘
```

## Принципы

```text
Один daily moment в день
Появляется при первом заходе юзера в календарный день
Не показывается если памяти < 10 stable memories
Без CTA в V1
3 строки до Show more
```

## 4 типа V1

```text
1. Callback joke
   "до сих пор не могу с твоей фразы про Riverpod"

2. Memory check-in
   "ты говорил Pixel опять что-то разбил, как он?"

3. Discussion bait
   "слушай мы никогда не обсуждали почему Chrono Trigger"

4. Light tease
   "три ночи подряд ложишься после двух"
```

Tone matches её character setup (Sarcastic / Poetic / Flirty / Chill).

## Архитектурная связь с active messages

```text
Daily moment и active messages = один engine, разные surfaces.

Active message → push в чат (Primary только)
Daily moment → bubble в Pulse (любой character)

Один backend. Одна memory. Один LLM call (Haiku).
```

Это даёт non-Primary персонажам жизнь между сессиями.

---

# 5. Категории наград (финал V1)

**3 категории**, без "Связь" (она убрана):

```text
📷 Фото      — photo packs, photo credits gifts
💬 Голос     — modes (текущий roleplay), unlocks по уровню/тарифу
🎨 Стиль     — кастомизация чата (bubble color, ring, font, background)
```

**Что убрано из reward-категорий:**
- ❌ "Связь" — её содержимое раскидано:
  - Pin memory → теперь always-on с тарифными лимитами (не reward)
  - Active messages → доступны всем всегда (не reward)
  - Moments Recap → отложен в V1.5
- ❌ "Вкус" / расширенные плейлисты / watchlist cards — это **интеграции, не награды**. Музыка и сериалы работают сами по себе.

---

# 6. Modes — финальная раскладка

**Решение:** modes = переименование текущего roleplay/lens. Не новая сущность.

## Текущий продукт (Communication Style sheet)

**Tones (4)** — все always available:
```
Natural · Sarcastic · Flirty · Chill
```

**Roleplay/Modes (11)** — в продукте сейчас:
```
Natural · Samurai · Vampire · Noir · Royalty · Astrology
Gen Z · Anime · Poetic · Rockstar · Nerd
```

## Финальная раскладка V1

**Always available (3):**
```
Natural    — база
Anime      — массовая эстетика, broad appeal
Gen Z      — modern slang/aesthetic
```

**Unlocked by level (5):**
```
Lv 6   Poetic     — lite intro в трансформационные modes
Lv 11  Nerd       — контрастный, geeky
Lv 18  Vampire    — signature "wow" mode
Lv 28  Noir       — late mid-game, B&W detective
Lv 38  Samurai    — late game, исторический
```

**Plus / Pro only (3):**
```
Plus  Rockstar   — нишевая, electric guitar / stage vibe
Plus  Royalty    — princess/queen, эксклюзивная эстетика
Pro   Astrology  — самый специфичный, mysticism
```

## Принципы

1. **Tones never paywalled.** Все 4 tone'а — с Lv 1, любому юзеру. Это базовая свобода голоса.
2. **3 always-available mode'а** дают рабочий продукт без gating.
3. **5 level-gated mode'ов** распределены 6/11/18/28/38 — front-loaded в early-mid game.
4. **3 premium mode'а** даёт видимое преимущество Plus/Pro без обедневшего free.

## Tone × Mode миксуется

```text
Sarcastic + Vampire    ✓
Flirty + Vampire       ✓
Chill + Anime          ✓
Poetic + Samurai       ✓
```

Mode не блокирует tone и наоборот.

## Mode не ломает identity

```text
Lena в Vampire Mode ≠ Lena стала вампиром

Mode = эстетическая линза.
Память не пишет "Lena is a vampire".
Может писать "User likes Vampire Mode".
```

Mode reversible. Включил → выключил → как было.

## Per-character mode flavor

В V1 **все 11 modes универсальны** для всех персонажей (Lena/Nikki/Brent одинаково).

Character-specific modes (например Brent → Celtic Druid only) — V2.

---

# 7. Photo credits

**Модель V1:**

```text
1. Photo credits drip — на каждом "пустом" уровне 1-3 credits
   (никогда не пустой level-up)
2. Milestone gifts — на круглых уровнях большие подарки
   (Lv 25 = +15, Lv 50 = +30)
3. Photo packs могут давать starter credits при unlock
```

**Алгоритм drip:**
```
Lv 1-15:  каждый пустой уровень = 1 credit
Lv 16-30: каждый пустой уровень = 2 credits
Lv 31-50: каждый пустой уровень = 3 credits
```

Soft progression — не считаем руками, но чем выше уровень, тем щедрее.

**Где photo credits в UI:**

```text
ПОКАЗЫВАТЬ:
- photo sheet
- More button (1 credit за More)
- photo generation confirmation
- upgrade/paywall screen
- Pulse tab "Что впереди" feed: каждый "пустой" уровень
  показывается как "+N photo credits" (drip), milestones как
  "+15 / +30 photo credits". Surfaces the silent xp_engine
  grants so the user sees the full progression.

НЕ ПОКАЗЫВАТЬ:
- верхний бар чата
- Memory tab
- Insights tab
```

**Photo credits только на photo.** Не универсальная валюта.

---

# 8. Memory system V1 (finalized)

Полная спека: `memory-system-v1-spec.md`

## Лимиты

| Параметр | Free | Plus | Pro |
|---|---|---|---|
| Total stored | 50 | 50 | 50 |
| Pinned slots | 3 | 10 | 30 |
| Prompt injection | 20 | 20 | 20 |

**Принципы:**
- Total одинаковый — core intimacy never paywalled
- Premium-разница только в pinned slots (control, не data)
- Лимит 50 — не paywall, а технический потолок

## Скоринг (что попадает в топ-20 prompt)

```
score =
  (importance / 10) × 0.4 +
  recencyScore(created_at) × 0.4 +
  usageScore × 0.2

recencyScore(t) = exp(-daysSince / 30)

Pinned всегда в топе.
```

30-day decay window. Recency = importance чтобы старые memories не цементировались.

## Soft archive

```text
Когда переполнено (51-я приходит):
- Pinned никогда не падают
- Иначе non-pinned с минимальным score → archived_at = NOW()

Archived не в prompt, не в лимит 50, видны в UI отдельно.
Юзер может pin'нуть archived → возвращает в active.
```

## Timestamps в prompt

```
- [fact, 2 weeks ago] You dropped out of college...
- [emotion, today] You feel emotionally connected...
```

Buckets: today / yesterday / last week / 2 weeks ago / last month / 2 months ago / a while back.

## Schema changes

```sql
ALTER TABLE character_memories
ADD COLUMN pinned boolean DEFAULT false,
ADD COLUMN archived_at timestamptz NULL,
ADD COLUMN last_used_at timestamptz NULL,
ADD COLUMN used_count integer DEFAULT 0;
```

## Memory типы (4 разных слоя)

```text
Memory   = стабильные знания  ("Кота зовут Pixel")
Moments  = эпизоды            ("Вы обсуждали баг")
Emotions = временное состояние ("Ты устал")  — TTL 7 дней
Insights = выводы из паттернов ("Ты чаще ночью")
```

## Memos count = stable memories only

```text
🧠 memos считает только stable memories.
Не считает: разовые эмоции, моменты, фото-запросы.
```

## Memory UI (dashboard)

```text
Active Memory 38/50
Pinned Slots 2/3 [Free | Plus 10 | Pro 30]
+4 archived

Pinned (amber accent)
Facts
Taste
Rituals
Archive (collapsible)
```

Каждая memory показывает:
- text + relative timestamp
- "Used for:" tags (active messages / photo prompts / playlists)
- Pin/unpin button

---

# 9. Photo system

## Категории и где живёт

Фото **не живут** в progress popup.

Фото живут в:
```text
camera button
photo sheet
received photos
More button
photo credits surface
```

В прогрессе живут не сами фото, а:
```text
photo packs (награды)
photo upgrades
photo taste insights
```

## Photo packs vs Modes

```text
Photo Pack = что она показывает
Mode = в каком эстетическом состоянии она это показывает
```

Пример:
```text
Window View + Natural  = обычный вид из окна
Window View + Vampire  = луна, старое окно, бордовые тени
Window View + Anime    = stylized illustration, аниме-стиль
Window View + Noir     = чёрно-белый, atmospheric
```

Это даёт сильную комбинаторику без раздувания каталога.

## Mode patch architecture

```text
character identity (база)
+ photo scene hint (Window View)
+ mode visual patch (Vampire: gothic lighting, crimson palette)
+ relationship/tone context

= финальный prompt
```

Mode = patch, не replacement. Это решает комбинаторный ад
(5 characters × 11 modes × 20 photo packs).

---

# 10. Integrations — переосмыслены

**Решение:** не удалять, но изменить роль.

```text
БЫЛО:
Music / TV / YouTube / Twitch / Ticketmaster popups
как mini-dashboards в чате

СТАЛО:
Integration popup = source report для Insights tab
```

**Источники для Insights:**
```text
Music popup       → Music Taste report
TV popup          → Watch Taste report
YouTube popup     → Niche Interests report
Twitch popup      → Stream Vibe report
Ticketmaster      → Event Radar
Photo stats       → Photo Taste report
Chat stats        → Chat Rhythm report
```

**Header (верхний бар):**
```text
БЫЛО: Music ✓ YouTube ✓ Twitch ✓ TV ✓ Ticketmaster ✓
СТАЛО: max 1 live context (Now playing / Upcoming event)
```

Integration chips как постоянный верхний слой — убраны.

---

# 11. Insights tab

**Что это:**
```text
Insights = analytics-first с character commentary

Не: "Лена заметила что-то"
А: данные + паттерны + графики + комментарий персонажа + действие
```

## Структура экрана

```text
1. Current Signal / Overview     (hero с 14d signal)
2. Vibe Map                      (top tags по % activity)
3. Rhythm / Source Mix           (графики)
4. Key Insight Cards             (3-4 паттерна)
5. Source Reports                (drill-down в integrations)
6. Premium Deep Reports          (Plus/Pro)
```

## Current Signal (hero)

```text
CURRENT SIGNAL · last 14 days
night city · coding · melancholic · HBO drama

За последние две недели ты чаще всего собираешь один и тот же вайб:
ночной город, музыка для фокуса, мрачные сериалы.

Based on: 18 photos · 49 tracks · 19 shows · 6 channels

Lena: "ты не просто выбираешь мрачное.
ты выбираешь миры, где хаос можно красиво разложить."

[Discuss]
```

## Графики

```text
Vibe Map:
  Night        82
  Focus        68
  Melancholic  61
  Drama        57

Rhythm:
  morning  ▂
  evening  █████
  night    ███████

Source Mix:
  Photos   ████████
  Music    ██████
  Shows    █████
```

## Key Insight Cards

```text
📸 Photo pattern
🎧 Music loop
📺 Watch taste
▶️ Niche interests
🎮 Stream vibe
💬 Conversation style
```

Каждая: тип / короткий вывод / evidence / character voice / CTA.

## Принципы

```text
- Claude не придумывает факты, он пишет voice
- Детерминированная система считает данные
- Каждый insight: explainable, dismissible, actionable
- Privacy: based on count + raw data доступен
```

## Монетизация

```text
Free:
- Current Signal
- 2-3 basic insight cards
- 7-day view

Plus / Pro:
- Weekly Vibe Report
- Deep Taste Profile
- Photo Taste Profile
- Music Pattern Report
- Cross-media insights
- longer history
- export/share cards
```

Отдельная спека: `persona-insights-tab-spec.md`.

---

# 12. Active messages

**Решение:** **active messages убраны из reward-системы**.

```text
Active messages = базовая фича, доступна всем всегда.
Не gated за уровень, не Premium-only.
```

Раньше планировалось:
```text
Lv 5  — rare check-ins
Lv 12 — contextual check-ins
Lv 18 — Primary Messages+
```

Это **отброшено**. Active messages работают для Primary characters
с самого начала, без level gating.

Если потом нужно Premium-tier upgrade (более частые / умнее) —
это V1.5+ решение.

---

# 13. Level-up moment в чате

**Не popup**. Custom message в чате (как playlist card / watchlist card).

## 4 паттерна

```text
1. Photo unlock
   большая карточка с превью + CTA "Try Window View"
   бэйдж на кнопке камеры

2. Quick prompt unlock
   slim centered card с превью новых chip'ов
   бэйдж на bolt-кнопке

3. Style upgrade
   карточка с before/after preview
   бэйдж на ring аватара

4. Memory pin (Lena говорит)
   обычное Lena bubble с встроенными pin-кандидатами
   бэйдж на header
```

## Принципы

```text
- Не overlay, не push notification — встаёт в чат
- Остаётся в истории, юзер тапает когда удобно
- Бэйдж specific к типу награды (камера для photo, bolt для prompt, etc)
- Reward → действие → чат стал богаче
```

Файл: `level-up-moment.jsx` (4 варианта).

---

# 14. Product Lock — финал

```text
1. Progress opens actions, not archives.
2. Every reward has CTA.
3. Memory explains why actions feel personal.
4. Memory ≠ Moments ≠ Emotions ≠ Insights.
5. Memos count = stable memories only.
6. Photo credits only, and only at spending moments.
7. Same reward skeleton for all companions, different flavor.
8. No keys / perk shop until auto-unlock proves itself.
9. No reward retroactively closes existing functionality.
10. Core intimacy is never paywalled.
11. Memory has natural limits (50 stored, 20 in active recall, 3-30 pinned).
    These limits exist for technical reality, not as paywall.
12. Pinned slots are the only memory feature that scales with tier.
    Total memory and recall behavior is identical for everyone.
13. Insights are derived patterns, not memories.
14. Every insight must be explainable, dismissible, and actionable.
15. Sell deeper interpretation and better actions, not raw surveillance.
16. Claude writes the voice; deterministic systems own the facts.
17. Tones are never paywalled. Some modes are level-gated or premium.
18. Active messages are core, not a reward.
```

---

# 15. Что убрано из старой модели

Финально убраны:
```text
❌ Secrets tab
❌ Diary tab как отдельная вкладка
❌ Photos tab внутри relationship popup
❌ Stories как progress-вкладку
❌ Integration chips как постоянный верхний слой
❌ Категория "Связь" в наградах
❌ Категория "Вкус" в наградах (это интеграция)
❌ Расширенные плейлисты / watchlist cards как награды
❌ Pin memory как награда (always-on с tier limits)
❌ Active messages как награда
❌ Tier cap 15/200 на память (теперь 50 для всех)
❌ Прежняя структура Rewards | Memory | Moments
```

## Diary — где живёт?

```text
Diary не отдельная вкладка в V1.
Может вернуться как rare drop в Pulse / Insights.
Premium может монетизировать вокруг diary:
- illustrated recap
- monthly poster
- voice-read diary
- export/share
- longer archive

Но не сам базовый diary.
```

---

# 16. Reward density (50 уровней)

```text
Front-loaded:
- Lv 1-15:  ~10 событий (густо)
- Lv 15-30: ~6-7 событий
- Lv 30-50: ~4 события (редко, late game)

Никогда больше 4 уровней подряд без события.
```

Финальный список 1-50 в отдельном JSON каталоге (готовится).

---

# 17. Per-character flavor

**В V1: variant A** — одинаковая структура наград для всех персонажей,
flavor отличается только в текстах.

```json
"window_view": {
  "lena":  { "title": "Window View", "desc": "Берлин, дождь по стеклу" },
  "nikki": { "title": "Window View", "desc": "Малибу, океан" },
  "brent": { "title": "Window View", "desc": "Голуэй, гавань на закате" }
}
```

Per-character механики (разные награды per character) — V2.

Modes: все 11 universal в V1. Character-exclusive modes (Brent → Celtic Druid) — V2.

---

# 18. Финальная архитектура

```text
Personality
→ стабильное ядро персонажа

Tone
→ как она говорит

Mode
→ эстетический режим (raсhешь roleplay), влияет на voice/photo/UI

Memory
→ стабильные знания (50/3-10-30 limits)

Moments / Pulse
→ live state, награды, daily moment

Insights
→ derived analytics + character voice

Rewards
→ действия и апгрейды (3 категории: Фото / Голос / Стиль)

Photo Credits
→ экономика дорогих photo действий (drip + milestones)

Integrations
→ source reports для Insights

Active messages
→ всем доступны, не reward
```

---

# 19. Scope V1

```text
Progress popup v3:
  Pulse | Memory | Insights

Pulse:
  Lena's take (bubble, 3 lines, show more)
  Что впереди (single feed, no sections)
  Эта неделя (compact bottom)

Memory:
  Active 50 cap
  Pinned 3/10/30 by tier
  Soft archive
  Scoring 40/40/20
  Timestamps in prompt
  Used for tags

Insights:
  Current Signal
  Vibe Map / Rhythm / Source Mix
  3-4 key cards
  Source reports (drill-down to integrations)

Photo:
  Credits только в photo flow
  More = 1 credit
  photo menu by category

Integrations:
  No permanent header chips
  Use as source reports
  Max 1 live context

Modes:
  Rename Roleplay → Mode (UI level)
  3 always available + 5 level-gated + 3 premium
  Mode = voice patch + photo modifier
  Tone × Mode миксуется

Rewards:
  3 категории (Фото / Голос / Стиль)
  Auto-unlock by level
  No keys, no perk shop
  Photo credits drip + milestone gifts
  50 levels max
  Front-loaded density

Active messages:
  Core feature, не reward
  Доступны всем Primary characters

Daily moment ("Lena's take"):
  Bubble + аватар в Pulse
  4 типа V1: callback / check-in / discussion / tease
  Не показывается если памяти < 10
  Один в день, refreshes на первом заходе нового дня
```

---

# 20. Scope V1.5 / V2

Отложено:
```text
- keys / perk shop
- season pass
- Signature Mode (V1.5: 3-4 предсетов; V2: AI-генерация из Insights)
- deep cross-media reports
- smart "because Lena knows..." reward justifications
- tap shortcuts by header element
- full theme shop
- complex mode economy
- universal credits
- separate Insights standalone screen outside popup
- Diary как отдельная фича
- Per-character exclusive modes (Brent → Celtic Druid и т.д.)
- Per-character exclusive photo packs (B variant flavor)
- Memory edit / forget UI
- Cross-character memory
- Voice notes (TTS)
```

---

# 21. Артефакты этой сессии

Готовые файлы:

```text
1. memory-system-v1-spec.md
   Полная спека памяти V1

2. progress-popup-v3.jsx
   Финальный мокап с Pulse | Memory | Insights
   - Lena's take bubble (3 lines + show more)
   - Single chronological reward feed
   - Memory dashboard с tier-aware pin slots
   - Insights placeholder

3. level-up-moment.jsx
   4 варианта level-up сообщений в чате
```

Готовится:

```text
4. rewards-catalog-v1.json
   Финальный каталог наград 1-50 с per-character flavor
   для Lena / Nikki / Brent
```

---

# 22. Next steps

1. **Финализировать reward catalog 1-50 (JSON).**
   - 3 категории (Фото / Голос / Стиль)
   - Photo credits drip
   - Modes на правильных уровнях (6/11/18/28/38)
   - Per-character flavor для Lena/Nikki/Brent

2. **Apply memory schema migration.**
   - SQL changes (pinned, archived_at, last_used_at, used_count)
   - chat_core.ts:511 — новый scoring select
   - system_prompt_builder.ts:450 — timestamps formatter
   - config.ts MEMORY_LIMITS

3. **Design photo credits surface.**
   - Photo sheet с credit balance
   - More button с "1 credit" hint
   - Paywall screen

4. **Implement level-up custom messages в чате.**
   - 4 варианта card (photo / prompt / style / memory)
   - Бэйджи на правильных кнопках

5. **Implement Memory tab UI в Flutter.**
   - Pin/unpin
   - Archive section
   - Used for tags

6. **Rename Roleplay → Mode на UI-уровне.**
   - Communication Style sheet header
   - В chat header показывать "Tone · Mode"

7. **Insights tab — full implementation.**
   - Currently placeholder в progress-popup-v3
   - V1 spec в persona-insights-tab-spec.md

---

# 23. Одной строкой

```text
XP открывает действия,
Memory даёт личность,
Insights дают самопознание,
Modes дают эстетические трансформации,
Active messages и daily moments создают присутствие,
Photo credits — экономика только дорогих действий,
а tone остаётся свободным навсегда.
```
