# Telegram & WhatsApp — In-App UI Specification

## Где живёт

**Profile tab → новая секция "Messaging" между "Preferences" и "About"**

Текущий порядок секций в ProfileScreen:
1. Account (Display Name, My Intent)
2. Subscription
3. Preferences (Notifications, Music Detection, Spotify)
4. **Messaging** ← NEW
5. About (Privacy, Terms, Version)
6. Logout

---

## 1. Секция "Messaging" в профиле

```
┌─────────────────────────────────────────────┐
│                                             │
│  MESSAGING                                  │  ← labelSmall, textHint, uppercase
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  [TG icon]  Telegram                    ││  ← ProfileRow
│  │             Not connected        [›]    ││     value: textTertiary
│  │  ─────────────────────────────────────  ││
│  │  [WA icon]  WhatsApp                    ││  ← ProfileRow
│  │             Not connected        [›]    ││
│  │                                         ││
│  └─────────────────────────────────────────┘│  ← card bg, borderRadius 12
│                                             │
│  Chat with your characters directly         │  ← bodySmall, textMuted
│  in your favorite messengers.               │
│                                             │
└─────────────────────────────────────────────┘
```

### Connected state

```
┌─────────────────────────────────────────────┐
│                                             │
│  MESSAGING                                  │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  [TG icon]  Telegram                    ││
│  │             @alexk_dev    [Connected ●] ││  ← success green pill
│  │  ─────────────────────────────────────  ││
│  │  [WA icon]  WhatsApp                    ││
│  │             Not connected        [›]    ││
│  │                                         ││
│  └─────────────────────────────────────────┘│
│                                             │
└─────────────────────────────────────────────┘
```

### Стили

```dart
// Telegram icon — кастомный SVG или Icons.telegram
// Color: 0xFF26A5E4 (Telegram blue)

// WhatsApp icon — кастомный SVG или Icons.phone
// Color: 0xFF25D366 (WhatsApp green)

// "Connected" pill
Container(
  padding: EdgeInsets.symmetric(horizontal: 8, vertical: 3),
  decoration: BoxDecoration(
    color: AppColors.success.withValues(alpha: 0.15),
    borderRadius: BorderRadius.circular(8),
  ),
  child: Row(children: [
    Container(width: 6, height: 6, circle, color: AppColors.success),
    SizedBox(width: 4),
    Text("Connected", style: labelSmall.copyWith(
      color: AppColors.success, fontWeight: FontWeight.w600)),
  ]),
)

// "Not connected" text
Text("Not connected", style: bodySmall.copyWith(color: AppColors.textTertiary))
```

---

## 2. Экран привязки Telegram

Нажатие на ProfileRow "Telegram" → `Navigator.push` на полноэкранный `TelegramLinkScreen`.

### State 1: Не привязан — генерация кода

```
┌─────────────────────────────────────────────┐
│  [←]         Connect Telegram               │  ← AppBar, centerTitle
│─────────────────────────────────────────────│
│                                             │
│                                             │
│               ┌───────────┐                 │
│               │           │                 │
│               │    [TG]   │                 │  ← 80x80, circle
│               │           │                 │     0xFF26A5E4 @ 0.12 bg
│               └───────────┘                 │     Telegram icon 40px
│                                             │
│         Chat with your characters           │  ← Playfair, 20, w700
│           right in Telegram                 │
│                                             │
│    Your conversations, memories, and        │  ← bodyMedium, textSecondary
│    levels sync automatically between        │     center aligned
│    the app and Telegram.                    │
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │          Your linking code:             ││  ← bodyMedium, textSecondary
│  │                                         ││
│  │          ┌─────────────────┐            ││
│  │          │                 │            ││
│  │          │    A 7 F 2 K 9  │            ││  ← 36px, w700, letterSpacing 8
│  │          │                 │            ││     mono font, textPrimary
│  │          └─────────────────┘            ││     card: surfaceLight bg, r12
│  │                                         ││
│  │          [📋 Copy Code]                 ││  ← TextButton, primary color
│  │                                         ││
│  │          Expires in 9:42                ││  ← labelSmall, textMuted
│  │                                         ││     countdown timer
│  └─────────────────────────────────────────┘│  ← card bg, r16, p20
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  How to connect:                        ││  ← bodyMedium, w600, textPrimary
│  │                                         ││
│  │  1. Open Telegram                       ││  ← bodyMedium, textSecondary
│  │  2. Find @PersonaAI_bot                 ││     primary color for bot name
│  │  3. Send:  /link A7F2K9                 ││     mono font for command
│  │                                         ││
│  └─────────────────────────────────────────┘│  ← card bg, r16, p20
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Open Telegram                     ││  ← ElevatedButton, primary
│  └─────────────────────────────────────────┘│     full width, h56, r16
│                                             │
│                                             │
└─────────────────────────────────────────────┘
```

**Поведение:**
- При входе на экран — вызов RPC `generate_linking_code('telegram')` → получаем 6-значный код
- Код отображается с `letterSpacing: 8` для читаемости
- Таймер 10:00 → 0:00, при истечении — автогенерация нового кода
- "Copy Code" → копирует `A7F2K9` в clipboard, кнопка временно меняется на "Copied!" (success green, 2 сек)
- "Open Telegram" → `launchUrl('tg://resolve?domain=PersonaAI_bot')` с fallback на `https://t.me/PersonaAI_bot`
- **Polling** — каждые 3 сек проверяем `messenger_links` таблицу на наличие записи для текущего юзера + telegram. Как только появилась → переход в State 2

### State 2: Привязка завершена (success)

Плавная анимация перехода (FadeIn + ScaleIn, 400ms):

```
┌─────────────────────────────────────────────┐
│  [←]         Connect Telegram               │
│─────────────────────────────────────────────│
│                                             │
│                                             │
│                                             │
│               ┌───────────┐                 │
│               │           │                 │
│               │    [✓]    │                 │  ← 80x80, circle
│               │           │                 │     success @ 0.15 bg
│               └───────────┘                 │     check icon 40px, success
│                                             │
│              Connected!                     │  ← Playfair, 24, w700, success
│                                             │
│        Your Telegram is linked.             │  ← bodyMedium, textSecondary
│     Start chatting with your characters     │
│          in @PersonaAI_bot.                 │
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  [TG]  @alexk_dev                       ││  ← Telegram username
│  │        Linked just now                  ││     textTertiary
│  │                                         ││
│  └─────────────────────────────────────────┘│  ← card bg, r16
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Open Telegram                     ││  ← ElevatedButton, primary
│  └─────────────────────────────────────────┘│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Disconnect                        ││  ← OutlinedButton, error@0.3
│  └─────────────────────────────────────────┘│     border, red text
│                                             │
│                                             │
└─────────────────────────────────────────────┘
```

### State 3: Уже подключен (при повторном заходе)

```
┌─────────────────────────────────────────────┐
│  [←]            Telegram                    │
│─────────────────────────────────────────────│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  [TG]  @alexk_dev          [Connected●] ││
│  │        Linked 3 days ago                ││
│  │                                         ││
│  └─────────────────────────────────────────┘│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  ACTIVE CHARACTER                       ││  ← section label
│  │                                         ││
│  │  [Avatar]  Lena ⚡                      ││
│  │            Level 12 • Berlin            ││
│  │            Last chat: 2h ago      [›]   ││
│  │                                         ││
│  └─────────────────────────────────────────┘│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │                                         ││
│  │  HOW IT WORKS                           ││
│  │                                         ││
│  │  • Messages sync between                ││
│  │    app and Telegram                     ││
│  │  • XP, levels, and memories             ││
│  │    are shared                           ││
│  │  • Use /characters in Telegram          ││
│  │    to switch characters                 ││
│  │  • Daily message limit is               ││
│  │    shared across platforms              ││
│  │                                         ││
│  └─────────────────────────────────────────┘│
│                                             │
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Open Telegram                     ││  ← ElevatedButton, primary
│  └─────────────────────────────────────────┘│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │    🔴 Disconnect Telegram               ││  ← OutlinedButton, r12
│  └─────────────────────────────────────────┘│     error@0.3 border, red text
│                                             │
└─────────────────────────────────────────────┘
```

---

## 3. Disconnect flow

Нажатие "Disconnect" → Modal Bottom Sheet:

```
┌─────────────────────────────────────────────┐
│              ────────                        │  ← drag handle
│                                             │
│         Disconnect Telegram?                │  ← Playfair, 18, w700
│                                             │
│    You won't be able to chat with           │  ← bodyMedium, textSecondary
│    characters in Telegram anymore.          │     center
│    Your conversation history and            │
│    progress will be kept.                   │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Disconnect                        ││  ← ElevatedButton
│  └─────────────────────────────────────────┘│     bg: error, white text
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Cancel                            ││  ← OutlinedButton, default
│  └─────────────────────────────────────────┘│
│                                             │
│                                             │
└─────────────────────────────────────────────┘
```

**Действие:** DELETE FROM `messenger_links` WHERE user_id + platform='telegram' → pop back, state обновляется на "Not connected".

---

## 4. Экран привязки WhatsApp

Аналогичен Telegram, с отличиями:

- Цвет иконки: `0xFF25D366` (WhatsApp green)
- Иконка: WhatsApp logo SVG
- Текст: "Find us on WhatsApp" вместо "@PersonaAI_bot"
- "Open WhatsApp" → `https://wa.me/<PHONE_NUMBER>?text=/link%20A7F2K9`
  (deep link сразу открывает чат с предзаполненным текстом)
- Инструкция:
  ```
  1. Open WhatsApp
  2. Send the code to +1 (555) 123-4567
  3. Or tap "Open WhatsApp" below
  ```

---

## 5. Индикатор платформы в истории чата

Сообщения отправленные из Telegram/WhatsApp показываются в основном чате приложения с маленьким индикатором.

### На пользовательских сообщениях

Маленькая иконка платформы (12px) рядом с таймстемпом:

```
┌───────────────────────────────┐
│  working on a pixel art game  │
│                    [TG] 14:32 │  ← Telegram icon 12px + time
└───────────────────────────────┘
```

### На сообщениях персонажа

Без индикатора — персонаж "один", неважно откуда пришло сообщение юзера.

### Стиль индикатора

```dart
// Platform badge next to timestamp
Row(
  mainAxisSize: MainAxisSize.min,
  children: [
    if (platform != 'app') ...[
      Icon(
        platform == 'telegram'
          ? CustomIcons.telegram   // 12px
          : CustomIcons.whatsapp,  // 12px
        size: 12,
        color: AppColors.textMuted,
      ),
      SizedBox(width: 3),
    ],
    Text(timeString, style: labelSmall.copyWith(color: textMuted)),
  ],
)
```

Иконка ненавязчивая — `textMuted` цвет, 12px. Видна только если присмотреться.

---

## 6. Chats List — messenger activity indicator

На экране списка чатов (ChatsListScreen) — если последнее сообщение пришло из мессенджера, маленькая иконка рядом с preview:

```
┌─────────────────────────────────────────────┐
│                                             │
│  [Avatar]  Lena                    2m ago   │
│            [TG] working on a pixel art...   │  ← 12px icon before preview
│                                             │
│  ─────────────────────────────────────────  │
│                                             │
│  [Avatar]  Marcus                  1h ago   │
│            that jazz club was incredible... │  ← no icon = from app
│                                             │
└─────────────────────────────────────────────┘
```

---

## 7. First-time prompt (Discovery)

Для пользователей, которые ещё не привязали мессенджер — одноразовый баннер на экране Chats List (после 3+ дней использования, 5+ уровень с любым персонажем):

```
┌─────────────────────────────────────────────┐
│                                          [×]│  ← dismiss button
│  [TG] [WA]  Chat on Telegram & WhatsApp    │
│             Continue your conversations     │
│             in your favorite messenger.     │
│                                             │
│             [Set up →]                      │  ← TextButton, primary
│                                             │
└─────────────────────────────────────────────┘
```

**Стиль:**
```dart
Container(
  margin: EdgeInsets.fromLTRB(16, 8, 16, 4),
  padding: EdgeInsets.all(14),
  decoration: BoxDecoration(
    color: AppColors.primary.withValues(alpha: 0.08),
    borderRadius: BorderRadius.circular(12),
    border: Border.all(color: AppColors.primary.withValues(alpha: 0.20)),
  ),
)
```

Нажатие "Set up" → навигация на Profile → Messaging секцию.
Dismiss → сохраняем в SharedPreferences `messenger_promo_dismissed: true`, больше не показываем.

---

## 8. Онбординг (опционально, v2)

На экране онбординга после первого запуска — последний шаг (после Music Setup):

```
┌─────────────────────────────────────────────┐
│                                             │
│               ┌───────────┐                 │
│               │  [TG][WA] │                 │  ← 100x100 circle
│               │           │                 │     primary @ 0.12 bg
│               └───────────┘                 │
│                                             │
│        Chat anywhere you want               │  ← Playfair, 24, w700
│                                             │
│     Connect Telegram or WhatsApp to         │  ← bodyMedium, textSecondary
│     chat with your characters without       │
│     opening the app.                        │
│                                             │
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Connect Telegram                  ││  ← FilledButton, TG blue
│  └─────────────────────────────────────────┘│
│                                             │
│  ┌─────────────────────────────────────────┐│
│  │       Connect WhatsApp                  ││  ← FilledButton, WA green
│  └─────────────────────────────────────────┘│
│                                             │
│             Maybe later                     │  ← TextButton, textTertiary
│                                             │
└─────────────────────────────────────────────┘
```

Это не обязательно в v1. Можно добавить в v2 когда фича стабилизируется.

---

## Сводка новых экранов / виджетов

| Виджет / Экран | Тип | Описание |
|---|---|---|
| `MessagingSection` | Widget | Секция в ProfileScreen с Telegram/WhatsApp rows |
| `TelegramLinkScreen` | Screen | Привязка Telegram (code + instructions + polling) |
| `WhatsAppLinkScreen` | Screen | Привязка WhatsApp (аналогичный) |
| `DisconnectSheet` | BottomSheet | Подтверждение отвязки |
| `PlatformBadge` | Widget | Мини-иконка платформы (12px) для сообщений |
| `MessengerPromoBanner` | Widget | Одноразовый баннер на ChatsListScreen |
| `LinkingCodeDisplay` | Widget | Блок с кодом, таймером, кнопкой копирования |

---

## Навигация

```
ProfileScreen
  └── ProfileRow("Telegram") → TelegramLinkScreen
  └── ProfileRow("WhatsApp") → WhatsAppLinkScreen

ChatsListScreen
  └── MessengerPromoBanner → ProfileScreen (scrollTo: messaging)

TelegramLinkScreen
  └── "Open Telegram" → external: tg://resolve?domain=PersonaAI_bot
  └── "Disconnect" → DisconnectSheet

WhatsAppLinkScreen
  └── "Open WhatsApp" → external: wa.me/<phone>?text=...
  └── "Disconnect" → DisconnectSheet
```

---

## Data Flow

```
App                          Supabase                    Telegram Bot
 │                              │                            │
 │  1. generate_linking_code()  │                            │
 │ ───────────────────────────► │                            │
 │  ◄─── code: "A7F2K9"        │                            │
 │                              │                            │
 │  2. Poll messenger_links     │                            │
 │     every 3 sec              │                            │
 │ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ► │                            │
 │                              │   3. /link A7F2K9          │
 │                              │ ◄──────────────────────────│
 │                              │                            │
 │                              │   4. Verify code,          │
 │                              │      INSERT messenger_links│
 │                              │                            │
 │  5. Poll finds link! ────────│                            │
 │                              │   6. "Connected!" ────────►│
 │  7. UI → success state       │                            │
 │                              │                            │
```

### Polling implementation

```dart
// In TelegramLinkScreen
Timer.periodic(Duration(seconds: 3), (_) async {
  final link = await supabase
    .from('messenger_links')
    .select()
    .eq('user_id', userId)
    .eq('platform', 'telegram')
    .maybeSingle();

  if (link != null) {
    setState(() => _linked = true);
    _pollTimer.cancel();
  }
});

// Cancel on dispose + on code expiry
```

### Code expiry + auto-refresh

```dart
// 10 minute countdown
_expiryTimer = Timer(Duration(minutes: 10), () {
  _generateNewCode(); // auto-refresh
});

// Visual countdown every second
_countdownTimer = Timer.periodic(Duration(seconds: 1), (_) {
  setState(() => _remainingSeconds--);
  if (_remainingSeconds <= 0) _generateNewCode();
});
```
