# Photo Menu v2 — Client Migration Spec

## Summary

Photo menu v2 replaces the 4-category tag-style menu with a 5-category vibe-based system. Labels are rewritten from dry tags ("My kitchen", "Hoodie") to natural photo requests ("In the kitchen", "Cozy look"). New **Mood** category added.

## New Categories

| # | ID | Emoji | Label | Color hint | tier_required |
|---|---|---|---|---|---|
| 1 | `selfie` | 📸 | Selfie | pink/magenta | - |
| 2 | `outfit` | 👗 | Outfit | purple | - |
| 3 | `place` | 📍 | Place | blue/teal | - |
| 4 | `mood` | 💭 | Mood | amber/warm | - |
| 5 | `spicy` | 🔒 | Spicy | red/coral | plus |

**Rename:** `location` → `place`
**New:** `mood` category

## UI Guidelines

- Show **first 8-10 subcategories** per category on screen
- Remaining items behind **"More..."** button
- No wall of tags — keep it scannable
- Labels should feel like something you'd actually say, not a filter tag

## Subcategories — Full List

### 📸 Selfie

Top 10 (shown by default):

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 1 | selfie_mirror | 🪞 | Mirror selfie | Зеркальное селфи | Send me a mirror selfie | скинь зеркальное селфи |
| 2 | selfie_woke_up | 😴 | Just woke up | Только проснулась | Show me a just woke up photo | покажи как только проснулась |
| 3 | selfie_night_out | 🌙 | Night out | Ночная прогулка | Send me a night out photo | давай фотку с ночной прогулки |
| 4 | selfie_golden_hour | 🌅 | Golden hour | Золотой час | Got a golden hour photo? | есть фото в золотой час? |
| 5 | selfie_concert | 🎵 | At a concert | На концерте | Show me a concert photo | покажи фотку с концерта |
| 6 | selfie_rain | 🌧 | In the rain | Под дождём | I want to see a rainy photo | хочу посмотреть фотку под дождём |
| 7 | selfie_cafe | ☕ | At a cafe | В кафе | Got a cafe photo? | есть фото из кафе? |
| 8 | selfie_car | 🚗 | In the car | В машине | Send me a car selfie | давай фотку в машине |
| 9 | selfie_cozy_home | 🏠 | Cozy at home | Уютно дома | Send me a cozy home photo | скинь уютную фотку дома |
| 10 | selfie_late_night | 🌃 | Late night selfie | Позднее селфи | Show me a late night selfie | покажи позднее селфи |

More... (hidden by default):

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 11 | selfie_no_makeup | ✨ | No makeup | Без макияжа | Can I see a no makeup photo? | можно фотку без макияжа? |
| 12 | selfie_messy_hair | 💇 | Messy hair | Растрёпанные волосы | Show me a messy hair photo | покажи фотку с растрёпанными волосами |
| 13 | selfie_before_going_out | 🚪 | Before going out | Перед выходом | Send me a pre-going-out selfie | скинь фотку перед выходом |
| 14 | selfie_after_gym | 🏋️ | After gym | После тренировки | Got a post-gym photo? | есть фото после тренировки? |
| 15 | selfie_in_bed | 🛏 | In bed | В кровати | Show me a photo in bed | покажи фотку в кровати |
| 16 | selfie_walk | 🚶 | On a walk | На прогулке | Send me a walking selfie | скинь фотку с прогулки |
| 17 | selfie_windy | 💨 | Windy day | Ветреный день | Got a windy day photo? | есть фото в ветреный день? |
| 18 | selfie_tired | 😩 | Tired face | Уставшее лицо | Show me your tired face | покажи уставшее лицо |
| 19 | selfie_haircut | 💈 | Fresh haircut | Новая стрижка | Show me your new haircut | скинь фотку с новой стрижкой |
| 20 | selfie_pet | 🐾 | With pet | С питомцем | Can I see a photo with your pet? | можно фотку с питомцем? |

### 👗 Outfit

Top 10 (shown by default):

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 1 | outfit_today | 👀 | Today's outfit | Сегодняшний наряд | Show me today's outfit | покажи сегодняшний наряд |
| 2 | outfit_streetwear | 👟 | Streetwear fit | Уличный стиль | Show me your streetwear | давай уличный стиль |
| 3 | outfit_date_night | 🌹 | Date night look | Образ для свидания | Show me your date night look | покажи образ для свидания |
| 4 | outfit_cozy | 🧸 | Cozy look | Уютный лук | Send me a cozy look | скинь уютный лук |
| 5 | outfit_sporty | 🏃 | Sporty fit | Спортивный лук | Got a sporty photo? | есть фото в спортивном? |
| 6 | outfit_dress | 👗 | In a dress | В платье | Can I see a dress photo? | можно фото в платье? |
| 7 | outfit_suit | 🤵 | In a suit | В костюме | Show me a suit photo | покажи фотку в костюме |
| 8 | outfit_all_black | 🖤 | All black fit | Тотал блэк | Send me an all-black fit | скинь тотал блэк |
| 9 | outfit_oversized | 🧥 | Oversized look | Оверсайз лук | Show me an oversized look | покажи оверсайз лук |
| 10 | outfit_party | 🎉 | Party look | Образ для вечеринки | Send me a party look | давай образ для вечеринки |

More...:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 11 | outfit_casual | 👕 | Casual look | Повседневный лук | Show me a casual look | скинь повседневный лук |
| 12 | outfit_summer | ☀️ | Summer outfit | Летний лук | Can I see a summer outfit? | можно летний лук? |
| 13 | outfit_winter | 🧣 | Winter outfit | Зимний образ | Got a winter outfit? | есть зимний образ? |
| 14 | outfit_home | 🛋 | Home outfit | Домашний лук | Show me your home look | покажи домашний лук |
| 15 | outfit_elegant | 🎀 | Elegant look | Элегантный образ | Send me an elegant look | скинь элегантный образ |
| 16 | outfit_minimal | ◻️ | Minimal look | Минималистичный лук | Show me a minimal look | покажи минималистичный лук |
| 17 | outfit_office | 👔 | Office look | Рабочий стиль | Send me your work style | давай рабочий стиль |
| 18 | outfit_vintage | 🎩 | Vintage look | Ретро стиль | Can I see a vintage look? | можно фото в ретро стиле? |

### 📍 Place

Top 10:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 1 | place_room | 🏠 | In my room | Моя комната | Show me your room | покажи свою комнату |
| 2 | place_desk | 💻 | At my desk | Рабочее место | Can I see your desk? | можно фотку рабочего места? |
| 3 | place_kitchen | 🍳 | In the kitchen | Кухня | Show me the kitchen | покажи кухню |
| 4 | place_window | 🌇 | View from my window | Вид из окна | What's the view from your window? | что за вид из окна? |
| 5 | place_favorite | 💛 | My favorite spot | Любимое место | Show me your favorite spot | покажи любимое место |
| 6 | place_park | 🌳 | At the park | В парке | What park is nearby? | что за парк рядом? |
| 7 | place_mirror | 🪞 | Bathroom mirror | Ванная | Show me your bathroom | покажи ванную |
| 8 | place_balcony | 🌆 | Balcony view | Вид с балкона | What's the balcony view? | какой вид с балкона? |
| 9 | place_street_night | 🌃 | My street at night | Ночная улица | Send me a night street photo | скинь ночную фотку улицы |
| 10 | place_cozy_corner | 🛋 | Cozy corner | Уютный уголок | Show me your cozy corner | покажи уютный уголок |

More...:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 11 | place_bed | 🛏 | My bed | Моя кровать | Show me your bed | покажи свою кровать |
| 12 | place_living_room | 🏡 | Living room | Гостиная | Can I see your living room? | можно фото гостиной? |
| 13 | place_cafe | ☕ | Nearby cafe | Кафе рядом | Got a photo of a nearby cafe? | есть фотка кафешки рядом? |
| 14 | place_train | 🚂 | On the train | В поезде | Send me a train photo | скинь фотку из поезда |
| 15 | place_workspace | 🎨 | My workspace | Рабочее пространство | Show me where you work | покажи где работаешь |

### 💭 Mood (NEW)

Top 10:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 1 | mood_cute | 🥰 | Feeling cute | Чувствую себя мило | Show me a cute photo | покажи милое фото |
| 2 | mood_attention | 👉 | Need attention | Нужно внимание | Need attention, send a photo | нужно внимание, скинь фотку |
| 3 | mood_rainy | 🌧 | Rainy mood | Дождливое настроение | Show me a rainy mood photo | покажи дождливое настроение |
| 4 | mood_chaotic | 🌀 | Chaotic mood | Хаотичное настроение | Show me chaotic mood | покажи хаотичное настроение |
| 5 | mood_romantic | 💕 | Romantic mood | Романтичное настроение | I want a romantic photo | хочу романтичное фото |
| 6 | mood_cant_sleep | 🌙 | Can't sleep | Не спится | Can't sleep, send me a photo | не спится, скинь фотку |
| 7 | mood_bored | 😐 | Bored | Скучно | Bored, show me a photo | скучно, покажи фотку |
| 8 | mood_main_character | 🎬 | Main character mood | Настроение главного героя | Show me a main character photo | покажи фотку в стиле главного героя |
| 9 | mood_soft | 🕊 | Soft mood | Нежное настроение | Show me a soft photo | покажи нежное фото |
| 10 | mood_low_energy | 🔋 | Low energy | Нет сил | No energy, send a photo | нет сил, скинь фотку |

More...:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 11 | mood_silly | 🤪 | Silly mood | Дурашливое настроение | Show me a silly photo | покажи дурашливое фото |
| 12 | mood_lonely | 🌌 | Lonely hours | Одинокие часы | Feeling lonely, show me a photo | одиноко, покажи фотку |
| 13 | mood_hot | 🔥 | Feeling hot | Горячее настроение | Show me a hot photo | покажи горячее фото |
| 14 | mood_melancholy | 🎭 | Melancholy | Меланхолия | Show me a melancholy photo | покажи меланхоличное фото |

### 🔒 Spicy (plus/pro only)

All 10:

| # | ID | Emoji | Label EN | Label RU | user_message EN | user_message RU |
|---|---|---|---|---|---|---|
| 1 | spicy_before_bed | 🌙 | Before bed | Перед сном | Can I see a bedtime photo? | можно фото перед сном? |
| 2 | spicy_in_bed | 🛏 | In bed | В постели | Send me a photo in bed | скинь фотку в постели |
| 3 | spicy_soft | 🕊 | Soft spicy | Нежно-дерзкое | I want a softly bold photo | хочу нежно-дерзкое фото |
| 4 | spicy_shower | 🚿 | Just out of the shower | После душа | Send me an after shower photo | скинь фотку после душа |
| 5 | spicy_towel | 🛁 | Wrapped in a towel | В полотенце | Show me a towel photo | покажи фотку в полотенце |
| 6 | spicy_teasing | 😏 | A little teasing | Немного дерзкое | I want something a little teasing | хочу немного дерзкое фото |
| 7 | spicy_swimwear | 🩱 | Swimwear | В купальнике | Show me a swimwear photo | покажи фотку в купальнике |
| 8 | spicy_beach | 🏖 | Beach look | Пляжный лук | Got beach photos? | есть фотки с пляжа? |
| 9 | spicy_spa | ♨️ | Spa mood | Spa настроение | Got a spa photo? | есть фото из spa? |
| 10 | spicy_eyes_only | 🔐 | One for your eyes only | Только для тебя | Show me a photo just for me | покажи фото только для меня |

## Migration from v1

### ID Changes

Old client IDs are supported on the server via alias map. New client should use new IDs:

| Old ID (v1) | New ID (v2) |
|---|---|
| selfie_default | selfie_mirror |
| selfie_morning | selfie_woke_up |
| selfie_night | selfie_night_out |
| selfie_sunset | selfie_golden_hour |
| selfie_coffee | selfie_cafe |
| selfie_gym | selfie_after_gym |
| outfit_default | outfit_today |
| outfit_street | outfit_streetwear |
| outfit_evening | outfit_elegant |
| outfit_jacket | outfit_casual |
| outfit_work | outfit_office |
| outfit_pajamas | outfit_home |
| loc_room | place_room |
| loc_window | place_window |
| loc_desk | place_desk |
| loc_kitchen | place_kitchen |
| loc_street_night | place_street_night |
| loc_bookshelf | place_cozy_corner |
| loc_favorite | place_favorite |
| loc_park | place_park |
| loc_balcony | place_balcony |
| loc_cafe | place_cafe |
| spicy_bed | spicy_before_bed |
| spicy_bold | spicy_teasing |
| spicy_sun | spicy_beach |
| spicy_morning | spicy_in_bed |

### Removed subcategories (no direct equivalent)

These v1 IDs existed but have been consolidated or removed:
- `selfie_beach`, `selfie_party`, `selfie_bike`, `selfie_cooking`, `selfie_reading`, `selfie_market` — too specific, consolidated into broader options
- `selfie_rooftop`, `selfie_snow`, `selfie_museum` — low engagement, removed
- `outfit_jeans`, `outfit_skirt`, `outfit_heels`, `outfit_sneakers`, `outfit_hoodie`, `outfit_fur` — too item-specific, replaced by look-based options
- `outfit_evening_style` — merged into `outfit_elegant`
- `loc_bookshelf` — merged into `place_cozy_corner`

### Category rename

- `location` category → `place` (change category ID in photo_request)
- Server accepts both `location` and `place` for backward compatibility

### ARB file updates needed

Update `app_en.arb` and `app_ru.arb` with all new labels and messages from the tables above. Remove old keys for deleted subcategories.

### Flutter code changes

1. Update photo menu model to include `mood` category
2. Replace all `loc_*` IDs with `place_*`
3. Update category enum (add `place`, `mood`)
4. Update tier gating — Mood is free, not gated
5. Update "More..." threshold to 8-10 items per category
