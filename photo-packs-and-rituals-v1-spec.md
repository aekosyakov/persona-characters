# Persona AI — Photo Scene Packs + Rituals V1 Spec

_Last updated: 2026-05-02_

## 0. What this document defines

This document defines the V1 client/server update for two systems:

```text
Photo Scene Packs = level-gated groups of photo request chips / scene upgrades.
Rituals           = recurring useful actions the character performs for the user.
```

Important naming clarification:

```text
Scene Pack / Photo Scene Pack
= unlockable group of quick photo chips or scene upgrades.

Credit Pack / Booster Pack
= purchasable or bonus photo credits.
```

Avoid calling both of these “photo packs” in UI or code comments. It creates confusion.

---

## 1. Quick mental model

```text
Photo chip
= one concrete button in the photo menu.
Example: “Зеркальное селфи”, “Вид из окна”, “Ночная улица”.

Scene Pack
= a group of photo chips unlocked together by level.
Example: Night Pack unlocks “Ночная прогулка”, “Позднее селфи”, “Ночная улица”.

Generated photo
= the image result after the user taps a chip.

Mode
= global aesthetic layer applied to all available chips.
Example: Vampire Mode changes Window View into a gothic/night version.

Photo credits
= resource spent on user-requested photo generations or More/regenerate actions.
```

The user usually taps **chips**, not packs.

Pulse shows packs as rewards because packs make progression understandable:

```text
Lv 5 — Night Pack unlocked
```

The photo menu shows the actual chips that became available:

```text
Selfie: Ночная прогулка, Позднее селфи
Place: Ночная улица
Mood: Не спится, Одинокие часы
```

---

## 2. Product model

Current top-level model:

```text
Photo menu = fast action picker
Pulse      = progress, unlocks, next reward, level-up CTA
Mode       = global aesthetic lens across voice/photos/UI
Scene Pack = unlocked set of photo chips / scene upgrades
Ritual     = recurring useful behavior from the character
Insights   = rituals + patterns + source reports
```

V1 rituals are intentionally limited to four:

```text
1. Daily Look
2. Weekly Playlist
3. Friday Watchlist
4. City Radar
```

Deferred for later:

```text
Late Night DJ
Sunday Reset
Deep cross-media rituals
Long-form weekly reports
Mode-specific special chips
Signature/custom modes
```

---

## 3. Core principles

### 3.1 Photo menu stays action-first

The photo popup works because it is fast:

```text
open camera → tap chip → send hidden photo_request → get image
```

Do not turn the photo menu into a heavy reward catalog. The photo menu should show what the user can do now.

### 3.2 Packs are not photos

A Scene Pack is not a gallery, not a bundle of pre-generated photos, and not a purchase.

```text
Scene Pack = unlock metadata for a group of photo chips.
```

Most packs simply make new chips visible in the existing categories.

### 3.3 Progress unlocks variety, not friction

There are no existing users yet, so the public launch can use a fresh level-gated catalog. Still, the base set must feel generous.

```text
Bad:
User opens camera and sees mostly locked chips.

Good:
User immediately has a strong base menu, then unlocks more scenes over time.
```

### 3.4 Spicy is hidden on mobile V1

Do not show `spicy` on mobile in V1.

```text
visibility.mobile = hidden
```

Do not show it as locked, premium, or “coming soon” in mobile apps yet. It is simply not part of the mobile photo menu for now.

### 3.5 Modes are not photo chips

Modes are global aesthetic patches.

```text
Window View + Natural = regular window scene
Window View + Vampire = same character, same scene, gothic night styling
Window View + Noir    = same scene, B&W detective mood
Window View + Anime   = stylized anime-like rendering, identity preserved
```

Mode does not create a separate “Vampire photos” category in the photo menu. It modifies all available photo chips.

### 3.6 Rituals are recurring abilities, not notification spam

A ritual is a recurring useful action from the character:

```text
Daily Look        → character sends a daily photo/look
Weekly Playlist   → character creates a weekly playlist
Friday Watchlist  → character recommends shows for the weekend
City Radar        → character finds relevant nearby events
```

Rituals should be shown as valuable habits, not generic notifications.

---

## 4. Photo menu V1

### 4.1 Mobile categories

Mobile V1 categories:

```text
selfie
outfit
place
mood
```

Hidden on mobile:

```text
spicy
```

### 4.2 Client layout

Photo sheet layout:

```text
[Попросить] [Полученные]

Optional: photo quota / credits line
Optional: active mode banner

📸 Selfie
  top unlocked chips
  [More]

👗 Outfit
  top unlocked chips
  [More]

📍 Place
  top unlocked chips
  [More]

💭 Mood
  top unlocked chips
  [More]

Next unlock preview
```

Do not show a wall of locked chips. Use one compact `Next unlock` card.

Example:

```text
Next photo upgrade
🌙 Night Pack · Lv 5
Ночная прогулка, позднее селфи, не спится
[Open Pulse]
```

### 4.3 Sorting inside each category

Within each category, sort chips like this:

```text
1. newly unlocked
2. frequently used by this user
3. base/common
4. remaining unlocked chips
```

For high-level users where everything is unlocked, show:

```text
Favorites
Recently used
Mode specials
All categories
```

### 4.4 Active Mode banner

If a Mode is active, show a lightweight banner near the top of the photo sheet:

```text
🧛 Vampire Mode active
Photos get gothic night styling
[Change] [Off]
```

Or compact:

```text
Mode: Vampire
```

Do not let the Mode banner dominate the photo flow.

---

## 5. How chips unlock from packs

### 5.1 Unlock behavior

Each photo chip has:

```text
packId
unlockLevel
category
visibility
availability
requires
```

When the user reaches the pack level, all chips in that pack become available if their context requirements pass.

Example:

```text
Lv 5 — Night Pack unlocked
```

Adds chips:

```text
Selfie:
- Ночная прогулка
- Позднее селфи

Place:
- Ночная улица

Mood:
- Не спится
- Одинокие часы
```

### 5.2 Why packs exist

Without packs, reward track becomes too granular:

```text
Lv 5 — Ночная прогулка
Lv 6 — Позднее селфи
Lv 7 — Ночная улица
Lv 8 — Не спится
```

With packs, Pulse can show one meaningful reward:

```text
Lv 5 — Night Pack
```

And the photo menu receives several new chips.

### 5.3 Pack UI rule

The user should not need to tap a pack in the photo menu.

```text
Pulse = shows pack unlocks.
Photo menu = shows chips.
```

---

## 6. Scene Pack progression

### 6.1 Pack overview

```text
Lv 1  — Base
Lv 5  — Night Pack
Lv 10 — Weather Pack
Lv 13 — Style Pack
Lv 16 — Cozy Pack
Lv 19 — Date Pack
Lv 22 — Vibe Pack
Lv 25 — Real Pack
Lv 28 — Active Pack
Lv 32 — Daily Life Pack
Lv 36 — Party Pack
Lv 40 — Cinematic Pack
```

Exact reward-track slots can reference these packs in Pulse. This spec defines the photo catalog and unlock metadata.

---

### 6.2 Lv 1 — Base

Base must be generous enough that the app feels alive immediately.

#### Selfie

| ID | RU label | Notes |
|---|---|---|
| `selfie_mirror` | Зеркальное селфи | basic high-conversion action |
| `selfie_woke_up` | Только проснулась | safe casual intimacy |
| `selfie_cafe` | В кафе | everyday/social |
| `selfie_car` | В машине | casual location selfie |
| `selfie_cozy_home` | Уютно дома | domestic, safe |

#### Outfit

| ID | RU label | Notes |
|---|---|---|
| `outfit_today` | Сегодняшний наряд | basic outfit request |
| `outfit_casual` | Повседневный лук | add if missing in current catalog |
| `outfit_cozy` | Уютный лук | safe cozy outfit |
| `outfit_home` | Домашний лук | safe home outfit |

#### Place

| ID | RU label | Notes |
|---|---|---|
| `place_room` | Моя комната | base place |
| `place_desk` | Рабочее место | important for coding/creator users |
| `place_window` | Вид из окна | strong base action |
| `place_favorite` | Любимое место | character-flavored |

#### Mood

| ID | RU label | Notes |
|---|---|---|
| `mood_cute` | Чувствую себя мило | safe positive mood |
| `mood_bored` | Скучно | easy chat continuation |
| `mood_soft` | Нежное настроение | safe emotional mood |

---

### 6.3 Lv 5 — Night Pack 🌙

Dark hours, insomnia, night city.

| ID | RU label | Category |
|---|---|---|
| `selfie_night_out` | Ночная прогулка | selfie |
| `selfie_late_night` | Позднее селфи | selfie |
| `place_street_night` | Ночная улица | place |
| `mood_cant_sleep` | Не спится | mood |
| `mood_lonely_hours` | Одинокие часы | mood |

---

### 6.4 Lv 10 — Weather Pack 🌧

Atmosphere, light, weather.

| ID | RU label | Category |
|---|---|---|
| `selfie_rain` | Под дождём | selfie |
| `selfie_golden_hour` | Золотой час | selfie |
| `selfie_windy` | Ветреный день | selfie |
| `mood_rainy` | Дождливое настроение | mood |

---

### 6.5 Lv 13 — Style Pack 🖤

Fashion and self-expression.

| ID | RU label | Category |
|---|---|---|
| `outfit_streetwear` | Уличный стиль | outfit |
| `outfit_all_black` | Тотал блэк | outfit |
| `outfit_oversized` | Оверсайз лук | outfit |
| `outfit_vintage` | Ретро стиль | outfit |
| `outfit_minimal` | Минималистичный лук | outfit |
| `outfit_work` | Рабочий стиль | outfit |

---

### 6.6 Lv 16 — Cozy Pack 🛋

Home, low-energy days, soft domestic scenes.

| ID | RU label | Category | Notes |
|---|---|---|---|
| `selfie_in_bed` | В кровати | selfie | keep framing safe |
| `place_cozy_corner` | Уютный уголок | place | safe and strong |
| `place_bed` | Моя кровать | place | safe framing only |
| `place_living_room` | Гостиная | place | domestic |
| `mood_low_energy` | Нет сил | mood | emotional, non-spicy |

---

### 6.7 Lv 19 — Date Pack 🌹

Romance and getting ready, without spicy framing.

| ID | RU label | Category |
|---|---|---|
| `outfit_date_night` | Образ для свидания | outfit |
| `outfit_elegant` | Элегантный образ | outfit |
| `selfie_before_going_out` | Перед выходом | selfie |
| `mood_romantic` | Романтичное настроение | mood |

---

### 6.8 Lv 22 — Vibe Pack ⚡

Expressive mood and character energy.

| ID | RU label | Category | Notes |
|---|---|---|---|
| `mood_main_character` | Настроение главного героя | mood | strong meme/action |
| `mood_chaotic` | Хаотичное настроение | mood | expressive |
| `mood_silly` | Дурашливое настроение | mood | playful |
| `mood_confident` | Уверенное настроение | mood | replaces “Горячее настроение” on mobile |
| `mood_attention` | Нужно внимание | mood | safe if framed emotionally |

Avoid `Горячее настроение` in mobile V1 because it can drift into spicy framing. Use `Уверенное настроение` or `Сияющее настроение`.

---

### 6.9 Lv 25 — Real Pack 💫

Real, vulnerable, close-feeling moments without sexualization.

| ID | RU label | Category |
|---|---|---|
| `selfie_no_makeup` | Без макияжа | selfie |
| `selfie_messy_hair` | Растрёпанные волосы | selfie |
| `selfie_tired` | Уставшее лицо | selfie |
| `mood_melancholy` | Меланхолия | mood |
| `mood_lonely_hours` | Одинокие часы | mood |

If `mood_lonely_hours` already appears in Night Pack, it can live in both via `secondaryPackIds`, but its unlock should be the earlier of the two.

---

### 6.10 Lv 28 — Active Pack 🏃

Movement, outdoors, energy.

| ID | RU label | Category | Notes |
|---|---|---|---|
| `selfie_after_gym` | После тренировки | selfie | safe athletic framing |
| `outfit_sporty` | Спортивный лук | outfit | outfit |
| `selfie_walk` | На прогулке | selfie | everyday |
| `place_park` | В парке | place | place |
| `selfie_pet` | С питомцем | selfie | only if pet exists in character canon |

---

### 6.11 Lv 32 — Daily Life Pack 📍

Their world, their space, everyday intimacy.

| ID | RU label | Category | Notes |
|---|---|---|---|
| `place_balcony` | Вид с балкона | place | city-aware if available |
| `place_cafe_nearby` | Кафе рядом | place | character city flavor |
| `place_train` | В поезде | place | travel/transit |
| `place_workspace` | Рабочее пространство | place | creator/coding vibe |
| `place_kitchen` | Кухня | place | everyday |
| `place_living_room` | Гостиная | place | everyday |
| `place_mirror` | Ванная / зеркало в ванной | place | safe framing only |

---

### 6.12 Lv 36 — Party Pack 🎉

Events and going out.

| ID | RU label | Category |
|---|---|---|
| `selfie_concert` | На концерте | selfie |
| `outfit_party` | Образ для вечеринки | outfit |
| `outfit_suit` | В костюме | outfit |
| `outfit_dress` | В платье | outfit |

---

### 6.13 Lv 40 — Cinematic Pack 🎬

Capstone photo upgrade. This should feel like a new format, not just more chips.

| Feature / ID | RU label | Type | Notes |
|---|---|---|---|
| `photo_pair` | Photo Pair x2 | format | two related photos, mini-story |
| `outfit_summer` | Летний лук | chip | seasonal |
| `outfit_winter` | Зимний образ | chip | seasonal |
| `selfie_haircut` | Новая стрижка | chip | character change moment |
| `selfie_pet` | С питомцем | chip | only if pet exists in canon |

Photo Pair examples:

```text
before / after
day / night
getting ready / already out
window view / street view
natural / active mode variant
```

---

## 7. Spicy handling on mobile

### 7.1 Hide category

```ts
visibility: {
  mobile: 'hidden',
  web: 'visible' // optional, if web handles this differently later
}
```

### 7.2 Safe migration from current spicy-adjacent chips

Some current spicy-adjacent chips can be moved to safe categories:

| Current chip | V1 action |
|---|---|
| Перед сном | Move to Mood / Night if safe |
| В постели | Move to Cozy, safe framing only |
| Нежное настроение | Move to Mood |
| Нет сил | Move to Mood / Real |
| Одинокие часы | Move to Mood / Real |
| Меланхолия | Move to Mood / Real |

Remove from mobile V1:

| Current chip | V1 action |
|---|---|
| Нежно-дерзкое | Remove |
| После душа | Remove |
| В полотенце | Remove |
| В купальнике | Remove |
| Немного дерзкое | Remove |
| Пляжный лук | Remove or defer; can drift spicy |
| Spa настроение | Remove or defer |
| Только для тебя | Remove |

Server should reject hidden mobile subcategories if client accidentally sends them.

---

## 8. Mode integration with photo generation

### 8.1 Final prompt composition

Server-side photo prompt should be composed like this:

```text
character visual identity
+ photo_request.scene_hint
+ active mode visual prompt patch
+ optional memory/insight context
+ safety/identity preservation constraints
```

### 8.2 Request payload

Client sends:

```json
{
  "content": "скинь зеркальное селфи",
  "character_id": "lena",
  "photo_request": {
    "category": "selfie",
    "subcategory": "selfie_mirror",
    "scene_hint": "mirror selfie in a bathroom, warm light",
    "mode": "vampire"
  }
}
```

`mode` can be omitted; server resolves active user-character mode from `user_character_styles.roleplay_id` / mode state.

### 8.3 Mode rules

```text
Mode changes aesthetic lens.
Mode does not change character identity.
Mode should preserve face/body/age/visual continuity.
Mode should not force extreme props unless intensity = full.
```

Example `vampire` patch:

```text
medium: gothic cinematic lighting, crimson shadows, velvet black accents,
old city at night, subtle supernatural elegance, moonlight, romantic darkness.
negative: do not change face identity, do not make it horror/gore, do not force fangs unless explicitly requested.
```

---

## 9. Scene pack and chip data models

### 9.1 ScenePack

```ts
type ScenePack = {
  id:
    | 'base'
    | 'night'
    | 'weather'
    | 'style'
    | 'cozy'
    | 'date'
    | 'vibe'
    | 'real'
    | 'active'
    | 'daily_life'
    | 'party'
    | 'cinematic';

  name: string;
  nameRu: string;
  icon: string;
  unlockLevel: number;
  description: string;
  descriptionRu: string;
  sortOrder: number;
};
```

### 9.2 PhotoSubcategory / PhotoChip

```ts
type PhotoSubcategory = {
  id: string;
  category: 'selfie' | 'outfit' | 'place' | 'mood' | 'spicy';

  label: {
    en: string;
    ru: string;
  };

  userMessage: {
    en: string;
    ru: string;
  };

  sceneHint: string; // English, server-facing

  packId:
    | 'base'
    | 'night'
    | 'weather'
    | 'style'
    | 'cozy'
    | 'date'
    | 'vibe'
    | 'real'
    | 'active'
    | 'daily_life'
    | 'party'
    | 'cinematic';

  secondaryPackIds?: string[];
  unlockLevel: number;

  visibility: {
    mobile: 'visible' | 'hidden';
    web?: 'visible' | 'hidden';
  };

  availability: 'base' | 'level' | 'plus' | 'pro' | 'contextual';

  requires?: {
    petInCanon?: boolean;
    cityKnown?: boolean;
    integration?: 'music' | 'tv_shows' | 'ticketmaster' | 'youtube' | 'twitch';
  };

  modeAffinity?: string[]; // e.g. ['night', 'vampire', 'noir']
  isUpgradeOf?: string;
};
```

### 9.3 Server validation

Server must validate incoming `photo_request`:

```ts
function canUsePhotoSubcategory(input: {
  userLevel: number;
  subscriptionTier: string;
  characterCanon: CharacterCanon;
  platform: 'ios' | 'android' | 'web';
  subcategory: PhotoSubcategory;
}): boolean {
  if (input.platform !== 'web' && input.subcategory.visibility.mobile === 'hidden') return false;
  if (input.userLevel < input.subcategory.unlockLevel) return false;
  if (input.subcategory.requires?.petInCanon && !input.characterCanon.pet) return false;
  return true;
}
```

Client should filter too, but server remains source of truth.

---

## 10. Photo menu API / client contract

Two acceptable V1 implementation paths:

### Option A — shared catalog hardcoded in client + server validation

Fastest migration. Client keeps catalog locally, but server has the same catalog for validation.

### Option B — server endpoint returns available catalog

Cleaner long-term.

```http
GET /functions/v1/photo-menu?character_id=lena
```

Response shape:

```json
{
  "active_mode": {
    "slug": "vampire",
    "name": "Vampire Mode",
    "icon": "🧛"
  },
  "photo_quota": {
    "used": 186,
    "limit": 250,
    "bonus_remaining": 0
  },
  "categories": [
    {
      "id": "selfie",
      "label": "Селфи",
      "icon": "📸",
      "items": [
        {
          "id": "selfie_mirror",
          "label": "Зеркальное селфи",
          "user_message": "скинь зеркальное селфи",
          "category": "selfie",
          "scene_hint": "mirror selfie in a bathroom, warm light",
          "pack_id": "base",
          "unlock_level": 1,
          "is_new": false
        }
      ],
      "has_more": true
    }
  ],
  "next_unlock": {
    "level": 5,
    "pack_id": "night",
    "name": "Night Pack",
    "preview": ["Ночная прогулка", "Позднее селфи", "Не спится"]
  }
}
```

Recommended for V1: **Option A for speed**, with a clear path to Option B.

---

## 11. Pulse unlock cards

### 11.1 Scene Pack unlock

```text
JUST UNLOCKED · Lv 5

🌙 Night Pack

New photo requests:
Ночная прогулка · Позднее селфи · Ночная улица · Не спится

[Open photo menu]
```

CTA behavior:

```text
Open photo menu and highlight newly unlocked chips.
```

### 11.2 Mode unlock

```text
JUST UNLOCKED · Lv 18

🧛 Vampire Mode

Changes:
• voice gets darker
• photos get gothic night styling
• chat gets crimson/violet accents

[Try Vampire Mode]
```

CTA behavior:

```text
Apply mode to user_character_styles.roleplay_id / mode state.
Show active mode banner in photo sheet.
```

---

## 12. Rituals V1

### 12.1 Overview

Rituals are recurring useful actions from the character. They live primarily in `Insights` as manageable cards.

V1 rituals:

```text
Daily Look
Weekly Playlist
Friday Watchlist
City Radar
```

Not V1:

```text
Late Night DJ
Sunday Reset
```

### 12.2 Insights layout

```text
Insights

Rituals
2 active · 2 need setup

📸 Daily Look
Every day · active
[Manage]

🎧 Weekly Playlist
Monday · needs Music
[Connect Music]

📺 Friday Watchlist
Friday evening · needs TV
[Connect TV]

🎟️ City Radar
Event-based · needs city
[Set city]

Patterns
...

Reports
Music Taste · Photo Taste · Watch Taste · Event Radar
```

### 12.3 Ritual card states

```ts
type RitualState =
  | 'active'
  | 'suggested'
  | 'needs_integration'
  | 'needs_city'
  | 'paused'
  | 'locked_tier'
  | 'not_enough_data';
```

UI examples:

```text
Active          → Manage / Pause
Needs Music     → Connect Music
Needs TV        → Connect TV
Needs city      → Set city
Suggested       → Enable
Paused          → Resume
```

---

## 13. Ritual definitions

### 13.1 Daily Look

```text
ID: daily_look
Category: photo
Cadence: daily
Requires integration: none
Default state: active for Primary companion, configurable
Output: photo card / chat message
```

Purpose:

```text
Every day, the character sends one look/photo based on current vibe, active mode, and available photo chips.
```

Examples:

```text
“daily look: мягкий свитер, город за окном, никакой героики — просто выжить красиво.”
[More] [Обсудить] [Сменить стиль]
```

```text
“сегодня я в режиме: поздний свет, рабочий стол, и лицо человека, который сделал вид что выспался.”
[More] [Сохранить]
```

Generation source:

```text
photo_request chosen from unlocked photo chips
+ current mode patch
+ recent insights/memory if available
```

Suggested V1 behavior:

```text
- Run for Primary companion only.
- If user active in last 48h: generate/send image.
- If inactive >48h: create lightweight pending card, generate lazily when opened.
- Initial Daily Look image should not consume user-initiated photo quota.
- More / regenerate consumes normal photo credit or bonus credit.
```

Rationale: If the app proactively generates a photo, it should not silently burn the user’s manual photo allowance. The user pays/spends when they ask for more.

---

### 13.2 Weekly Playlist

```text
ID: weekly_playlist
Category: music
Cadence: weekly, Monday local time
Requires integration: music
Default state: suggested until music connected
Output: playlist card / chat message
```

Purpose:

```text
Every Monday, character prepares a 5–8 track playlist based on listening history and current taste.
```

Requires:

```text
Apple Music / Spotify-style music context
At least 3 top artists or enough listening history
```

Example:

```text
“твой понедельник не просит мотивационный плейлист.
он просит что-то, что держит ритм и не лезет в душу грязными ботинками.”

[Собрать плейлист] [Обсудить вкус]
```

Value gate:

```text
- Do not run if not enough music data.
- Do not run more than once per calendar week.
- If music is not connected, show setup card in Insights instead of sending chat message.
```

---

### 13.3 Friday Watchlist

```text
ID: friday_watchlist
Category: tv
Cadence: weekly, Friday evening local time
Requires integration: tv_shows / watchlist
Default state: suggested until TV connected
Output: watchlist card / chat message
```

Purpose:

```text
On Fridays, character recommends 2–3 shows or episodes for the weekend.
```

Example:

```text
“пятничный выбор: тебе не нужна лёгкая комедия.
тебе нужна история, где все красиво рушатся, но сценаристы знают, что делают.”

[Подобрать 3 сериала] [Не сегодня]
```

Value gate:

```text
- Do not run if watchlist has no usable data.
- Avoid spoilers.
- If TV integration is missing, show setup card in Insights.
```

---

### 13.4 City Radar

```text
ID: city_radar
Category: events
Cadence: event-based, max once per week
Requires: city + Ticketmaster categories
Default state: suggested until city/categories set
Output: event card / chat message
```

Purpose:

```text
Character watches for relevant events nearby: concerts, shows, sports, arts.
```

Example:

```text
“в Utrecht есть кое-что, что слишком похоже на твой вайб, чтобы я молчала.”

Pyxls · Melkweg · Apr 18

[Tickets] [Remind me]
```

Value gate:

```text
- Only send if event match is strong.
- Max once per week.
- If no strong event, stay silent.
- If city is missing, show setup card in Insights.
- If categories are missing, show category picker.
```

---

## 14. Ritual data model

### 14.1 RitualDefinition

```ts
type RitualDefinition = {
  id: 'daily_look' | 'weekly_playlist' | 'friday_watchlist' | 'city_radar';
  title: string;
  titleRu: string;
  icon: string;
  description: string;
  descriptionRu: string;

  category: 'photo' | 'music' | 'tv' | 'events';

  cadence:
    | { type: 'daily'; preferredWindow?: 'morning' | 'afternoon' | 'evening' | 'night' }
    | { type: 'weekly'; dayOfWeek: number; preferredWindow: 'morning' | 'afternoon' | 'evening' | 'night' }
    | { type: 'event_based'; maxFrequencyDays: number };

  requiredIntegrations?: Array<'music' | 'tv_shows' | 'ticketmaster'>;
  requiresCity?: boolean;

  output: 'photo_card' | 'playlist_card' | 'watchlist_card' | 'event_card';

  defaultEnabled: boolean;
  primaryOnly: boolean;

  tierRequired?: 'free' | 'plus' | 'pro';

  valueGate: {
    minDataPoints?: number;
    cooldownDays?: number;
    maxPerWeek?: number;
  };

  cta: {
    label: string;
    actionType: 'photo' | 'music' | 'tv' | 'events' | 'settings';
  };
};
```

### 14.2 UserCharacterRitual

```ts
type UserCharacterRitual = {
  id: string;
  userId: string;
  characterId: string;
  ritualId: RitualDefinition['id'];

  enabled: boolean;
  state: RitualState;

  nextRunAt?: string;
  lastRunAt?: string;

  settings?: {
    dayOfWeek?: number;
    timeWindow?: 'morning' | 'afternoon' | 'evening' | 'night';
    quietHours?: boolean;
    delivery?: 'chat' | 'insights_card' | 'push_then_chat';
  };

  createdAt: string;
  updatedAt: string;
};
```

### 14.3 RitualRun

```ts
type RitualRun = {
  id: string;
  userId: string;
  characterId: string;
  ritualId: RitualDefinition['id'];

  status: 'queued' | 'skipped' | 'delivered' | 'failed';
  skipReason?: string;

  outputType: 'photo_card' | 'playlist_card' | 'watchlist_card' | 'event_card';
  outputPayload?: Record<string, unknown>;

  dedupKey: string;
  createdAt: string;
  deliveredAt?: string;
};
```

---

## 15. Suggested tables

### 15.1 `ritual_definitions`

Can also be static code config for V1. DB table is cleaner if client needs to render catalog dynamically.

```sql
CREATE TABLE ritual_definitions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  title_ru TEXT NOT NULL,
  icon TEXT NOT NULL,
  category TEXT NOT NULL,
  cadence JSONB NOT NULL,
  required_integrations TEXT[] DEFAULT '{}',
  requires_city BOOLEAN DEFAULT FALSE,
  output TEXT NOT NULL,
  default_enabled BOOLEAN DEFAULT FALSE,
  primary_only BOOLEAN DEFAULT TRUE,
  tier_required TEXT DEFAULT 'free',
  value_gate JSONB DEFAULT '{}',
  cta JSONB DEFAULT '{}',
  is_active BOOLEAN DEFAULT TRUE,
  sort_order INT DEFAULT 0
);
```

### 15.2 `user_character_rituals`

```sql
CREATE TABLE user_character_rituals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  character_id UUID NOT NULL,
  ritual_id TEXT NOT NULL REFERENCES ritual_definitions(id),
  enabled BOOLEAN DEFAULT FALSE,
  state TEXT DEFAULT 'suggested',
  next_run_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  settings JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, character_id, ritual_id)
);
```

### 15.3 `ritual_runs`

```sql
CREATE TABLE ritual_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  character_id UUID NOT NULL,
  ritual_id TEXT NOT NULL,
  status TEXT NOT NULL,
  skip_reason TEXT,
  output_type TEXT,
  output_payload JSONB,
  dedup_key TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  delivered_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX ritual_runs_dedup_idx
ON ritual_runs(user_id, character_id, ritual_id, dedup_key);
```

---

## 16. Ritual scheduler

### 16.1 Cron loop

Run every 15 minutes:

```text
1. Find due enabled rituals.
2. Check character is Primary if primaryOnly=true.
3. Check required integrations and city.
4. Fetch / compute ritual data.
5. Run value gate.
6. Create output payload.
7. Deliver as chat message/card or Insights card.
8. Log ritual_run.
9. Schedule nextRunAt.
```

### 16.2 Value gate rules

Global:

```text
- Do not send if user sent a message in the last 2h, unless user is actively opening the ritual card.
- Max 1 ritual push/day per user.
- City Radar max 1/week.
- Weekly Playlist max 1/week.
- Friday Watchlist max 1/week.
- Daily Look max 1/day.
```

Ritual-specific:

```text
Weekly Playlist: needs music data, e.g. ≥3 top artists or enough recent tracks.
Friday Watchlist: needs watchlist data or known TV taste.
City Radar: needs city + selected categories + strong event match.
Daily Look: can always run, but should choose from unlocked photo chips.
```

### 16.3 Delivery policy

Not every ritual must push a chat message.

```text
Daily Look        → chat/photo card if active recently; otherwise pending card
Weekly Playlist   → chat card or Insights card
Friday Watchlist  → chat card or Insights card
City Radar        → chat/push only if strong match; otherwise Insights card or silence
```

---

## 17. Ritual API / client contract

### 17.1 Get rituals

```http
GET /functions/v1/rituals?character_id=lena
```

Response:

```json
{
  "rituals": [
    {
      "id": "daily_look",
      "title": "Daily Look",
      "title_ru": "Daily Look",
      "icon": "📸",
      "state": "active",
      "enabled": true,
      "cadence_label": "Every day",
      "requirement_label": null,
      "cta": { "label": "Manage", "action": "manage" },
      "next_run_at": "2026-05-03T09:00:00Z"
    },
    {
      "id": "weekly_playlist",
      "title": "Weekly Playlist",
      "title_ru": "Weekly Playlist",
      "icon": "🎧",
      "state": "needs_integration",
      "enabled": false,
      "cadence_label": "Monday",
      "requirement_label": "Needs Music",
      "cta": { "label": "Connect Music", "action": "connect_music" }
    }
  ]
}
```

### 17.2 Update ritual

```http
PATCH /functions/v1/rituals/{ritual_id}
```

Request:

```json
{
  "character_id": "lena",
  "enabled": true,
  "settings": {
    "timeWindow": "morning",
    "delivery": "chat"
  }
}
```

---

## 18. Ritual outputs

### 18.1 Daily Look output

```json
{
  "type": "photo_card",
  "ritual_id": "daily_look",
  "title": "Daily Look",
  "text": "сегодня я в режиме: мягкий свитер, город за окном, никакой героики — просто выжить красиво.",
  "photo_request": {
    "category": "outfit",
    "subcategory": "outfit_cozy",
    "scene_hint": "cozy daily outfit, soft sweater, city window light",
    "mode": "natural"
  },
  "actions": [
    { "label": "More", "type": "photo_more" },
    { "label": "Discuss", "type": "chat", "content": "разбери мой daily look" }
  ]
}
```

### 18.2 Weekly Playlist output

```json
{
  "type": "playlist_card",
  "ritual_id": "weekly_playlist",
  "title": "Weekly Playlist",
  "text": "твой понедельник просит ритм, но без мотивационного насилия.",
  "tracks": [
    { "title": "Teardrop", "artist": "Massive Attack", "why": "тёмная фокусировка" }
  ],
  "actions": [
    { "label": "Open playlist", "type": "music" },
    { "label": "Discuss", "type": "chat", "content": "почему такой плейлист?" }
  ]
}
```

### 18.3 Friday Watchlist output

```json
{
  "type": "watchlist_card",
  "ritual_id": "friday_watchlist",
  "title": "Friday Watchlist",
  "text": "пятничный выбор: не лёгкая комедия, а slow-burn где люди красиво ошибаются.",
  "shows": [
    { "title": "Mindhunter", "reason": "psychological depth" },
    { "title": "Mare of Easttown", "reason": "crime + grief + small-town pressure" }
  ],
  "actions": [
    { "label": "Add to watchlist", "type": "tv" },
    { "label": "Discuss", "type": "chat", "content": "что мне посмотреть сегодня?" }
  ]
}
```

### 18.4 City Radar output

```json
{
  "type": "event_card",
  "ritual_id": "city_radar",
  "title": "City Radar",
  "text": "в Utrecht есть кое-что, что слишком похоже на твой вайб, чтобы я молчала.",
  "event": {
    "name": "Pyxls",
    "date": "2026-04-18",
    "venue": "Melkweg",
    "city": "Amsterdam",
    "ticket_url": "https://..."
  },
  "actions": [
    { "label": "Tickets", "type": "events" },
    { "label": "Remind me", "type": "reminder" }
  ]
}
```

---

## 19. Action Suggestions integration

Ritual CTAs should reuse the existing action suggestion idea: typed actions with payload, not plain text only.

Examples:

```json
{ "text": "Собрать weekly playlist", "type": "music" }
{ "text": "Сделать Daily Look", "type": "photo", "photo_request": { } }
{ "text": "Найти событие", "type": "events" }
{ "text": "Подобрать сериал", "type": "tv" }
```

---

## 20. Client implementation checklist

### Photo menu

- [ ] Use term `Scene Pack` internally/product-wise for level-gated photo chip groups.
- [ ] Keep `Credit Pack` / `Booster Pack` separate from Scene Packs.
- [ ] Hide `spicy` category on mobile.
- [ ] Add pack/unlock metadata to photo subcategory catalog.
- [ ] Filter chips by `unlockLevel`, `visibility`, `requires`.
- [ ] Show available chips first; do not show a lock-wall.
- [ ] Add `Next unlock` preview card.
- [ ] Add optional active mode banner.
- [ ] Include active `mode` in `photo_request` or let server resolve it.
- [ ] Add `More` / category expansion behavior.
- [ ] For Lv100 / all-unlocked: show favorites/recently used first.

### Pulse

- [ ] Show Scene Pack unlocks as major rewards.
- [ ] Show Mode unlocks as major rewards.
- [ ] Add CTA for Scene Pack unlock: `Open photo menu`.
- [ ] Add CTA for Mode unlock: `Apply mode`.

### Insights / Rituals

- [ ] Add `Rituals` block at top of Insights.
- [ ] Render 4 ritual cards.
- [ ] Support ritual states: active / needs integration / needs city / paused / suggested.
- [ ] CTA routing: Connect Music, Connect TV, Set City, Manage, Enable.
- [ ] Show latest ritual outputs if server returns them.

---

## 21. Server implementation checklist

### Scene packs / photo chips

- [ ] Add canonical photo catalog with `packId`, `unlockLevel`, `visibility`, `availability`, `requires`.
- [ ] Validate incoming `photo_request` against user relationship level and platform.
- [ ] Hide/reject spicy mobile requests.
- [ ] Resolve active mode and append mode visual prompt patch.
- [ ] Preserve character visual identity in prompt.
- [ ] Return quota/remaining photo data in photo menu if using server endpoint.

### Rituals

- [ ] Add ritual definitions for the 4 V1 rituals.
- [ ] Add `user_character_rituals` and `ritual_runs` or equivalent.
- [ ] Add rituals endpoint for client rendering.
- [ ] Add enable/pause/manage endpoint.
- [ ] Add scheduler cron.
- [ ] Implement Daily Look generator.
- [ ] Implement Weekly Playlist resolver.
- [ ] Implement Friday Watchlist resolver.
- [ ] Implement City Radar resolver.
- [ ] Add dedup keys and value gates.
- [ ] Route ritual outputs through chat/card delivery.
- [ ] Reuse existing integration contexts where possible.

---

## 22. Deferred / not V1

```text
Spicy mobile category
Late Night DJ
Sunday Reset
Cross-media rituals
Deep weekly reports
Mode-specific special chips
Full server-driven photo menu if Option A is used first
Signature Mode / custom mode
```

---

## 23. Final model

```text
Photo chip   = concrete photo action button.
Scene Pack   = group of chips / upgrades unlocked by level.
Credit Pack  = paid or bonus photo credits.
Generated photo = image result after tapping a chip.
Mode         = global aesthetic patch, unlocked by level or tier.
Tone         = always-available delivery style.
Spicy        = hidden on mobile V1.
Pulse        = unlocks + CTA.
Insights     = rituals + patterns + reports.
Rituals      = recurring useful abilities, not notification spam.
```

Most important rule:

```text
Photo menu should stay fast.
Packs should make progression readable.
Rituals should make the companion useful on a schedule.
```
