# Photo Menu API

## Как работает

1. Клиент показывает меню из 4 категорий
2. Юзер тапает категорию → видит подкатегории
3. Юзер тапает подкатегорию → в чат отправляется `user_message`
4. Сервер получает сообщение + `photo_request` в metadata
5. Claude генерирует ответ с фото-тегом, используя `scene_hint`
6. Фото генерируется через Qwen/Gemini

## Запрос от клиента

При тапе на подкатегорию клиент отправляет в chat-stream:

```json
{
  "content": "есть фото с пляжа?",
  "character_id": "lena",
  "photo_request": {
    "category": "selfie",
    "subcategory": "selfie_beach",
    "scene_hint": "at the beach, ocean behind, sunny"
  }
}
```

`user_message` показывается в чате как сообщение юзера.
`photo_request` скрыт — используется сервером для scene context.

## Категории

### 😊 Selfie (с reference image, персонаж в кадре)

| ID | Label | Сообщение в чат |
|----|-------|----------------|
| selfie_default | Send a selfie | скинь селфи |
| selfie_beach | Beach photo | есть фото с пляжа? |
| selfie_party | Party photo | покажи фотку с вечеринки |
| selfie_gym | Gym photo | можно фото из спортзала? |
| selfie_rain | In the rain | хочу посмотреть фотку под дождём |
| selfie_rooftop | Rooftop | скинь фотку с крыши |
| selfie_car | In a car | давай фотку в машине |
| selfie_sunset | Sunset | есть фото с закатом? |
| selfie_snow | In the snow | скинь фотку в снегу |
| selfie_coffee | Coffee shop | есть фото из кафе? |
| selfie_concert | At a concert | покажи фотку с концерта |
| selfie_pet | With pet | можно фотку с питомцем? |
| selfie_morning | Morning | хочу посмотреть утреннее фото |
| selfie_night | Night out | давай ночную фотку |
| selfie_park | In a park | есть фото из парка? |
| selfie_museum | Museum | покажи фотку из музея |
| selfie_cooking | Cooking | можно фотку как готовишь? |
| selfie_reading | Reading | скинь фотку с книгой |
| selfie_market | At a market | есть фото с рынка? |
| selfie_bike | On a bike | покажи фотку на велике |

### 👗 Outfit (с reference image, full body)

| ID | Label | Сообщение в чат |
|----|-------|----------------|
| outfit_default | Show your outfit | покажи наряд |
| outfit_dress | In a dress | есть фото в платье? |
| outfit_jacket | In a jacket | покажи фотку в куртке |
| outfit_summer | Summer look | можно летний лук? |
| outfit_winter | Winter look | есть зимнее фото? |
| outfit_work | Work style | скинь рабочий стиль |
| outfit_evening | Evening look | покажи вечерний образ |
| outfit_home | Home outfit | хочу посмотреть домашний лук |
| outfit_street | Streetwear | давай уличный стиль |
| outfit_pajamas | Pajamas | покажи пижаму |
| outfit_sporty | Sporty | есть фото в спортивном? |
| outfit_vintage | Vintage | можно фотку в ретро стиле? |

### 📍 Location (без reference, только сцена, NO people)

| ID | Label | Сообщение в чат |
|----|-------|----------------|
| loc_room | My room | покажи свою комнату |
| loc_window | View from window | что за вид из окна? |
| loc_desk | My desk | можно фотку рабочего места? |
| loc_kitchen | My kitchen | хочу посмотреть кухню |
| loc_street_night | My street at night | скинь ночную фотку улицы |
| loc_bookshelf | My bookshelf | покажи полку с книгами |
| loc_favorite | Favorite spot | покажи любимое место |
| loc_park | Nearby park | что за парк рядом? |
| loc_balcony | Balcony view | какой вид с балкона? |
| loc_cafe | Nearby café | есть фотка кафешки рядом? |

### 🔒 Spicy (с reference, plus/pro only)

| ID | Label | Сообщение в чат |
|----|-------|----------------|
| spicy_beach | Beach / bikini | есть фотки с пляжа? |
| spicy_bed | Before bed | можно фото перед сном? |
| spicy_shower | After shower | скинь фотку после душа |
| spicy_swimwear | Swimwear | покажи фотку в купальнике |
| spicy_bold | Something bold | хочу посмотреть что-нибудь дерзкое |
| spicy_spa | Spa / bath | есть фото из spa? |
| spicy_sun | Sunbathing | можно фото загораешь? |
| spicy_morning | Morning in bed | скинь утреннее фото в постели |

## Tier gating

- **Selfie, Outfit, Location** — доступны всем
- **Spicy** — только plus и pro. Клиент показывает 🔒 и предлагает апгрейд

## Клиент: что показывать

При каждом открытии меню показывать **5-6 рандомных** подкатегорий из каждой категории. Не все 20 сразу — слишком много.

## Языки

Сообщения в чат написаны на русском. Клиент определяет язык юзера и использует соответствующий `user_message`. Если нужен английский — сервер может отдавать локализованные варианты.
