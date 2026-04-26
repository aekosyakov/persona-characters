# Style System V2 — Client Handoff

## Что изменилось на сервере

Раньше был **один** user-pickable style slot. Теперь **два ортогональных**:

| Ось | Что делает | Примеры |
|---|---|---|
| **Tone** | модифицирует register речи (как подаёт) | Flirty (пока только этот) |
| **Roleplay** (Lens) | обворачивает эстетическим линзом (через что говорит) | Vampire, Noir, Samurai, Poet, Yoda, Anime, Astrology, Gen Z, Nerd, Rockstar, Royalty (11 штук) |

Юзер может выбрать:
- только Tone → "Lena с flirty подачей"
- только Roleplay → "Lena через vampire линзу"
- оба → "Lena с flirty подачей через vampire линзу"
- ничего → Natural (default)

**Важно:** Lens не меняет identity персонажа. Lena с Vampire по-прежнему indie gamedev из Berlin, просто говорит через ночные/вампирские метафоры. Server-side prompt гарантирует это.

## Изменения в БД

### `communication_styles`
- Новая колонка `axis` VARCHAR: `'tone'` | `'roleplay'`
- Классификация выставлена: flirty = tone, остальные 11 активных = roleplay

Запрос для UI — получить список стилей по осям:
```sql
SELECT id, slug, name, description, axis
FROM communication_styles
WHERE is_active = true
ORDER BY axis, name;
```

### `user_character_styles`
Добавлены две новые колонки:
- `tone_id UUID` nullable → FK на communication_styles
- `roleplay_id UUID` nullable → FK на communication_styles

Старая колонка `style_id` **сохранена для backcompat**.

**Важно для миграции:** на сервере висит trigger, который автоматически маппит legacy `style_id` → `tone_id` или `roleplay_id` по axis стиля. Старые клиенты продолжают работать без изменений. Но новый клиент должен переходить на явную запись двух колонок.

## Что делает клиент

### 1. Чтение (UI отображает какие стили активны)

```sql
SELECT tone_id, roleplay_id FROM user_character_styles
WHERE user_id = :uid AND character_id = :char_id;
```

JOIN с `communication_styles` чтобы получить name/slug для отрисовки чипов в header:
```
Lena [Chaotic] [⚡ Flirty] [🧛 Vampire] ×
     (personality) (tone)   (lens)
```

personality остаётся character-level (из character.personality_type, как сейчас).

### 2. Запись (юзер переключает стиль)

Старый upsert (ещё работает через trigger):
```ts
await supabase.from('user_character_styles').upsert({
  user_id, character_id, style_id: newStyleId  // старый путь, trigger маппит на нужную ось
});
```

Новый upsert (рекомендуемый):
```ts
await supabase.from('user_character_styles').upsert({
  user_id, character_id,
  tone_id: selectedToneId,        // null если юзер не выбрал tone
  roleplay_id: selectedRoleplayId,// null если не выбрал roleplay
  style_id: selectedRoleplayId ?? selectedToneId  // оставить для display-backcompat
});
```

Если юзер убрал выбор — пиши null:
```ts
{ tone_id: null, roleplay_id: null }
```

### 3. UI пикера стилей

Было: плоский список кнопок (Flirty, Vampire, Samurai, Poet…).

Нужно: **два раздела** с заголовками, каждый allows selecting ≤ 1:

```
⚡ Tone (how she delivers)
  [ Natural ] [ 💖 Flirty ]

🎭 Roleplay (aesthetic lens)
  [ Natural ] [ 🧛 Vampire ] [ 🕵️ Film Noir ] [ 🗡️ Samurai ]
  [ 📜 Poet ] [ 🎸 Rockstar ] [ 👑 Royalty ] [ 🟢 Yoda ]
  [ ✨ Anime ] [ 🔮 Astrology ] [ 💀 Gen Z ] [ 🤓 Nerd ]
```

В каждой секции можно выбрать только один (radio-style внутри секции), плюс "Natural" = снять выбор в этой оси.

Save-кнопка шлёт upsert с обоими id (или null).

### 4. Защита от старых билдов

Если у юзера установлен старый билд приложения и он запишет `style_id` через legacy path — trigger на сервере всё равно корректно распихает его в tone_id/roleplay_id. Никаких явных проверок/миграций клиенту делать не надо.

Однако на первом запуске нового билда имеет смысл:
- прочитать текущее состояние (tone_id + roleplay_id после миграции уже заполнены корректно)
- отобразить выбранное в новом двух-слотовом UI
- дальше писать через новый путь

## Активные стили на момент хэндовера

**Tone (3 pickable + Natural default):**
- Natural — default, no tone applied (не пишем ничего в `tone_id`, хранится как NULL)
- `flirty` — Flirty
- `chill` — Chill
- `sarcastic` — Sarcastic

**Roleplay (11):**
- `vampire` — Vampire
- `noir` — Film Noir
- `samurai` — Samurai
- `poet` — Poet
- `rockstar` — Rockstar
- `royalty` — Royalty
- `yoda` — Yoda
- `anime` — Anime
- `astrology` — Astrology
- `gen_z` — Gen Z
- `nerd` — Nerd

Список будет расти — подтягивай динамически через `SELECT ... WHERE is_active = true` при загрузке пикера.

## Тест-чеклист для клиента

1. Открыть чат с персонажем → в header видны текущие tone/lens чипы (или их отсутствие)
2. Открыть пикер стилей → два раздела отрисованы корректно
3. Выбрать Flirty (tone) → `tone_id` записался, `roleplay_id` остался
4. Добавить Vampire (roleplay) → `roleplay_id` записался, `tone_id` остался Flirty
5. Отправить сообщение → персонаж говорит flirty-через-vampire, сохраняя свою identity (не становится буквально вампиром)
6. Снять Flirty (Tone → Natural) → `tone_id` стал null, остался только Vampire
7. Снять Vampire → обе колонки null, persona отвечает в Natural voice
8. Проверить legacy: симулировать старый клиент (только `style_id`) → после записи триггер должен заполнить нужную ось

## "Great match" badges (будущий UI hook)

В БД есть таблица `style_blend_recommendations` — 6 курированных tone×lens комбо с preview-сэмплами. Когда юзер пикает один из axis, можно подсвечивать в другом axis совместимые "Great match".

Схема:
```sql
SELECT tone_slug, lens_slug, preview_ru, preview_en
FROM style_blend_recommendations
WHERE quality = 'great' AND (tone_slug = :picked_tone OR lens_slug = :picked_lens);
```

Текущие курированные пары:
- Sarcastic × Noir
- Chill × Vampire
- Chill × Samurai
- Sarcastic × Nerd
- Flirty × Vampire
- Flirty × Royalty

UI-идея: когда юзер тыкает Flirty в tone-секции, в lens-секции Vampire и Royalty подсвечиваются ✨. При hover/tap показать `preview_ru/en` как тизер. Не блокирует, но направляет.

## Открытые вопросы (для UX)

- Как отображать оба чипа в header, если название длинное? (truncate? tooltip?)
- Отображать оба сразу или только активные? Мой вариант: только активные (если tone=null, чип не рисуется)
- Где "Natural" — как отдельная кнопка в каждой секции или как "×" на текущем чипе? Мой вариант: "×" на чипе, это привычнее
