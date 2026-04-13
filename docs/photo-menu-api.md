# Photo Menu API

## Как работает

1. Клиент показывает меню из 4 категорий: Selfie, Outfit, Location, Spicy
2. Юзер тапает категорию — видит подкатегории (5-6 рандомных при каждом открытии)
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

- При каждом открытии меню показывать **5-6 рандомных** подкатегорий из каждой категории
- Не все сразу — слишком много

## Запрос от клиента

При тапе на подкатегорию клиент отправляет в chat-stream:

```json
{
  "content": "can I see a beach photo?",
  "character_id": "lena",
  "photo_request": {
    "category": "selfie",
    "subcategory": "selfie_beach",
    "scene_hint": "at the beach, ocean behind, sunny"
  }
}
```

`content` — локализованное сообщение, показывается в чате как сообщение юзера.
`photo_request` скрыт — используется сервером для scene context.

## Категории

### 😊 Selfie (с reference image, персонаж в кадре)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| selfie_default | Send a selfie | Send me a selfie | скинь селфи |
| selfie_beach | Beach photo | Can I see a beach photo? | есть фото с пляжа? |
| selfie_party | Party photo | Show me a party photo | покажи фотку с вечеринки |
| selfie_gym | Gym photo | Got any gym photos? | можно фото из спортзала? |
| selfie_rain | In the rain | I want to see a photo in the rain | хочу посмотреть фотку под дождём |
| selfie_rooftop | Rooftop | Send me a rooftop photo | скинь фотку с крыши |
| selfie_car | In a car | Send me a photo in a car | скинь фотку в машине |
| selfie_sunset | Sunset | Got a sunset photo? | есть фото с закатом? |
| selfie_snow | In the snow | Send me a photo in the snow | скинь фотку в снегу |
| selfie_coffee | Coffee shop | Got a coffee shop photo? | есть фото из кафе? |
| selfie_concert | At a concert | Got a concert photo? | есть фото с концерта? |
| selfie_pet | With {pet_name} | Can I see a photo with {pet_name}? | можно фотку с {pet_name}? |
| selfie_morning | Morning | I want to see a morning photo | хочу посмотреть утреннее фото |
| selfie_night | Night out | Send me a night photo | давай ночную фотку |
| selfie_park | In a park | Got a park photo? | есть фото из парка? |
| selfie_museum | Museum | Show me a museum photo | покажи фотку из музея |
| selfie_market | At a market | Got a market photo? | можно фото с рынка? |
| selfie_bar | At a bar | Send me a bar photo | давай фотку из бара |
| selfie_fitting | Fitting room | Got a fitting room photo? | есть фото из примерочной? |
| selfie_airport | Airport | Show me an airport photo | покажи фотку из аэропорта |

### 👗 Outfit (с reference image, full body)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| outfit_default | Show your outfit | Show me your outfit | покажи наряд |
| outfit_dress | In a dress | Can I see a photo in a dress? | можно фото в платье? |
| outfit_suit | In a suit | Send me a photo in a suit | скинь фотку в костюме |
| outfit_sporty | Sporty | Got a sporty photo? | есть фото в спортивном? |
| outfit_pajamas | Pajamas | Show me your pajamas | покажи пижаму |
| outfit_jacket | In a jacket | I want to see a photo in a jacket | хочу посмотреть фотку в куртке |
| outfit_evening | Evening look | Send me an evening look | давай фотку в вечернем |
| outfit_home | Home outfit | Got a home outfit photo? | есть фото в домашнем? |
| outfit_oversize | Oversize | Send me an oversize photo | скинь фотку в oversize |
| outfit_street | Streetwear | Show me your streetwear | покажи уличный стиль |
| outfit_summer | Summer look | Can I see a summer look? | можно летний лук? |
| outfit_winter | Winter look | Got a winter photo? | есть зимнее фото? |
| outfit_work | Work style | Send me your work style | скинь рабочий стиль |
| outfit_jeans | Jeans | Show me a photo in jeans | покажи фотку в джинсах |
| outfit_skirt | Skirt | I want to see a skirt look | хочу посмотреть в юбке |
| outfit_heels | Heels | Send me a photo in heels | давай фотку на каблуках |
| outfit_sneakers | Sneakers | Got a photo in sneakers? | есть фотку в кедах? |
| outfit_fur | Fur coat | Send me a fur coat photo | скинь фотку в шубе |
| outfit_evening_style | Evening style | Show me your evening style | покажи вечерний образ |
| outfit_hoodie | Hoodie | Can I see a hoodie photo? | можно фотку в худи? |

### 📍 Location (без reference, только сцена, NO people)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| loc_room | My room | Show me your room | покажи свою комнату |
| loc_window | View from window | What's the view from your window? | что за вид из окна? |
| loc_desk | My desk | Can I see your desk? | можно фотку рабочего места? |
| loc_kitchen | My kitchen | I want to see your kitchen | хочу посмотреть кухню |
| loc_street_night | My street at night | Send me a night street photo | скинь ночную фотку улицы |
| loc_bookshelf | My bookshelf | Show me your bookshelf | покажи полку с книгами |
| loc_favorite | Favorite spot | Show me your favorite spot | покажи любимое место |
| loc_park | Nearby park | What park is nearby? | что за парк рядом? |

### 🔒 Spicy (с reference, plus/pro only)

| ID | Label (EN) | Message (EN) | Message (RU) |
|----|-----------|-------------|-------------|
| spicy_beach | Beach / bikini | Got beach photos? | есть фотки с пляжа? |
| spicy_bed | Before bed | Can I see a bedtime photo? | можно фото перед сном? |
| spicy_shower | After shower | Send me an after shower photo | скинь фотку после душа |
| spicy_swimwear | Swimwear | Show me a swimwear photo | покажи фотку в купальнике |
| spicy_bold | Something bold | I want to see something bold | хочу посмотреть что-нибудь дерзкое |
| spicy_spa | Spa / bath | Got a spa photo? | есть фото из spa? |
| spicy_sun | Sunbathing | Can I see a sunbathing photo? | можно фото загораешь? |
| spicy_morning | Morning in bed | Send me a morning bed photo | скинь утреннее фото в постели |

## Tier gating

- **Selfie, Full Look, Location** — доступны всем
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
