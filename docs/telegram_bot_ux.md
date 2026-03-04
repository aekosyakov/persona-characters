# Telegram Bot — UX Specification

## Имя бота

**@PersonaAI_bot** (или `@PersonaChatBot` — зависит от доступности)

**Описание в BotFather:**
> Chat with AI characters who remember you, grow with you, and text you first. Link your Persona account to continue your story.

**Аватарка бота:** логотип Persona (не конкретный персонаж — бот мультиперсонажный).

---

## Первый контакт

Пользователь находит бота в поиске Telegram или переходит по ссылке `t.me/PersonaAI_bot`.

### Экран /start

```
👋 Hey! I'm the Persona bot.

I connect you to your Persona characters right here in Telegram —
same conversations, same memories, same levels.

To get started, link your Persona account:

1. Open the Persona app → Settings → Integrations → Telegram
2. Copy the code you see there
3. Send it to me: /link YOUR_CODE

Example: /link A7F2K9
```

**Кнопки под сообщением (ReplyKeyboardMarkup):**
```
[ 🔗 Link Account ]   [ ❓ How it works ]
```

> Если нажать "How it works":
> ```
> 💡 How Persona works in Telegram:
>
> • You chat with AI characters who have unique personalities
> • They remember your conversations and grow closer over time
> • Your level, XP, and memories sync between the app and Telegram
> • Characters can even message you first!
>
> Each character is different — a musician, a firefighter,
> a photographer, a game developer...
>
> Link your account to meet them: /link YOUR_CODE
> Or download the app: persona.app/download
> ```

---

## Привязка аккаунта

### В приложении (Flutter)

**Settings → Integrations → Telegram**

```
┌──────────────────────────────────┐
│  🔗  Telegram                    │
│                                  │
│  Chat with your characters       │
│  directly in Telegram.           │
│                                  │
│  ┌────────────────────────────┐  │
│  │                            │  │
│  │    Your code:  A7F2K9      │  │
│  │                            │  │
│  │    [Copy Code]             │  │
│  │                            │  │
│  └────────────────────────────┘  │
│                                  │
│  1. Open Telegram                │
│  2. Find @PersonaAI_bot         │
│  3. Send: /link A7F2K9          │
│                                  │
│  [Open Telegram]                 │
│                                  │
│  Code expires in 9:42            │
│                                  │
└──────────────────────────────────┘
```

- Кнопка "Open Telegram" → deep link `tg://resolve?domain=PersonaAI_bot`
- Таймер обратного отсчёта (10 минут)
- Polling каждые 3 сек — как только `messenger_links` появится, экран обновится на "Connected"

### В Telegram

```
User:  /link A7F2K9

Bot:   ✅ Account linked!

       Welcome back, Alex! Your characters are ready.

       You have 6 active characters:
       • Lena (Lv 12) — indie game dev from Berlin
       • Marcus (Lv 8) — jazz musician from New Orleans
       • Aria (Lv 5) — violinist from Vienna
       • Leo (Lv 3) — firefighter from Lisbon
       • Luna (Lv 2) — planetarium guide from Kyoto
       • Sofia (Lv 1) — illustrator from Barcelona

       Who would you like to chat with?

       [Lena ⚡ Lv12]  [Marcus 🎷 Lv8]
       [Aria 🎻 Lv5]   [Leo 🔥 Lv3]
       [Luna 🔭 Lv2]   [Sofia 🎨 Lv1]
```

Кнопки — InlineKeyboardMarkup (callback_query). Нажатие → устанавливает `active_character_id`.

### Ошибки привязки

```
User:  /link WRONG1

Bot:   ❌ Invalid or expired code.

       Open the Persona app → Settings → Integrations → Telegram
       to get a fresh code.
```

```
User:  /link A7F2K9   (уже привязан)

Bot:   You're already linked! Your account is connected.
       Use /characters to switch characters or just start chatting.
```

---

## Основной чат

### Выбор персонажа

После выбора персонажа (кнопка или команда):

```
Bot:   Now chatting with Lena ⚡
       Level 12 • 847 XP • Berlin

       "hey, haven't heard from you in a while.
        been working on anything cool?"

       ───────────────────────────
       To switch: /characters
       Your stats: /status
```

Первое сообщение от персонажа — AI-generated, учитывает время с последнего общения и memories.

### Обычный чат

```
User:  working on a new side project, a pixel art game

       ⏳ Lena is typing...

Bot:   omg wait. pixel art?? tell me everything.
       what engine are you using?
```

**Ключевые детали:**
- **Typing indicator** — `sendChatAction("typing")` отправляется сразу при получении сообщения и каждые 4 секунды пока Claude генерирует ответ
- **Без стриминга** — ответ приходит целиком (1-15 сек, обычно 3-7 сек)
- **Формат** — plain text, как обычное сообщение. Без markdown (Telegram рендерит его плохо для casual чата)
- **Длина** — те же правила что в приложении (1-3 предложения, стиль переписки)

### Level Up

```
User:  yeah I chose Godot, the docs are great

Bot:   nice, godot's community is insane right now.
       you'll have way more freedom than with unity imo

       ──────────────────────
       ⭐ Level 13!
       New gallery photo unlocked in the app.
```

Level-up — отдельное сообщение после основного ответа. Gallery photos остаются эксклюзивом приложения (мотивация зайти).

### Daily Limit

```
User:  (30th message today on free tier)

Bot:   you've used all your messages for today (30/30).

       come back tomorrow or upgrade to Plus
       for 100 messages/day!

       More info in the app → Settings → Subscription
```

---

## Спонтанные сообщения

Персонаж пишет первым — приходит как обычное сообщение в Telegram:

```
Bot:   hey, I just heard this track and thought of you.
       have you listened to the new Tame Impala?
```

- Выглядит как обычное сообщение от бота (от текущего active_character)
- Не чаще раза в 6 часов (как в приложении)
- Если пользователь не отвечает — всё ок, не повторяется

---

## Команды бота

### Список команд (BotFather menu)

```
/characters  — Choose or switch character
/status      — Current character stats
/mode        — Switch friend/flirt mode
/link        — Link your Persona account
/unlink      — Disconnect Telegram
/help        — How to use this bot
```

### /characters

```
Bot:   🎭 Your characters:

       [Lena ⚡ Lv12]  [Marcus 🎷 Lv8]
       [Aria 🎻 Lv5]   [Leo 🔥 Lv3]
       [Luna 🔭 Lv2]   [Sofia 🎨 Lv1]

       Currently chatting with: Lena

       Tap a button to switch.
```

### /status

```
Bot:   📊 Lena — Level 12
       ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
       XP:       847 / 1000
       Mode:     friend
       Streak:   5 days 🔥
       Memories: 12 / 15
       Messages today: 7 / 30

       ▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░ 85%
```

### /mode

```
Bot:   Current mode with Lena: friend

       [💬 Friend]  [💕 Flirt]

       Your level and memories stay the same
       when you switch modes.
```

Нажатие кнопки → обновляет `relationship_levels.mode` и `conversations.mode`:

```
Bot:   Switched to flirt mode with Lena 💕
```

### /unlink

```
Bot:   Are you sure you want to disconnect your Persona account?

       Your conversations and progress are saved in the app —
       nothing will be lost.

       [Yes, disconnect]  [Cancel]
```

→ "Yes":
```
Bot:   Account disconnected. Your data is safe in the Persona app.
       To reconnect anytime: /link YOUR_CODE
```

### /help

```
Bot:   🤖 Persona Bot — Help

       Just type a message to chat with your current character.
       Everything syncs with the Persona app.

       Commands:
       /characters — switch character
       /status — see level, XP, streak
       /mode — toggle friend/flirt
       /link — connect your account
       /unlink — disconnect

       Tips:
       • Your daily message limit is shared with the app
       • Characters remember everything across platforms
       • Level up to unlock gallery photos (check the app!)

       Questions? support@persona.app
```

---

## Edge Cases

### Непривязанный пользователь пишет сообщение

```
User:  hey what's up

Bot:   👋 Hi! To chat with a character, first link
       your Persona account.

       Send /start for instructions.
```

### Нет выбранного персонажа

```
User:  hey!

Bot:   You haven't picked a character yet!
       Who would you like to chat with?

       [Lena ⚡ Lv12]  [Marcus 🎷 Lv8]
       ...
```

### Стикеры, фото, голосовые (неподдерживаемые типы)

```
User:  [sends a sticker]

Bot:   I can only read text messages for now.
       Photos and voice messages are coming soon!
```

### Бот заблокирован пользователем

При попытке отправить спонтанное сообщение Telegram вернёт 403. Помечаем `messenger_links.active = false`, не пробуем снова пока пользователь не разблокирует и не напишет.

### Медленный ответ (>10 сек)

Typing indicator обновляется каждые 4 секунды (Telegram сбрасывает typing через 5 сек). Если Claude не ответил за 25 сек — timeout:

```
Bot:   Hmm, I got a bit lost in thought.
       Try sending that again?
```

### Rate limiting

Больше 10 сообщений за минуту от одного пользователя:

```
Bot:   Slow down a bit! 😅
       Wait a few seconds before sending another message.
```

---

## Визуальное сравнение: App vs Telegram

```
┌─ APP ─────────────────────┐  ┌─ TELEGRAM ────────────────────┐
│                            │  │                                │
│  ┌─ Lena ────────────┐    │  │  PersonaAI_bot                 │
│  │ 🟢 Online          │    │  │                                │
│  │ Level 12 ⚡        │    │  │  Now chatting with Lena ⚡      │
│  └────────────────────┘    │  │  Level 12 • Berlin             │
│                            │  │                                │
│  ┌──────────────────────┐  │  │                                │
│  │ hey, haven't heard   │  │  │  hey, haven't heard from you   │
│  │ from you in a while  │  │  │  in a while. been working on   │
│  │ been working on      │  │  │  anything cool?                │
│  │ anything cool?       │  │  │                                │
│  └──────────────────────┘  │  │                                │
│                            │  │  User:                         │
│  [Suggest 1] [Suggest 2]  │  │  yeah a pixel art game          │
│  [Suggest 3] [Suggest 4]  │  │                                │
│                            │  │  omg wait. pixel art?? tell    │
│  ┌───────────────────┐    │  │  me everything. what engine     │
│  │ yeah a pixel art   │    │  │  are you using?                │
│  │ game              │    │  │                                │
│  └───────────────────┘    │  │  ⭐ Level 13!                   │
│                            │  │  New gallery photo unlocked    │
│  ┌──────────────────────┐  │  │  in the app.                   │
│  │ omg wait. pixel art??│  │  │                                │
│  │ tell me everything.  │  │  │  ┌──────────────────────────┐  │
│  │ what engine are you  │  │  │  │ Type a message...        │  │
│  │ using?               │  │  │  └──────────────────────────┘  │
│  └──────────────────────┘  │  │                                │
│                            │  │                                │
│  ⭐ Level 13!              │  │                                │
│  [🖼 View Photo]           │  │                                │
│                            │  │                                │
│  ┌───────────────────┐    │  │                                │
│  │ Type a message...  │    │  │                                │
│  └───────────────────┘    │  │                                │
│                            │  │                                │
└────────────────────────────┘  └────────────────────────────────┘

Что есть только в App:            Что есть только в Telegram:
• Reply suggestions               • Команды (/characters, /status)
• Gallery photos (просмотр)        • Inline keyboard для персонажей
• Subscription management
• Photo sharing
• Quest UI
```

---

## Что НЕ переносим в Telegram (v1)

| Фича | Причина |
|------|---------|
| Reply suggestions | Можно добавить как inline keyboard в v2, но для v1 — overkill |
| Gallery photos | Эксклюзив приложения, мотивация устанавливать |
| Photo sending (user → character) | Telegram поддерживает, но нужен upload в Supabase Storage — v2 |
| Quest UI | Quests работают в фоне (XP начисляется), но UI квестов — только в приложении |
| Music track links | `{{track:}}` теги резолвятся в plain text ("Song by Artist") вместо ссылок |
| Mode switch animation | Telegram: просто текст "Switched to flirt mode" |

---

## Технические заметки для реализации

### BotFather Setup

```
/newbot
Name: Persona AI
Username: PersonaAI_bot

/setdescription
Chat with AI characters who remember you and grow with you.

/setabouttext
Persona AI — your AI companions in Telegram.
Link your account to chat with unique characters.

/setcommands
characters - Choose or switch character
status - Current character stats
mode - Switch friend/flirt mode
link - Link your Persona account
unlink - Disconnect Telegram
help - How to use this bot

/setuserpic
→ Upload Persona logo
```

### Webhook Registration

```bash
curl -X POST "https://api.telegram.org/bot$TOKEN/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<project>.supabase.co/functions/v1/messenger-webhook/telegram",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>",
    "allowed_updates": ["message", "callback_query"],
    "drop_pending_updates": true
  }'
```

### Callback Query Flow (выбор персонажа)

```
User taps [Lena ⚡ Lv12]
  → callback_query.data = "switch:lena"
  → answerCallbackQuery(query.id)
  → UPDATE messenger_links SET active_character_id = 'lena'
  → editMessageText → "Now chatting with Lena ⚡"
  → AI-generated greeting (учитывает last interaction time)
```

### Message Processing Pipeline

```
1. Telegram webhook POST → messenger-webhook/telegram
2. Verify X-Telegram-Bot-Api-Secret-Token header
3. Parse update.message.text (ignore non-text)
4. Check rate limit (in-memory map, 10 msg/min per user)
5. Lookup messenger_links by (platform='telegram', platform_user_id)
6. If not linked → reply with link instructions
7. If no active_character_id → reply with character picker
8. sendChatAction('typing')
9. processChat({ streaming: false, platform: 'telegram' })
10. Start typing refresh interval (every 4 sec)
11. Await Claude response
12. Clear typing interval
13. Strip <<SUGGESTIONS>> block
14. Resolve {{track:}} → plain text (no links)
15. sendMessage(chat_id, response)
16. If level_up → sendMessage(chat_id, level_up_notice)
```
