// supabase/functions/_shared/photo_menu.ts
//
// Photo request menu v2 — categories, subcategories, and generation context.
// Client shows categories → subcategories. On tap → sends user_message to chat.
// Server receives the message + photo_request metadata with category/subcategory.
//
// v2: 5 categories (Selfie, Outfit, Place, Mood, Spicy), vibe-based labels,
//     natural photo requests instead of dry tags.

// ═══════════════════════════════════════════════════════════════════════════
// SCENE PACKS (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type PackId =
  | "base"      | "night"      | "weather"  | "style"
  | "cozy"      | "date"       | "vibe"     | "real"
  | "active"    | "daily_life" | "party"    | "cinematic";

export interface ScenePack {
  id: PackId;
  name: string;
  nameRu: string;
  icon: string;
  unlockLevel: number;
  description: string;
  descriptionRu: string;
}

export const SCENE_PACKS: readonly ScenePack[] = [
  { id: "base",       name: "Base",            nameRu: "База",          icon: "🌟",
    unlockLevel: 1,  description: "Starter set, always available",
    descriptionRu: "Стартовый набор, всегда доступен" },
  { id: "night",      name: "Night Pack",      nameRu: "Ночной пак",     icon: "🌙",
    unlockLevel: 5,  description: "After-dark, insomnia, night city",
    descriptionRu: "Поздние часы, бессонница, ночной город" },
  { id: "weather",    name: "Weather Pack",    nameRu: "Погода пак",     icon: "🌧",
    unlockLevel: 10, description: "Atmosphere, light, weather",
    descriptionRu: "Атмосфера, свет, погода" },
  { id: "style",      name: "Style Pack",      nameRu: "Стиль пак",      icon: "🖤",
    unlockLevel: 13, description: "Fashion and self-expression",
    descriptionRu: "Мода и самовыражение" },
  { id: "cozy",       name: "Cozy Pack",       nameRu: "Уютный пак",     icon: "🛋",
    unlockLevel: 16, description: "Home, low-energy, soft domestic",
    descriptionRu: "Дом, низкая энергия, тёплое домашнее" },
  { id: "date",       name: "Date Pack",       nameRu: "Дейт пак",       icon: "🌹",
    unlockLevel: 19, description: "Romance and getting ready",
    descriptionRu: "Романтика и сборы" },
  { id: "vibe",       name: "Vibe Pack",       nameRu: "Вайб пак",       icon: "⚡",
    unlockLevel: 22, description: "Expressive moods, character energy",
    descriptionRu: "Выразительное настроение, энергия" },
  { id: "real",       name: "Real Pack",       nameRu: "Настоящий пак",  icon: "💫",
    unlockLevel: 25, description: "Real, vulnerable, close-feeling",
    descriptionRu: "Настоящее, уязвимое, близкое" },
  { id: "active",     name: "Active Pack",     nameRu: "Активный пак",   icon: "🏃",
    unlockLevel: 28, description: "Movement, outdoors, energy",
    descriptionRu: "Движение, прогулки, энергия" },
  { id: "daily_life", name: "Daily Life Pack", nameRu: "Будни пак",      icon: "📍",
    unlockLevel: 32, description: "Their world, everyday spaces",
    descriptionRu: "Их мир, повседневные места" },
  { id: "party",      name: "Party Pack",      nameRu: "Пати пак",       icon: "🎉",
    unlockLevel: 36, description: "Events, going out",
    descriptionRu: "События, выходы в свет" },
  { id: "cinematic",  name: "Cinematic Pack",  nameRu: "Синематик пак",  icon: "🎬",
    unlockLevel: 40, description: "Capstone photo upgrade",
    descriptionRu: "Финальный апгрейд фото" },
];

// ═══════════════════════════════════════════════════════════════════════════
// CHIP METADATA TYPES (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type ChipCategory = "selfie" | "outfit" | "place" | "mood" | "spicy";

export interface ChipVisibility {
  mobile: "visible" | "hidden";
  web?: "visible" | "hidden";
}

export interface ChipRequires {
  petInCanon?: boolean;
  cityKnown?: boolean;
  integration?: "music" | "tv_shows" | "ticketmaster" | "youtube" | "twitch";
}

export type ChipAvailability = "base" | "level" | "plus" | "pro" | "contextual";

// ═══════════════════════════════════════════════════════════════════════════
// SLUG ALIASES (sub-spec D — V1 transition shim, drop after 30 days)
// ═══════════════════════════════════════════════════════════════════════════

export const SLUG_ALIASES: Record<string, string> = {
  mood_lonely: "mood_lonely_hours",
  outfit_office: "outfit_work",
  place_cafe: "place_cafe_nearby",
};

export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;           // shown in UI
  user_message: string;    // sent as chat message (from user's perspective)
  photo_type: "selfie" | "scene"; // selfie = with reference, scene = no character
  scene_hint: string;      // injected into Claude's selfie/photo tag context

  // V1 sub-spec D metadata. Tasks 5+6 retrofit every chip with these.
  // Made optional here so Task 4 lands without breaking compile; will be
  // tightened to required after the catalog is fully populated.
  packId?: PackId;
  unlockLevel?: number;
  category?: ChipCategory;
  visibility?: ChipVisibility;
  availability?: ChipAvailability;
  requires?: ChipRequires;
  modeAffinity?: string[];
  secondaryPackIds?: PackId[];
}

export interface PhotoCategory {
  id: string;
  emoji: string;
  label: string;
  tier_required?: "plus" | "pro"; // null = available to all
  subcategories: PhotoSubcategory[];
}

// ---------------------------------------------------------------------------
// Scene hint pools — random variety for each subcategory
// ---------------------------------------------------------------------------

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ═══════════════════════════════════════════════════════════════════════════
// SELFIE SCENES
// ═══════════════════════════════════════════════════════════════════════════

const SELFIE_SCENES: Record<string, string[]> = {
  selfie_mirror: [
    "mirror selfie in a bathroom, warm overhead light, phone visible, natural pose",
    "full-length mirror in a hallway, outfit visible, casual stance, morning light",
    "elevator mirror selfie, clean background, phone half-covering face, effortless",
    "bedroom mirror, fairy lights reflected, cozy messy background, genuine smile",
    "gym mirror selfie, post-workout glow, fluorescent light, confident stance",
    "fitting room mirror, trying something new, curious expression, bright lighting",
  ],
  selfie_woke_up: [
    "just woke up, messy hair, morning light streaming through curtains, sleepy eyes",
    "in bed, pillow marks on face, sunlight on sheets, barely awake, authentic",
    "stretching in bed, blanket half off, warm golden morning light, yawning",
    "sitting up in bed, rubbing eyes, tousled hair, soft window light",
    "morning face, no filter, puffy eyes, wrapped in duvet, endearing",
    "lying in pillows, one eye open, phone held above, lazy morning energy",
  ],
  selfie_night_out: [
    "night city, neon lights, dressed up for going out, confident energy",
    "bar counter, dim lighting, cocktail nearby, dressed sharp, warm ambience",
    "night street, reflections on wet pavement, dressed to impress, city alive",
    "club entrance, bouncers behind, outfit on point, anticipation",
    "night market, lanterns and food stalls, vibrant atmosphere, excited",
    "rooftop bar, city skyline at night, drink in hand, glamorous",
  ],
  selfie_golden_hour: [
    "golden hour light, warm glow on face, wind in hair, magic hour",
    "sunset behind, warm amber light painting skin, peaceful expression",
    "on a pier at sunset, water reflecting golden light, dreamy",
    "hilltop golden hour, panoramic warm light, soft wind, serene",
    "sunset through trees, dappled golden rays, peaceful afternoon",
    "beach at golden hour, waves catching last light, barefoot, warm",
  ],
  selfie_concert: [
    "at a concert venue, stage lights in background, excited energy",
    "front row at a show, crowd behind, colorful stage lights, euphoric",
    "outdoor music festival, sunset sky, band on distant stage, free",
    "intimate venue, dim warm lighting, close to the stage, vibing",
    "arena concert, laser lights, massive crowd, electric atmosphere",
    "backstage area, instruments around, cool and casual, exclusive",
  ],
  selfie_rain: [
    "standing in the rain, wet hair, city street, moody and beautiful",
    "under a colorful umbrella, rain falling around, reflections on wet street",
    "caught in a downpour, laughing, soaked clothes, spontaneous joy",
    "watching rain from under an awning, coffee in hand, contemplative",
    "puddle reflections, neon signs, rainy night in the city, atmospheric",
    "misty rain in a park, fog and greenery, ethereal mood",
  ],
  selfie_cafe: [
    "cozy cafe, warm light, coffee cup on table, relaxed afternoon",
    "outdoor cafe terrace, European street, espresso, people-watching",
    "hipster coffee shop, exposed brick, latte art, indie vibes",
    "morning coffee by a window, steam rising, quiet moment, peaceful",
    "library cafe, books around, tea or coffee, studious cozy vibe",
    "standing at a street coffee cart, takeaway cup, urban morning",
  ],
  selfie_car: [
    "sitting in a car, window light, seatbelt on, casual road vibes",
    "convertible, wind in hair, open road, sunny and free",
    "back seat of a taxi, city passing by window, night lights",
    "parked at an overlook, scenic view through windshield, peaceful",
    "road trip vibes, snacks on dashboard, highway ahead, adventure",
    "old vintage car, leather seats, retro vibes, effortlessly cool",
  ],
  selfie_cozy_home: [
    "curled up on a couch, blanket, warm lamp, cozy evening at home",
    "sitting by a window at home, rain outside, tea in hand, peaceful",
    "lying on a rug, fairy lights, candles, home comfort, relaxed",
    "kitchen counter, making something, warm light, domestic bliss",
    "couch fort with pillows, laptop nearby, ultimate comfort mode",
    "reading nook at home, soft light, plants around, content",
  ],
  selfie_late_night: [
    "late night, dim lamp, tired but content, quiet house, intimate",
    "midnight in the kitchen, fridge light, snack run, candid",
    "late night at a desk, screen glow, focused, burning midnight oil",
    "balcony at night, city lights below, cigarette or drink, contemplative",
    "lying in bed, phone glow on face, can't sleep, scrolling, real",
    "night window, streetlights outside, everyone else asleep, quiet",
  ],
  selfie_no_makeup: [
    "no makeup, natural skin, soft daylight, genuine and bare",
    "fresh face, freckles visible, morning light, authentic beauty",
    "bare face after skincare routine, dewy skin, bathroom mirror",
    "no makeup, messy hair, oversized shirt, raw and real, home",
    "natural face, just out of the shower, damp hair, clean and fresh",
    "no filter no makeup, lying in bed, soft light, stripped-down real",
  ],
  selfie_messy_hair: [
    "messy bedhead hair, just woke up, couldn't care less, charming",
    "wind-blown messy hair, outdoor, laughing at the chaos, alive",
    "post-workout messy hair, sweaty, hair tie coming loose, real",
    "messy bun falling apart, cozy clothes, home vibes, endearing",
    "rain-soaked messy hair, wet strands everywhere, dramatic beauty",
    "hat-hair aftermath, just took off a beanie, funny and real",
  ],
  selfie_before_going_out: [
    "getting ready, half-dressed up, mirror check, anticipation energy",
    "final look in the mirror before leaving, outfit complete, confident",
    "putting on finishing touches, jewelry or cologne, door about to open",
    "one last selfie before heading out, keys in hand, ready to go",
    "makeup half done, outfit laid out behind, mid-process, real",
    "trying on outfits, clothes on the bed, indecisive but excited",
  ],
  selfie_after_gym: [
    "post-workout, sweaty, gym in background, endorphin high, glowing",
    "just finished a run, out of breath, flushed cheeks, proud",
    "gym mirror, post-set, pumped, water bottle in hand, accomplished",
    "leaving the gym, bag over shoulder, tired but satisfied, golden",
    "stretching after workout, mat on floor, calm after intensity",
    "locker room, towel around neck, post-shower, fresh and spent",
  ],
  selfie_in_bed: [
    "lying in bed, cozy sheets, soft lamp light, relaxed evening",
    "propped up on pillows, blanket to chin, watching something, cozy",
    "face half in pillow, one eye visible, lazy and comfortable",
    "sitting in bed, knees up, phone in hand, evening wind-down",
    "tangled in sheets, stretching, afternoon nap energy, peaceful",
    "under covers, just the face peeking out, warm and safe",
  ],
  selfie_walk: [
    "walking on a city street, sunlight between buildings, easy pace",
    "strolling through a park, trees around, golden dappled light",
    "walking along a river or canal, reflections, peaceful afternoon",
    "city sidewalk, headphones on, in-the-zone walking energy",
    "evening walk, streetlights coming on, cooling air, reflective",
    "morning walk, fresh air, quiet streets, starting the day right",
  ],
  selfie_windy: [
    "windy day, hair flying everywhere, laughing, chaotic beauty",
    "wind blowing hard, squinting, holding onto hat, dramatic sky",
    "seaside wind, salt air, hair whipping, raw elemental energy",
    "autumn wind, leaves swirling around, jacket flapping, alive",
    "rooftop wind, city below, hair in face, cinematic and wild",
    "storm approaching, dramatic clouds, wind picking up, intense",
  ],
  selfie_tired: [
    "tired face, bags under eyes, coffee barely helping, relatable",
    "exhausted after a long day, slumped on couch, half-smile",
    "sleepy eyes, yawning, late night, fighting to stay awake",
    "dead tired, lying flat, staring at ceiling, done with the day",
    "post-travel exhaustion, luggage nearby, jetlag hitting hard",
    "tired but trying to smile, work was brutal, barely functioning",
  ],
  selfie_haircut: [
    "fresh haircut, just left the salon, feeling brand new, confident",
    "new hairstyle reveal, different from before, excited about it",
    "fresh fade or fresh cut, clean and sharp, barber mirror selfie",
    "new hair color or style, showing it off, mirror selfie, proud",
    "just styled, still at the salon, before and after energy",
    "fresh blowout, bouncy hair, walking out, feeling amazing",
  ],
  selfie_pet: [
    "holding or sitting with their pet, warm cozy setting, bonding",
    "pet on lap, couch, blanket, lazy afternoon, both looking at camera",
    "walking a dog in the park, sunny, playful moment, happy",
    "cat curled on shoulder, home setting, endearing and warm",
    "playing with pet, outdoor, action shot, pure joy",
    "pet sleeping beside them, quiet moment, soft light, peaceful",
  ],
};

// ═══════════════════════════════════════════════════════════════════════════
// OUTFIT SCENES
// ═══════════════════════════════════════════════════════════════════════════

const OUTFIT_SCENES: Record<string, string[]> = {
  outfit_today: [
    "full body shot, standing, showing today's outfit, mirror or doorway, natural light",
    "full body, posing in front of a textured wall, street style, afternoon",
    "full body, elevator mirror selfie, casual stance, heading somewhere",
    "full body, hallway mirror, outfit of the day check, confident",
    "full body, standing at front door, about to leave, outfit complete",
  ],
  outfit_streetwear: [
    "full body, trendy streetwear, sneakers, urban setting, graffiti walls",
    "full body, baggy pants, crop top or layered tee, skate park vibes",
    "full body, layered streetwear, bucket hat, city alley, attitude",
    "full body, track jacket, chunky sneakers, subway station, cool",
    "full body, oversized everything, fresh kicks, downtown, effortless",
  ],
  outfit_date_night: [
    "full body, dressed up for a date, restaurant entrance, anticipation",
    "full body, date night outfit, candle-lit ambience, looking elegant",
    "full body, nice outfit, standing on a street corner at night, waiting",
    "full body, dressed to impress, bar setting, dim warm light, alluring",
    "full body, date look, walking to the venue, city lights, excitement",
  ],
  outfit_cozy: [
    "full body, comfy oversized sweater and soft pants, couch, blanket nearby",
    "full body, cozy cardigan and fuzzy socks, home setting, warm light",
    "full body, loungewear, wrapped in a blanket, tea or cocoa, peaceful",
    "full body, knit sweater, leggings, curled up in an armchair, reading",
    "full body, soft hoodie and joggers, cozy evening at home, content",
  ],
  outfit_sporty: [
    "full body, athletic wear, leggings or shorts, energetic pose",
    "full body, running outfit, sunrise behind, stretching, ready to go",
    "full body, tennis or workout outfit, court or gym, sporty and fresh",
    "full body, hiking gear, trail in background, adventurous",
    "full body, gym outfit, leaving the gym, bag over shoulder, pumped",
  ],
  outfit_dress: [
    "full body, wearing an elegant dress, standing in a garden, flowing fabric",
    "full body, flowy dress, spinning on a cobblestone street, joyful",
    "full body, cocktail dress, restaurant entrance, evening elegance",
    "full body, sundress in a flower field, breezy and bright, golden hour",
    "full body, red or dark dress, staircase, one hand on banister, powerful",
  ],
  outfit_suit: [
    "full body, sharp tailored suit, walking on a city street, clean shoes, confident",
    "full body, suit with no tie, relaxed formal, modern office or restaurant",
    "full body, three-piece suit, walking down a corridor, sharp and polished",
    "full body, suit jacket open, casual formal energy, leaning on something",
    "full body, suit at an event, candid walking shot, elegant",
  ],
  outfit_all_black: [
    "full body, all-black outfit, moody lighting, urban setting, sleek",
    "full body, head to toe black, standing against a light wall, contrast",
    "full body, all black, night city, blending with shadows, mysterious",
    "full body, black on black, leather or knit textures, sophisticated",
    "full body, monochrome black, studio-like setting, editorial feel",
  ],
  outfit_oversized: [
    "full body, oversized hoodie or sweater, baggy pants, cozy street style",
    "full body, everything oversized, drowning in fabric, charming",
    "full body, oversized blazer over small top, fashion-forward, city",
    "full body, huge vintage tee and wide pants, effortlessly cool",
    "full body, oversized knit with boots, autumn vibes, comforting",
  ],
  outfit_party: [
    "full body, party outfit, sparkle or sequins, nightlife setting, ready",
    "full body, dressed for a party, colorful lights behind, celebration",
    "full body, bold party look, club or venue entrance, electric energy",
    "full body, festive outfit, fairy lights or decorations, fun night",
    "full body, eye-catching outfit, standing on a dance floor, confident",
  ],
  outfit_casual: [
    "full body, effortless casual look, jeans and nice top, everyday style",
    "full body, casual weekend outfit, coffee in hand, walking somewhere",
    "full body, simple but put-together, natural daylight, street",
    "full body, casual layers, relaxed pose, park or cafe backdrop",
    "full body, everyday outfit, looking comfortable and real, urban",
  ],
  outfit_summer: [
    "full body, light summer outfit, sunny, bright colors, warm day",
    "full body, linen or cotton, sandals, Mediterranean terrace vibes",
    "full body, flowy summer clothes, beach boardwalk, golden hour",
    "full body, tropical print or light fabrics, poolside, sunglasses",
    "full body, summer dress or shorts combo, outdoor market, breezy",
  ],
  outfit_winter: [
    "full body, cozy winter outfit, scarf and coat, cold weather, breath visible",
    "full body, puffer jacket and boots, snowy street, bundled up",
    "full body, layers and knitwear, hot drink in hand, frosty morning",
    "full body, long coat and gloves, walking through a winter market",
    "full body, winter elegance, fur or wool textures, dramatic cold sky",
  ],
  outfit_home: [
    "full body, comfy home clothes, oversized hoodie or sweats, lived-in",
    "full body, cozy pajamas, fuzzy socks, living room setting",
    "full body, loungewear, blanket on couch, Netflix evening vibe",
    "full body, casual tee and shorts, messy bun or bedhead, kitchen morning",
    "full body, robe and slippers, just woke up energy, shuffling around",
  ],
  outfit_elegant: [
    "full body, elegant evening outfit, dim atmospheric lighting, refined",
    "full body, cocktail attire, rooftop or restaurant, city lights",
    "full body, glamorous outfit, theater or gallery entrance, stunning",
    "full body, floor-length or structured outfit, walking up steps, graceful",
    "full body, black tie or formal elegance, chandelier light, sophisticated",
  ],
  outfit_minimal: [
    "full body, minimal clean outfit, neutral tones, modern backdrop",
    "full body, simple silhouette, one or two pieces, understated chic",
    "full body, minimal wardrobe essentials, white wall, art gallery energy",
    "full body, capsule-wardrobe look, clean lines, architectural setting",
    "full body, pared-down outfit, no accessories, letting fabric speak",
  ],
  outfit_work: [
    "full body, professional smart-casual, office hallway, confident stride",
    "full body, blazer and trousers, modern workspace, morning energy",
    "full body, creative work outfit, studio or co-working space, focused",
    "full body, business casual, coffee in hand, morning commute, sharp",
    "full body, polished work look, standing at a desk, ready for the day",
  ],
  outfit_vintage: [
    "full body, vintage or retro outfit, old-fashioned charm, moody tones",
    "full body, 70s inspired outfit, vinyl store background, groovy",
    "full body, 90s grunge look, plaid and combat boots, edgy and nostalgic",
    "full body, classic Hollywood glamour, black and white tones, timeless",
    "full body, thrift store find energy, eclectic and one-of-a-kind",
  ],
};

// ═══════════════════════════════════════════════════════════════════════════
// PLACE SCENES (no people, scene/atmosphere only)
// ═══════════════════════════════════════════════════════════════════════════

const PLACE_SCENES: Record<string, string[]> = {
  place_room: [
    "cozy bedroom, fairy lights, plants, personal items, warm lamp, no people",
    "minimalist modern room, clean lines, soft natural light, no people",
    "bohemian room, tapestries, floor cushions, incense smoke, no people",
    "small studio apartment, character everywhere, no people",
    "loft bedroom, exposed brick, industrial chic, warm evening light, no people",
  ],
  place_desk: [
    "creative workspace, dual monitors, plants, coffee, warm desk lamp, no people",
    "minimalist desk, single laptop, clean white, focus mode, no people",
    "artist desk, paint tubes, brushes, sketches scattered, colorful chaos, no people",
    "vintage writing desk, typewriter, stacked books, leather chair, no people",
    "musician workspace, keyboard, headphones, audio interface, mood lighting, no people",
  ],
  place_kitchen: [
    "cozy kitchen, cast iron pan on stove, herbs hanging, warm light, no people",
    "modern kitchen island, ingredients prepped, bright and clean, no people",
    "rustic farmhouse kitchen, wooden counters, copper pots, morning sun, no people",
    "small apartment kitchen, organized chaos, spice rack, coffee brewing, no people",
    "baking scene, flour everywhere, dough rising, oven glow, no people",
  ],
  place_window: [
    "view through a window, old town rooftops, church spires, morning mist, no people",
    "rainy window, droplets on glass, blurred city lights behind, melancholic, no people",
    "floor-to-ceiling window, modern city skyline, night, skyscraper lights, no people",
    "cottage window, rolling green hills, countryside peace, no people",
    "window with curtains blowing, ocean view, tropical, turquoise water, no people",
    "attic window, snow-covered rooftops, chimneys smoking, cozy winter, no people",
  ],
  place_favorite: [
    "cozy reading corner, blanket, lamp, plants, lived-in feel, no people",
    "window seat with cushions, rain outside, tea on sill, no people",
    "hammock on a porch, garden view, lazy afternoon, no people",
    "rooftop corner with fairy lights, cushions, city view, twilight, no people",
    "cozy balcony nook, hanging plants, sunset, candles, no people",
  ],
  place_park: [
    "autumn park path, golden leaves carpet, fog, wooden bench, no people",
    "Japanese garden, stone path, koi pond, red bridge, no people",
    "city park at sunrise, dewy grass, empty and peaceful, no people",
    "botanical garden, tropical greenhouse, glass ceiling, lush plants, no people",
    "wildflower meadow, tall grass, butterflies, golden hour, no people",
  ],
  place_mirror: [
    "bathroom mirror, skincare products lined up, warm light, steamy, no people",
    "vintage bathroom mirror, tiled walls, morning light, toothbrush in cup, no people",
    "modern bathroom mirror with ring light, clean counter, fresh towels, no people",
    "small apartment bathroom, mirror with postcards tucked in frame, no people",
    "bathroom mirror reflecting a window, golden light, bottles and candles, no people",
  ],
  place_balcony: [
    "balcony with plants, old city rooftops, golden sunset, no people",
    "high-rise balcony, downtown skyline at night, glass railing, no people",
    "tiny French balcony, iron railing, flower pots, street below, morning, no people",
    "tropical balcony, palm trees, ocean in distance, hammock chair, no people",
    "balcony at dawn, misty mountains, coffee cup on railing, no people",
  ],
  place_street_night: [
    "rainy night street, neon reflections on wet asphalt, moody, no people",
    "quiet alley, string lights above, cobblestones, European night, no people",
    "night city street, taxi lights, steam from manhole, cinematic, no people",
    "old town night, gas lamps, fog rolling in, atmospheric, no people",
    "Asian night market street, empty, lanterns, wet pavement, no people",
  ],
  place_cozy_corner: [
    "reading nook with cushions, blanket, warm lamp, books stacked, no people",
    "window seat corner, pillows, rain pattering outside, tea on sill, no people",
    "corner of a room with fairy lights, floor cushion, candles, intimate, no people",
    "cozy armchair by a fireplace, knit blanket draped, book face-down, no people",
    "small nook under stairs, string lights, pillows, hidden hideaway, no people",
  ],
  place_bed: [
    "unmade bed, morning light, rumpled white sheets, cozy chaos, no people",
    "bed with many pillows, soft lamp, book on nightstand, evening, no people",
    "bed from above, patterned sheets, phone and earbuds on pillow, no people",
    "minimalist bed, clean linen, single plant on nightstand, zen, no people",
    "cozy bed, fluffy duvet, fairy lights on headboard, rainy window, no people",
  ],
  place_living_room: [
    "living room, couch with throw pillows, warm evening lamp, TV glow, no people",
    "bohemian living room, rug, plants everywhere, golden hour, no people",
    "modern minimalist living room, clean couch, art on wall, calm, no people",
    "small apartment living room, books and vinyl, character-filled, no people",
    "living room with big windows, city view, evening light, peaceful, no people",
  ],
  place_cafe_nearby: [
    "cozy cafe interior, marble tables, pastries in glass case, warm light, no people",
    "Parisian cafe, wicker chairs, sidewalk view, espresso cup, no people",
    "industrial coffee shop, exposed pipes, concrete, latte art on table, no people",
    "Japanese kissaten, dark wood, pour-over setup, jazz atmosphere, no people",
    "bookshop cafe, shelves and coffee combined, reading lamps, no people",
  ],
  place_train: [
    "train window, countryside flying by, golden afternoon light, no people",
    "subway car at night, empty seats, fluorescent light, urban solitude, no people",
    "vintage train compartment, leather seats, landscape outside, no people",
    "commuter train, rain on window, city blurring past, melancholic, no people",
    "morning train, sunrise through window, empty platform ahead, no people",
  ],
  place_workspace: [
    "creative studio, multiple screens, art on walls, coffee cold, no people",
    "home office, dual monitor, plants on desk, organized chaos, no people",
    "co-working space, long desk, natural light, laptop and notebook, no people",
    "workshop or maker space, tools and projects, warm work lamp, no people",
    "music production setup, synths, monitors, headphones on hook, no people",
  ],
};

// ═══════════════════════════════════════════════════════════════════════════
// MOOD SCENES (character in frame, emotional/vibe context)
// ═══════════════════════════════════════════════════════════════════════════

const MOOD_SCENES: Record<string, string[]> = {
  mood_cute: [
    "feeling cute, soft smile, warm light, playful tilt of the head, charming",
    "cute selfie energy, slight pout, sparkle in eyes, pastel tones",
    "feeling pretty, natural glow, playing with hair, flirty and sweet",
    "cute and confident, hands framing face, bright eyes, magnetic",
    "adorable energy, chin on hand, soft focus background, irresistible",
    "feeling cute, peace sign or wink, fun and lighthearted, radiant",
  ],
  mood_attention: [
    "looking at camera with longing, chin on hand, wanting attention, soft light",
    "pouty expression, lying on stomach, kicking feet, need attention energy",
    "staring at camera, bored and needy, waiting for a reply, dim warm light",
    "dramatic pose, exaggerated loneliness, funny but real, seeking connection",
    "lying in bed, phone in hand, looking bored, need someone to talk to",
    "sitting alone, checking phone, wanting company, soft evening light",
  ],
  mood_rainy: [
    "rainy day mood, sitting by a window, watching drops, contemplative",
    "melancholic rain vibe, wrapped in a blanket, grey light, pensive",
    "rainy afternoon, tea in hand, foggy window, cozy sadness",
    "listening to rain, eyes closed, peaceful melancholy, soft tones",
    "rainy mood, lying on couch, watching the storm, introspective",
    "grey rainy day, oversized sweater, staring out, beautiful sadness",
  ],
  mood_chaotic: [
    "chaotic energy, messy room, wild hair, manic grin, unhinged cute",
    "pure chaos, doing five things at once, caught mid-disaster, laughing",
    "chaotic mood, clothes everywhere, makeup half-done, zero fucks given",
    "wild energy, dancing alone, headphones on, nobody watching, free",
    "chaotic good, making a mess in the kitchen, flour everywhere, oops",
    "unhinged selfie, weird angle, tongue out, embracing the madness",
  ],
  mood_romantic: [
    "romantic mood, soft candlelight, looking at camera with warmth, intimate",
    "dreamy romantic vibe, roses or flowers nearby, soft focus, longing",
    "romantic evening, wine glass, dim light, dressed nicely, tender eyes",
    "love-struck energy, lying in bed, thinking of someone, soft smile",
    "romantic atmosphere, fairy lights, silk or satin, warm and inviting",
    "soft romantic mood, sunset light, hand on chest, vulnerable and beautiful",
  ],
  mood_cant_sleep: [
    "can't sleep, lying in bed, staring at ceiling, blue hour light, restless",
    "insomnia selfie, 3am, phone glow, tired eyes but wide awake",
    "tossing and turning, sheets messy, alarm clock showing late hour",
    "can't sleep, kitchen at night, making tea, quiet house, alone",
    "sleepless, sitting at window, city lights outside, midnight thoughts",
    "lying in the dark, phone screen lighting face, scrolling, can't switch off",
  ],
  mood_bored: [
    "bored, lying on couch, head hanging off edge, staring at nothing",
    "bored out of mind, chin on table, drawing circles with finger, blah",
    "absolutely nothing to do, lying on floor, staring at ceiling, dramatic",
    "bored, scrolling phone with dead eyes, waiting for something to happen",
    "lying in bed, throwing a ball at the ceiling, catching it, repeat",
    "bored, sitting on steps, elbow on knee, chin in hand, existential",
  ],
  mood_main_character: [
    "main character energy, walking slow-mo, city backdrop, confidence radiating",
    "protagonist vibes, standing at a crosswalk, wind blowing, cinematic",
    "main character moment, looking back over shoulder, dramatic light",
    "movie scene energy, walking through a crowd, everyone else blurred",
    "main character mood, standing on a rooftop, city below, destiny",
    "cinematic selfie, dramatic angle, intense gaze, story about to begin",
  ],
  mood_soft: [
    "soft mood, gentle light, relaxed expression, warm tones, quiet",
    "soft and dreamy, lying in clean sheets, golden hour, peaceful",
    "gentle energy, reading or holding tea, soft focus, pastel world",
    "soft mood, sitting by a window, light catching dust particles, still",
    "tender moment, wrapped in something soft, eyes half-closed, serene",
    "soft and vulnerable, no walls up, genuine quiet expression, warm",
  ],
  mood_low_energy: [
    "low energy, slumped on couch, hoodie up, zero motivation, relatable",
    "barely functioning, lying face down, only phone visible, done",
    "running on empty, dark circles, coffee not working, deadpan look",
    "low battery, sitting on floor, back against wall, staring, burnt out",
    "dragging through the day, heavy eyes, couch potato mode activated",
    "no energy left, wrapped in blanket like a burrito, only eyes showing",
  ],
  mood_silly: [
    "silly mood, funny face, crossed eyes, goofy and unfiltered, laughing",
    "clowning around, weird pose, tongue out, not taking anything seriously",
    "silly energy, dancing badly on purpose, caught mid-move, hilarious",
    "goofball selfie, filters or props, pure dumb fun, no dignity",
    "being ridiculous, making faces in a mirror, laughing at self",
    "silly and chaotic, trying something dumb, failing, cracking up",
  ],
  mood_lonely_hours: [
    "lonely mood, sitting alone, empty room, evening light, reflective",
    "lone figure, looking out a window at night, city below, missing someone",
    "lonely hours, lying in bed, one side empty, scrolling old photos",
    "alone in a crowd, cafe or park, everyone else paired up, pensive",
    "quiet loneliness, kitchen at night, one plate, dim light, aching",
    "missing someone, hugging a pillow, soft sad light, vulnerable",
  ],
  mood_confident: [
    "confident pose, slight smile, direct gaze at camera, soft window light, natural makeup, calm self-assured energy",
    "self-assured stance, head tilted slightly, eyes warm and clear, indoor warm light, effortless presence",
    "candid confidence, hand near jaw, looking past camera, ambient natural light, present and grounded",
    "mid-laugh moment, natural confidence, bright daylight, fingers in hair, at ease with herself",
    "soft strong gaze, lit from the side, neutral background, the kind of confidence that doesn't try too hard",
  ],
  mood_melancholy: [
    "melancholy mood, looking out a rain-streaked window, grey and blue tones",
    "sad beautiful, sitting alone, wrapped in thoughts, dim natural light",
    "melancholic, walking alone in autumn, fallen leaves, overcast sky",
    "pensive sadness, lying on a couch, music playing, staring at nothing",
    "beautiful melancholy, sitting on steps, elbows on knees, faraway look",
    "bittersweet mood, old photos nearby, memories, soft warm-cool tones",
  ],
};

// ═══════════════════════════════════════════════════════════════════════════
// SPICY SCENES
// ═══════════════════════════════════════════════════════════════════════════

const SPICY_SCENES: Record<string, string[]> = {
  spicy_shower: [
    "after shower, wrapped in towel, wet hair, steamy bathroom, fresh",
    "stepping out of shower, glass door, steam, towel around body",
    "wet hair slicked back, bathrobe slipping off shoulder, mirror",
    "post-shower glow, towel on head, skincare routine, dewy skin",
    "just out of the shower, steam clearing, clean and glowing",
    "shower door steam, silhouette visible, artistic and sensual",
  ],
  spicy_towel: [
    "wrapped in a towel, wet hair, bathroom setting, just showered, intimate",
    "towel loosely held, standing in steamy room, water drops on skin",
    "sitting on bed edge in just a towel, drying hair, casual intimate",
    "towel turban, bare shoulders, mirror reflection, post-bath glow",
    "walking from bathroom in a towel, hallway light, caught in motion",
    "towel barely wrapped, leaning on doorframe, steam behind, confident",
  ],
  spicy_teasing: [
    "playful tease, biting lip, looking through lashes, suggestive not explicit",
    "teasing energy, pulling shirt collar, one eyebrow raised, bold",
    "a little provocative, back turned, looking over shoulder, mysterious",
    "flirty tease, finger on lips, eyes saying everything, magnetic",
    "teasing pose, playing with clothing edge, daring and confident",
    "bold energy, intense eye contact, minimal outfit, powerful stance",
  ],
  spicy_swimwear: [
    "wearing stylish swimwear, pool setting, sun-drenched, confident pose",
    "infinity pool edge, swimsuit, resort vibes, panoramic view, luxurious",
    "swimsuit by a waterfall, tropical, adventurous, natural beauty",
    "one-piece swimsuit, yacht deck, ocean behind, luxury and freedom",
    "pool float, swimwear, sunglasses, golden skin, lazy heat",
    "climbing out of pool, water streaming off, radiant, powerful",
  ],
  spicy_beach: [
    "beach look, swimwear, ocean waves behind, sun-kissed, confident",
    "walking out of the ocean, water dripping, hair slicked back, golden sun",
    "lying on a beach towel, tanned skin, lazy afternoon, relaxed",
    "rocky beach, designer swimwear, sunset, editorial vibe, stunning",
    "beach bar, ocean view, cocktail sunset vibes, bikini or swim shorts",
    "sandy and sun-kissed, sitting on the shore, waves coming in, free",
  ],
  spicy_spa: [
    "spa setting, towel wrapped, candles and eucalyptus, reclined, glowing skin",
    "in a bath with bubbles, shoulders visible, candles around, steam, bliss",
    "hot tub, arms spread, steam rising, confident and relaxed",
    "sauna, towel around body, flushed and glowing, peaceful",
    "outdoor hot spring, mountain view, steam rising, natural beauty",
    "spa pool edge, feet in water, robe slipping, looking at camera, serene",
  ],
  spicy_eyes_only: [
    "private moment, intense eye contact, intimate setting, just for you",
    "exclusive selfie, bedroom setting, vulnerable and bold, personal",
    "for your eyes only, dark moody light, minimal clothing, raw confidence",
    "private and daring, behind closed doors, trusting and open, magnetic",
    "intimate and exclusive, silhouette against window, personal moment",
    "just between us, lying in bed, direct gaze, nothing held back, real",
  ],
};

/** Pick a random scene hint for a given subcategory */
function getSceneHint(subcategoryId: string): string {
  const pool =
    SELFIE_SCENES[subcategoryId] ??
    OUTFIT_SCENES[subcategoryId] ??
    PLACE_SCENES[subcategoryId] ??
    MOOD_SCENES[subcategoryId] ??
    SPICY_SCENES[subcategoryId];
  if (pool && pool.length > 0) return pick(pool);
  return "casual setting, natural light";
}

// ═══════════════════════════════════════════════════════════════════════════
// PHOTO MENU — the main export
// ═══════════════════════════════════════════════════════════════════════════

export const PHOTO_MENU: PhotoCategory[] = [
  {
    id: "selfie",
    emoji: "📸",
    label: "Selfie",
    subcategories: [
      { id: "selfie_mirror", emoji: "🪞", label: "Mirror selfie", user_message: "скинь зеркальное селфи", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_woke_up", emoji: "😴", label: "Just woke up", user_message: "покажи как только проснулась", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_night_out", emoji: "🌙", label: "Night out", user_message: "давай фотку с ночной прогулки", photo_type: "selfie", scene_hint: "",
        packId: "night", unlockLevel: 5, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_golden_hour", emoji: "🌅", label: "Golden hour", user_message: "есть фото в золотой час?", photo_type: "selfie", scene_hint: "",
        packId: "weather", unlockLevel: 10, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_concert", emoji: "🎵", label: "At a concert", user_message: "покажи фотку с концерта", photo_type: "selfie", scene_hint: "",
        packId: "party", unlockLevel: 36, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_rain", emoji: "🌧", label: "In the rain", user_message: "хочу посмотреть фотку под дождём", photo_type: "selfie", scene_hint: "",
        packId: "weather", unlockLevel: 10, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_cafe", emoji: "☕", label: "At a cafe", user_message: "есть фото из кафе?", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_car", emoji: "🚗", label: "In the car", user_message: "давай фотку в машине", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_cozy_home", emoji: "🏠", label: "Cozy at home", user_message: "скинь уютную фотку дома", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_late_night", emoji: "🌃", label: "Late night selfie", user_message: "покажи позднее селфи", photo_type: "selfie", scene_hint: "",
        packId: "night", unlockLevel: 5, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_no_makeup", emoji: "✨", label: "No makeup", user_message: "можно фотку без макияжа?", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_messy_hair", emoji: "💇", label: "Messy hair", user_message: "покажи фотку с растрёпанными волосами", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_before_going_out", emoji: "🚪", label: "Before going out", user_message: "скинь фотку перед выходом", photo_type: "selfie", scene_hint: "",
        packId: "date", unlockLevel: 19, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_after_gym", emoji: "🏋️", label: "After gym", user_message: "есть фото после тренировки?", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_in_bed", emoji: "🛏", label: "In bed", user_message: "покажи фотку в кровати", photo_type: "selfie", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_walk", emoji: "🚶", label: "On a walk", user_message: "скинь фотку с прогулки", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_windy", emoji: "💨", label: "Windy day", user_message: "есть фото в ветреный день?", photo_type: "selfie", scene_hint: "",
        packId: "weather", unlockLevel: 10, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_tired", emoji: "😩", label: "Tired face", user_message: "покажи уставшее лицо", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_haircut", emoji: "💈", label: "Fresh haircut", user_message: "скинь фотку с новой стрижкой", photo_type: "selfie", scene_hint: "",
        packId: "cinematic", unlockLevel: 40, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "selfie_pet", emoji: "🐾", label: "With pet", user_message: "можно фотку с питомцем?", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "selfie",
        visibility: { mobile: "visible" }, availability: "level",
        requires: { petInCanon: true }, secondaryPackIds: ["cinematic"] },
    ],
  },
  {
    id: "outfit",
    emoji: "👗",
    label: "Outfit",
    subcategories: [
      { id: "outfit_today", emoji: "👀", label: "Today's outfit", user_message: "покажи сегодняшний наряд", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_streetwear", emoji: "👟", label: "Streetwear fit", user_message: "давай уличный стиль", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_date_night", emoji: "🌹", label: "Date night look", user_message: "покажи образ для свидания", photo_type: "selfie", scene_hint: "",
        packId: "date", unlockLevel: 19, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_cozy", emoji: "🧸", label: "Cozy look", user_message: "скинь уютный лук", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_sporty", emoji: "🏃", label: "Sporty fit", user_message: "есть фото в спортивном?", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_dress", emoji: "👗", label: "In a dress", user_message: "можно фото в платье?", photo_type: "selfie", scene_hint: "",
        packId: "party", unlockLevel: 36, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_suit", emoji: "🤵", label: "In a suit", user_message: "покажи фотку в костюме", photo_type: "selfie", scene_hint: "",
        packId: "party", unlockLevel: 36, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_all_black", emoji: "🖤", label: "All black fit", user_message: "скинь тотал блэк", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_oversized", emoji: "🧥", label: "Oversized look", user_message: "покажи оверсайз лук", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_party", emoji: "🎉", label: "Party look", user_message: "давай образ для вечеринки", photo_type: "selfie", scene_hint: "",
        packId: "party", unlockLevel: 36, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_casual", emoji: "👕", label: "Casual look", user_message: "скинь повседневный лук", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_summer", emoji: "☀️", label: "Summer outfit", user_message: "можно летний лук?", photo_type: "selfie", scene_hint: "",
        packId: "cinematic", unlockLevel: 40, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_winter", emoji: "🧣", label: "Winter outfit", user_message: "есть зимний образ?", photo_type: "selfie", scene_hint: "",
        packId: "cinematic", unlockLevel: 40, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_home", emoji: "🛋", label: "Home outfit", user_message: "покажи домашний лук", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_elegant", emoji: "🎀", label: "Elegant look", user_message: "скинь элегантный образ", photo_type: "selfie", scene_hint: "",
        packId: "date", unlockLevel: 19, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_minimal", emoji: "◻️", label: "Minimal look", user_message: "покажи минималистичный лук", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_work", emoji: "👔", label: "Office look", user_message: "давай рабочий стиль", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "outfit_vintage", emoji: "🎩", label: "Vintage look", user_message: "можно фото в ретро стиле?", photo_type: "selfie", scene_hint: "",
        packId: "style", unlockLevel: 13, category: "outfit",
        visibility: { mobile: "visible" }, availability: "level" },
    ],
  },
  {
    id: "place",
    emoji: "📍",
    label: "Place",
    subcategories: [
      { id: "place_room", emoji: "🏠", label: "In my room", user_message: "покажи свою комнату", photo_type: "scene", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_desk", emoji: "💻", label: "At my desk", user_message: "можно фотку рабочего места?", photo_type: "scene", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_kitchen", emoji: "🍳", label: "In the kitchen", user_message: "покажи кухню", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_window", emoji: "🌇", label: "View from my window", user_message: "что за вид из окна?", photo_type: "scene", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_favorite", emoji: "💛", label: "My favorite spot", user_message: "покажи любимое место", photo_type: "scene", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_park", emoji: "🌳", label: "At the park", user_message: "что за парк рядом?", photo_type: "scene", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_mirror", emoji: "🪞", label: "Bathroom mirror", user_message: "покажи ванную", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_balcony", emoji: "🌆", label: "Balcony view", user_message: "какой вид с балкона?", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level",
        requires: { cityKnown: true } },
      { id: "place_street_night", emoji: "🌃", label: "My street at night", user_message: "скинь ночную фотку улицы", photo_type: "scene", scene_hint: "",
        packId: "night", unlockLevel: 5, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_cozy_corner", emoji: "🛋", label: "Cozy corner", user_message: "покажи уютный уголок", photo_type: "scene", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_bed", emoji: "🛏", label: "My bed", user_message: "покажи свою кровать", photo_type: "scene", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_living_room", emoji: "🏡", label: "Living room", user_message: "можно фото гостиной?", photo_type: "scene", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "place",
        visibility: { mobile: "visible" }, availability: "level",
        secondaryPackIds: ["daily_life"] },
      { id: "place_cafe_nearby", emoji: "☕", label: "Nearby cafe", user_message: "есть фотка кафешки рядом?", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_train", emoji: "🚂", label: "On the train", user_message: "скинь фотку из поезда", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "place_workspace", emoji: "🎨", label: "My workspace", user_message: "покажи где работаешь", photo_type: "scene", scene_hint: "",
        packId: "daily_life", unlockLevel: 32, category: "place",
        visibility: { mobile: "visible" }, availability: "level" },
    ],
  },
  {
    id: "mood",
    emoji: "💭",
    label: "Mood",
    subcategories: [
      { id: "mood_cute", emoji: "🥰", label: "Feeling cute", user_message: "покажи милое фото", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_attention", emoji: "👉", label: "Need attention", user_message: "нужно внимание, скинь фотку", photo_type: "selfie", scene_hint: "",
        packId: "vibe", unlockLevel: 22, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_rainy", emoji: "🌧", label: "Rainy mood", user_message: "покажи дождливое настроение", photo_type: "selfie", scene_hint: "",
        packId: "weather", unlockLevel: 10, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_chaotic", emoji: "🌀", label: "Chaotic mood", user_message: "покажи хаотичное настроение", photo_type: "selfie", scene_hint: "",
        packId: "vibe", unlockLevel: 22, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_romantic", emoji: "💕", label: "Romantic mood", user_message: "хочу романтичное фото", photo_type: "selfie", scene_hint: "",
        packId: "date", unlockLevel: 19, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_cant_sleep", emoji: "🌙", label: "Can't sleep", user_message: "не спится, скинь фотку", photo_type: "selfie", scene_hint: "",
        packId: "night", unlockLevel: 5, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_bored", emoji: "😐", label: "Bored", user_message: "скучно, покажи фотку", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_main_character", emoji: "🎬", label: "Main character mood", user_message: "покажи фотку в стиле главного героя", photo_type: "selfie", scene_hint: "",
        packId: "vibe", unlockLevel: 22, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_soft", emoji: "🕊", label: "Soft mood", user_message: "покажи нежное фото", photo_type: "selfie", scene_hint: "",
        packId: "base", unlockLevel: 1, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_low_energy", emoji: "🔋", label: "Low energy", user_message: "нет сил, скинь фотку", photo_type: "selfie", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_silly", emoji: "🤪", label: "Silly mood", user_message: "покажи дурашливое фото", photo_type: "selfie", scene_hint: "",
        packId: "vibe", unlockLevel: 22, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_lonely_hours", emoji: "🌌", label: "Lonely hours", user_message: "одиноко, покажи фотку", photo_type: "selfie", scene_hint: "",
        packId: "night", unlockLevel: 5, category: "mood",
        visibility: { mobile: "visible" }, availability: "level",
        secondaryPackIds: ["real"] },
      { id: "mood_confident", emoji: "💫", label: "Confident mood",
        user_message: "покажи уверенное настроение",
        photo_type: "selfie", scene_hint: "",
        packId: "vibe", unlockLevel: 22, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
      { id: "mood_melancholy", emoji: "🎭", label: "Melancholy", user_message: "покажи меланхоличное фото", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "mood",
        visibility: { mobile: "visible" }, availability: "level" },
    ],
  },
  {
    id: "spicy",
    emoji: "🔒",
    label: "Spicy",
    tier_required: "plus",
    subcategories: [
      { id: "spicy_teasing", emoji: "😏", label: "A little teasing", user_message: "хочу немного дерзкое фото", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_swimwear", emoji: "🩱", label: "Swimwear", user_message: "покажи фотку в купальнике", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_beach", emoji: "🏖", label: "Beach look", user_message: "есть фотки с пляжа?", photo_type: "selfie", scene_hint: "",
        packId: "active", unlockLevel: 28, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_spa", emoji: "♨️", label: "Spa mood", user_message: "есть фото из spa?", photo_type: "selfie", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_eyes_only", emoji: "🔐", label: "One for your eyes only", user_message: "покажи фото только для меня", photo_type: "selfie", scene_hint: "",
        packId: "real", unlockLevel: 25, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_shower", emoji: "🚿", label: "Just out of the shower", user_message: "скинь фотку после душа", photo_type: "selfie", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
      { id: "spicy_towel", emoji: "🛁", label: "Wrapped in a towel", user_message: "покажи фотку в полотенце", photo_type: "selfie", scene_hint: "",
        packId: "cozy", unlockLevel: 16, category: "spicy",
        visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
    ],
  },
];

/**
 * Pure heuristic: should the menu `photoRequest` be honored, or did the
 * user type a free-text message that should run through the LLM
 * classifier instead?
 *
 * Truth-table:
 *   content empty           → true  (legacy camera-button menu picker)
 *   content == chip text    → true  (explicit chip pick that echoed text)
 *   chip text empty/unknown → false (e.g. subcategory='selfie_default'
 *                                    sentinel — the client has no actual
 *                                    menu pick, it's a typed-chip tap)
 *   chip text != content    → false (free-text message that doesn't
 *                                    match the picked chip)
 *
 * Real prod 2026-05-07 (user c6a7fee4):
 *   Take 1 — typed "покажи свою камеру", client sent
 *     photoRequest={subcategory:'selfie_cafe'} → MENU forced cafe selfie.
 *     First fix dropped photoRequest when content != chip text. ✓
 *   Take 2 — typed "покажи фото с камеры", client sent
 *     photoRequest={subcategory:'selfie_default'}, chipType='photo'.
 *     `selfie_default` isn't in PHOTO_MENU so chipMsg="" — first version
 *     of this heuristic treated empty chipMsg as "unknown, don't second-
 *     guess" and TRUSTED the photoRequest, MENU still won. Now empty
 *     chipMsg with non-empty content is the strongest signal that
 *     photoRequest is bogus — drop it.
 *
 * Pinned by chat_core.test.ts.
 */
export function isExplicitMenuPick(
  content: string | null | undefined,
  chipUserMessage: string | null | undefined,
  chipLabel?: string | null,
): boolean {
  const c = (content ?? "").trim().toLowerCase();
  if (c.length === 0) return true; // empty content → trust photoRequest

  // 1. Exact match against the catalog `user_message` (RU canonical).
  const chip = (chipUserMessage ?? "").trim().toLowerCase();
  if (chip.length > 0 && c === chip) return true;

  // 2. Cross-locale fallback. The client may have sent a localized
  //    variant ("Show me a photo in bed" for EN) that doesn't equal the
  //    RU `user_message`. The catalog `label` is a short English noun
  //    phrase ("In bed", "At a cafe", "Golden hour") — if it appears as
  //    a substring of content, accept it as an explicit pick.
  //
  //    This still rejects the 2026-05-07 bug (free-text "покажи свою
  //    камеру" + photoRequest=selfie_cafe → label "At a cafe" isn't in
  //    "покажи свою камеру" → false → photoRequest dropped, LLM
  //    classifies). It only adds the locale-mismatch case to the
  //    "explicit pick" set.
  const label = (chipLabel ?? "").trim().toLowerCase();
  if (label.length > 0 && c.includes(label)) return true;

  return false;
}

/**
 * Find subcategory by ID. Returns category + subcategory with randomized scene_hint.
 * Resolves SLUG_ALIASES (V1 transition shim) before lookup.
 */
export function findSubcategoryById(
  subcategoryId: string,
): { category: PhotoCategory; sub: PhotoSubcategory } | null {
  // Slug alias compat shim (sub-spec D V1 transition; drop after 30 days)
  const canonicalId = SLUG_ALIASES[subcategoryId] ?? subcategoryId;

  for (const cat of PHOTO_MENU) {
    const sub = cat.subcategories.find((s) => s.id === canonicalId);
    if (sub) {
      return {
        category: cat,
        sub: { ...sub, scene_hint: getSceneHint(sub.id) },
      };
    }
  }
  return null;
}

// Back-compat alias — call sites still import `findSubcategory`. Drop once
// they all migrate to `findSubcategoryById`.
export const findSubcategory = findSubcategoryById;

// ═══════════════════════════════════════════════════════════════════════════
// HELPERS (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

/** Returns chips whose primary `packId` matches OR whose `secondaryPackIds`
 *  includes the given pack. */
export function getChipsForPack(packId: PackId): PhotoSubcategory[] {
  const result: PhotoSubcategory[] = [];
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      if (sub.packId === packId) {
        result.push(sub);
      } else if (sub.secondaryPackIds?.includes(packId)) {
        result.push(sub);
      }
    }
  }
  return result;
}

/** Returns the next pack the user will unlock, or null if all unlocked. */
export function getNextUnlockingPack(userLevel: number): ScenePack | null {
  for (const pack of SCENE_PACKS) {
    if (pack.unlockLevel > userLevel) return pack;
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// VALIDATION (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type CanUseResult =
  | { ok: true; sub: PhotoSubcategory }
  | { ok: false; reason: "unknown" | "hidden_mobile" | "below_unlock_level"
                       | "missing_pet_canon" | "missing_city" | "missing_integration"
                       | "tier_required" };

export interface CanUseInput {
  subcategoryId: string;
  userLevel: number;
  subscriptionTier: "free" | "plus" | "pro";
  platform: "ios" | "android" | "web";
  characterCanon: { pet?: { name: string } | null; [k: string]: unknown };
  cityKnown: boolean;
  connectedIntegrations: string[];
}

export function canUsePhotoSubcategory(input: CanUseInput): CanUseResult {
  const found = findSubcategoryById(input.subcategoryId);
  if (!found) return { ok: false, reason: "unknown" };
  const sub = found.sub;

  // visibility check (mobile)
  if (input.platform !== "web" && sub.visibility?.mobile === "hidden") {
    return { ok: false, reason: "hidden_mobile" };
  }

  // level gate
  if ((sub.unlockLevel ?? 1) > input.userLevel) {
    return { ok: false, reason: "below_unlock_level" };
  }

  // canon requirements
  if (sub.requires?.petInCanon && !input.characterCanon.pet) {
    return { ok: false, reason: "missing_pet_canon" };
  }
  if (sub.requires?.cityKnown && !input.cityKnown) {
    return { ok: false, reason: "missing_city" };
  }
  if (sub.requires?.integration &&
      !input.connectedIntegrations.includes(sub.requires.integration)) {
    return { ok: false, reason: "missing_integration" };
  }

  // tier gate
  if (sub.availability === "plus" && input.subscriptionTier === "free") {
    return { ok: false, reason: "tier_required" };
  }
  if (sub.availability === "pro" && input.subscriptionTier !== "pro") {
    return { ok: false, reason: "tier_required" };
  }

  return { ok: true, sub };
}
