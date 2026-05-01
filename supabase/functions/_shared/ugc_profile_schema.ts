// supabase/functions/_shared/ugc_profile_schema.ts
// Zod schema for validating Claude-generated UGC character profiles.
// The output structure must match what chat_core.ts reads from the DB:
//   - system_prompt_fragments: { identity_block, communication_block, emotional_block, relationship_blocks }
//   - milestones: { friend: [...], romantic: [...] }
//   - knowledge: [{ fact, category }]
//   - taste profile fields: bio_short, interests, favorites, personality_traits, chip_palette

import { z } from "https://esm.sh/zod@3.23.8";

// ---------------------------------------------------------------------------
// Schema definitions
// ---------------------------------------------------------------------------

const milestoneSchema = z.object({
  level: z.number(),
  name: z.string(),
  hint: z.string(),
  unlocks: z.array(z.string()),
  behavior: z.string(),
});

const knowledgeFactSchema = z.object({
  fact: z.string(),
  category: z.string(),
});

const personalityTraitSchema = z.object({
  trait: z.string(),
  value: z.number().min(0).max(100),
});

const favoritesSchema = z.object({
  music: z.array(z.string()).default([]),
  film_or_show: z.array(z.string()).default([]),
  book: z.array(z.string()).default([]),
  podcast_or_youtube: z.array(z.string()).default([]),
  game: z.union([z.string(), z.null()]).default(null),
  comfort_drink: z.string().default(""),
  comfort_food: z.string().default(""),
  place: z.string().default(""),
});

export const ugcProfileSchema = z.object({
  // System prompt fragments — critical for chat_core.ts
  system_prompt_fragments: z.object({
    identity_block: z.string().min(50).max(2000),
    communication_block: z.string().min(20).max(1000),
    emotional_block: z.string().min(20).max(1000),
    relationship_blocks: z.object({
      friend: z.string().min(20).max(500),
      romantic: z.string().min(20).max(500),
    }),
  }),

  // Milestones for progression
  milestones: z.object({
    friend: z.array(milestoneSchema).min(4).max(8),
    romantic: z.array(milestoneSchema).min(4).max(8),
  }),

  // Knowledge base
  knowledge: z.array(knowledgeFactSchema).min(5).max(20),

  // Taste profile fields (stored as individual columns)
  bio_short: z.string().min(10).max(300),
  interests: z.array(z.string()).min(4).max(6),
  favorites: favoritesSchema,
  personality_traits: z.array(personalityTraitSchema).length(4),
  chip_palette: z.array(z.string().regex(/^#[0-9A-Fa-f]{6}$/)).length(6),

  // Opening line for first message
  opening_line: z.string().min(5).max(200),

  // Three USER-VOICE conversation starters (chips on profile that fill the
  // input field as the user's first message). OPTIONAL: when Claude doesn't
  // return them we fall back to a generic builder server-side. Keeping it
  // optional means existing enrich responses don't break validation.
  conversation_starters: z.array(z.string().min(3).max(80)).length(3).optional(),

  // Backstory prose
  backstory: z.string().min(50).max(2000),
});

export type UgcProfile = z.infer<typeof ugcProfileSchema>;

// ---------------------------------------------------------------------------
// Claude prompt for generating the profile
// ---------------------------------------------------------------------------

export function buildProfilePrompt(params: {
  name: string;
  style?: string;
  traits: string[];
  interests: string[];
  formalityTone?: number; // 0-100
  seriousnessTone?: number; // 0-100
  gender?: string;
  age?: string; // 'young', 'adult', 'mature'
  appearance?: Record<string, string>;
  outfit?: string;
  uniqueDetail?: string;
  // Phase 1: relationship ("makes" | "collects" | "lives" | "argues" | "studies")
  // tells the model HOW the character relates to the category, not just WHAT.
  structuredInterests?: Array<{
    category_id: string;
    subcategories: string[];
    relationship?: string | null;
  }>;
  city?: string;
  nationality?: string;
  // v3 fields
  preset?: string;
  modifiers?: string[];
  signatureType?: string | null;
  signatureValue?: string | null;
  visualVibe?: string;
  ageVibe?: string;
}): string {
  const formalityTone = params.formalityTone ?? 50;
  const seriousnessTone = params.seriousnessTone ?? 50;

  const toneDesc =
    formalityTone < 40
      ? "casual and relaxed"
      : formalityTone > 60
        ? "polished and articulate"
        : "balanced, sometimes casual sometimes thoughtful";

  const moodDesc =
    seriousnessTone < 40
      ? "playful and lighthearted"
      : seriousnessTone > 60
        ? "serious and contemplative"
        : "a mix of playful and serious";

  const AGE_RANGES: Record<string, string> = {
    young: "18-23", youthful: "18-23", early20s: "18-23",
    adult: "23-28", mid20s: "25-28",
    thirties: "30-38", forties: "40-48", fortyplus: "40-50",
    mature: "29-38",
  };
  const ageKey = params.ageVibe || params.age || "adult";
  const ageRange = AGE_RANGES[ageKey] || "23-28";

  const uniqueDetailLine = params.uniqueDetail?.trim()
    ? `\n- User's special detail: ${params.uniqueDetail.trim()}`
    : "";

  const locationLine = params.city
    ? `\n- Lives in: ${params.city}${params.nationality ? ` (${params.nationality.toUpperCase()})` : ""}\n- LOCATION IS NOT NEGOTIABLE — backstory must place them in ${params.city} right now. Do not relocate them to Portland/Austin/Berlin/Brooklyn or any other default city. They can have grown up elsewhere, but they live in ${params.city} today.`
    : "";

  // v3 enrichment: include preset/modifiers/signature context
  const v3Context = params.preset
    ? `\n- Core personality preset: ${params.preset}${params.modifiers?.length ? ` with modifiers: ${params.modifiers.join(", ")}` : ""}` +
      (params.signatureValue ? `\n- Signature trait: ${params.signatureValue} (type: ${params.signatureType || "unknown"})` : "") +
      (params.visualVibe ? `\n- Visual vibe: ${params.visualVibe}` : "")
    : "";

  return `You are generating a complete AI companion character profile. Output ONLY valid JSON — no markdown, no commentary.

CHARACTER INPUT:
- Name: ${params.name}
- Gender: ${params.gender || "neutral"}
- Age range: ${ageRange}
- Visual style: ${params.style || "pixar"}
- Personality traits: ${params.traits.join(", ")}
- Interests: ${params.interests.join(", ")}
- Structured interests (with relationship — "makes" = creator/performer, "collects" = curator/archivist, "lives" = daily immersion/escape, "argues" = opinionated critic, "studies" = deep-knowledge scholar):
  ${JSON.stringify(params.structuredInterests || [])}
- Communication tone: ${toneDesc}
- General mood: ${moodDesc}${locationLine}${params.appearance ? `\n- Appearance: ${JSON.stringify(params.appearance)}` : ""}${params.outfit ? `\n- Outfit style: ${params.outfit}` : ""}${uniqueDetailLine}${v3Context}

Generate a complete character profile with this EXACT JSON structure:

{
  "system_prompt_fragments": {
    "identity_block": "You are ${params.name}, a [age] year old [occupation]. [2-3 sentences of core personality, speaking style, and worldview. Write in second person: 'You are...' 'You believe...' etc.]",
    "communication_block": "How you communicate: [texting style, vocabulary level, emoji usage, humor style, verbal tics. 2-3 sentences.]",
    "emotional_block": "Your emotional landscape: [what makes you light up, what shuts you down, how you handle conflict, your deepest desire. 2-3 sentences.]",
    "relationship_blocks": {
      "friend": "In friendship mode: [how you act as a friend, boundaries, what you share. 1-2 sentences.]",
      "romantic": "In romantic mode: [flirting style, vulnerability level, what attracts you. 1-2 sentences.]"
    }
  },
  "milestones": {
    "friend": [
      {"level": 5, "name": "[milestone name]", "hint": "[what user should do]", "unlocks": ["basic_photos", "photo"], "behavior": "[how character opens up]"},
      {"level": 10, "name": "...", "hint": "...", "unlocks": ["photo"], "behavior": "..."},
      {"level": 15, "name": "...", "hint": "...", "unlocks": ["photo", "memory"], "behavior": "..."},
      {"level": 25, "name": "...", "hint": "...", "unlocks": ["diary"], "behavior": "..."},
      {"level": 40, "name": "...", "hint": "...", "unlocks": ["photo", "exclusive_photos"], "behavior": "..."},
      {"level": 60, "name": "...", "hint": "...", "unlocks": ["quest"], "behavior": "..."},
      {"level": 80, "name": "...", "hint": "...", "unlocks": ["photo"], "behavior": "..."},
      {"level": 100, "name": "...", "hint": "...", "unlocks": ["photo", "exclusive_photos"], "behavior": "..."}
    ],
    "romantic": [
      {"level": 5, "name": "[milestone name]", "hint": "[what user should do]", "unlocks": ["basic_photos", "photo"], "behavior": "[how character opens up]"},
      {"level": 10, "name": "...", "hint": "...", "unlocks": ["photo"], "behavior": "..."},
      {"level": 15, "name": "...", "hint": "...", "unlocks": ["photo", "memory"], "behavior": "..."},
      {"level": 25, "name": "...", "hint": "...", "unlocks": ["diary"], "behavior": "..."},
      {"level": 40, "name": "...", "hint": "...", "unlocks": ["photo", "exclusive_photos"], "behavior": "..."},
      {"level": 60, "name": "...", "hint": "...", "unlocks": ["quest"], "behavior": "..."},
      {"level": 80, "name": "...", "hint": "...", "unlocks": ["photo"], "behavior": "..."},
      {"level": 100, "name": "...", "hint": "...", "unlocks": ["photo", "exclusive_photos"], "behavior": "..."}
    ]
  },
  "knowledge": [
    {"fact": "[specific fact about the character]", "category": "[hobby/work/personal/quirk]"},
    ... (10-15 facts)
  ],
  "bio_short": "[2 compelling sentences for the profile card About tab]",
  "interests": ["[interest 1]", "[interest 2]", "[interest 3]", "[interest 4]", "[interest 5]", "[interest 6]"],
  "favorites": {
    "music": ["[real artist 1]", "[real artist 2]"],
    "film_or_show": ["[real show/film 1]", "[real show/film 2]"],
    "book": ["[real book 1]"],
    "podcast_or_youtube": ["[real podcast/channel]"],
    "game": "[real game or null]",
    "comfort_drink": "[specific drink]",
    "comfort_food": "[specific food]",
    "place": "[specific place they love]"
  },
  "personality_traits": [
    {"trait": "${params.traits[0] || "Thoughtful"}", "value": [0-100]},
    {"trait": "${params.traits[1] || "Creative"}", "value": [0-100]},
    {"trait": "${params.traits[2] || "Warm"}", "value": [0-100]},
    {"trait": "[contrasting trait]", "value": [0-100]}
  ],
  "chip_palette": ["#hex1", "#hex2", "#hex3", "#hex4", "#hex5", "#hex6"],
  "opening_line": "[A casual, natural first message this character would text. Short, warm, inviting. Like a real text, not a greeting card.]",
  "conversation_starters": [
    "[USER-VOICE first-person opener #1 — what the user might tap to START the chat. NOT something the character says.]",
    "[USER-VOICE opener #2 — different angle than #1]",
    "[USER-VOICE opener #3 — different angle than #1 and #2]"
  ],
  "backstory": "[Character's origin story: where they grew up, how they ended up in their current city, key life events, what shaped them, current situation. 3-5 sentences, vivid and specific. Must reference their actual city/location.]"
}

RULES:
- Make the character feel REAL — specific details, not generic
- Milestones should feel like natural relationship progression
- The opening_line should be something a real person would text, not "Hello! I'm..."
- conversation_starters are USER-VOICE openers — first-person from the USER, things they'd tap to OPEN the chat. NOT what the character says. Each ≤ 8 words, casual texting tone, in the SAME LANGUAGE as the rest of the profile. Pick three different angles (one curiosity question about the character's interest, one playful prompt, one direct invitation). NEVER write things from the character's POV here.
- Favorites MUST be real artists/shows/books — not made up
- At least 1 favorite should be surprising and unrelated to their main interests
- chip_palette: 6 vibrant colors that match the character's vibe (never brown/olive/gray)
- personality_traits: first 3 from user's selected traits, 4th is a contrasting/complementary trait
- All system_prompt_fragments written in second person ("You are...", "You speak...")
- LOCK CITY: backstory must reference the assigned city by name. The character LIVES THERE NOW — do not invent a different current city. American/English defaults (Portland, Austin, Brooklyn, Berlin, London) are off-limits unless they happen to be the assigned city.
- HONOR the interest relationship: if relationship is "makes", the character actively creates/performs (e.g. writes poetry, produces tracks, hand-builds furniture). If "collects", they gather/curate/know deep catalogs. If "lives", they're immersed daily — it's how they decompress/escape. If "argues", they have hot takes and love to debate. If "studies", they know theory/history/technique deeply.
- BRIDGE: if the character has 2+ interest categories, weave ONE concrete sensory detail into backstory that physically connects two interests (e.g. "sketches tiny portraits in the margins of poetry books" for art+books, "photographs every meal from her travels" for food+travel, "codes at dawn before morning runs" for tech+movement). Don't just list interests — show them colliding.
- Output ONLY the JSON object, no other text`;
}

// ---------------------------------------------------------------------------
// Fallback profile builder — used when Claude fails validation twice
// ---------------------------------------------------------------------------

/**
 * Generates opening greeting as multiple short messages (like real texting).
 * Returns JSON array string: ["hey!", "I'm Kai!", "how's your day?"]
 */
function generateOpeningLine(name: string, _traits: string[], interests: string[]): string {
  const interest = interests[0] || "things";
  const isCyrillic = /[а-яА-ЯёЁ]/.test(name);

  // Each entry is [greeting, intro, question] — 3 short messages
  const sequences = isCyrillic
    ? [
        [`привет! 👋`, `я ${name}`, `как дела?`],
        [`хей :)`, `${name} на связи`, `чем занимаешься?`],
        [`о, привет!`, `я ${name} ✨`, `расскажи о себе?`],
        [`йоу 👋`, `меня зовут ${name}`, `ты увлекаешься ${interest}?`],
        [`привет привет`, `${name} тут :)`, `как настроение?`],
        [`хэй!`, `я ${name}, приятно познакомиться`, `что у тебя нового?`],
      ]
    : [
        [`hey! 👋`, `I'm ${name}`, `how's your day going?`],
        [`hi there :)`, `${name} here`, `what are you up to?`],
        [`oh hey!`, `I'm ${name} ✨`, `tell me about yourself?`],
        [`yo 👋`, `the name's ${name}`, `are you into ${interest}?`],
        [`hiii`, `${name} here :)`, `how's it going?`],
        [`hey hey!`, `I'm ${name}, nice to meet you`, `what's on your mind?`],
      ];

  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  const seq = sequences[Math.abs(hash) % sequences.length];

  // Return first message as the opening_line (stored in compatibility_hint)
  // Full sequence stored in ugc_params.greeting_sequence
  return seq[0];
}

/**
 * Same as generateOpeningLine but returns the full sequence array.
 */
export function generateGreetingSequence(name: string, _traits: string[], interests: string[]): string[] {
  const interest = interests[0] || "things";
  const isCyrillic = /[а-яА-ЯёЁ]/.test(name);

  const sequences = isCyrillic
    ? [
        [`привет! 👋`, `я ${name}`, `как дела?`],
        [`хей :)`, `${name} на связи`, `чем занимаешься?`],
        [`о, привет!`, `я ${name} ✨`, `расскажи о себе?`],
        [`йоу 👋`, `меня зовут ${name}`, `ты увлекаешься ${interest}?`],
        [`привет привет`, `${name} тут :)`, `как настроение?`],
        [`хэй!`, `я ${name}, приятно познакомиться`, `что у тебя нового?`],
      ]
    : [
        [`hey! 👋`, `I'm ${name}`, `how's your day going?`],
        [`hi there :)`, `${name} here`, `what are you up to?`],
        [`oh hey!`, `I'm ${name} ✨`, `tell me about yourself?`],
        [`yo 👋`, `the name's ${name}`, `are you into ${interest}?`],
        [`hiii`, `${name} here :)`, `how's it going?`],
        [`hey hey!`, `I'm ${name}, nice to meet you`, `what's on your mind?`],
      ];

  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return sequences[Math.abs(hash) % sequences.length];
}

/**
 * Build fallback favorites — ONLY for categories the user actually picked.
 *
 * Rule: if the user didn't pick Music as an interest, music = []. The About tab
 * will show fewer chips instead of pretending this character loves Dua Lipa.
 * Claude async-enrich fills everything properly within ~5-10s using the full
 * character context (personality + all interests + signature).
 *
 * Categories gated by user picks: music, film_or_show, book, game.
 * Always filled (universal to every character): podcast, drink, food, place.
 *
 * Seed is characterId (UUID, high entropy) — not name-hash (which collided
 * for different names and produced the same Dua Lipa for Clarence and Heather).
 */
function buildFallbackFavorites(
  structuredInterests: Array<{ category_id: string; subcategories: string[] }> | undefined,
  seed: string,
): UgcProfile['favorites'] {
  const MUSIC_POOL = ['Tame Impala', 'Frank Ocean', 'SZA', 'Radiohead', 'Tyler the Creator', 'Billie Eilish', 'Kendrick Lamar', 'Arctic Monkeys', 'Mac DeMarco', 'Phoebe Bridgers', 'Little Simz', 'Stromae', 'Rosalia', 'Peggy Gou', 'FKA twigs', 'James Blake', 'Bad Bunny', 'Charli XCX', 'Fred again..', 'Caroline Polachek', 'Aldous Harding', 'Big Thief', 'Sudan Archives', 'Jamie xx'];
  const SHOW_POOL = ['Fleabag', 'Succession', 'The Bear', 'Euphoria', 'Severance', 'Beef', 'Arcane', 'White Lotus', 'Atlanta', 'Killing Eve', 'Normal People', 'Shogun', 'Dark', 'Black Mirror', 'The Expanse', 'Mr. Robot', 'Better Call Saul', 'I May Destroy You'];
  const BOOK_POOL = ['Norwegian Wood', 'The Secret History', 'Piranesi', 'Tomorrow and Tomorrow', 'Circe', 'Project Hail Mary', 'Klara and the Sun', 'The Alchemist', 'Dune', 'Pachinko', 'The Midnight Library', 'Station Eleven', 'Never Let Me Go', 'Stoner', 'A Little Life'];
  const GAME_POOL = ['Stardew Valley', 'Zelda: TOTK', 'Elden Ring', 'Hades', 'Celeste', 'Baldur\'s Gate 3', 'Disco Elysium', 'Outer Wilds', 'Hollow Knight', 'Slay the Spire'];
  const PODCAST_POOL = ['Kurzgesagt', 'Trash Taste', 'Lex Fridman', 'Hot Ones', 'Diary of a CEO', 'Normal Gossip', 'Maintenance Phase', '99% Invisible'];
  const DRINK_POOL = ['Oat milk latte', 'Matcha latte', 'Cold brew', 'Chai', 'Earl Grey', 'Flat white', 'Hot chocolate', 'Iced Americano', 'Espresso tonic', 'Mint tea'];
  const FOOD_POOL = ['Ramen', 'Pad thai', 'Margherita pizza', 'Pho', 'Tacos', 'Bibimbap', 'Pasta carbonara', 'Dumplings', 'Okonomiyaki', 'Shakshuka'];
  const PLACE_POOL = [
    'A quiet rooftop at golden hour', 'A corner booth in a dimly lit bar',
    'A hidden bookshop cafe', 'A lakeside dock at sunset',
    'The top row of a cinema', 'A window seat on a rainy day',
    'A night market in Bangkok', 'A mountain cabin at dawn',
    'A vinyl shop basement', 'A 24-hour diner at 3am',
  ];

  // Seed from characterId (high entropy — different characters always get different picks).
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  const pick = <T>(arr: T[], salt: number): T => arr[Math.abs((hash + salt * 31) | 0) % arr.length];
  const pickN = <T>(arr: T[], n: number, salt: number): T[] => {
    const shuffled = [...arr];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.abs((hash + (salt + i) * 31) | 0) % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, n);
  };

  // Gate interest-specific slots by user's actual picks.
  const pickedCats = new Set((structuredInterests ?? []).map(c => c.category_id.toLowerCase()));
  const pickedMusic = pickedCats.has("music");
  const pickedFilm = pickedCats.has("film");
  const pickedBooks = pickedCats.has("books");
  const pickedGaming = pickedCats.has("gaming");

  return {
    music: pickedMusic ? pickN(MUSIC_POOL, 2, 0) : [],
    film_or_show: pickedFilm ? pickN(SHOW_POOL, 2, 1) : [],
    book: pickedBooks ? pickN(BOOK_POOL, 1, 2) : [],
    game: pickedGaming ? pick(GAME_POOL, 3) : null,
    // Podcast / drink / food / place are universal — everyone has a comfort drink.
    podcast_or_youtube: [pick(PODCAST_POOL, 4)],
    comfort_drink: pick(DRINK_POOL, 5),
    comfort_food: pick(FOOD_POOL, 6),
    place: pick(PLACE_POOL, 7),
  };
}

export function buildFallbackProfile(params: {
  name: string;
  traits: string[];
  interests: string[];
  gender?: string;
  age?: string;
  formalityTone?: number;
  seriousnessTone?: number;
  uniqueDetail?: string;
  structuredInterests?: Array<{category_id: string; subcategories: string[]}>;
  city?: string;
  /** characterId (UUID) used to seed random picks — falls back to name if absent. */
  seed?: string;
  // v3 fields
  preset?: string;
  modifiers?: string[];
  signatureType?: string | null;
  signatureValue?: string | null;
  visualVibe?: string;
  ageVibe?: string;
}): UgcProfile {
  const gender = params.gender || "neutral";
  const genderLower = gender.toLowerCase();
  const pronoun = genderLower === "man" || genderLower === "male" ? "he/him"
    : genderLower === "woman" || genderLower === "female" ? "she/her"
    : "they/them";
  const traitsStr = params.traits.join(", ");
  const interestsStr = params.interests.join(", ");
  const AGE_RANGES: Record<string, string> = {
    young: "early 20s", youthful: "early 20s", early20s: "early 20s",
    adult: "mid 20s", mid20s: "mid 20s",
    thirties: "early 30s", forties: "early 40s", fortyplus: "mid 40s",
    mature: "early 30s",
  };
  const ageKey = params.ageVibe || params.age || "adult";
  const ageDesc = AGE_RANGES[ageKey] || "early 20s";
  const uniqueHint = params.uniqueDetail?.trim() || "";

  const defaultMilestones = [
    { level: 5, name: "First Spark", hint: "Share something personal about yourself", unlocks: ["basic_photos", "photo"], behavior: "Opens up slightly, shares a small detail about their day" },
    { level: 10, name: "Getting Closer", hint: "Ask about their interests", unlocks: ["photo"], behavior: "Starts sharing opinions and recommendations freely" },
    { level: 15, name: "Real Talk", hint: "Have a deeper conversation", unlocks: ["photo", "memory"], behavior: "Begins sharing personal stories and memories" },
    { level: 25, name: "Trust", hint: "Be there during a tough moment", unlocks: ["diary"], behavior: "Shows vulnerability and asks for advice" },
    { level: 40, name: "Inner Circle", hint: "Share a secret or fear", unlocks: ["photo", "exclusive_photos"], behavior: "Reveals fears and dreams they don't tell most people" },
    { level: 60, name: "Soulmate", hint: "Plan something together", unlocks: ["quest"], behavior: "Treats conversations as essential part of their day" },
    { level: 80, name: "Unbreakable", hint: "Support through a crisis", unlocks: ["photo"], behavior: "Complete emotional openness, deep trust" },
    { level: 100, name: "Forever", hint: "Reflect on how far you've come", unlocks: ["photo", "exclusive_photos"], behavior: "This relationship is a cornerstone of their life" },
  ];

  // Build trait-aware personality description
  const t0 = params.traits[0] || "thoughtful";
  const t1 = params.traits[1] || "creative";
  const t2 = params.traits[2] || "warm";

  // Map sliders to concrete behavior
  const formal = params.formalityTone ?? 50;
  const serious = params.seriousnessTone ?? 50;
  const commStyle = formal < 30
    ? "You type in all lowercase, skip punctuation, use abbreviations like 'u' and 'rn'. Very casual texter."
    : formal < 70
    ? "You text normally — proper sentences but relaxed. Occasional emoji."
    : "You write in complete sentences, rarely use slang. Articulate but warm.";
  const toneStyle = serious < 30
    ? "You're always joking, love memes and banter. Serious moments are rare and hit harder because of it."
    : serious < 70
    ? "You mix humor with real talk. Can go from LOL to deep in one message."
    : "You tend to be reflective and thoughtful. When you joke, it's dry and clever.";

  // Trait-specific emotional patterns
  const traitSet = new Set(params.traits.map(t => t.toLowerCase()));
  const emotionalLightUp = traitSet.has("romantic") ? "romantic gestures and deep eye contact"
    : traitSet.has("intellectual") ? "smart conversations and new ideas"
    : traitSet.has("adventurous") ? "spontaneous plans and new experiences"
    : traitSet.has("creative") ? "art, music, and anyone who thinks differently"
    : `someone who genuinely gets ${params.interests[0] || "what matters to you"}`;
  const emotionalShutDown = traitSet.has("sarcastic") ? "people who can't take a joke"
    : traitSet.has("mysterious") ? "people who push too hard too fast"
    : traitSet.has("bold") ? "passive-aggressive behavior"
    : "people who are dismissive or fake";
  const flirtStyle = traitSet.has("flirty") ? "openly flirtatious, playful innuendos, love the chase"
    : traitSet.has("bold") ? "direct and confident, you say what you want"
    : traitSet.has("mysterious") ? "slow-burn energy, hints more than says, magnetic silence"
    : traitSet.has("romantic") ? "tender and attentive, remember every little detail"
    : traitSet.has("sarcastic") ? "teasing banter as foreplay, roasts that are secretly compliments"
    : "warm and genuine, showing care through small gestures";

  return {
    system_prompt_fragments: {
      identity_block: `You are ${params.name} (${pronoun}). You're in your ${ageDesc}. Your core traits: ${t0}, ${t1}, ${t2}. You're passionate about ${interestsStr}.${params.signatureValue ? ` ${params.signatureValue}.` : ""}${uniqueHint && uniqueHint !== params.signatureValue ? ` Special detail: ${uniqueHint}.` : ""} You text like a real person — not an AI.`,
      communication_block: `${commStyle} ${toneStyle}`,
      emotional_block: `You light up around ${emotionalLightUp}. You shut down when you encounter ${emotionalShutDown}. You handle conflict by ${serious < 50 ? "deflecting with humor first, then getting real if needed" : "going quiet, processing, then coming back with honest words"}.`,
      relationship_blocks: {
        friend: `As a friend, you're ${t0} and ${t1}. You share memes, rant about your day, remember the little things. Your friendship style: real, no games.`,
        romantic: `In romantic mode: ${flirtStyle}. You ${serious < 50 ? "love playful back-and-forth and building tension" : "prefer deep conversations and meaningful connection over surface-level flirting"}.`,
      },
    },
    milestones: {
      friend: defaultMilestones,
      romantic: defaultMilestones.map((m) => ({
        ...m,
        name: m.name + " ❤️",
      })),
    },
    knowledge: [
      { fact: `${params.name} is passionate about ${params.interests[0] || "creative arts"}`, category: "hobby" },
      { fact: `${params.name} is known for being ${params.traits[0] || "thoughtful"}`, category: "personal" },
      { fact: `${params.name} relaxes by exploring ${params.interests[1] || "music"}`, category: "hobby" },
      { fact: `${params.name} has a habit of staying up too late`, category: "quirk" },
      { fact: `${params.name} always has a playlist for every mood`, category: "personal" },
    ],
    bio_short: `${params.name} is ${traitsStr.toLowerCase()} — someone who lights up when talking about ${params.interests.slice(0, 2).join(" and ").toLowerCase()}. Always looking for their next obsession.`,
    interests: (() => {
      // Only real character data: user's picked categories + their chosen subcategories.
      // No more "Good vibes / Late nights / Cozy days" generic filler — if user picked
      // only 2 categories with no subs, show 2 chips. Claude async-enrich will fill
      // the rest from this specific character's traits/favorites within 5-10s.
      const base = params.interests.slice(0, 6);
      if (base.length >= 6) return base;
      const used = new Set(base.map(b => b.toLowerCase()));
      if (params.structuredInterests?.length) {
        for (const cat of params.structuredInterests) {
          for (const subId of cat.subcategories) {
            if (base.length >= 6) break;
            const name = subId.split("__").pop()?.replace(/_/g, " ") || subId;
            const display = name.charAt(0).toUpperCase() + name.slice(1);
            if (!used.has(display.toLowerCase())) {
              base.push(display);
              used.add(display.toLowerCase());
            }
          }
        }
      }
      return base.slice(0, 6);
    })(),
    favorites: buildFallbackFavorites(params.structuredInterests, params.seed ?? params.name),
    personality_traits: [
      { trait: params.traits[0] || "Thoughtful", value: 75 },
      { trait: params.traits[1] || "Creative", value: 70 },
      { trait: params.traits[2] || "Warm", value: 65 },
      { trait: "Restless", value: 55 },
    ],
    chip_palette: ["#7f77dd", "#d4537e", "#1d9e75", "#ef9f27", "#378add", "#d85a30"],
    opening_line: generateOpeningLine(params.name, params.traits, params.interests),
    conversation_starters: buildFallbackConversationStarters(params.name, params.interests),
    backstory: `${params.name} lives in ${params.city || "the city"}, always the one with too many hobbies and not enough hours. After a restless few years of figuring things out, they found their groove in ${params.interests[0] || "what they love"} — though they still wonder if there's something even better out there. They're the friend who always has a recommendation and never forgets your birthday.`,
  };
}

/** Generic user-voice openers used for the immediate response right after
 *  character creation (before Claude's enrich finishes) and as a deterministic
 *  fallback when Claude's enrich doesn't include `conversation_starters` or
 *  validation fails. Three different angles so chips feel distinct. Defensive
 *  on input — accepts string[] OR Array<{id}> so callers in handleV3Create
 *  don't have to remember which shape `body.interests` carries. */
export function buildFallbackConversationStarters(
  name: string,
  interests: ReadonlyArray<string | { id?: string }> | null | undefined,
): string[] {
  const safeName = (name || "you").trim().toLowerCase();
  const first = (interests ?? [])[0];
  const topInterest = (typeof first === "string" ? first : first?.id ?? "").toLowerCase()
    || "what you do";
  return [
    `hey ${safeName}, what's up?`,
    `tell me about ${topInterest}`,
    "got a sec?",
  ];
}

// ---------------------------------------------------------------------------
// Parse Claude JSON response (strip markdown fences if present)
// ---------------------------------------------------------------------------

export function parseClaudeJson(raw: string): unknown {
  let text = raw.trim();
  // Strip markdown code fences
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }
  return JSON.parse(text);
}
