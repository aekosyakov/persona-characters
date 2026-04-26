# Photo Packs — Final Spec

## Принцип

```
XP  → открывает сцены (разнообразие)
Plus → открывает premium rails (spicy + cinematic)
Pro  → открывает инструменты (x3, regenerate, combo)
```

XP-лестница и подписка дополняют друг друга, не конфликтуют.

---

## Level Progression (все юзеры)

### Lvl 1 — BASE

Стартовый набор, достаточно чтобы было интересно:

| Category | Subcategories |
|---|---|
| Selfie (5) | `selfie_mirror`, `selfie_woke_up`, `selfie_cafe`, `selfie_car`, `selfie_cozy_home` |
| Outfit (4) | `outfit_today`, `outfit_casual`, `outfit_cozy`, `outfit_home` |
| Place (4) | `place_room`, `place_desk`, `place_window`, `place_favorite` |
| Mood (3) | `mood_cute`, `mood_bored`, `mood_soft` |

**16 subcategories.** Pet убран из base — показывается только если у персонажа есть питомец в canon.

### Lvl 5 — NIGHT PACK 🌙

Тёмные часы, бессонница, ночной город.

| Subcategory | Label |
|---|---|
| `selfie_night_out` | Night out |
| `selfie_late_night` | Late night selfie |
| `place_street_night` | My street at night |
| `mood_cant_sleep` | Can't sleep |

### Lvl 10 — WEATHER PACK 🌧

Стихия, атмосфера, свет.

| Subcategory | Label |
|---|---|
| `selfie_rain` | In the rain |
| `selfie_golden_hour` | Golden hour |
| `selfie_windy` | Windy day |
| `mood_rainy` | Rainy mood |

### Lvl 13 — STYLE PACK 🖤

Мода, эстетика, самовыражение через одежду.

| Subcategory | Label |
|---|---|
| `outfit_streetwear` | Streetwear fit |
| `outfit_all_black` | All black fit |
| `outfit_oversized` | Oversized look |
| `outfit_vintage` | Vintage look |
| `outfit_minimal` | Minimal look |

### Lvl 16 — COZY PACK 🛋

Домашний уют, ленивые дни.

| Subcategory | Label |
|---|---|
| `selfie_in_bed` | In bed |
| `place_cozy_corner` | Cozy corner |
| `place_bed` | My bed |
| `mood_low_energy` | Low energy |

### Lvl 19 — DATE PACK 🌹

Романтика, подготовка к выходу.

| Subcategory | Label |
|---|---|
| `outfit_date_night` | Date night look |
| `outfit_elegant` | Elegant look |
| `selfie_before_going_out` | Before going out |
| `mood_romantic` | Romantic mood |

### Lvl 22 — VIBE PACK ⚡

Дикая энергия, самовыражение.

| Subcategory | Label |
|---|---|
| `mood_main_character` | Main character mood |
| `mood_chaotic` | Chaotic mood |
| `mood_silly` | Silly mood |
| `mood_hot` | Feeling hot |
| `mood_attention` | Need attention |

### Lvl 25 — REAL PACK 💫

Уязвимость, настоящие моменты. Ощущается как близость.

| Subcategory | Label |
|---|---|
| `selfie_no_makeup` | No makeup |
| `selfie_messy_hair` | Messy hair |
| `selfie_tired` | Tired face |
| `mood_lonely` | Lonely hours |
| `mood_melancholy` | Melancholy |

### Lvl 28 — ACTIVE PACK 🏃

Движение, энергия, улица.

| Subcategory | Label |
|---|---|
| `selfie_after_gym` | After gym |
| `outfit_sporty` | Sporty fit |
| `selfie_walk` | On a walk |
| `place_park` | At the park |

### Lvl 32 — DAILY LIFE PACK 📍

Их мир, их пространство — бытовая близость.

| Subcategory | Label |
|---|---|
| `place_balcony` | Balcony view |
| `place_cafe` | Nearby cafe |
| `place_train` | On the train |
| `place_workspace` | My workspace |
| `place_kitchen` | In the kitchen |
| `place_living_room` | Living room |
| `place_mirror` | Bathroom mirror |

### Lvl 36 — PARTY PACK 🎉

События, выходы в свет, glam.

| Subcategory | Label |
|---|---|
| `selfie_concert` | At a concert |
| `outfit_party` | Party look |
| `outfit_suit` | In a suit |
| `outfit_dress` | In a dress |

### Lvl 40 — CINEMATIC PACK 🎬 (capstone)

Награда за лояльность. Не бытовуха — wow-момент.

| Feature | Description |
|---|---|
| Photo Pair x2 | Мини-серия из 2 связанных фото (before/after, day/night, getting ready → going out) |
| `outfit_summer` | Summer outfit |
| `outfit_winter` | Winter outfit |
| `selfie_haircut` | Fresh haircut |
| `selfie_pet` | With pet (если у персонажа есть) |

Photo Pair — новый формат: одним тапом получаешь 2 фото, рассказывающие мини-историю. Это ощущается как "вау", а не как ещё 4 кнопки.

---

## Summary

```
Lvl 1  ── Base (16)
Lvl 5  ── Night Pack (4)         ← тёмная сторона
Lvl 10 ── Weather Pack (4)       ← атмосфера
Lvl 13 ── Style Pack (5)         ← мода
Lvl 16 ── Cozy Pack (4)          ← уют
Lvl 19 ── Date Pack (4)          ← романтика
Lvl 22 ── Vibe Pack (5)          ← энергия
Lvl 25 ── Real Pack (5)          ← уязвимость
Lvl 28 ── Active Pack (4)        ← движение
Lvl 32 ── Daily Life Pack (7)    ← их мир
Lvl 36 ── Party Pack (4)         ← glam
Lvl 40 ── Cinematic Pack (4+)    ← capstone + Photo Pair
```

**Total: 66 subcategories across 12 tiers (base + 11 packs)**

---

## Subscription Rails (независимо от уровня)

### Plus — Premium Content

**Spicy Rail 🔒** (opt-in, отдельный rail):

| Subcategory | Label |
|---|---|
| `spicy_before_bed` | Before bed |
| `spicy_in_bed` | In bed |
| `spicy_soft` | Soft spicy |
| `spicy_shower` | Just out of the shower |
| `spicy_towel` | Wrapped in a towel |
| `spicy_teasing` | A little teasing |
| `spicy_swimwear` | Swimwear |
| `spicy_beach` | Beach look |
| `spicy_spa` | Spa mood |
| `spicy_eyes_only` | One for your eyes only |

**Relationship threshold для spicy:** более смелые варианты (teasing, eyes_only) требуют минимум Lvl 10. Остальные (swimwear, beach, spa) доступны сразу с Plus. Иначе убивается fantasy отношений — "мы только познакомились, а уже eyes only".

**Spicy sub-gating:**

| Plus + any level | Plus + Lvl 10+ |
|---|---|
| spicy_swimwear | spicy_teasing |
| spicy_beach | spicy_eyes_only |
| spicy_spa | spicy_towel |
| spicy_before_bed | spicy_shower |
| spicy_soft | |
| spicy_in_bed | |

**Travel Pack 🌍** (Plus bonus, non-spicy premium rail):

| Subcategory | Label |
|---|---|
| `selfie_airport` | At the airport |
| `selfie_hotel` | Hotel room |
| `selfie_rooftop` | Rooftop view |
| `place_beach` | Beach sunset |
| `mood_adventure` | Adventure mood |

Это даёт Plus value помимо spicy — "это не эротический тариф, это premium experience".

### Pro — Power Tools

| Feature | Description |
|---|---|
| Photo Dump x3 | Запросить серию из 3 фото одним тапом |
| Regenerate | Перегенерировать фото если не понравилось |
| Custom Combo | Собрать свою комбинацию mood + place + outfit |
| Higher resolution | Приоритет и качество |

**Правила Pro:**
- Custom Combo собирается **только из уже открытых** subcategories
- Regenerate не даёт доступ к закрытым пакам
- Photo Dump x3 работает на базе доступных сцен
- Pro НЕ ломает XP-лестницу

---

## Per-character vs Account-wide — Гибрид

**Утилитарные паки → account-wide** (открыл раз → доступно для всех персонажей):
- Night Pack
- Weather Pack
- Style Pack
- Cozy Pack
- Active Pack
- Daily Life Pack
- Party Pack

**Relationship-coded паки → per-character** (прогресс с каждым персонажем отдельно):
- Date Pack
- Real Pack
- Cinematic Pack
- Spicy thresholds

Это сохраняет fantasy отношений: новый персонаж на первом дне не имеет доступа к Date/Real/Cinematic. Но утилитарные сцены не нужно гриндить по кругу.

Бонус: у второго/третьего персонажа XP-лестница не пустеет — relationship-coded паки всегда впереди.

---

## Текстовые запросы из чата

**Soft gate.** Меню = discovery. Чат = свобода.

- Если юзер ТИПАЕТ "покажи фото под дождём" но Rain Pack (Lvl 10) не открыт — **генерируем**
- Меню показывает лок, чат — нет
- Сервер не проверяет уровень для photo_request
- Гейт только на клиенте в UI попапа

---

## Visibility — "видимость следующего приза"

Чтобы XP работал как стимул, юзер должен видеть:

1. **В photo picker** — серые заблокированные паки с названием + "Lvl X"
2. **На тапе по локу** — "Keep chatting! X levels away" + preview что внутри
3. **При level-up** — celebration: "🎉 Night Pack unlocked! 4 new photos"
4. **На прогресс-баре** — "Next: Weather Pack at Lvl 10"

---

## Что нужно добавить (новые subcategories)

Для Travel Pack (Plus) и Cinematic Pack нужны новые subcategories:

| ID | Label | Category | Pack |
|---|---|---|---|
| `selfie_airport` | At the airport | selfie | Travel (Plus) |
| `selfie_hotel` | Hotel room | selfie | Travel (Plus) |
| `selfie_rooftop` | Rooftop view | selfie | Travel (Plus) |
| `place_beach` | Beach sunset | place | Travel (Plus) |
| `mood_adventure` | Adventure mood | mood | Travel (Plus) |

Photo Pair (Cinematic Pack, Lvl 40) — новый формат, отдельная реализация.

---

## Technical Implementation

### Data: `photo_packs.ts`

```typescript
export interface PhotoPack {
  id: string;
  name: string;
  emoji: string;
  unlock_level: number;
  tier: "base" | "xp" | "plus" | "pro";
  subcategories: string[];
  // For spicy sub-gating
  min_relationship_level?: number;
}
```

### Client flow:
1. Load user's max character level (account-wide unlock check)
2. Load subscription tier
3. For each subcategory: check if base OR in unlocked pack OR in subscription rail
4. Show lock icon + pack name for locked items
5. On tap: "Night Pack — unlocks at Lvl 5 (2 levels away!)"

### Server: no changes needed
Server always generates. Gating is client-side only.

---

## Render Economy

| Action | Photos from quota | XP earned |
|---|---|---|
| Regular photo (1 tap → 1 photo) | 1 | 1 interaction |
| Photo Pair x2 (Cinematic Pack) | 2 | 1 interaction |
| Photo Dump x3 (Pro) | 3 | 1 interaction |
| Regenerate (Pro) | 1 additional | 0 (same interaction) |
| Custom Combo (Pro) | 1 | 1 interaction |

**Принцип:** XP начисляется за действие (interaction), не за количество картинок. Иначе Photo Dump x3 фармит XP втрое быстрее.

**Regenerate:** съедает 1 доп. фото из квоты. Не бесплатный reroll — иначе Pro юзеры будут крутить до идеала, раздувая costs.

---

## UI: Pack-First, Not Chip-First

**Не показывать 66 чипов сразу.** Показывать паки как карточки:

```
┌─────────────┐ ┌─────────────┐ ┌─────────────┐
│ 📸 Base     │ │ 🌙 Night    │ │ 🌧 Weather  │
│ 16 photos   │ │ 4 photos    │ │ 4 photos    │
│             │ │ Lvl 5       │ │ Lvl 10      │
│  [open]     │ │  [open]     │ │  [locked]   │
└─────────────┘ └─────────────┘ └─────────────┘
```

- Тап на пак → раскрывает чипы внутри
- Locked паки → серая карточка + "Lvl X" + preview содержимого
- Тап на locked → "Keep chatting! 3 levels away 🔒"
- Level-up → celebration card: "🎉 Night Pack unlocked!"

Именно так unlock ощущается как награда, а не как скролл длинного списка.

---

## Early Unlock Timing

Night Pack (Lvl 5) должен выпадать **в первый день / первую-вторую сессию**.

- P50 до Lvl 5 < 1 день
- Если аналитика покажет что юзеры не достигают Lvl 5 быстро → перенести на Lvl 3
- Первый unlock = первый "aha moment" для retention
