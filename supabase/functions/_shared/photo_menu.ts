// supabase/functions/_shared/photo_menu.ts
//
// Photo request menu — subcategories, user messages, and generation instructions.
// Client shows categories → subcategories. On tap → sends user_message to chat.
// Server receives the message + photo_request metadata with category/subcategory.

export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;           // shown in UI
  user_message: string;    // sent as chat message (from user's perspective)
  photo_type: "selfie" | "scene"; // selfie = with reference, scene = no character
  scene_hint: string;      // injected into Claude's selfie/photo tag context
}

export interface PhotoCategory {
  id: string;
  emoji: string;
  label: string;
  tier_required?: "plus" | "pro"; // null = available to all
  subcategories: PhotoSubcategory[];
}

export const PHOTO_MENU: PhotoCategory[] = [
  {
    id: "selfie",
    emoji: "😊",
    label: "Selfie",
    subcategories: [
      { id: "selfie_default", emoji: "📸", label: "Send a selfie", user_message: "скинь селфи", photo_type: "selfie", scene_hint: "casual selfie, natural setting" },
      { id: "selfie_beach", emoji: "🏖", label: "Beach photo", user_message: "есть фото с пляжа?", photo_type: "selfie", scene_hint: "at the beach, ocean behind, sunny" },
      { id: "selfie_party", emoji: "🎉", label: "Party photo", user_message: "покажи фотку с вечеринки", photo_type: "selfie", scene_hint: "at a party, colorful lights, festive atmosphere" },
      { id: "selfie_gym", emoji: "🏋️", label: "Gym photo", user_message: "можно фото из спортзала?", photo_type: "selfie", scene_hint: "at the gym, sporty outfit, post-workout glow" },
      { id: "selfie_rain", emoji: "🌧", label: "In the rain", user_message: "хочу посмотреть фотку под дождём", photo_type: "selfie", scene_hint: "standing in the rain, wet hair, city street, moody" },
      { id: "selfie_rooftop", emoji: "🌆", label: "Rooftop", user_message: "скинь фотку с крыши", photo_type: "selfie", scene_hint: "on a rooftop, city skyline behind, golden hour" },
      { id: "selfie_car", emoji: "🚗", label: "In a car", user_message: "давай фотку в машине", photo_type: "selfie", scene_hint: "sitting in a car, window light, casual" },
      { id: "selfie_sunset", emoji: "🌅", label: "Sunset", user_message: "есть фото с закатом?", photo_type: "selfie", scene_hint: "sunset behind, warm golden light, wind in hair" },
      { id: "selfie_snow", emoji: "❄️", label: "In the snow", user_message: "скинь фотку в снегу", photo_type: "selfie", scene_hint: "in the snow, winter coat, snowflakes falling, cold breath" },
      { id: "selfie_coffee", emoji: "☕", label: "Coffee shop", user_message: "есть фото из кафе?", photo_type: "selfie", scene_hint: "at a cozy café, warm light, coffee cup on table" },
      { id: "selfie_concert", emoji: "🎵", label: "At a concert", user_message: "покажи фотку с концерта", photo_type: "selfie", scene_hint: "at a concert venue, stage lights in background, excited" },
      { id: "selfie_pet", emoji: "🐾", label: "With pet", user_message: "можно фотку с питомцем?", photo_type: "selfie", scene_hint: "holding or sitting with their pet, warm cozy setting" },
      { id: "selfie_morning", emoji: "🌅", label: "Morning", user_message: "хочу посмотреть утреннее фото", photo_type: "selfie", scene_hint: "just woke up, messy hair, morning light, coffee mug" },
      { id: "selfie_night", emoji: "🌙", label: "Night out", user_message: "давай ночную фотку", photo_type: "selfie", scene_hint: "night city, neon lights, dressed up for going out" },
      { id: "selfie_park", emoji: "🌳", label: "In a park", user_message: "есть фото из парка?", photo_type: "selfie", scene_hint: "sitting on a park bench, trees around, dappled sunlight" },
      { id: "selfie_museum", emoji: "🏛", label: "Museum", user_message: "покажи фотку из музея", photo_type: "selfie", scene_hint: "at an art gallery or museum, paintings on wall behind" },
      { id: "selfie_cooking", emoji: "🍳", label: "Cooking", user_message: "можно фотку как готовишь?", photo_type: "selfie", scene_hint: "cooking in the kitchen, apron, messy counter, smiling" },
      { id: "selfie_reading", emoji: "📖", label: "Reading", user_message: "скинь фотку с книгой", photo_type: "selfie", scene_hint: "reading a book, cozy corner, warm lamp light" },
      { id: "selfie_market", emoji: "🛒", label: "At a market", user_message: "есть фото с рынка?", photo_type: "selfie", scene_hint: "at a farmers market, holding flowers or fruit, colorful stalls" },
      { id: "selfie_bike", emoji: "🚲", label: "On a bike", user_message: "покажи фотку на велике", photo_type: "selfie", scene_hint: "on a bicycle, stopped at a street, one foot on ground, city" },
    ],
  },
  {
    id: "outfit",
    emoji: "👗",
    label: "Outfit",
    subcategories: [
      { id: "outfit_default", emoji: "👀", label: "Show your outfit", user_message: "покажи наряд", photo_type: "selfie", scene_hint: "full body shot, standing, showing outfit, mirror or doorway" },
      { id: "outfit_dress", emoji: "👗", label: "In a dress", user_message: "есть фото в платье?", photo_type: "selfie", scene_hint: "full body, wearing an elegant dress, standing" },
      { id: "outfit_jacket", emoji: "🧥", label: "In a jacket", user_message: "покажи фотку в куртке", photo_type: "selfie", scene_hint: "full body, wearing a cool leather or denim jacket, street" },
      { id: "outfit_summer", emoji: "🩳", label: "Summer look", user_message: "можно летний лук?", photo_type: "selfie", scene_hint: "full body, light summer outfit, sunny, bright colors" },
      { id: "outfit_winter", emoji: "🧣", label: "Winter look", user_message: "есть зимнее фото?", photo_type: "selfie", scene_hint: "full body, cozy winter outfit, scarf, coat, cold weather" },
      { id: "outfit_work", emoji: "👔", label: "Work style", user_message: "скинь рабочий стиль", photo_type: "selfie", scene_hint: "full body, professional or smart-casual work outfit" },
      { id: "outfit_evening", emoji: "🎀", label: "Evening look", user_message: "покажи вечерний образ", photo_type: "selfie", scene_hint: "full body, dressed up for evening, elegant, dim lighting" },
      { id: "outfit_home", emoji: "🏠", label: "Home outfit", user_message: "хочу посмотреть домашний лук", photo_type: "selfie", scene_hint: "full body, comfy home clothes, oversized hoodie or sweats" },
      { id: "outfit_street", emoji: "👟", label: "Streetwear", user_message: "давай уличный стиль", photo_type: "selfie", scene_hint: "full body, trendy streetwear, sneakers, urban setting" },
      { id: "outfit_pajamas", emoji: "🛌", label: "Pajamas", user_message: "покажи пижаму", photo_type: "selfie", scene_hint: "full body, cute pajamas, bedroom setting, relaxed" },
      { id: "outfit_sporty", emoji: "🏃", label: "Sporty", user_message: "есть фото в спортивном?", photo_type: "selfie", scene_hint: "full body, athletic wear, leggings or shorts, energetic" },
      { id: "outfit_vintage", emoji: "🎩", label: "Vintage", user_message: "можно фотку в ретро стиле?", photo_type: "selfie", scene_hint: "full body, vintage or retro outfit, old-fashioned charm" },
    ],
  },
  {
    id: "location",
    emoji: "📍",
    label: "Location",
    subcategories: [
      { id: "loc_room", emoji: "🏠", label: "My room", user_message: "покажи свою комнату", photo_type: "scene", scene_hint: "cozy bedroom or living room, personal items, warm lighting, no people" },
      { id: "loc_window", emoji: "🌇", label: "View from window", user_message: "что за вид из окна?", photo_type: "scene", scene_hint: "view through a window, cityscape or nature, atmospheric, no people" },
      { id: "loc_desk", emoji: "💻", label: "My desk", user_message: "можно фотку рабочего места?", photo_type: "scene", scene_hint: "workspace desk with laptop, books, coffee cup, personal touches, no people" },
      { id: "loc_kitchen", emoji: "🍳", label: "My kitchen", user_message: "хочу посмотреть кухню", photo_type: "scene", scene_hint: "cozy kitchen, cooking items, warm lighting, no people" },
      { id: "loc_street_night", emoji: "🌃", label: "My street at night", user_message: "скинь ночную фотку улицы", photo_type: "scene", scene_hint: "night street, streetlights, wet pavement, moody atmosphere, no people" },
      { id: "loc_bookshelf", emoji: "📚", label: "My bookshelf", user_message: "покажи полку с книгами", photo_type: "scene", scene_hint: "bookshelf with many books, cozy reading corner, warm light, no people" },
      { id: "loc_favorite", emoji: "🛋", label: "Favorite spot", user_message: "покажи любимое место", photo_type: "scene", scene_hint: "cozy personal corner, blanket, lamp, plants, lived-in feel, no people" },
      { id: "loc_park", emoji: "🌳", label: "Nearby park", user_message: "что за парк рядом?", photo_type: "scene", scene_hint: "beautiful park path, trees, benches, golden light, no people" },
      { id: "loc_balcony", emoji: "🌆", label: "Balcony view", user_message: "какой вид с балкона?", photo_type: "scene", scene_hint: "balcony with plants, city or nature view, sunset or morning, no people" },
      { id: "loc_cafe", emoji: "☕", label: "Nearby café", user_message: "есть фотка кафешки рядом?", photo_type: "scene", scene_hint: "cozy café interior, coffee cups, pastries, warm light, no people" },
    ],
  },
  {
    id: "spicy",
    emoji: "🔒",
    label: "Spicy",
    tier_required: "plus",
    subcategories: [
      { id: "spicy_beach", emoji: "🏖", label: "Beach / bikini", user_message: "есть фотки с пляжа?", photo_type: "selfie", scene_hint: "at the beach in a bikini or swimwear, ocean, sunny, confident pose" },
      { id: "spicy_bed", emoji: "🌙", label: "Before bed", user_message: "можно фото перед сном?", photo_type: "selfie", scene_hint: "in bed, wearing lingerie or silk top, dim warm light, relaxed" },
      { id: "spicy_shower", emoji: "🚿", label: "After shower", user_message: "скинь фотку после душа", photo_type: "selfie", scene_hint: "after shower, wrapped in towel, wet hair, steamy bathroom" },
      { id: "spicy_swimwear", emoji: "🩱", label: "Swimwear", user_message: "покажи фотку в купальнике", photo_type: "selfie", scene_hint: "wearing stylish swimwear, pool or beach setting, confident" },
      { id: "spicy_bold", emoji: "🔥", label: "Something bold", user_message: "хочу посмотреть что-нибудь дерзкое", photo_type: "selfie", scene_hint: "bold and confident pose, revealing but tasteful outfit, moody lighting" },
      { id: "spicy_spa", emoji: "🛁", label: "Spa / bath", user_message: "есть фото из spa?", photo_type: "selfie", scene_hint: "at a spa or in a bath, bubbles, candles, relaxed and glowing" },
      { id: "spicy_sun", emoji: "☀️", label: "Sunbathing", user_message: "можно фото загораешь?", photo_type: "selfie", scene_hint: "sunbathing, swimwear, lying on a beach towel or lounge, golden sun" },
      { id: "spicy_morning", emoji: "💤", label: "Morning in bed", user_message: "скинь утреннее фото в постели", photo_type: "selfie", scene_hint: "just woke up in bed, sheets, messy hair, soft morning light, intimate" },
    ],
  },
];

/**
 * Find subcategory by ID. Returns category + subcategory.
 */
export function findSubcategory(subcategoryId: string): { category: PhotoCategory; sub: PhotoSubcategory } | null {
  for (const cat of PHOTO_MENU) {
    const sub = cat.subcategories.find((s) => s.id === subcategoryId);
    if (sub) return { category: cat, sub };
  }
  return null;
}
