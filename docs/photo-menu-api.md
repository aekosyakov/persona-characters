# Photo Menu API v2

## Как работает

1. Клиент показывает меню из 5 категорий: Selfie, Outfit, Place, Mood, Spicy
2. Юзер тапает категорию — видит подкатегории (8-10 топовых, остальные в More...)
3. Юзер тапает подкатегорию — в чат отправляется локализованное `user_message`
4. Сервер получает сообщение + `photo_request` в metadata
5. Claude генерирует ответ с фото-тегом, используя `scene_hint`
6. Фото генерируется через Qwen/Gemini

## Реализация на клиенте

### Хардкод + Локализация

- Все категории и подкатегории **захардкожены** в клиенте (не загружаются с сервера)
- Каждый label и user_message **локализованы** через ARB файлы (`app_en.arb` / `app_ru.arb`)
- При тапе подкатегории в чат **подставляется** локализованное сообщение как обычное сообщение юзера
- Динамические плейсхолдеры (`{pet_name}`) подставляются из данных юзера

### Показ в меню

- Первые **8-10 подкатегорий** показываются сразу
- Остальные доступны через **More...** кнопку
- Не все сразу — стена тегов убивает конверсию

## Запрос от клиента

При тапе на подкатегорию клиент отправляет в chat-stream:

```json
{
  "content": "скинь зеркальное селфи",
  "character_id": "lena",
  "photo_request": {
    "category": "selfie",
    "subcategory": "selfie_mirror",
    "scene_hint": "mirror selfie in a bathroom, warm light"
  }
}
```

`content` — локализованное сообщение, показывается в чате как сообщение юзера.
`photo_request` скрыт — используется сервером для scene context.

## Категории

### 📸 Selfie (с reference image, персонаж в кадре)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| selfie_mirror | Mirror selfie | Send me a mirror selfie | скинь зеркальное селфи |
| selfie_woke_up | Just woke up | Show me a just woke up photo | покажи как только проснулась |
| selfie_night_out | Night out | Send me a night out photo | давай фотку с ночной прогулки |
| selfie_golden_hour | Golden hour | Got a golden hour photo? | есть фото в золотой час? |
| selfie_concert | At a concert | Show me a concert photo | покажи фотку с концерта |
| selfie_rain | In the rain | I want to see a rainy photo | хочу посмотреть фотку под дождём |
| selfie_cafe | At a cafe | Got a cafe photo? | есть фото из кафе? |
| selfie_car | In the car | Send me a car selfie | давай фотку в машине |
| selfie_cozy_home | Cozy at home | Send me a cozy home photo | скинь уютную фотку дома |
| selfie_late_night | Late night selfie | Show me a late night selfie | покажи позднее селфи |
| selfie_no_makeup | No makeup | Can I see a no makeup photo? | можно фотку без макияжа? |
| selfie_messy_hair | Messy hair | Show me a messy hair photo | покажи фотку с растрёпанными волосами |
| selfie_before_going_out | Before going out | Send me a pre-going-out selfie | скинь фотку перед выходом |
| selfie_after_gym | After gym | Got a post-gym photo? | есть фото после тренировки? |
| selfie_in_bed | In bed | Show me a photo in bed | покажи фотку в кровати |
| selfie_walk | On a walk | Send me a walking selfie | скинь фотку с прогулки |
| selfie_windy | Windy day | Got a windy day photo? | есть фото в ветреный день? |
| selfie_tired | Tired face | Show me your tired face | покажи уставшее лицо |
| selfie_haircut | Fresh haircut | Show me your new haircut | скинь фотку с новой стрижкой |
| selfie_pet | With pet | Can I see a photo with your pet? | можно фотку с питомцем? |

### 👗 Outfit (с reference image, full body)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| outfit_today | Today's outfit | Show me today's outfit | покажи сегодняшний наряд |
| outfit_streetwear | Streetwear fit | Show me your streetwear | давай уличный стиль |
| outfit_date_night | Date night look | Show me your date night look | покажи образ для свидания |
| outfit_cozy | Cozy look | Send me a cozy look | скинь уютный лук |
| outfit_sporty | Sporty fit | Got a sporty photo? | есть фото в спортивном? |
| outfit_dress | In a dress | Can I see a dress photo? | можно фото в платье? |
| outfit_suit | In a suit | Show me a suit photo | покажи фотку в костюме |
| outfit_all_black | All black fit | Send me an all-black fit | скинь тотал блэк |
| outfit_oversized | Oversized look | Show me an oversized look | покажи оверсайз лук |
| outfit_party | Party look | Send me a party look | давай образ для вечеринки |
| outfit_casual | Casual look | Show me a casual look | скинь повседневный лук |
| outfit_summer | Summer outfit | Can I see a summer outfit? | можно летний лук? |
| outfit_winter | Winter outfit | Got a winter outfit? | есть зимний образ? |
| outfit_home | Home outfit | Show me your home look | покажи домашний лук |
| outfit_elegant | Elegant look | Send me an elegant look | скинь элегантный образ |
| outfit_minimal | Minimal look | Show me a minimal look | покажи минималистичный лук |
| outfit_office | Office look | Send me your work style | давай рабочий стиль |
| outfit_vintage | Vintage look | Can I see a vintage look? | можно фото в ретро стиле? |

### 📍 Place (без reference, только сцена, NO people)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| place_room | In my room | Show me your room | покажи свою комнату |
| place_desk | At my desk | Can I see your desk? | можно фотку рабочего места? |
| place_kitchen | In the kitchen | Show me the kitchen | покажи кухню |
| place_window | View from my window | What's the view from your window? | что за вид из окна? |
| place_favorite | My favorite spot | Show me your favorite spot | покажи любимое место |
| place_park | At the park | What park is nearby? | что за парк рядом? |
| place_mirror | Bathroom mirror | Show me your bathroom | покажи ванную |
| place_balcony | Balcony view | What's the balcony view? | какой вид с балкона? |
| place_street_night | My street at night | Send me a night street photo | скинь ночную фотку улицы |
| place_cozy_corner | Cozy corner | Show me your cozy corner | покажи уютный уголок |
| place_bed | My bed | Show me your bed | покажи свою кровать |
| place_living_room | Living room | Can I see your living room? | можно фото гостиной? |
| place_cafe | Nearby cafe | Got a photo of a nearby cafe? | есть фотка кафешки рядом? |
| place_train | On the train | Send me a train photo | скинь фотку из поезда |
| place_workspace | My workspace | Show me where you work | покажи где работаешь |

### 💭 Mood (с reference image, эмоциональный контекст)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| mood_cute | Feeling cute | Show me a cute photo | покажи милое фото |
| mood_attention | Need attention | Need attention, send a photo | нужно внимание, скинь фотку |
| mood_rainy | Rainy mood | Show me a rainy mood photo | покажи дождливое настроение |
| mood_chaotic | Chaotic mood | Show me chaotic mood | покажи хаотичное настроение |
| mood_romantic | Romantic mood | I want a romantic photo | хочу романтичное фото |
| mood_cant_sleep | Can't sleep | Can't sleep, send me a photo | не спится, скинь фотку |
| mood_bored | Bored | Bored, show me a photo | скучно, покажи фотку |
| mood_main_character | Main character mood | Show me a main character photo | покажи фотку в стиле главного героя |
| mood_soft | Soft mood | Show me a soft photo | покажи нежное фото |
| mood_low_energy | Low energy | No energy, send a photo | нет сил, скинь фотку |
| mood_silly | Silly mood | Show me a silly photo | покажи дурашливое фото |
| mood_lonely | Lonely hours | Feeling lonely, show me a photo | одиноко, покажи фотку |
| mood_hot | Feeling hot | Show me a hot photo | покажи горячее фото |
| mood_melancholy | Melancholy | Show me a melancholy photo | покажи меланхоличное фото |

### 🔒 Spicy (с reference, plus/pro only)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| spicy_before_bed | Before bed | Can I see a bedtime photo? | можно фото перед сном? |
| spicy_in_bed | In bed | Send me a photo in bed | скинь фотку в постели |
| spicy_soft | Soft spicy | I want a softly bold photo | хочу нежно-дерзкое фото |
| spicy_shower | Just out of the shower | Send me an after shower photo | скинь фотку после душа |
| spicy_towel | Wrapped in a towel | Show me a towel photo | покажи фотку в полотенце |
| spicy_teasing | A little teasing | I want something a little teasing | хочу немного дерзкое фото |
| spicy_swimwear | Swimwear | Show me a swimwear photo | покажи фотку в купальнике |
| spicy_beach | Beach look | Got beach photos? | есть фотки с пляжа? |
| spicy_spa | Spa mood | Got a spa photo? | есть фото из spa? |
| spicy_eyes_only | One for your eyes only | Show me a photo just for me | покажи фото только для меня |

## Tier gating

- **Selfie, Outfit, Place, Mood** — доступны всем
- **Spicy** — только plus и pro. Клиент показывает 🔒 и предлагает апгрейд

## Динамические плейсхолдеры

| Placeholder | Источник | Пример |
|------------|---------|--------|
| `{pet_name}` | Character memories (тип `pet`) или user profile | "With Luna", "с Барсиком" |

Если `{pet_name}` неизвестно — пункт скрывается из меню.

## Языки

- Все labels и messages локализованы через ARB файлы
- Клиент определяет язык юзера и использует соответствующий `user_message`
- Messages — разговорные, естественные фразы (не формальные)
