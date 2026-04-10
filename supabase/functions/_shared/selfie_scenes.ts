// supabase/functions/_shared/selfie_scenes.ts
// Daily rotating selfie scenes for variety.
// Picked by: scenes[dayOfYear % scenes.length]
// These describe WHERE and WHAT — not WHO (character identity comes from elsewhere).

export const SELFIE_SCENES = [
  // ── Home / Chill ──
  "lying on bed scrolling phone, lazy afternoon light through curtains",
  "morning, just woke up, messy hair, holding coffee mug, soft light",
  "on the couch under a blanket, laptop on knees, cozy evening",
  "in the bathtub, bubbles, candle lit, phone held above water",
  "standing at the kitchen counter making a sandwich at 2am",
  "sitting on the floor surrounded by laundry, half-folded",
  "watering plants on a windowsill, morning sun",
  "in bed with a book, reading light on, late night",
  "sitting cross-legged on the floor eating cereal from the box",
  "just out of the shower, towel on head, mirror foggy",
  "dancing alone in the living room, speaker on the table",
  "on the balcony wrapped in a hoodie, first coffee of the day",
  "reorganizing the bookshelf, books stacked everywhere",
  "lying upside down on the couch, legs over the backrest",
  "midnight snack raid, fridge light illuminating face",

  // ── Café / Restaurant ──
  "at a cozy café with a latte, warm window light, pastry on the table",
  "outdoor café terrace, sunglasses pushed up on head, iced drink",
  "at a ramen shop, steam rising from the bowl, chopsticks in hand",
  "sitting at a bar counter, cocktail in hand, moody lighting",
  "bakery counter, pointing at something in the display case",
  "brunch spot, messy table of plates, laughing",
  "eating ice cream on a bench outside, melting a little",
  "at a food truck window, holding something wrapped in paper",
  "coffee shop, working on laptop but looking up at camera",
  "at a wine bar, single glass, dim candlelight",

  // ── Outdoors / Walking ──
  "walking on a city street, golden hour, buildings behind",
  "park bench with headphones, autumn leaves around",
  "sitting on grass in a park, picnic blanket, dappled sunlight",
  "rainy street, holding an umbrella, puddle reflections",
  "at the beach, sand on feet, sunset horizon",
  "hiking trail, slightly sweaty, trees and sky behind",
  "on a bridge over a canal, city skyline",
  "leaning against a brick wall, alley with string lights",
  "night walk, neon signs reflecting on wet pavement",
  "sitting on stone steps of an old building, pigeons nearby",
  "on a rooftop, city lights below, wind in hair, dusk",
  "farmers market, holding a bunch of flowers or fruit",
  "waiting at a tram stop, earbuds in, looking to the side",
  "on a bike, stopped at a light, one foot on the ground",
  "walking through a tunnel, dramatic light at the end",
  "sitting by a fountain, legs dangling, splashing water",
  "at a flea market, holding a random vintage find",
  "under a big tree, reading something on phone, shade pattern",
  "on a ferry or boat, water and wind, hair blowing",
  "sitting on a dock, feet above water, golden light",

  // ── Shopping / Errands ──
  "mirror selfie in a fitting room, trying something unexpected",
  "grocery store aisle, holding something weird, confused face",
  "at a record shop, flipping through vinyl",
  "bookstore, sitting on the floor between shelves",
  "thrift store, holding up a ridiculous jacket",
  "at a plant shop, surrounded by greenery",
  "in a museum gift shop, posing with a silly postcard",
  "trying on sunglasses at a street vendor",

  // ── Creative / Work ──
  "painting or drawing at a messy desk, paint on hands",
  "at a music store, trying a guitar or keyboard",
  "in a pottery class, clay on fingers, spinning wheel",
  "writing in a journal at a window seat, pen in mouth",
  "setting up a camera or tripod, behind-the-scenes vibe",
  "in a library, huge stack of books, peeking over them",
  "at a co-working space, headphones on, focused but looking up",
  "building something with tools, concentrated face, workshop",
  "at an art gallery, standing in front of a large painting",
  "in a recording studio or music room, headphones around neck",

  // ── Social / Events ──
  "at a concert venue, stage lights in background, before the show",
  "karaoke room, microphone in hand, dramatic pose",
  "bowling alley, holding a ball, colorful lanes behind",
  "at a cinema, popcorn bucket, dark theater glow",
  "house party, fairy lights, drink in hand, blurry background",
  "at a sports bar, watching a game, mid-reaction",
  "playing board games at a table, intense concentration",
  "at an arcade, neon glow, joystick in hand",
  "escape room, looking at clues on a wall, thinking face",
  "at a friend's rooftop BBQ, sunset, holding a plate",

  // ── Fitness / Active ──
  "at the gym, post-workout, slightly sweaty, proud face",
  "yoga mat at home, mid-stretch, morning light",
  "running in a park, paused to catch breath, earbuds in",
  "swimming pool edge, wet hair, squinting at sun",
  "rock climbing wall, chalk on hands, looking down",
  "skateboard or rollerblade, knee pads, urban setting",
  "playing basketball alone at an outdoor court, sunset",
  "stretching on the floor, cat trying to help",

  // ── Transport / Travel ──
  "train window seat, countryside passing by, reflection in glass",
  "airport terminal, headphones on, backpack beside, waiting",
  "backseat of a car, window down, wind in hair",
  "on a bus, foggy window, drawing a smiley on it",
  "at a train station platform, vintage architecture",
  "in an airplane, window shade up, clouds outside",
  "waiting for a flight, passport in hand, sleepy face",
  "road trip, feet on dashboard, open road ahead",

  // ── Weather / Mood ──
  "rainy window behind, wrapped in a blanket, tea in hands",
  "first snow, catching snowflakes, puffy jacket",
  "hot summer day, fan blowing, popsicle melting",
  "foggy morning, mysterious street, coat collar up",
  "thunderstorm outside, watching from inside, dramatic sky",
  "windy day, scarf flying, laughing, trying to hold hair",
  "cherry blossoms falling, spring, pink light",
  "autumn park, kicking leaves, warm sweater",

  // ── Night / Moody ──
  "dimly lit room, only screen glow on face, late night",
  "candle-lit dinner for one, wine glass, contemplative",
  "stargazing on a blanket, lying on back, night sky",
  "late night drive, dashboard lights, city blurred outside",
  "rooftop at night, city skyline, string lights",
  "neon-lit street, rain puddles, urban mood",
  "bonfire at a beach, sparks floating, warm glow",
  "empty parking lot at night, dramatic single streetlight",

  // ── Quirky / Fun ──
  "wearing a paper crown from a cracker, silly face",
  "hiding behind a huge stuffed animal, only eyes visible",
  "covered in paint after a creative disaster",
  "trying to take a selfie but the pet photobombs",
  "wearing an apron, failed baking attempt visible behind",
  "holding an absurdly large pizza slice",
  "blanket fort, fairy lights inside, cozy cave",
  "face mask on, cucumber slices, self-care moment",
  "assembling IKEA furniture, instructions upside down, chaos",
  "caught in the rain without umbrella, soaked but laughing",
  "wearing yesterday's clothes, 'don't judge me' expression",
  "trying to carry too many grocery bags at once",
  "lying on the floor staring at the ceiling, existential moment",
  "pillow fight aftermath, feathers everywhere",
  "making a ridiculous face while video-calling someone",
];

/**
 * Get today's selfie scene for a specific character.
 * Each character gets a different scene on the same day.
 * Uses character ID as seed so it's deterministic but unique per character.
 */
export function getDailySelfieScene(characterId: string): string {
  const now = new Date();
  const dayOfYear = Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86400000);
  // Hash character ID to a number for offset
  let hash = 0;
  for (let i = 0; i < characterId.length; i++) {
    hash = ((hash << 5) - hash + characterId.charCodeAt(i)) | 0;
  }
  return SELFIE_SCENES[Math.abs(dayOfYear + hash) % SELFIE_SCENES.length];
}
