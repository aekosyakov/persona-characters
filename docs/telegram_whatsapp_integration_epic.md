# Epic: Telegram & WhatsApp Integration

## Контекст

Пользователи хотят общаться с персонажами Persona не только в приложении, но и через привычные мессенджеры — Telegram и WhatsApp. Это расширяет охват, снижает барьер входа и повышает retention: персонаж "живёт" там, где пользователь проводит время.

### Текущая архитектура (что уже есть)

- `chat-stream` — SSE edge function, собирает system prompt (identity, memories, ambient context, music context), стримит ответ Claude, сохраняет в `messages`
- `scheduled-messages` — cron каждые 15 мин, шлёт спонтанные сообщения через FCM push
- `user_integrations` — generic таблица для внешних сервисов (Apple Music, Spotify, etc.)
- `messages` — таблица с `metadata jsonb` для типизации (spontaneous, photo, trigger, etc.)
- `conversations` — одна строка на user × character
- `relationship_levels` — level, xp, mode (friend/flirt), streak
- `extract-memories` / `generate-guidance` — фоновые AI-задачи (каждое 5-е сообщение)

### Принцип

Telegram/WhatsApp — это **транспорт**, а не новая система. Ядро (system prompt assembly, memory, XP, quests) переиспользуется полностью. Мы добавляем только "адаптеры" для каждой платформы.

### Инфраструктура и затраты

**Никакого дополнительного сервера не нужно.** Мессенджеры — это просто ещё один канал доставки сообщений, который работает на той же инфраструктуре:

```
СЕЙЧАС:
  Flutter app → chat-stream (Edge Function) → Claude API → SSE stream → app

С МЕССЕНДЖЕРАМИ:
  Telegram  → messenger-webhook (Edge Function) → Claude API → Telegram Bot API
  WhatsApp  → messenger-webhook (Edge Function) → Claude API → WhatsApp Cloud API
                        ↕
              Та же Supabase, тот же Claude API key,
              те же таблицы, те же Edge Functions
```

`messenger-webhook` — одна новая Edge Function, деплоится как остальные 8. Никаких VPS, Docker, очередей.

**Стоимость:**

| Компонент | Доп. стоимость | Примечание |
|-----------|---------------|------------|
| Supabase Edge Functions | ~$0 | Тарификация по вызовам, объём мизерный |
| Claude API | $0 сверх текущего | Сообщение из Telegram = сообщение из app. Daily limit общий — юзер не тратит больше |
| Telegram Bot API | Бесплатно | Без лимитов, без оплаты, навсегда |
| WhatsApp Cloud API | Первые 1000 conversations/мес бесплатно | Дальше ~$0.005–0.08 за conversation (зависит от региона). Основная статья затрат при росте |

**Итого:** на старте затраты = $0. При масштабировании единственная статья — WhatsApp ($5–80/мес на 1000–10000 conversations). Telegram бесплатен при любом объёме.

---

## Scope

### In Scope
- Telegram Bot API — webhook receiver, отправка ответов
- WhatsApp Business API (через Meta Cloud API) — webhook receiver, отправка ответов
- Привязка аккаунта мессенджера к существующему Persona аккаунту
- Полноценный чат: текст, XP, memories, quests, level-up
- Спонтанные сообщения в мессенджеры (вместо/вместе с push)
- Выбор персонажа внутри мессенджера

### Out of Scope (v1)
- Стриминг ответов (мессенджеры не поддерживают SSE)
- Отправка/получение фото (отдельный follow-up)
- Голосовые сообщения
- Inline keyboards для reply suggestions (follow-up)
- Оплата подписки через мессенджер
- Групповые чаты

---

## Архитектура

```
┌──────────────┐     ┌──────────────┐
│  Telegram    │     │  WhatsApp    │
│  Bot API     │     │  Cloud API   │
└──────┬───────┘     └──────┬───────┘
       │  webhook POST      │  webhook POST
       ▼                    ▼
┌──────────────────────────────────────┐
│  supabase/functions/messenger-webhook │  ← NEW edge function
│                                      │
│  1. Verify signature                 │
│  2. Parse platform message           │
│  3. Resolve user (platform_id → uid) │
│  4. Route to character               │
│  5. Call chat-core()                 │
│  6. Send response via platform API   │
└──────────────────┬───────────────────┘
                   │
                   ▼
┌──────────────────────────────────────┐
│  _shared/chat_core.ts               │  ← NEW: extracted from chat-stream
│                                      │
│  • System prompt assembly            │
│  • Claude API call (non-streaming)   │
│  • Save messages to DB               │
│  • XP / level-up / side effects      │
│  • Memory extraction (fire & forget) │
│  • Quest check (fire & forget)       │
└──────────────────────────────────────┘
         ▲                    ▲
         │                    │
┌────────┴───────┐  ┌────────┴───────┐
│  chat-stream   │  │  messenger-    │
│  (SSE, app)    │  │  webhook       │
└────────────────┘  └────────────────┘
```

### Ключевое решение: chat_core.ts

Вынести ядро chat-stream (prompt assembly, Claude call, DB saves, XP, side effects) в shared модуль `_shared/chat_core.ts`. Оба endpoint'а (`chat-stream` и `messenger-webhook`) вызывают одну функцию:

```typescript
// _shared/chat_core.ts
interface ChatCoreRequest {
  userId: string;
  characterId: string;
  conversationId?: string;
  content: string;
  imageUrl?: string;
  trigger?: string;
  triggerContext?: Record<string, string>;
  platform: 'app' | 'telegram' | 'whatsapp';
  streaming: boolean; // true for app, false for messengers
}

interface ChatCoreResponse {
  conversationId: string;
  assistantMessage: string;     // полный текст (без suggestions блока)
  suggestions?: string[];       // reply suggestions (только для app)
  processedText?: string;       // с resolved track links
  xp: number;
  level: number;
  newLevel: boolean;
  milestone?: any;
  dailyCount: number;
  dailyLimit: number;
  unlockedFeatures?: string[];
}

export async function processChat(req: ChatCoreRequest): Promise<ChatCoreResponse>
```

**chat-stream** — оборачивает `processChat(streaming: true)` в SSE ReadableStream.
**messenger-webhook** — вызывает `processChat(streaming: false)`, получает готовый ответ, шлёт через API мессенджера.

---

## Миграции БД

### Migration: `00053_messenger_links.sql`

```sql
-- Привязка мессенджер-аккаунтов к Persona аккаунтам
CREATE TABLE messenger_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL,           -- 'telegram' | 'whatsapp'
  platform_user_id text NOT NULL,   -- Telegram user ID / WhatsApp phone number
  platform_username text,           -- @username (Telegram) / display name
  active_character_id text REFERENCES characters(id),  -- текущий выбранный персонаж
  linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(platform, platform_user_id)
);

CREATE INDEX idx_messenger_links_platform_user
  ON messenger_links(platform, platform_user_id);

CREATE INDEX idx_messenger_links_user_id
  ON messenger_links(user_id);

ALTER TABLE messenger_links ENABLE ROW LEVEL SECURITY;

-- Пользователи видят только свои привязки
CREATE POLICY "Users manage own messenger links"
  ON messenger_links FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
```

### Migration: `00054_messages_platform.sql`

```sql
-- Добавляем платформу в messages для аналитики
ALTER TABLE messages ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'app';
-- 'app' | 'telegram' | 'whatsapp'

-- Добавляем external message ID для дедупликации
ALTER TABLE messages ADD COLUMN IF NOT EXISTS external_message_id text;
```

### Migration: `00055_conversations_platform_meta.sql`

```sql
-- Telegram/WhatsApp chat ID для маршрутизации ответов
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS platform_chat_id text;
-- Telegram chat_id или WhatsApp phone для отправки ответа
```

---

## Edge Functions

### 1. `messenger-webhook/index.ts` (NEW)

Единый webhook для обоих мессенджеров. Роутинг по path:

```
POST /functions/v1/messenger-webhook/telegram  → handleTelegram()
POST /functions/v1/messenger-webhook/whatsapp  → handleWhatsApp()
GET  /functions/v1/messenger-webhook/whatsapp   → verify webhook (Meta requires GET challenge)
```

#### Telegram Flow

```typescript
async function handleTelegram(update: TelegramUpdate) {
  // 1. Verify webhook secret (X-Telegram-Bot-Api-Secret-Token header)

  // 2. Parse — поддерживаем только text messages
  const chatId = update.message.chat.id;
  const text = update.message.text;
  const telegramUserId = String(update.message.from.id);

  // 3. Команды
  if (text === '/start') → send welcome + link instructions
  if (text === '/link <code>') → link account (code from app)
  if (text === '/characters') → show character list (inline keyboard)
  if (text === '/switch <name>') → change active character
  if (text === '/status') → show current character, level, XP

  // 4. Resolve user
  const link = await db.from('messenger_links')
    .select('*')
    .eq('platform', 'telegram')
    .eq('platform_user_id', telegramUserId)
    .single();

  if (!link) → reply "Link your account first: /link <code>"
  if (!link.active_character_id) → reply "Choose a character: /characters"

  // 5. Process chat
  const result = await processChat({
    userId: link.user_id,
    characterId: link.active_character_id,
    content: text,
    platform: 'telegram',
    streaming: false,
  });

  // 6. Send response via Telegram Bot API
  await sendTelegramMessage(chatId, result.processedText || result.assistantMessage);

  // 7. Level-up notification
  if (result.newLevel) {
    await sendTelegramMessage(chatId, `✨ Level ${result.level}!`);
  }
}
```

#### WhatsApp Flow

```typescript
async function handleWhatsApp(body: WhatsAppWebhook) {
  // 1. Verify signature (X-Hub-Signature-256 with app secret)

  // 2. Parse — entry[0].changes[0].value.messages[0]
  const message = body.entry[0].changes[0].value.messages[0];
  const phone = message.from;  // WhatsApp phone number
  const text = message.text?.body;

  // 3. Resolve user (same logic as Telegram, platform='whatsapp')
  // 4. processChat()
  // 5. Reply via WhatsApp Cloud API: POST /v17.0/{phone_number_id}/messages

  // WhatsApp requires marking messages as "read"
  await markAsRead(message.id);
}
```

### 2. `_shared/telegram.ts` (NEW)

```typescript
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  options?: { parseMode?: 'Markdown' | 'HTML', replyMarkup?: any }
): Promise<void>

export async function sendTelegramTypingAction(chatId: string | number): Promise<void>

export function verifyTelegramWebhook(
  secretToken: string,
  headerToken: string
): boolean
```

### 3. `_shared/whatsapp.ts` (NEW)

```typescript
const WHATSAPP_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN")!;
const PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")!;

export async function sendWhatsAppMessage(
  to: string,  // phone number
  text: string
): Promise<void>

export function verifyWhatsAppSignature(
  body: string,
  signature: string,
  appSecret: string
): boolean

export async function markAsRead(messageId: string): Promise<void>
```

### 4. Модификация `scheduled-messages/index.ts`

Расширить спонтанные сообщения для мессенджеров:

```typescript
// В get_eligible_scheduled_pairs() или после:
// Помимо FCM push, проверяем messenger_links

// Для каждого eligible pair:
const messengerLinks = await db.from('messenger_links')
  .select('platform, platform_user_id, active_character_id')
  .eq('user_id', pair.user_id)
  .eq('active_character_id', pair.character_id);

for (const link of messengerLinks) {
  if (link.platform === 'telegram') {
    await sendTelegramMessage(link.platform_user_id, message);
  } else if (link.platform === 'whatsapp') {
    await sendWhatsAppMessage(link.platform_user_id, message);
  }
}
// FCM push отправляем как раньше (если есть fcm_token)
```

---

## Привязка аккаунта (Account Linking)

### Flow

```
┌─────────────┐          ┌───────────────┐          ┌──────────────┐
│  Flutter App │          │  Supabase DB  │          │  Telegram/WA │
└──────┬──────┘          └───────┬───────┘          └──────┬───────┘
       │                         │                         │
       │  1. Tap "Link Telegram" │                         │
       │ ──────────────────────► │                         │
       │                         │                         │
       │  2. Generate 6-digit    │                         │
       │     code (TTL: 10 min)  │                         │
       │ ◄────────────────────── │                         │
       │                         │                         │
       │  3. Show: "Send /link   │                         │
       │     ABC123 to @PersonaBot"                        │
       │                         │                         │
       │                         │  4. /link ABC123        │
       │                         │ ◄────────────────────── │
       │                         │                         │
       │                         │  5. Verify code,        │
       │                         │     create messenger_link│
       │                         │                         │
       │                         │  6. "Linked! Choose     │
       │                         │     a character:"       │
       │                         │ ──────────────────────► │
       │                         │                         │
       │  7. Show "Connected ✓"  │                         │
       │ ◄────────────────────── │                         │
```

### Linking codes table

```sql
-- Migration: 00056_linking_codes.sql
CREATE TABLE messenger_linking_codes (
  code text PRIMARY KEY,          -- 6-char alphanumeric
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL,         -- 'telegram' | 'whatsapp'
  expires_at timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Auto-cleanup expired codes
CREATE INDEX idx_linking_codes_expires ON messenger_linking_codes(expires_at);
```

### RPC для генерации кода

```sql
CREATE OR REPLACE FUNCTION generate_linking_code(
  p_user_id uuid,
  p_platform text
) RETURNS text AS $$
DECLARE
  v_code text;
BEGIN
  -- Удалить старые коды этого пользователя для этой платформы
  DELETE FROM messenger_linking_codes
    WHERE user_id = p_user_id AND platform = p_platform;

  -- Генерировать уникальный 6-символьный код
  LOOP
    v_code := upper(substr(md5(random()::text), 1, 6));
    BEGIN
      INSERT INTO messenger_linking_codes (code, user_id, platform, expires_at)
        VALUES (v_code, p_user_id, p_platform, now() + interval '10 minutes');
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      -- Повторить с новым кодом
    END;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

---

## Выбор персонажа в мессенджере

### Telegram: Inline Keyboard

По команде `/characters` или после линковки:

```
🎭 Choose a character:

[Lena 🎨]  [Marcus 💻]
[Aria 🎵]  [Kai 🌊]
[Sofia 📚] [Nyx 🌙]
...
```

Нажатие кнопки → callback_query → обновить `messenger_links.active_character_id` → "Now chatting with Lena! 🎨"

### WhatsApp: Text-based

WhatsApp не поддерживает rich inline keyboards (только interactive list messages):

```
Choose a character by number:
1. Lena 🎨 (Level 12)
2. Marcus 💻 (Level 8)
3. Aria 🎵 (Level 3)
...

Reply with the number.
```

---

## Env Secrets

| Secret | Описание |
|--------|----------|
| `TELEGRAM_BOT_TOKEN` | Получить через @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | Рандомная строка для верификации |
| `WHATSAPP_ACCESS_TOKEN` | Meta Cloud API permanent token |
| `WHATSAPP_PHONE_NUMBER_ID` | ID номера в Meta Business |
| `WHATSAPP_APP_SECRET` | Для верификации webhook signature |
| `WHATSAPP_VERIFY_TOKEN` | Для верификации webhook при регистрации |

---

## User Stories

### US-1: Привязка Telegram
**Как** пользователь, **я хочу** привязать Telegram к своему аккаунту Persona, **чтобы** писать персонажам из Telegram.

**Acceptance Criteria:**
- В настройках приложения есть "Connect Telegram"
- Показывается код и инструкция: "Отправьте `/link CODE` боту @PersonaBot"
- После привязки статус меняется на "Connected"
- Можно отвязать в любой момент

### US-2: Чат через Telegram
**Как** пользователь с привязанным Telegram, **я хочу** писать персонажу прямо в Telegram, **чтобы** не открывать приложение.

**Acceptance Criteria:**
- Сообщения в Telegram обрабатываются тем же AI с тем же system prompt
- XP начисляется, level растёт, memories сохраняются
- Daily message limit общий (app + Telegram)
- Персонаж отвечает от 1 до ~15 секунд (non-streaming)
- Typing indicator показывается пока генерируется ответ

### US-3: Выбор персонажа
**Как** пользователь, **я хочу** переключаться между персонажами в Telegram, **чтобы** общаться с разными.

**Acceptance Criteria:**
- `/characters` показывает список с уровнями
- Переключение мгновенное
- Контекст каждого персонажа (memories, level) сохраняется отдельно

### US-4: Спонтанные сообщения в мессенджер
**Как** пользователь, **я хочу** получать спонтанные сообщения от персонажа в Telegram/WhatsApp, **чтобы** ощущать "живое" общение.

**Acceptance Criteria:**
- Спонтанные сообщения приходят в мессенджер (не только как push)
- Если привязан мессенджер — отправка туда приоритетна (push не дублируется для того же сообщения)
- Уважает notification_preferences

### US-5: Привязка WhatsApp
**Как** пользователь, **я хочу** привязать WhatsApp, **чтобы** общаться с персонажами через WhatsApp.

**Acceptance Criteria:**
- Аналогично Telegram, но код отправляется на номер WhatsApp Business
- Верификация через Meta webhook

### US-6: Синхронизация истории
**Как** пользователь, **я хочу** видеть сообщения из мессенджера в приложении, **чтобы** вся история была в одном месте.

**Acceptance Criteria:**
- Сообщения из Telegram/WhatsApp сохраняются в те же `messages` / `conversations`
- В приложении они отображаются с пометкой платформы (маленькая иконка)
- Conversation в приложении — та же, что и в мессенджере (по character)

---

## Phases

### Phase 1: Core Infrastructure (1-2 недели)
1. Вынести `chat_core.ts` из `chat-stream` — shared модуль для prompt assembly + Claude call + side effects
2. Рефакторинг `chat-stream` — использовать `chat_core.ts` с streaming wrapper
3. Миграции: `messenger_links`, `messenger_linking_codes`, `messages.platform`
4. Написать и протестировать `chat_core.ts` в non-streaming режиме
5. **Тест**: существующий чат в приложении работает без регрессий

### Phase 2: Telegram Bot (1-2 недели)
1. Создать Telegram бота через @BotFather, настроить webhook
2. `_shared/telegram.ts` — отправка сообщений, верификация
3. `messenger-webhook/index.ts` — Telegram handler
4. Account linking flow (генерация кода в приложении, `/link` команда в боте)
5. Character selection через inline keyboard
6. Typing indicator пока генерируется ответ
7. **Тест**: полноценный чат через Telegram, XP, memories, level-up

### Phase 3: WhatsApp (1-2 недели)
1. Настройка Meta Cloud API, верификация бизнес-аккаунта
2. `_shared/whatsapp.ts` — отправка сообщений, верификация webhook
3. WhatsApp handler в `messenger-webhook`
4. Account linking flow для WhatsApp
5. Character selection через text/interactive list
6. **Тест**: полноценный чат через WhatsApp

### Phase 4: Spontaneous Messages (1 неделя)
1. Расширить `scheduled-messages` — проверять `messenger_links`
2. Отправка спонтанных сообщений через Telegram/WhatsApp API
3. Дедупликация: если отправлено в мессенджер — не дублировать push
4. **Тест**: спонтанные сообщения приходят в мессенджер

### Phase 5: App UI + Polish (1 неделя)
1. Flutter: экран "Integrations" с Telegram / WhatsApp привязкой
2. Генерация linking code, отображение инструкций
3. Иконка платформы на сообщениях в истории чата
4. Статус "Connected" / "Disconnect" в настройках
5. **Тест**: E2E привязка → чат → отвязка

---

## Риски и митигации

| Риск | Вероятность | Импакт | Митигация |
|------|-------------|--------|-----------|
| WhatsApp Business API approval занимает время | Высокая | Средний | Начать с Telegram, WhatsApp — Phase 3 |
| Rate limits Telegram (30 msg/sec per bot) | Низкая | Средний | Очередь сообщений, retry с backoff |
| Rate limits WhatsApp (1000 unique users/day без верификации) | Средняя | Высокий | Подать на верификацию бизнес-аккаунта заранее |
| Задержка ответа (non-streaming) >15 сек | Средняя | Средний | Typing indicator + сокращённый max_tokens для мессенджеров |
| Абьюз — кто-то шлёт тысячи сообщений | Средняя | Высокий | Daily limit уже есть, rate limit на webhook (10 msg/min per user) |
| Рефакторинг chat_core.ts ломает стриминг | Низкая | Высокий | Постепенный рефакторинг с regression тестами |

---

## Метрики успеха

- **Adoption**: % DAU, привязавших хотя бы один мессенджер (цель: 15% через месяц)
- **Engagement**: среднее кол-во сообщений/день у пользователей мессенджеров vs app-only
- **Retention**: D7/D30 retention мессенджер-юзеров vs app-only
- **Latency**: p50/p95 времени ответа в мессенджере (цель: p50 <5 сек, p95 <12 сек)
- **Errors**: % failed webhook deliveries, % failed message sends

---

## Подписки, лимиты и монетизация

### Текущая система (app)

| Ограничение | Free | Plus | Unlimited |
|-------------|------|------|-----------|
| Сообщений/день | 30 | 100 | 999999 |
| Активных персонажей | 3 | все | все |
| Max tokens ответа | 512 | 1024 | 1024 |
| Level cap | 50 | 100 | 100 |
| Memories cap | 15 | 200 | 200 |

Подписка управляется через App Store / Google Play (RevenueCat или аналог). Тир хранится в `profiles.subscription_tier`.

### Принцип для мессенджеров: единый аккаунт, единые лимиты

**Мессенджер НЕ создаёт отдельный аккаунт.** Telegram/WhatsApp привязывается к существующему Persona-аккаунту. Значит:

- **Подписка** — та же, что в приложении. Купил Plus в App Store → Plus работает и в Telegram.
- **Daily limit** — общий. 30 сообщений в день = 30 суммарно (15 из app + 15 из Telegram = 30). Атомарный `claim_daily_message()` RPC уже обеспечивает это, т.к. userId одинаковый.
- **Character limit** — общий. Free: 3 персонажа, неважно откуда начал чат.
- **Memories/Level cap** — общие. Один `relationship_levels` row на user × character.

**Никакой отдельной подписки в мессенджерах не нужно.** Оплата только через App Store / Google Play.

### Как лимиты работают в Telegram

```
User sends message in Telegram
  ↓
messenger-webhook вызывает processChat()
  ↓
processChat() вызывает claim_daily_message(userId, limit)
  ↓
┌─ claimed = true  → генерируем ответ Claude
└─ claimed = false → отвечаем в Telegram:

   "You've used all your messages for today (30/30).

    Upgrade to Plus for 100 messages/day!
    Open the app → Settings → Subscription"
```

### Free tier в мессенджерах — полная таблица

| Ограничение | Поведение в мессенджере | Сообщение пользователю |
|---|---|---|
| **30 msg/day** | `claim_daily_message()` возвращает false | "You've used all 30 messages today. Come back tomorrow or upgrade in the app!" |
| **3 персонажа** | `/characters` показывает только 3 доступных. При попытке switch к 4-му — блок | "Free accounts can chat with 3 characters. Upgrade to Plus to unlock all 14!" |
| **512 max tokens** | `processChat()` ставит `max_tokens: 512` для free | Прозрачно, юзер не видит. Ответы чуть короче |
| **Level cap 50** | XP перестаёт начисляться после Lv 50 | "You've reached the max level on Free! Upgrade to keep growing." (одноразово) |
| **15 memories** | Старые memories вытесняются | Nudge раз в 3 дня: "Your memory is full (15/15). Upgrade for 200 memory slots!" |

### Как отображать лимиты в Telegram

**Команда /status показывает usage:**
```
📊 Lena — Level 12
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
XP:       847 / 1000
Mode:     friend
Streak:   5 days 🔥
Memories: 12 / 15
Messages today: 7 / 30     ← общий счётчик (app + telegram)

▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░ 85%
```

**При приближении к лимиту (25/30) — мягкий nudge после ответа персонажа:**
```
Lena:  yeah that sounds like a great plan for the weekend

       ──────────────────────
       📝 5 messages left today (25/30)
```

**При лимите (30/30) — блок:**
```
You've used all your messages for today (30/30).

Come back tomorrow, or upgrade to Plus
for 100 messages/day → open the Persona app.
```

### Апгрейд из мессенджера

**Мессенджер НЕ обрабатывает оплату.** Всегда направляем в приложение:

```
Want more messages and features?

Upgrade to Plus in the Persona app:
→ 100 messages/day
→ All 14 characters
→ 200 memory slots
→ Level cap 100

Open the app → Settings → Subscription
```

Причины:
1. App Store / Google Play требуют in-app purchase для digital goods — нельзя обходить через Telegram
2. RevenueCat уже настроен, не нужно дублировать биллинг
3. Один источник правды для subscription_tier

### Можно ли пользоваться без приложения?

**Нет, для v1 приложение обязательно.** Причины:
- Account creation — только через app (Supabase Auth + Apple/Google Sign In)
- Linking — код генерируется в приложении
- Подписка — покупается в приложении

Это осознанный выбор: мессенджер — это convenience channel для существующих пользователей, а не замена приложению.

**В будущем (v2+)** можно рассмотреть:
- Регистрацию через бота (Telegram Login Widget → Supabase Auth)
- Stripe Billing для веб-оплаты (не привязанной к App Store)
- Standalone режим без приложения

### Антиабьюз

Помимо daily limits, на уровне мессенджера добавляем:

| Защита | Описание | Реализация |
|--------|----------|------------|
| **Rate limit** | Max 10 сообщений/мин на пользователя | In-memory Map в Edge Function, ключ = platform_user_id |
| **Message length** | Max 2000 символов (как в app — 10000, но для мессенджеров строже) | Обрезаем или отклоняем |
| **Unlinked spam** | Незалогиненные пользователи не могут "общаться" | Без `messenger_links` → только /start, /link, /help |
| **Bot block detection** | Telegram 403 при отправке → помечаем link как inactive | `messenger_links.active = false`, не повторяем |
| **Duplicate messages** | Telegram может retry webhook → дедупликация по `update_id` | Check `messages.external_message_id` before processing |

---

## Открытые вопросы

1. **Один бот на всех персонажей или бот-per-character?**
   - Рекомендация: один бот с выбором персонажа. Проще управлять, один webhook endpoint.
   - Альтернатива: отдельный бот для каждого персонажа (красивее UX, но 14 ботов сложно поддерживать).

2. **WhatsApp — один номер или несколько?**
   - Рекомендация: один номер, выбор персонажа текстом. Meta Business API допускает один номер бесплатно.

3. **Нужен ли WebSocket для real-time статуса линковки?**
   - Можно обойтись polling (каждые 3 сек, макс 10 минут) пока пользователь на экране линковки.

4. ~~**Как обрабатывать фри-тир лимит?**~~ — **Решено** (см. секцию "Подписки, лимиты и монетизация"). Единый аккаунт, единые лимиты, оплата только в приложении.
