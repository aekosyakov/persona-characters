// ══════════════════════════════════════════════════════════════
// CREATION TAXONOMY v3 — Single source of truth
// Mirrored in Flutter: lib/data/models/creation_taxonomy.dart
// ══════════════════════════════════════════════════════════════

// ─── Presets ─────────────────────────────────────────────────

export interface Preset {
  id: string;
  label: string;
  emoji: string;
  color: string;
  homeMood: string;
  defaultMods: string[];
}

export const PRESETS: Preset[] = [
  { id: "supportive", label: "Supportive", emoji: "💛", color: "#F59E0B",
    homeMood: "comfort", defaultMods: ["gentle", "playful"] },
  { id: "intellectual", label: "Intellectual", emoji: "🦉", color: "#10B981",
    homeMood: "deep", defaultMods: ["witty", "calm"] },
  { id: "flirty", label: "Flirty", emoji: "💋", color: "#F43F5E",
    homeMood: "flirt", defaultMods: ["bold", "playful"] },
  { id: "mysterious", label: "Mysterious", emoji: "🔮", color: "#6366F1",
    homeMood: "deep", defaultMods: ["intense", "calm"] },
  { id: "provocative", label: "Provocative", emoji: "🔥", color: "#EF4444",
    homeMood: "spicy", defaultMods: ["blunt", "sarcastic"] },
];

export const PRESET_IDS = PRESETS.map(p => p.id);

// ─── Modifiers ───────────────────────────────────────────────

export interface Modifier {
  id: string;
  label: string;
}

export const MODIFIERS: Modifier[] = [
  { id: "playful", label: "Playful" },
  { id: "bold", label: "Bold" },
  { id: "calm", label: "Calm" },
  { id: "sarcastic", label: "Sarcastic" },
  { id: "intense", label: "Intense" },
  { id: "gentle", label: "Gentle" },
  { id: "witty", label: "Witty" },
  { id: "blunt", label: "Blunt" },
];

export const MODIFIER_IDS = MODIFIERS.map(m => m.id);

// ─── Interests ───────────────────────────────────────────────

export interface InterestCategory {
  id: string;
  label: string;
  emoji: string;
  subs: string[];
}

// Interest taxonomy — vibe-specific subcategories that paint a concrete picture
// of the character (not generic "Jazz / Lo-fi"). 16 subs per category:
//   - First 8  = PUBLIC  — shown in client UI
//   - Last 8   = HIDDEN  — server-only pool, used for auto-fill when user
//                           skips picking subs (keeps characters distinctive
//                           without cluttering the picker).
// IDs are stable (music/film/books/gaming/travel/fitness/art/food kept from v1) —
// `CATEGORY_HOOKS` in generateSummary + favorites gating rely on them.
export const INTERESTS: InterestCategory[] = [
  { id: "music", label: "Music & sound", emoji: "🎵", subs: [
    "Vinyl digging", "Bedroom producer", "Live shows", "Underground scene", "Classical head", "Hip-hop head", "Indie & folk", "Global rhythms",
    "Music theory nerd", "Synths & drum machines", "Karaoke chaos", "Late-night jazz bars", "DJ sets", "Ambient & drone", "Opera & choral", "Street musicians",
  ] },
  { id: "film", label: "Film & TV", emoji: "🎬", subs: [
    "Arthouse", "Thriller & horror", "Anime", "Sci-fi", "Slow cinema", "Foreign cinema", "Prestige drama", "True crime docs",
    "Animation deep cuts", "Cult classics", "Documentary rabbit holes", "Old Hollywood", "B-movies with friends", "Comfort sitcoms", "Director obsessions", "Indie festival circuit",
  ] },
  { id: "books", label: "Books & reading", emoji: "📚", subs: [
    "Literary fiction", "Fantasy & sci-fi", "Poetry", "Philosophy", "True crime", "Memoir", "Classics", "Manga",
    "Marginalia", "Bookstore wandering", "Essays", "Graphic novels", "Translated fiction", "Nature writing", "Epistolary novels", "Re-reader",
  ] },
  { id: "gaming", label: "Gaming", emoji: "🎮", subs: [
    "RPGs", "Cozy games", "Indie gems", "Souls-likes", "Strategy", "Retro", "Rhythm", "MMOs",
    "Tabletop RPGs", "Roguelikes", "Sim games", "Fighting games", "Horror games", "Speedruns", "Visual novels", "Puzzle games",
  ] },
  { id: "travel", label: "Travel & exploration", emoji: "🌍", subs: [
    "Urban wandering", "Backpacking", "Food tourism", "Solo trips", "Train travel", "Nature treks", "Road trips", "Hidden local spots",
    "Living abroad", "Museum hopping", "Architecture trails", "Weekend city breaks", "Language exchange", "Couchsurfing", "Slow travel", "Pilgrimage routes",
  ] },
  { id: "fitness", label: "Movement & body", emoji: "💪", subs: [
    "Yoga", "Running", "Climbing", "Martial arts", "Dance", "Weightlifting", "Cycling", "Swimming",
    "Pilates", "Skateboarding", "Surfing", "Boxing", "Long walks", "Stretching", "Breath training", "CrossFit",
  ] },
  { id: "art", label: "Art & design", emoji: "🎨", subs: [
    "Photography", "Digital art", "Illustration", "Fashion", "Architecture", "Street art", "Fine art", "Tattoo culture",
    "Typography", "Interior design", "Collage", "Film photography", "Industrial design", "Gallery hopping", "Zine culture", "Sketchbook life",
  ] },
  { id: "food", label: "Food & drinks", emoji: "🍜", subs: [
    "Home cooking", "Coffee nerd", "Natural wine", "Baking", "Street food", "Tea ceremony", "Cocktails", "Plant-based cooking",
    "Ramen hunts", "Dinner parties", "Fermentation", "Farmers markets", "Food history", "Dumpling hunting", "Specialty groceries", "Cooking with grandma",
  ] },
  { id: "nature", label: "Nature & outdoors", emoji: "🌿", subs: [
    "Hiking", "Camping", "Gardening", "Birdwatching", "Stargazing", "Surfing", "Plants & botany", "Beach days",
    "Foraging", "Forest bathing", "Kayaking", "Rock collecting", "Horseback riding", "Snow days", "Farm life", "Tide pools",
  ] },
  { id: "nightlife", label: "Night life", emoji: "🌃", subs: [
    "Dive bars", "Underground parties", "Drag shows", "Cocktail culture", "House parties", "Karaoke", "Dancehalls", "Speakeasies",
    "Comedy nights", "Jazz clubs", "Rooftop nights", "Late-night walks", "Afterhours", "Small concerts", "Open mics", "Cabarets",
  ] },
  { id: "craft", label: "Craft & making", emoji: "🧶", subs: [
    "Knitting", "Pottery", "Woodworking", "Textile & dyeing", "Jewelry", "Candle making", "Calligraphy", "Home brewing",
    "Zines", "Bookbinding", "Leather craft", "Model making", "Repair & restoration", "Natural perfumes", "Soap making", "Glass blowing",
  ] },
  { id: "tech", label: "Tech & digital", emoji: "💻", subs: [
    "Coding", "Retro computing", "AI & ML", "Gadgets", "Game dev", "Open source", "Home automation", "Privacy tools",
    "Mechanical keyboards", "UX design", "No-code tools", "Electronics", "3D printing", "Hardware tinkering", "Cybersecurity", "Homelab",
  ] },
  { id: "wellness", label: "Wellness & mind", emoji: "🧘", subs: [
    "Meditation", "Journaling", "Tarot & astrology", "Therapy talk", "Breathwork", "Herbal medicine", "Dream work", "Somatic practices",
    "Cold exposure", "Morning rituals", "Minimalism", "Sobriety", "Gratitude practice", "Emotional literacy", "Yin & restorative", "Sleep science",
  ] },
  // id stays "science" for backward compat — existing characters in DB keep their rows intact.
  { id: "science", label: "History & mysteries", emoji: "🏺", subs: [
    "Ancient civilizations", "Cults & secret societies", "Ocean mysteries", "Mythology", "Lost cities", "Cold cases", "World wars", "Time periods",
    "Archaeology", "Royal dynasties", "Paranormal", "Heists & art thefts", "Medieval history", "Shipwrecks", "Folk tales", "Forgotten languages",
  ] },
  { id: "internet", label: "Pop culture & online", emoji: "📱", subs: [
    "Memes", "Reality TV", "Celebrity gossip", "Podcasts", "YouTube rabbit holes", "TikTok trends", "Sports culture", "Internet drama",
    "Streamers", "Fandoms", "Tabloids", "Talk show clips", "Movie Twitter", "Celebrity feuds", "Influencer world", "Content creators",
  ] },
];

export const INTEREST_IDS = INTERESTS.map(i => i.id);

/**
 * Client UI convention: show only the first 8 subs per category.
 * Server uses the full 16-pool when auto-filling empty picks (see generate-character).
 * This keeps the UI uncluttered while preserving hidden depth.
 */
export const PUBLIC_SUBS_PER_CATEGORY = 8;

// ─── Interest Relationships ──────────────────────────────────
// Phase 1 of the "Interest DNA" system — the *how* a character relates to their
// interest, which differentiates two "Music" characters into a collector vs a maker.
// 5 universal options that map to any category.

export interface InterestRelationship {
  id: string;
  label: string;
  emoji: string;
  desc: string;
}

export const INTEREST_RELATIONSHIPS: InterestRelationship[] = [
  { id: "makes",    label: "Makes it",        emoji: "🛠️", desc: "Creates, performs, builds it themselves" },
  { id: "collects", label: "Collects it",     emoji: "📦", desc: "Gathers, curates, knows the deep catalog" },
  { id: "lives",    label: "Lives in it",     emoji: "🌊", desc: "Immersed daily — it's how they escape" },
  { id: "argues",   label: "Argues about it", emoji: "⚔️", desc: "Strong takes, loves to debate" },
  { id: "studies",  label: "Studies it",      emoji: "🔍", desc: "Deep knowledge, history, theory" },
];

export const INTEREST_RELATIONSHIP_IDS = INTEREST_RELATIONSHIPS.map(r => r.id);

/** Noun form used in bio_short when a relationship is set ("poetry collector"). */
const RELATIONSHIP_NOUN: Record<string, string> = {
  makes:    "maker",
  collects: "collector",
  lives:    "devotee",
  argues:   "critic",
  studies:  "scholar",
};

// ─── Server-side relationship picker ─────────────────────────
// Interests is the LAST step of creation, so we don't ask the user to pick
// relationship — we infer it from already-collected signals (preset, modifiers,
// category type) + a characterId seed for stable variety. This keeps the picker
// short while giving each character a distinct "HOW they engage" flavor.
//
// Bias lists are weighted by repetition: an option listed 3× in the pool has
// 3× the probability of a single-listed option.

/** Per-preset affinity — an intellectual tends toward "studies", a provocative toward "argues", etc. */
const PRESET_RELATIONSHIP_BIAS: Record<string, string[]> = {
  supportive:   ["lives", "makes", "collects", "lives", "makes"],
  intellectual: ["studies", "collects", "argues", "studies", "studies"],
  mysterious:   ["collects", "studies", "lives", "lives", "collects"],
  provocative:  ["argues", "makes", "argues", "argues", "lives"],
  flirty:       ["lives", "makes", "collects", "lives", "makes"],
};

/** Per-category affinity — crafts lean to "makes", science leans to "studies", etc. */
const CATEGORY_RELATIONSHIP_BIAS: Record<string, string[]> = {
  music:     ["collects", "lives", "makes", "argues", "studies"],
  film:      ["lives", "collects", "studies", "argues", "lives"],
  books:     ["lives", "collects", "studies", "argues", "lives"],
  gaming:    ["lives", "lives", "makes", "studies", "argues"],
  travel:    ["lives", "lives", "collects", "studies", "lives"],
  fitness:   ["lives", "lives", "studies", "makes", "lives"],
  art:       ["makes", "collects", "studies", "lives", "argues"],
  food:      ["makes", "lives", "collects", "studies", "argues"],
  nature:    ["lives", "lives", "studies", "collects", "lives"],
  nightlife: ["lives", "lives", "makes", "lives", "collects"],
  craft:     ["makes", "makes", "makes", "studies", "collects"],
  tech:      ["makes", "studies", "lives", "argues", "makes"],
  wellness:  ["lives", "studies", "lives", "collects", "studies"],
  science:   ["studies", "studies", "argues", "collects", "studies"], // id "science" = History & mysteries
  internet:  ["lives", "collects", "argues", "argues", "lives"],
};

/** Modifier adds one extra vote to the pool — a sarcastic character is more likely to argue. */
const MODIFIER_RELATIONSHIP_BIAS: Record<string, string> = {
  playful:   "makes",
  bold:      "argues",
  calm:      "lives",
  sarcastic: "argues",
  intense:   "studies",
  gentle:    "lives",
  witty:     "argues",
  blunt:     "argues",
};

/**
 * Auto-pick a relationship for this character × category pairing.
 * Returns one of `INTEREST_RELATIONSHIP_IDS`. Deterministic given same inputs.
 */
export function pickInterestRelationship(
  categoryId: string,
  preset: string,
  modifiers: string[],
  seed: string,
): string {
  const fallback = ["lives", "collects", "makes", "studies", "argues"];
  const presetBias = PRESET_RELATIONSHIP_BIAS[preset] ?? fallback;
  const categoryBias = CATEGORY_RELATIONSHIP_BIAS[categoryId] ?? fallback;
  const modifierHints = modifiers
    .map(m => MODIFIER_RELATIONSHIP_BIAS[m.toLowerCase()])
    .filter((x): x is string => !!x);

  const pool = [...presetBias, ...categoryBias, ...modifierHints];

  // Seeded by characterId + categoryId so two categories on the same character
  // can (and usually do) get different relationships.
  const seedStr = seed + categoryId;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
  return pool[Math.abs(hash) % pool.length];
}

// ─── Signature Types ─────────────────────────────────────────

export interface SignatureType {
  id: string;
  label: string;
  emoji: string;
  explain: string;
  pool: string[];
}

export const SIGNATURE_TYPES: SignatureType[] = [
  {
    id: "contradiction", label: "Something unexpected", emoji: "🧩",
    explain: "They seem one way… but are actually the opposite",
    pool: [
      "Tough exterior, cries at movies",
      "Hates social media but knows all the drama",
      "Health freak who eats pizza at 2AM",
      "Looks intimidating but rescues stray cats",
      "Hates mornings but writes poetry at dawn",
      "Says they don't care but remembers everything you said",
      "Gym obsessed but secretly collects plushies",
      "Cold and logical but believes in astrology",
      "Never texts first but writes you handwritten notes",
    ],
  },
  {
    id: "habit", label: "A private habit", emoji: "🔁",
    explain: "Something they do when nobody's watching",
    pool: [
      "Re-reads old messages at night",
      "Names all their plants",
      "Writes letters they never send",
      "Talks to the moon when stressed",
      "Keeps a secret playlist for each person they know",
      "Draws strangers on the subway",
      "Eats cereal at 3AM while watching nature docs",
      "Records voice memos to their future self",
      "Rearranges furniture when anxious",
    ],
  },
  {
    id: "background", label: "A past life", emoji: "📖",
    explain: "Where they came from changes how they see everything",
    pool: [
      "Grew up in a circus family",
      "Ex-competitive chess player",
      "Dropped out of med school to travel",
      "Was a child actor nobody remembers",
      "Raised by grandparents on a farm",
      "Lived in 7 countries before age 18",
      "Former monastery resident",
      "Used to be a professional gamer",
      "Survived a shipwreck at 16",
    ],
  },
  {
    id: "profession", label: "What they do", emoji: "💼",
    explain: "Their day-to-day shapes who they are",
    pool: [
      "Night shift nurse",
      "Food truck owner",
      "Retired stunt double",
      "Underwater welder",
      "True crime podcaster",
      "Vintage bookstore owner",
      "Wildlife photographer",
      "Tattoo artist",
      "Sleep researcher",
    ],
  },
];

// ─── Visual Identity ─────────────────────────────────────────

export interface VisualVibe {
  id: string;
  label: string;
  emoji: string;
  desc: string;
}

export const VISUAL_VIBES: VisualVibe[] = [
  { id: "soft", label: "Soft", emoji: "🌸", desc: "Gentle features, warm tones" },
  { id: "sharp", label: "Sharp", emoji: "⚡", desc: "Angular, defined, striking" },
  { id: "cozy", label: "Cozy", emoji: "☕", desc: "Approachable, warm, relaxed" },
  { id: "elegant", label: "Elegant", emoji: "✨", desc: "Refined, graceful, polished" },
  { id: "edgy", label: "Edgy", emoji: "🖤", desc: "Alternative, bold, intense" },
  { id: "sporty", label: "Sporty", emoji: "🏃", desc: "Athletic, energetic, fresh" },
  { id: "dreamy", label: "Dreamy", emoji: "🌙", desc: "Ethereal, distant, poetic" },
];

/** Full pool of vibe ids the random picker can return.
 *  Includes the 7 above + 4 newer ids that exist in VIBE_DESCRIPTORS (image_gen). */
const VIBE_POOL_ALL = [
  "soft", "sharp", "cozy", "elegant", "edgy", "sporty", "dreamy",
  "goldenHour", "cityNight", "natural", "artistic",
];

/** Per-personality affinity — tone-matched vibes that get extra weight.
 *  All 11 vibes remain reachable, just less frequently for non-affinity. */
const VIBE_AFFINITY: Record<string, string[]> = {
  supportive:   ["soft", "cozy", "goldenHour"],
  intellectual: ["elegant", "dreamy", "sharp"],
  mysterious:   ["cityNight", "edgy", "dreamy"],
  provocative:  ["edgy", "sharp", "goldenHour"],
  flirty:       ["soft", "elegant", "goldenHour"],
};

/**
 * Auto-pick a visual vibe for one avatar variant.
 * Weighted random: affinity vibes appear 3× in the pool, others 1×.
 * Result: ~53% affinity, ~47% surprise — most chars feel on-brand,
 * but ~half the variants land an unexpected aesthetic.
 *
 * Seeded by `characterId + variantIndex` so:
 *  - Each of 3 variants rolls independently → user sees 3 visually distinct takes.
 *  - Re-running with same seed yields same vibe (idempotent for regen).
 */
export function pickVisualVibe(
  preset: string | null,
  characterId: string,
  variantIndex: number,
): string {
  const affinity = (preset && VIBE_AFFINITY[preset]) ?? [];
  const pool: string[] = [];
  for (const v of VIBE_POOL_ALL) {
    pool.push(v);
    if (affinity.includes(v)) {
      pool.push(v, v); // 3× weight for affinity vibes
    }
  }

  const seedStr = `${characterId}::vibe::${variantIndex}`;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
  }
  return pool[Math.abs(hash) % pool.length];
}

export interface AgeVibe {
  id: string;
  label: string;
  desc: string;
}

export const AGE_VIBES: AgeVibe[] = [
  { id: "youthful", label: "Early 20s", desc: "18–23 energy" },
  { id: "mid20s", label: "Mid-20s", desc: "25–28 energy" },
  { id: "thirties", label: "30s", desc: "29–38 energy" },
  { id: "forties", label: "40s+", desc: "39–50 energy" },
  // Legacy alias kept so old clients with "mature" keep working
  { id: "mature", label: "Mature", desc: "30+ energy" },
];

export interface VisualStyle {
  id: string;
  label: string;
}

export const STYLES: VisualStyle[] = [
  { id: "casual", label: "Casual" },
  { id: "polished", label: "Polished" },
  { id: "street", label: "Street" },
  { id: "artistic", label: "Artistic" },
  { id: "minimal", label: "Minimal" },
  { id: "dramatic", label: "Dramatic" },
  { id: "cozy", label: "Cozy" },
];

export interface Detail {
  id: string;
  label: string;
  emoji: string;
}

export const DETAILS: Detail[] = [
  { id: "glasses", label: "Glasses", emoji: "👓" },
  { id: "freckles", label: "Freckles", emoji: "✨" },
  { id: "tattoo", label: "Tattoo", emoji: "🎨" },
  { id: "curls", label: "Curly hair", emoji: "🌀" },
  { id: "messy_hair", label: "Messy hair", emoji: "💨" },
  { id: "silver_rings", label: "Silver jewelry", emoji: "💍" },
  { id: "beauty_mark", label: "Beauty mark", emoji: "✦" },
  { id: "buzz_cut", label: "Buzz cut", emoji: "💇" },
];

// ─── Personality → Visual Vibe Suggestions ───────────────────

export const VIBE_SUGGESTIONS: Record<string, string[]> = {
  supportive: ["soft", "cozy", "elegant"],
  intellectual: ["sharp", "elegant", "dreamy"],
  flirty: ["elegant", "sharp", "soft"],
  mysterious: ["dreamy", "edgy", "sharp"],
  provocative: ["sharp", "edgy", "elegant"],
};

// ─── Name Generation ─────────────────────────────────────────
// Uses randomuser.me API for real names by nationality. No hardcoded pools.

// ─── Helper Functions ────────────────────────────────────────

/**
 * Assign mood categories from a preset ID.
 * Each preset maps to 1-2 moods for Home feed filtering.
 */
export function assignMoodFromPreset(presetId: string): string[] {
  const preset = PRESETS.find(p => p.id === presetId);
  if (!preset) return ["chill", "comfort"];

  const moodMap: Record<string, string[]> = {
    supportive: ["comfort"],
    intellectual: ["deep"],
    flirty: ["flirt"],
    mysterious: ["deep"],
    provocative: ["spicy"],
  };

  return moodMap[presetId] || ["chill"];
}

/**
 * Generate a character-specific tagline.
 * Priority: user's signature > a personality sample > empty (client hides block).
 * No more preset+modifier hardcode map — every tagline is either user input or
 * a real phrase from this personality's 50-line pool (seeded by characterId).
 */
export function generateTagline(
  signatureValue: string | null,
  personalitySamples: string[],
): string {
  if (signatureValue?.trim()) {
    const s = signatureValue.trim().replace(/[.!?]+$/, "");
    return s.charAt(0).toUpperCase() + s.slice(1) + ".";
  }
  // Use the 2nd sample (first is reserved for opening_line so they don't duplicate).
  return personalitySamples[1] || personalitySamples[0] || "";
}

/** Result from name generation — includes locale context for city/backstory coherence. */
export interface GeneratedNameResult {
  name: string;
  /** ISO nationality code from randomuser.me (e.g. "us", "de", "fi") */
  nationality: string;
  /** City matching the nationality — for canon.current_city */
  city: string;
  /** Timezone matching the nationality */
  timezone: string;
  /** Flag emoji */
  flag: string;
}

/** Map nationality codes to plausible cities, timezones, and flag emoji. */
const LOCALE_MAP: Record<string, { cities: string[]; timezone: string; flag: string }> = {
  us: { cities: ["Brooklyn, NY", "Austin, TX", "Portland, OR", "Denver, CO", "Seattle, WA", "Nashville, TN", "Chicago, IL"], timezone: "America/New_York", flag: "🇺🇸" },
  gb: { cities: ["London", "Manchester", "Edinburgh", "Bristol", "Brighton"], timezone: "Europe/London", flag: "🇬🇧" },
  de: { cities: ["Berlin", "Munich", "Hamburg", "Cologne", "Leipzig"], timezone: "Europe/Berlin", flag: "🇩🇪" },
  fr: { cities: ["Paris", "Lyon", "Marseille", "Bordeaux", "Toulouse"], timezone: "Europe/Paris", flag: "🇫🇷" },
  es: { cities: ["Barcelona", "Madrid", "Valencia", "Seville", "Bilbao"], timezone: "Europe/Madrid", flag: "🇪🇸" },
  nl: { cities: ["Amsterdam", "Rotterdam", "Utrecht", "The Hague"], timezone: "Europe/Amsterdam", flag: "🇳🇱" },
  no: { cities: ["Oslo", "Bergen", "Trondheim", "Stavanger"], timezone: "Europe/Oslo", flag: "🇳🇴" },
  dk: { cities: ["Copenhagen", "Aarhus", "Odense"], timezone: "Europe/Copenhagen", flag: "🇩🇰" },
  fi: { cities: ["Helsinki", "Tampere", "Turku", "Espoo"], timezone: "Europe/Helsinki", flag: "🇫🇮" },
  ie: { cities: ["Dublin", "Cork", "Galway", "Limerick"], timezone: "Europe/Dublin", flag: "🇮🇪" },
};

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Generate a unique character name via randomuser.me API.
 * Returns name + nationality context (city, timezone, flag) for coherent worldbuilding.
 * Retries up to 5 times if name is taken.
 */
export async function generateName(existingNames: string[], gender?: string): Promise<GeneratedNameResult> {
  const existing = new Set(existingNames.map(n => n.toLowerCase()));
  const nationalities = "us,gb,de,fr,es,nl,no,dk,fi,ie";
  const genderParam = gender === "male" || gender === "female" ? `&gender=${gender}` : "";

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(
        `https://randomuser.me/api/?inc=name,nat&nat=${nationalities}${genderParam}&noinfo`,
        { signal: AbortSignal.timeout(3000) },
      );
      if (!response.ok) continue;

      const data = await response.json();
      const result = data.results?.[0];
      const firstName = result?.name?.first as string | undefined;
      const nat = (result?.nat as string | undefined)?.toLowerCase() ?? "us";
      if (!firstName) continue;

      const name = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase();

      if (!existing.has(name.toLowerCase())) {
        const locale = LOCALE_MAP[nat] ?? LOCALE_MAP.us;
        return {
          name,
          nationality: nat,
          city: pickRandom(locale.cities),
          timezone: locale.timezone,
          flag: locale.flag,
        };
      }
    } catch {
      // API timeout or error — continue to next attempt
    }
  }

  // Fallback: if API fails after 5 attempts
  const ts = Date.now().toString(36).slice(-4);
  return {
    name: `Char_${ts}`,
    nationality: "us",
    city: pickRandom(LOCALE_MAP.us.cities),
    timezone: LOCALE_MAP.us.timezone,
    flag: LOCALE_MAP.us.flag,
  };
}

// Domain-appropriate nouns per interest category. Multiple options per category
// let two characters with the same picks still come out differently (seeded by characterId).
// Not a preset→copy map — this is English vocabulary for each category.
const CATEGORY_HOOKS: Record<string, { withSub: string[]; alone: string[] }> = {
  music:     { withSub: ["fan", "head"],              alone: ["music fan", "playlist nerd", "listener"] },
  film:      { withSub: ["fan", "obsessive"],         alone: ["film buff", "TV nerd", "movie obsessive"] },
  books:     { withSub: ["reader"],                   alone: ["reader", "bookworm", "annotator"] },
  gaming:    { withSub: ["fan", "player"],            alone: ["gamer", "completionist", "speedrun fan"] },
  travel:    { withSub: ["lover", "seeker"],          alone: ["traveler", "wanderer", "city hopper"] },
  fitness:   { withSub: ["devotee", "enthusiast"],    alone: ["movement fan", "body-first kind of person"] },
  art:       { withSub: ["enthusiast", "nerd"],       alone: ["art nerd", "aesthete", "visual junkie"] },
  food:      { withSub: ["enthusiast", "lover"],      alone: ["foodie", "home cook", "night-snacker"] },
  nature:    { withSub: ["enthusiast", "seeker"],     alone: ["outdoors person", "nature seeker", "wanderer"] },
  nightlife: { withSub: ["regular", "devotee"],       alone: ["night owl", "scene regular", "after-hours type"] },
  craft:     { withSub: ["maker", "hobbyist"],        alone: ["maker", "hands-on type", "craftsperson"] },
  tech:      { withSub: ["nerd", "tinkerer"],         alone: ["tech nerd", "tinkerer", "hacker type"] },
  wellness:  { withSub: ["practitioner", "devotee"],  alone: ["seeker", "inner-work kind of person"] },
  science:   { withSub: ["nerd", "obsessive"],        alone: ["history nerd", "mystery obsessive", "lore digger"] },
  internet:  { withSub: ["obsessive", "chronicler"],  alone: ["internet nerd", "terminally online type", "lurker"] },
};

/** Seeded pick from an array — same (arr, seed, salt) always returns the same element. */
function pickFromSeed<T>(arr: T[], seed: string, salt: number): T | null {
  if (!arr.length) return null;
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  return arr[Math.abs((h + salt * 31) | 0) % arr.length];
}

/**
 * Generate a one-line "who they are" summary built ENTIRELY from real character data:
 * picked interest category + subcategory + relationship + city + signature.
 *
 * Relationship ("collects/makes/lives/argues/studies") is the strongest signal —
 * it overrides the default noun ("fantasy collector" > "fantasy reader"). The hook
 * noun varies per characterId for variation across characters with identical picks.
 *
 * Examples:
 *   books(Fantasy) + relationship=collects → "A provocative fantasy collector in Chicago."
 *   music(Jazz) + relationship=makes → "An intellectual jazz maker who stays up too late."
 *   food(Coffee) + no relationship → "A supportive coffee enthusiast" (seeded variation)
 *   no interests, no signature → "A mysterious person with a dreamy vibe."
 */
export function generateSummary(
  presetId: string,
  interests: { id: string; subs: string[]; relationship?: string | null }[],
  signature: string | null,
  visualVibeId: string | null,
  city: string | null,
  seed: string,
): string {
  const presetLabel = PRESETS.find(p => p.id === presetId)?.label?.toLowerCase() || "mysterious";
  const vibeLabel = visualVibeId ? VISUAL_VIBES.find(v => v.id === visualVibeId)?.label?.toLowerCase() : null;

  // Build hook from user's primary picked interest — real data only.
  const firstCat = interests[0];
  const catId = firstCat?.id || "";
  const hooks = CATEGORY_HOOKS[catId] ?? null;
  const subPicked = firstCat?.subs?.length
    ? pickFromSeed(firstCat.subs, seed, 0)
    : null;
  const relationship = firstCat?.relationship ?? null;
  const relNoun = relationship ? RELATIONSHIP_NOUN[relationship] : null;

  let hook = "";
  if (relNoun && subPicked) {
    // Relationship-driven ("fantasy collector", "jazz maker", "coffee devotee")
    hook = `${subPicked.toLowerCase()} ${relNoun}`;
  } else if (relNoun && hooks) {
    // Category-level relationship ("music collector", "craft maker")
    // Use category label's first word to avoid "music & sound collector".
    const catWord = (INTERESTS.find(i => i.id === catId)?.label || "").split("&")[0].trim().toLowerCase();
    hook = catWord ? `${catWord} ${relNoun}` : relNoun;
  } else if (hooks && subPicked) {
    // "fantasy reader", "jazz fan", "coffee enthusiast" — seeded variation
    const noun = pickFromSeed(hooks.withSub, seed, 1) ?? "fan";
    hook = `${subPicked.toLowerCase()} ${noun}`;
  } else if (hooks) {
    // No sub picked and no relationship — standalone noun ("bookworm", "gamer", "foodie")
    hook = pickFromSeed(hooks.alone, seed, 2) ?? "";
  }

  let core = `A ${presetLabel}`;
  if (hook) core += ` ${hook}`;

  // Tail — real character data, no canned adverbs.
  const tail: string[] = [];
  if (city?.trim()) tail.push(`in ${city.trim()}`);
  if (signature?.trim()) {
    const sig = signature.trim().toLowerCase().replace(/[.!?]+$/, "");
    tail.push(`who ${sig}`);
  }
  // Visual vibe is last-resort — only if nothing else exists.
  if (!tail.length && !hook && vibeLabel) tail.push(`with a ${vibeLabel} vibe`);

  return (tail.length ? `${core} ${tail.join(" ")}` : core).replace(/[.!?]+$/, "") + ".";
}

/**
 * Generate CTA text from character data. Priority: signature (real user input) > name.
 * No more preset → canned-phrase map ("Enter if you dare" / "Say hello" were the same
 * for every mysterious character, regardless of who they actually are).
 */
export function generateCtaText(name: string, signatureValue?: string | null): string {
  if (signatureValue?.trim()) {
    const s = signatureValue.trim().replace(/[.!?]+$/, "");
    const teaser = s.charAt(0).toUpperCase() + s.slice(1);
    // Keep CTA compact — full signatures can be long, truncate with ellipsis.
    if (teaser.length <= 40) return teaser;
  }
  return name?.trim() ? `Chat with ${name.trim()}` : "Say hi";
}

/**
 * Map age vibe to approximate numeric age (for avatar prompt).
 */
export function ageVibeToAge(ageVibeId: string): string {
  const map: Record<string, string> = {
    youthful: "young",
    early20s: "young", // Flutter enum name — same range as youthful (18-23)
    mid20s: "adult",
    mature: "mature",
    thirties: "mature",
    forties: "mature",
    fortyplus: "mature",
  };
  return map[ageVibeId] || "adult";
}
