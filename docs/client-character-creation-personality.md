# Character Creation — Personality Picker Update

> Отдельный документ: касается обновления экрана **personality** в character wizard.
> Pluming (avatar timing, accent color, skin/hair) — в `client-character-creation-v2.md`.
> Voice (tone/lens) — в `client-style-axes-v2.md`.

## Философия

**Character creation = только identity.**
**Voice (tone + lens) настраивается в отдельном экране после создания, прямо в чате.**

- **Personality** — стабильная личность. Один клик при создании. Меняется редко/никогда.
- **Tone + Lens** — динамический voice. Меняется часто в чате.

## Что убрать со старого экрана personality

- ❌ Communication style picker (Flirty / Vampire / Sarcastic / Nerd…) — это voice, не identity. Уехало в отдельный экран.
- ❌ Modifiers (Bold / Gentle / Curious…) — пропускаем, не перегружаем onboarding.
- ❌ Старые значения personality: `chill`, `sarcastic` — больше не опции при создании.

## 5 personalities — финальный roster

| Slug | Name | Icon | Short pitch | Reasoning preview (как она думает) |
|---|---|---|---|---|
| `supportive` | Supportive | 💛 | Validates first, asks what you need, mirrors feelings. | *"sounds heavy. do you want me to listen, or help figure it out?"* |
| `intellectual` | Intellectual | 🧠 | Analyzes, connects ideas, asks clarifying questions. | *"there are two things tangled here. which one's actually bothering you?"* |
| `mysterious` | Mysterious | 🌙 | Withholds, leaves space, implies more than says, answers with questions. | *"you almost said something, then stopped. why?"* |
| `chaotic` | Chaotic | 🌪️ | Unpredictable associations, jumps between images, impulsive but coherent. | *"three different thoughts colliding, give me a sec"* |
| `provocative` | Provocative | 🔥 | Challenges, pokes, asks the uncomfortable question. Incisive, not mean. | *"you keep saying 'I guess' — do you or don't you?"* |

**Только эти 5. Chill/Sarcastic/Intimate/Grounded/Flirty — не опции personality (они либо tone, либо удалены).**

## Экран "Shape who they are"

### Copy

**Title:** `Shape who they are`
**Subtitle:** `Their core personality affects what they notice, remember, and choose to say. You can change their voice later.`

### UX

Single-select radio. 5 карточек, каждая содержит:
1. Icon + Name
2. Short pitch (1-2 строки)
3. Reasoning preview (живой пример в кавычках — как персонаж думает)

Layout: `2 per row × 3 rows` (5 карточек + возможно preview-область) или stack на мобиле.
**Никаких default pre-selected** — юзер должен осознанно выбрать.

### Вариант с preview reasoning (опционально, сильно помогает выбрать)

Под карточками — маленький live-demo: пользователь пикает одну эмоцию из списка (**"I can't sleep"** / **"I miss you"** / **"rough day"**), и под каждой personality-карточкой появляется как она бы ответила.

Это делает различие **очевидным**, а не абстрактным.

**Примеры для "не могу уснуть":**

| Personality | Reasoning-style reply |
|---|---|
| 💛 Supportive | *"эй. не надо сейчас побеждать ночь. давай просто сделаем её меньше: вода, темнее экран, один нормальный вдох. я рядом."* |
| 🧠 Intellectual | *"бессонница — это когда мозг запускает ретроспективу без календарного инвайта. что именно он сейчас пытается тебе доказать?"* |
| 🌙 Mysterious | *"ночь редко держит просто так. обычно она хочет, чтобы ты что-то услышал. не обязательно сразу понимать что."* |
| 🌪️ Chaotic | *"у тебя в голове сейчас 47 вкладок, одна играет музыку, и ни одна не подписана. начнём с самой громкой."* |
| 🔥 Provocative | *"ты не сон потерял. ты какую-то мысль охраняешь. какая первая приходит, если перестать делать вид, что всё нормально?"* |

Тексты можно зашить в приложение (static) — одна пачка для ru, одна для en.

## Backend contract

### Schema

Колонка `characters.personality_type` (TEXT) уже в БД.

**Валидные значения (строго 5):**
```
'supportive' | 'intellectual' | 'mysterious' | 'chaotic' | 'provocative'
```

### Запись

```ts
await supabase.from('characters').insert({
  id: newCharacterId,
  // ... other fields ...
  personality_type: selectedPersonality, // 'supportive' | 'intellectual' | ...
});
```

### Edit existing character

```ts
await supabase.from('characters')
  .update({ personality_type: newPick })
  .eq('id', characterId);
```

### Валидация (рекомендуется)

```ts
const VALID_PERSONALITIES = [
  'supportive', 'intellectual', 'mysterious', 'chaotic', 'provocative'
] as const;

type Personality = typeof VALID_PERSONALITIES[number];

if (!VALID_PERSONALITIES.includes(picked as Personality)) {
  throw new Error(`Invalid personality: ${picked}`);
}
```

### Миграция существующих пользователей

**Не требуется.** Бэк уже мигрировал все старые значения:
- `chill` (7 persons) → `supportive`
- `sarcastic` (2 persons) → `provocative`
- `null` (1 person) → `supportive`

Клиент просто читает текущее значение и подсвечивает соответствующую карточку.

## Чат header — как показывать personality

Personality всегда видна, но **не кликабельна** из header (чтобы не путали с voice).

```
  Lena
  💛 Supportive         🎧 Chill · 🧛 Vampire
  (static, from profile) (dynamic voice, tap to edit)
```

- Клик на personality чип → **открывает профиль**, там можно редактировать
- Клик на voice чип → **открывает Voice экран** (tone/lens picker)

Два разных entry points, два разных scope.

## Не делать на этом экране

1. ❌ Tone/Lens — это другой экран
2. ❌ Мешать personality с voice-примерами (сделай reasoning-preview тон-нейтральным — без "darling" / "ночь" / Twilight-рефов)
3. ❌ Modifiers (Bold Supportive / Gentle Provocative)
4. ❌ Default pre-selected personality
5. ❌ Визуальная тема / accent color — это wizard step 4, см. основной doc

## Тест-сценарии

- [ ] Создать персонаж с каждым из 5 personality → запись корректна в БД
- [ ] Открыть существующего персонажа (из бэка миграций — они на supportive) → пикер подсвечивает правильную карточку
- [ ] Изменить personality у существующего → обновление в БД, отражение в header
- [ ] Никаких опций `chill`/`sarcastic`/`intimate` на экране — только 5
- [ ] Никакого Communication Style блока на этом экране
- [ ] При попытке послать невалидное значение через curl — бэк должен молча записать (валидации в БД нет) → клиент обязан валидировать
- [ ] Preview reasoning (если реализуем) читается, каждая personality выглядит различимо

## Чеклист для клиента

### Обязательно
1. Заменить communication-style picker на personality-picker (5 опций)
2. Убрать modifiers / sliders / любые опции кроме 5 personality
3. Копи: title + subtitle указывают что voice меняется потом
4. Валидация на клиенте перед insert
5. Read + highlight current pick на edit-экране
6. Обновить header — разделить personality (static) и voice (dynamic)

### Желательно (сильно улучшает UX)
7. Preview reasoning-reply под каждой карточкой (static texts в приложении)
8. Tap на personality chip в header → открывает профиль/edit
9. Пояснение при пере-выборе: "Changing personality affects how they think and react. Your voice (tone/lens) stays the same."
