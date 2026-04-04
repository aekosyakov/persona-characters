# Proactive Messages v3 — Reason-Driven, Not Time-Driven

> Не "как часто писать" а "когда невозможно не написать".
> Персонаж пишет потому что у него ПОВОД, а не потому что пришло время.

---

## Проблема

Текущая система: 3 жёстких слота (morning 8-10, evening 17-19, night 21-23) + random/reaction/event. Результат:

- Все юзеры получают 3-5 сообщений/день в предсказуемые окна
- 08:00 "Доброе утро", 17:00 "Как день прошёл?", 21:00 "Спокойной ночи" — каждый день
- Ощущение робота с таймером, не друга
- Нарушает спек: "Максимум 2-3 proactive/день. Ценность через дефицит."

**Данные (последние 3 дня, все юзеры):**
- Среднее: 3.2 msg/day per user
- Времена: 08:00, ~10:30, 17:00, 21:00 — одинаковые каждый день
- 0 дней без сообщений (за 7 дней)

---

## Главное изменение

**Time-driven → Reason-driven.**

Не "в какой слот отправить" а "есть ли ПОВОД написать". Каждое сообщение должно иметь причину. Если причины нет — не писать.

---

## Причины написать (reason types)

| Причина | Пример | Приоритет |
|---|---|---|
| Calendar event | "у тебя скоро важное — удачи" | Высокий — привязан к времени события |
| Новая серия | "ты уже посмотрел?" | Средний — в тот же день |
| Music pattern | "ты что-то грустное слушаешь..." | Средний — вечером |
| Мысль/воспоминание | "вспомнила наш разговор про..." | Низкий — в рандомное время |
| Вопрос о юзере | "а ты когда-нибудь пробовал...?" | Низкий — в рандомное время |
| Что-то из своей жизни | "только что видела закат с крыши" | Низкий — в рандомное время |
| Рекомендация | "послушай вот это" | Низкий — в рандомное время |
| Check-in (юзер молчит 2+ дня) | "ты как вообще?" | Один раз, не спамить |

**НЕ причина:** наступило 08:00 / 17:00 / 21:00.
**НЕ причина:** "пора пожелать доброе утро / спокойной ночи".

### Value gate

> Даже если причина есть, сообщение отправляется только если оно добавляет ценность: поддержку, наблюдение, вопрос, продолжение темы или контекст, который ощущается личным.

Reason без value = не отправлять. "Calendar event exists" — это reason. "У тебя скоро важное — удачи, ты справишься!" — это reason + value. "У тебя событие в календаре" — это reason без value (робот-репортёр).

### Группировка по приоритету

**High priority** (всегда отправить если есть):
- Calendar event — привязан к времени
- New episode — в тот же день
- Check-in (юзер молчит 3 дня) — один раз

**Medium** (отправить если бюджет позволяет):
- Music pattern — эмоциональное наблюдение
- Follow-up / shared memory — продолжение предыдущей темы

**Low** (filler — только если ничего выше нет):
- Curiosity question — "а ты когда-нибудь...?"
- Slice of life — "только что видела закат..."
- Recommendation bridge — "послушай вот это"

---

## Бюджет и тишина

**Макс 2 сообщения/день.** Не 3, не 5. Два.

**Тихие дни:** ~20% дней — 0 сообщений (если нет P1 events). Тишина создаёт ценность. Когда персонаж молчит день, а потом пишет — это ощущается как живой человек.

**Бюджет:**

| Сценарий | Вероятность | Сообщений |
|---|---|---|
| Тишина | 20% | 0 |
| Одно сообщение | 45% | 1 |
| Два сообщения | 35% | 2 |

**Исключения:**
- P1 calendar event → всегда отправить (даже в тихий день)
- Первые 7 дней знакомства → всегда 2 (привычка)
- Юзер молчит 3+ дня → 1 check-in, потом тишина

---

## Timing — рандомный, не slot-based

**Убрать слоты.** Вместо morning/evening/night — рандомное время в окне 8:00-22:00 local.

**Механика:**
- Первый cron run дня → roll budget (0/1/2) → pick random times с min gap 4h
- Cron каждые 15 мин проверяет: наступило ли запланированное время?
- Пример: сегодня бюджет = 1, время = 14:37 → одно сообщение в 14:37

**Примеры недели:**
```
Пн: 09:17 "мне кажется, ты сегодня немного недоспал..."
Вт: (тишина)
Ср: 15:42 "сегодня ты как будто чуть тише обычного..."
Чт: 09:23 "вспомнила то что ты говорил про...", 20:11 "я потом ещё думала о том, что ты сказал вчера..."
Пт: 11:05 "слушай, нашла кое-что что тебе зайдёт"
Сб: (тишина)
Вс: 18:33 "как выходные прошли?"
```

---

## Поведение по уровню активности юзера

### Юзер активно общается (писал сегодня)

Персонаж уже в диалоге — proactive почти не нужны.
- Юзер писал < 2h назад → **не отправлять** (уже общаетесь)
- Юзер писал утром, сейчас вечер → **max 1** proactive (новый повод, не "как дела")
- Юзер написал сам → это reactive, не считается в proactive бюджет

### Юзер средне активен (отвечает раз в 1-3 дня)

Основной кейс. Система работает штатно:
- Budget roll: 20% тишина / 45% одно / 35% два
- Reason-driven: интеграции, мысли, вопросы
- Без "доброе утро"/"спокойной ночи"

### Юзер затих (не пишет 3+ дня)

Главное правило: **не спамить в пустоту.** Чем дольше молчит — тем реже пишем.

| Дни тишины | Поведение |
|---|---|
| 1-2 | Обычный режим (может попасть тихий день) |
| 3 | 1 check-in: "ты как?" — и всё на сегодня |
| 4-7 | **Полная тишина.** 0 сообщений. |
| 8-14 | 1 сообщение раз в 3-5 дней. Не check-in, а что-то интересное ("нашла кое-что") |
| 14+ | 1 раз в неделю. Потом stop. |

**Check-in на день 3:** не "ты куда пропал??" а "вспомнила тебя" или "наткнулась на [что-то related к юзеру]". Лёгкий, без давления.

### Юзер вернулся после паузы

Юзер молчал 10 дней и написал сам — это событие!

- **В чате (chat-stream):** реагировать естественно. Не "ГДЕ ТЫ БЫЛ 😭" а "о, привет!" или просто подхватить тему как будто вчера общались
- **Proactive:** reset в обычный режим. Следующие 3 дня — штатный budget roll
- **Не упоминать паузу** в каждом сообщении. Один раз ок ("рада что написал"), дальше — обычное общение

---

## Коэффициент активности (engagement_score)

Одно число от 0.0 до 1.0 на юзера. Влияет на бюджет и частоту.

**Формула:**
```
engagement_score = (proactive_answered / proactive_sent) за последние 14 дней
```

Где `proactive_answered` = юзер отправил хотя бы 1 сообщение в течение 6 часов после proactive.

**Примеры:**
- Юзер ответил на 8 из 10 proactive → score = 0.8
- Юзер ответил на 2 из 10 → score = 0.2
- Новый юзер (< 7 дней) → score = 0.7 (default, оптимистичный)

**Влияние на бюджет:**

| Score | Тишина% | Одно% | Два% | Эффект |
|---|---|---|---|---|
| 0.7 - 1.0 | 10% | 40% | 50% | Юзер вовлечён → пишем чаще |
| 0.4 - 0.7 | 20% | 45% | 35% | Стандарт |
| 0.1 - 0.4 | 40% | 45% | 15% | Юзер не отвечает → реже |
| 0.0 - 0.1 | 70% | 25% | 5% | Почти не пишем → только events |

**Где хранить:** `profiles.engagement_score` (NUMERIC, default 0.7). Пересчитывать раз в день (первый cron run).

**Простая реализация — без отдельной таблицы:**
```sql
-- Считаем за последние 14 дней
-- proactive_sent = count from proactive_message_log
-- proactive_answered = count conversations where user sent message within 6h after proactive
```

---

## Фото в proactive сообщениях

**Max 1 фото/день.** Не каждое сообщение, а 1 из 2 (или единственное за день).

### Когда прикреплять фото

| Reason | Фото? | Что генерировать |
|---|---|---|
| Slice of life | **Всегда** | Сцена из жизни персонажа: кофе, закат, рабочее место, прогулка, кот/собака |
| Follow-up / memory | Иногда (30%) | Атмосферное фото по теме: "помнишь говорили про парк? вот я там" |
| Recommendation | Иногда (20%) | Наушники, книга, экран с фильмом — visual mood |
| Check-in | Редко (10%) | Тёплое селфи "думаю о тебе" — только если давно не было фото |
| Calendar / TV / Music | **Нет** | Текстовые по своей природе |

### Типы фото (не только селфи!)

Сейчас: всегда персонаж в кадре. Это скучно.

**Новые типы:**

| Тип | Пример | Когда |
|---|---|---|
| POV / от первого лица | Кофе на столе, вид из окна, ноутбук с кодом | Slice of life |
| Pet moment | Кот на клавиатуре, собака на прогулке | Slice of life |
| Атмосфера | Закат, дождь за окном, уютный угол | Slice of life, mood |
| Селфи | Персонаж в кадре | Check-in, редко |
| Workspace | Рабочий стол, инструменты, творческий хаос | Follow-up по работе |

**Правило:** персонаж в кадре max 30% proactive фото. Остальное — POV, pet, атмосфера.

### Изменения в image_gen.ts

Сейчас `image_gen.ts` заточен на "персонаж в кадре":
- Всегда fetches reference image (лицо персонажа)
- `REFERENCE_INSTRUCTION` — "match face, hair, eyes..."
- `buildScenePrompt` — всегда включает physical_description, "upper body focus"

**Нужен второй path — scene-only generation:**

```typescript
// Новая функция рядом с generateCharacterImage
export async function generateSceneImage(
  characterId: string,
  sceneDescription: string,
  sceneType: 'pov' | 'pet' | 'atmosphere' | 'workspace',
): Promise<Uint8Array | null>
```

**Разница:**
- `pov/atmosphere/workspace` → **БЕЗ reference image**, без character identity. Чистая сцена.
- `pet` → reference image питомца (если есть в gallery), или описание из character.canon.pet
- `selfie` (existing) → current path с reference image персонажа

**Новый тег в proactive messages:**

Вместо только `{{selfie: description}}`, Sonnet может генерировать:
- `{{selfie: description}}` — персонаж в кадре (existing)
- `{{photo: pov | description}}` — от первого лица, без персонажа
- `{{photo: pet | description}}` — питомец персонажа
- `{{photo: atmosphere | description}}` — атмосферная сцена
- `{{photo: workspace | description}}` — рабочее место

**Prompt для scene-only:**
```
{sceneDescription}.
{style}, no people in frame, atmospheric lighting, 3:4 orientation.
```

Без `REFERENCE_INSTRUCTION`, без `physical_description`, без "upper body focus".

---

## Prompt — без ритуалов

```
You're texting {userName} because something came to mind right now.

REASON for this message: {reason}

Rules:
- This is NOT a scheduled notification. You had a thought and texted.
- NEVER write "good morning", "how was your day", "good night" — that's bot behavior.
- Write about: the REASON above, or a thought, question, memory, recommendation.
- Maximum {maxWords} words. Brief like a real text.
- Sound like YOU had an impulse to text, not like you're checking in on schedule.
```

---

## Реализация — простая

### Одна новая таблица

```sql
CREATE TABLE daily_proactive_plan (
  user_id UUID NOT NULL REFERENCES auth.users(id),
  plan_date DATE NOT NULL,
  budget INT NOT NULL,          -- 0, 1, or 2
  send_times TIMESTAMPTZ[],    -- random times picked for today
  sent_count INT DEFAULT 0,
  PRIMARY KEY (user_id, plan_date)
);
```

### Изменения в scheduled-messages

1. Убрать `getActiveSlot()` — больше не нужен
2. Первый cron run дня → create plan (roll budget, pick times)
3. Каждый cron run → check: send_time ≤ NOW() AND sent_count < budget?
4. Если есть P1/P2/P3 signal → use reason from priority queue
5. Если нет signal → generic reason ("мысль", "вопрос", "воспоминание")

### Что удалить

- `message_slots.ts` — slot-specific hints ("morning greeting", "evening check-in")
- Slot-based data_key ("slot:morning:2026-04-04")
- Night slot "goodnight" pattern

### Что оставить

- Priority queue (P1-P5) — reason-driven, не time-driven
- Anti-repetition (30 msg / 3 days context)
- proactive_resolver rate limits
- Secondary character constraints

---

## Метрики успеха

| Метрика | Сейчас | Цель |
|---|---|---|
| Avg msg/day | 3.2 | 1.2 |
| Days with 0 msg (per month) | 0 | 5-6 |
| Time variance (std dev) | ~0.5h | >3h |
| "Доброе утро/ночи" ratio | ~60% | <5% |
| Response rate | ~40% | >55% |
