// supabase/functions/_shared/ugc_image_gen.ts
// UGC avatar generation: Qwen primary, Gemini fallback. Uploads to ugc-avatars bucket.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { IMAGE_GEN } from "./config.ts";
import { pickVisualVibe } from "./creation_taxonomy.ts";
import { SELFIE_SCENES } from "./selfie_scenes.ts";

// ──────────────────────────────────────────────────────────────
// Variant variety helpers — make 3 avatars look stylistically
// distinct instead of "the same character, same cafe, same vibe"
// ──────────────────────────────────────────────────────────────

/** Stable 32-bit hash from a string. djb2-like. */
function _hashStr(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** Pick an item from `pool` deterministically by `seed`. */
function _seededPick<T>(pool: readonly T[], seed: string): T {
  if (pool.length === 0) throw new Error("empty pool");
  return pool[_hashStr(seed) % pool.length];
}

/**
 * Pick one of N scenes for a character, guaranteeing all N variants land
 * in DIFFERENT sections of [SELFIE_SCENES]. The pool is grouped (home,
 * café, outdoors, ...) — picking from spaced offsets means variant 0
 * tends to be home/café, variant 1 outdoors, variant 2 nightlife/etc.
 *
 * `salt` shifts the base index — pass a fresh string (e.g. Date.now())
 * on regeneration so "Try another look" produces different scenes
 * instead of the same deterministic 3 the user already saw.
 */
function _pickAvatarScene(
  characterId: string,
  variantIndex: number,
  salt?: string,
): string {
  const total = SELFIE_SCENES.length;
  const seed = salt ? `${characterId}::scene::${salt}` : `${characterId}::scene`;
  const base = _hashStr(seed) % total;
  // Three variants spread across the pool (~33 scenes apart) so they don't
  // visually clump on the same kind of location.
  const offset = Math.floor((variantIndex * total) / 3);
  return SELFIE_SCENES[(base + offset) % total];
}

/**
 * Lighting/atmosphere hint per vibe. Avatars used to hardcode "warm
 * appealing lighting" which fought against edgy/cityNight/dreamy vibes —
 * the model split the difference and produced bland warm portraits regardless.
 */
const _VIBE_LIGHTING: Record<string, string> = {
  soft: "soft warm lighting, gentle bokeh",
  sharp: "crisp directional lighting, defined shadows",
  cozy: "warm amber lighting, intimate ambient glow",
  elegant: "refined sidelight, gallery lighting",
  edgy: "high-contrast moody lighting, deep shadows, neon accents",
  sporty: "bright daylight, high-energy clean light",
  dreamy: "hazy ethereal light, soft-focus, milky bokeh",
  goldenHour: "golden hour sunlight, warm rim light, lens flare",
  cityNight: "neon urban lighting, blue-magenta cool tones, wet street reflections",
  natural: "diffused outdoor daylight, no studio lighting",
  artistic: "expressive colored lighting, painterly highlights",
};

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const ATLAS_API_KEY = Deno.env.get("ATLAS_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Gemini primary for avatars (Pro = best Pixar style)
const GEMINI_MODEL = IMAGE_GEN.GEMINI_MODEL;
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GENERATION_TIMEOUT_MS = IMAGE_GEN.UGC_GENERATION_TIMEOUT_MS;
const MAX_RETRIES = IMAGE_GEN.MAX_RETRIES;

// ---------------------------------------------------------------------------
// Style directives and scene pools — imported from shared module
// ---------------------------------------------------------------------------

import {
  STYLE_DIRECTIVES,
  FEMALE_SCENES,
  MALE_SCENES,
  MOOD_TRIPLES,
  SAFETY_SUFFIX as _SAFETY_SUFFIX,
} from "./avatar_prompts.ts";
import { pickOutfit } from "./outfit_pools.ts";

// Re-alias for backward compatibility within this file
const _MOOD_OPTIONS = MOOD_TRIPLES;

// ---------------------------------------------------------------------------
// Hex → human-readable color names for prompts
// ---------------------------------------------------------------------------

const HAIR_COLOR_NAMES: Record<string, string> = {
  "#111111": "black", "#111": "black",
  "#4A2F1A": "dark brown", "#4a2f1a": "dark brown",
  "#8B5E3C": "auburn brown", "#8b5e3c": "auburn brown",
  "#D4A664": "golden brown", "#d4a664": "golden brown",
  "#E8D5B7": "platinum blonde", "#e8d5b7": "platinum blonde",
  "#C0392B": "red", "#c0392b": "red",
  "#8E44AD": "purple", "#8e44ad": "purple",
  "#E075C0": "pink", "#e075c0": "pink",
  // Legacy values
  "#1C1C1C": "black", "#4A3728": "dark brown", "#8B6914": "golden brown",
  "#D4A574": "light brown", "#C41E3A": "red", "#FF6B35": "ginger",
  "#E8E8E8": "platinum blonde", "#FF69B4": "pink",
};

const EYE_COLOR_NAMES: Record<string, string> = {
  "#4A3728": "brown", "#4a3728": "brown",
  "#2980B9": "blue", "#2980b9": "blue",
  "#27AE60": "green", "#27ae60": "green",
  "#95A5A6": "gray", "#95a5a6": "gray",
  "#F1C40F": "golden amber", "#f1c40f": "golden amber",
  "#8E44AD": "violet", "#8e44ad": "violet",
  "#111111": "dark brown", "#111": "dark brown",
  // Legacy values
  "#2E5090": "blue", "#228B22": "green",
  "#808080": "gray", "#FFD700": "golden amber", "#7C3AED": "violet",
  "#000000": "dark brown",
};

const SKIN_TONE_NAMES: Record<string, string> = {
  "#F5D0B0": "light", "#f5d0b0": "light",
  "#E8B89A": "fair", "#e8b89a": "fair",
  "#D4956A": "medium", "#d4956a": "medium",
  "#B87040": "tan", "#b87040": "tan",
  "#A0683A": "brown", "#a0683a": "brown",
  "#6B3A1F": "dark brown", "#6b3a1f": "dark brown",
  // Legacy values
  "#FDDBB4": "fair", "#E8B98D": "light", "#C68642": "medium",
  "#8D5524": "tan", "#5C3A1E": "brown", "#3B2219": "dark brown",
};

function hexToName(hex: string, map: Record<string, string>): string {
  const upper = hex.toUpperCase();
  return map[upper] ?? hex;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface UgcAvatarParams {
  characterId: string;
  name: string;
  style: string;
  gender: string;
  age?: string; // 'young', 'adult', 'mature'
  appearance: Record<string, string>; // hairColor, eyeColor, hairLength, skinTone
  outfit: string;
  accentColor: string;
  traits?: string[];
  structuredInterests?: Array<{category_id: string; subcategories: string[]}>;
  // v3 visual identity fields
  visualVibe?: string;   // soft, sharp, cozy, elegant, edgy, sporty, dreamy, goldenHour, cityNight, natural, artistic
  ageVibe?: string;      // youthful, early20s, mid20s, thirties, forties, mature
  visualStyle?: string;  // casual, polished, street, artistic, minimal, dramatic, cozy
  detail?: string;       // glasses, freckles, tattoo, curls, messy_hair, silver_rings, beauty_mark, buzz_cut
  preset?: string;       // personality preset (used for expression)
  /** Salt mixed into scene + vibe seeds so "Try another look" produces a
   *  different set instead of the same deterministic 3 derived from
   *  characterId alone. Set to a fresh value (e.g. Date.now()) on each
   *  regeneration call; leave undefined on the first generation. */
  varietySalt?: string;
  modifiers?: string[];  // personality modifiers (used for expression)
  skinTone?: string;     // light, medium, tan, dark
  hairColor?: string;    // black, brown, blonde, red, auburn, platinum, pink, blue, purple, gray
  hairstyle?: string;    // resolved server-side from short/medium/long, e.g. "short messy crop", "long ponytail"
}

// ---------------------------------------------------------------------------
// Interest-based visual modifiers for avatar uniqueness
// ---------------------------------------------------------------------------

const INTEREST_VISUALS: Record<string, string[]> = {
  music: ['headphones around neck', 'vinyl poster in background', 'guitar pick necklace', 'concert wristbands'],
  gaming: ['LED ambient glow in background', 'gaming headset on desk nearby', 'pixel art detail on shirt'],
  books: ['reading glasses pushed up on head', 'stack of books nearby', 'cozy library background'],
  art_design: ['paint-stained fingers', 'sketchbook in hand', 'colorful splashes in background'],
  fitness: ['athletic wear accent', 'outdoor park setting', 'sports watch on wrist'],
  nature: ['natural outdoor lighting', 'plants and greenery around', 'golden sunlight through trees'],
  tech: ['sleek modern environment', 'minimalist desk setup background', 'smartwatch on wrist'],
  fashion: ['distinctive styled accessories', 'fashion-forward outfit details', 'designer sunglasses on head'],
  travel: ['world map in background', 'backpack strap visible', 'passport peeking from pocket'],
  food_drink: ['apron hint', 'cozy cafe setting', 'coffee cup nearby'],
  music_making: ['instrument case nearby', 'studio headphones around neck', 'mixing board in background'],
  sport: ['sporty build hint', 'stadium lights in background', 'athletic tape on wrist'],
  film_tv: ['cinema lighting', 'movie poster in background', 'director chair setting'],
  science: ['lab coat hint', 'space poster in background', 'telescope nearby'],
  photography: ['camera strap around neck', 'golden hour lighting', 'photo prints in background'],
  history: ['vintage setting details', 'antique books nearby', 'museum-like background'],
};

const TRAIT_EXPRESSIONS: Record<string, string[]> = {
  mysterious: ['enigmatic half-smile', 'looking slightly away', 'dramatic shadows on face'],
  playful: ['bright genuine smile', 'tilted head', 'dynamic playful pose'],
  intellectual: ['thoughtful expression', 'hand near chin', 'slightly furrowed brow'],
  shy: ['soft downward gaze', 'subtle blush on cheeks', 'hair partially covering face'],
  bold: ['confident direct gaze', 'strong posture', 'chin slightly up'],
  caring: ['warm gentle smile', 'soft eyes', 'open welcoming posture'],
  romantic: ['dreamy half-lidded eyes', 'soft parted lips', 'warm intimate lighting'],
  funny: ['laughing expression', 'bright eyes', 'casual relaxed pose'],
  sarcastic: ['raised eyebrow', 'slight smirk', 'knowing look'],
  adventurous: ['windswept look', 'excited wide eyes', 'dynamic angle'],
  calm: ['serene expression', 'relaxed shoulders', 'peaceful background'],
  rebellious: ['defiant gaze', 'edgy pose', 'dramatic side lighting'],
  witty: ['clever half-smile', 'bright curious eyes', 'engaged expression'],
  creative: ['inspired far-off gaze', 'colorful surroundings', 'artistic lighting'],
  gentle: ['soft warm smile', 'tender eyes', 'gentle lighting'],
};

const MICRO_DETAILS = [
  'light freckles across nose', 'small beauty mark', 'subtle dimples',
  'tiny ear piercing', 'delicate necklace', 'ring on finger',
  'messy windswept hair', 'hair tucked behind one ear', 'loose strand of hair',
  'rolled up sleeves', 'slight head tilt', 'hand in pocket',
];

const SCENE_POOLS: Record<string, string[]> = {
  music: ['cozy record store', 'rooftop concert at sunset', 'dimly lit jazz bar'],
  nature: ['sunlit forest clearing', 'mountain overlook at golden hour', 'beach at dawn'],
  tech: ['minimalist loft with city view', 'neon-lit modern studio', 'sleek co-working space'],
  art_design: ['sunlit art studio', 'colorful gallery opening', 'creative loft workspace'],
  travel: ['charming European side street', 'tropical sunset overlook', 'train window view'],
  food_drink: ['cozy brunch cafe', 'night market stall glow', 'rustic kitchen setting'],
  fitness: ['sunrise outdoor park', 'modern gym natural light', 'mountain trail vista'],
  gaming: ['neon-lit room at night', 'cozy gaming setup', 'retro arcade ambiance'],
  books: ['sunlit library corner', 'cozy bookshop cafe', 'rainy window reading nook'],
  fashion: ['urban fashion district', 'minimalist boutique', 'backstage fashion show'],
  science: ['modern lab at sunset', 'observatory at dusk', 'botanical garden'],
  photography: ['golden hour field', 'moody urban alley', 'seaside cliff at sunset'],
  history: ['old library with warm light', 'ancient ruins at golden hour', 'vintage study room'],
  music_making: ['home studio sunset light', 'small concert stage', 'street performance corner'],
  sport: ['stadium at golden hour', 'outdoor court sunrise', 'coastal running path'],
  film_tv: ['vintage cinema lobby', 'moody film set', 'drive-in theater at dusk'],
  _default: ['cozy coffee shop window', 'rooftop at golden hour', 'rain-streaked window', 'autumn park bench'],
};

/**
 * Build visual modifiers based on interests and traits for avatar uniqueness.
 */
function buildInterestModifiers(
  interests: Array<{category_id: string; subcategories: string[]}> | undefined,
  traits: string[] | undefined,
): { interestMods: string[]; traitExpression: string; microDetails: string[]; scene: string } {
  const categoryIds = interests?.map(i => i.category_id) ?? [];

  // Pick 1-2 interest visual modifiers
  const interestMods: string[] = [];
  for (const catId of categoryIds.slice(0, 2)) {
    const pool = INTEREST_VISUALS[catId];
    if (pool) {
      const hash = catId.split('').reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0);
      interestMods.push(pool[Math.abs(hash) % pool.length]);
    }
  }

  // Pick trait expression from first matching trait
  let traitExpression = 'warm natural expression';
  if (traits?.length) {
    for (const trait of traits) {
      const exprs = TRAIT_EXPRESSIONS[trait.toLowerCase()];
      if (exprs) {
        const hash = trait.split('').reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0);
        traitExpression = exprs[Math.abs(hash) % exprs.length];
        break;
      }
    }
  }

  // Pick 1-2 random micro details based on name hash
  const detailSeed = (traits?.[0] ?? 'x').split('').reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0);
  const d1 = MICRO_DETAILS[Math.abs(detailSeed) % MICRO_DETAILS.length];
  const d2 = MICRO_DETAILS[Math.abs(detailSeed + 7) % MICRO_DETAILS.length];
  const microDetails = d1 !== d2 ? [d1, d2] : [d1];

  // Pick scene from top interest or default
  let scene = 'cozy coffee shop window';
  const topCat = categoryIds[0];
  if (topCat) {
    const pool = SCENE_POOLS[topCat] ?? SCENE_POOLS._default;
    const hash = topCat.split('').reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0);
    scene = pool[Math.abs(hash) % pool.length];
  }

  return { interestMods, traitExpression, microDetails, scene };
}

// ---------------------------------------------------------------------------
// v3 Visual Identity → prompt descriptors
// ---------------------------------------------------------------------------

const VIBE_DESCRIPTORS: Record<string, string> = {
  soft: "gentle rounded features, warm soft lighting, delicate complexion, inviting warmth",
  sharp: "angular defined features, striking jawline, intense gaze, dramatic lighting contrast",
  cozy: "approachable warm features, relaxed expression, gentle smile, comfortable natural look",
  elegant: "refined graceful features, high cheekbones, poised expression, sophisticated lighting",
  edgy: "bold alternative look, strong features, intense eyes, dramatic shadows",
  sporty: "athletic fresh look, healthy glow, bright eyes, energetic expression",
  dreamy: "ethereal distant features, soft-focus quality, poetic gaze, misty romantic lighting",
  goldenHour: "warm golden-lit features, sun-kissed skin, soft amber glow, golden highlights in hair, magic hour warmth",
  cityNight: "neon-lit urban features, cool dramatic lighting, city reflections in eyes, nocturnal confidence",
  natural: "minimal makeup, raw authentic beauty, freckles and imperfections visible, outdoor natural light",
  artistic: "expressive creative features, unconventional beauty, paint-splattered or ink-stained details, gallery lighting",
};

const AGE_VIBE_DESCRIPTORS: Record<string, string> = {
  youthful: "youthful appearance, 18-22 years old energy, fresh-faced",
  early20s: "early twenties look, 20-23 years old, youthful but independent",
  mid20s: "mid-twenties look, 25-28 years old, confident and defined",
  thirties: "early thirties look, 30-35 years old, self-assured and established",
  forties: "forties look, 40-45 years old, distinguished and experienced, refined features",
  mature: "mature appearance, 30+ years old, distinguished and self-assured",
};

const _STYLE_CLOTHING: Record<string, string> = {
  casual: "casual relaxed clothing, t-shirt or comfortable layers",
  polished: "polished put-together outfit, clean lines, sophisticated",
  street: "street style clothing, urban fashion, sneakers and layers",
  artistic: "artistic creative outfit, unique patterns, expressive accessories",
  minimal: "minimalist clean clothing, neutral tones, simple elegance",
  dramatic: "dramatic bold outfit, statement piece, eye-catching details",
  cozy: "cozy warm clothing, soft fabrics, sweater or hoodie",
};

const DETAIL_DESCRIPTORS: Record<string, string> = {
  glasses: "wearing stylish glasses",
  freckles: "light freckles across nose and cheeks",
  tattoo: "visible artistic tattoo on arm or neck",
  curls: "beautiful curly voluminous hair",
  messy_hair: "artfully messy tousled hair",
  silver_rings: "silver rings and delicate jewelry",
  beauty_mark: "distinctive beauty mark",
  buzz_cut: "short buzz cut hairstyle",
};

const _PRESET_EXPRESSIONS: Record<string, string[]> = {
  supportive: ["warm gentle smile", "kind compassionate eyes", "open welcoming expression"],
  intellectual: ["thoughtful contemplative expression", "slightly furrowed brow", "curious engaged gaze"],
  flirty: ["playful knowing smile", "confident alluring gaze", "subtle head tilt"],
  mysterious: ["enigmatic half-smile", "deep intense eyes looking slightly away", "mysterious aura"],
  provocative: ["confident challenging gaze", "raised eyebrow smirk", "bold direct stare"],
};

/** Check if params use v3 visual identity fields.
 *  Detects via ageVibe/preset since visualVibe is now auto-rolled per-variant
 *  and may be absent from the incoming params. */
function isV3AvatarParams(params: UgcAvatarParams): boolean {
  return !!(params.visualVibe || params.ageVibe || params.preset);
}

/**
 * Build the full prompt for one avatar variant.
 * Automatically detects v3 (vibe-based) vs legacy (physical appearance) format.
 */
export function buildUgcAvatarPrompt(
  params: UgcAvatarParams,
  sceneIndex: number,
): string {
  if (isV3AvatarParams(params)) {
    return buildV3AvatarPrompt(params, sceneIndex);
  }
  return buildLegacyAvatarPrompt(params, sceneIndex);
}

/**
 * v3 prompt builder — uses visual vibes, age vibes, style, detail.
 */
function buildV3AvatarPrompt(params: UgcAvatarParams, sceneIndex: number): string {
  const styleDirective = STYLE_DIRECTIVES[params.style] || STYLE_DIRECTIVES.pixar;

  // --- Visual identity descriptors ---
  // Vibe is now auto-rolled per variant: each of the 3 avatars gets a different
  // weighted-random vibe so the user sees stylistically distinct interpretations
  // of the same character. Explicit params.visualVibe still wins (e.g. legacy
  // callers that want a fixed look). On regen, varietySalt mixes into the
  // seed so a fresh set of vibes comes out.
  const vibeSeed = params.varietySalt
      ? `${params.characterId}::${params.varietySalt}`
      : params.characterId;
  const rolledVibe = params.visualVibe ||
    pickVisualVibe(params.preset ?? null, vibeSeed, sceneIndex);
  const vibeDesc = VIBE_DESCRIPTORS[rolledVibe] || VIBE_DESCRIPTORS.soft;
  const ageDesc = AGE_VIBE_DESCRIPTORS[params.ageVibe || "mid20s"] || AGE_VIBE_DESCRIPTORS.mid20s;
  const detailDesc = params.detail ? DETAIL_DESCRIPTORS[params.detail] || "" : "";

  // --- Skin tone + hair color + hairstyle (new v3 fields) ---
  const skinDesc = params.skinTone ? `${params.skinTone} skin tone` : "";
  // If hairstyle is set, prefer "<color> <style>" — gives Gemini concrete shape
  // so all 3 variants render the SAME hair (no more young-hippie vs slick-buzz mismatch).
  const hairDesc = params.hairstyle
    ? (params.hairColor ? `${params.hairColor} ${params.hairstyle}` : params.hairstyle)
    : (params.hairColor ? `${params.hairColor} hair` : "");

  // --- Outfit + pose: deterministic per variant so 3 parallel workers don't
  //     all roll the same look. Previous code passed "selfie_default" — a
  //     non-existent COMBOS key — which silently fell into a 4-item generic
  //     FALLBACK and then used Math.random, contradicting the "deterministic"
  //     comment that was sitting right above it. Now we pick a real
  //     subcategory id seeded by characterId+sceneIndex(+salt), then call
  //     pickOutfit with a seed so the pick within that pool is stable too.
  const outfitSubIds = [
    "selfie_walk", "selfie_cafe", "selfie_golden_hour", "selfie_cozy_home",
    "selfie_mirror", "selfie_night_out", "outfit_today", "outfit_streetwear",
    "outfit_cozy", "outfit_date_night",
  ];
  const outfitSeed = params.varietySalt
    ? `${params.characterId}::outfit::${params.varietySalt}::${sceneIndex}`
    : `${params.characterId}::outfit::${sceneIndex}`;
  const outfitSubId = outfitSubIds[_hashStr(outfitSeed) % outfitSubIds.length];
  const outfitPose = pickOutfit(outfitSubId, params.gender, outfitSeed);

  // --- Scene: pick from the broad SELFIE_SCENES pool (100+) seeded by
  //     characterId+variantIndex so the 3 variants land in DIFFERENT
  //     sections of the pool (home / café / outdoors / nightlife / etc).
  //     The previous SCENE_POOLS-by-interest had only ~4 scenes and ALL
  //     three workers could roll the same one. varietySalt shifts the
  //     base on regeneration so a fresh trio of scenes comes out.
  // deno-lint-ignore no-explicit-any
  const interestIds = (params.structuredInterests ?? []).map((i: any) =>
    typeof i === "string" ? i : (i.category_id ?? i.id ?? "")
  );
  const scene = _pickAvatarScene(
    params.characterId,
    sceneIndex,
    params.varietySalt,
  );

  // --- Accent color hint ---
  const ACCENT_NAMES: Record<string, string> = {
    "#F59E0B": "warm amber", "#8B5CF6": "violet", "#F43F5E": "rose pink",
    "#6366F1": "indigo", "#EC4899": "hot pink", "#EF4444": "crimson",
    "#06B6D4": "cyan", "#7f77dd": "lavender", "#d4537e": "coral pink",
    "#10B981": "emerald", "#3B82F6": "sky blue",
  };
  const accentName = ACCENT_NAMES[params.accentColor || ""] || "";
  const colorHint = accentName ? ` Subtle ${accentName} tones in lighting and clothing accents.` : "";

  // --- Interest visual modifiers ---
  const interestMods: string[] = [];
  for (const catId of interestIds.slice(0, 2)) {
    const pool = INTEREST_VISUALS[catId];
    if (pool) {
      const hash = catId.split("").reduce((h: number, c: string) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0);
      interestMods.push(pool[Math.abs(hash + sceneIndex) % pool.length]);
    }
  }
  const interestModStr = interestMods.length > 0 ? `. ${interestMods.join(", ")}` : "";

  console.log(`[v3-avatar] variant=${sceneIndex}:`, JSON.stringify({
    characterId: params.characterId,
    visualVibe: rolledVibe,
    visualVibeFromInput: params.visualVibe || "(rolled)",
    ageVibe: params.ageVibe,
    detail: params.detail,
    preset: params.preset,
    scene: scene.slice(0, 80),
    outfit: outfitPose.slice(0, 80),
    accent: accentName,
    lighting: _VIBE_LIGHTING[rolledVibe] ?? "(default)",
    salt: params.varietySalt ?? "(none)",
  }));

  // --- Assemble prompt ---
  const physicalParts = [skinDesc, hairDesc].filter(Boolean).join(", ");
  const physicalStr = physicalParts ? ` ${physicalParts}.` : "";

  const genderLabel = params.gender === "nonBinary" ? "androgynous" : params.gender;

  // Lighting now follows the rolled vibe instead of always being "warm
  // appealing" — that hardcoded line was overriding edgy/cityNight/dreamy
  // and producing the same warm cafe glow on every variant.
  const lighting = _VIBE_LIGHTING[rolledVibe] ?? "natural appealing lighting";

  return [
    `A ${genderLabel} character with ${vibeDesc}. ${ageDesc}.${physicalStr}`,
    `${outfitPose}. In ${scene}.`,
    detailDesc ? `${detailDesc}.` : "",
    interestModStr ? interestModStr + "." : "",
    colorHint,
    `${styleDirective}, upper body focus, soft bokeh background, ${lighting}.`,
    `Clean flawless skin, no scars, no blemishes.`,
    `Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each.`,
    `NOT a grid, NOT multiple panels, single character only, 3:4 portrait.`,
  ].filter(Boolean).join(" ");
}

/**
 * Legacy prompt builder — uses physical appearance (hair, eye, skin color).
 */
function buildLegacyAvatarPrompt(params: UgcAvatarParams, sceneIndex: number): string {
  const styleDirective = STYLE_DIRECTIVES[params.style] || STYLE_DIRECTIVES.pixar;

  const a = params.appearance;
  const rawHair = a.hairColor ?? a.hair_color ?? "";
  const rawEye = a.eyeColor ?? a.eye_color ?? "";
  const rawSkin = a.skinTone ?? a.skin_tone ?? "";
  const hairColor = rawHair.startsWith("#") ? hexToName(rawHair, HAIR_COLOR_NAMES) : (rawHair || "dark brown");
  const eyeColor = rawEye.startsWith("#") ? hexToName(rawEye, EYE_COLOR_NAMES) : (rawEye || "brown");
  const hairLength = a.hairLength ?? a.hair_length ?? "medium";
  const skinTone = rawSkin.startsWith("#") ? hexToName(rawSkin, SKIN_TONE_NAMES) : rawSkin;

  const isMale = params.gender.toLowerCase() === "man" || params.gender.toLowerCase() === "male";
  const scenes = isMale ? MALE_SCENES : FEMALE_SCENES;
  const scene = scenes[sceneIndex % scenes.length];

  const AGE_DESCRIPTORS: Record<string, string> = {
    young: "young", adult: "", mature: "mature",
  };
  const ageDesc = AGE_DESCRIPTORS[params.age || "adult"] || "";
  const agePrefix = ageDesc ? `${ageDesc} ` : "";

  const skinDesc = skinTone ? `, ${skinTone} skin` : "";
  const identity =
    `A ${agePrefix}${params.gender.toLowerCase()} character` +
    ` with ${hairLength.toLowerCase()} ${hairColor} hair, ${eyeColor} eyes${skinDesc}`;

  const ACCENT_NAMES: Record<string, string> = {
    "#7f77dd": "lavender", "#d4537e": "coral pink",
    "#1d9e75": "teal", "#ef9f27": "gold",
    "#378add": "sky blue", "#d85a30": "burnt orange",
    "#e24b4a": "crimson red", "#888780": "warm gray",
    "#7C3AED": "purple", "#E91E63": "pink", "#EF4444": "red",
    "#F59E0B": "amber", "#10B981": "emerald", "#3B82F6": "blue",
    "#8B5CF6": "violet", "#EC4899": "rose", "#F97316": "orange",
    "#06B6D4": "cyan",
  };
  const accentName = ACCENT_NAMES[params.accentColor || ""] || "";
  const colorHint = accentName ? ` Color palette: ${accentName} tones.` : "";

  const { interestMods, traitExpression, microDetails, scene: interestScene } =
    // deno-lint-ignore no-explicit-any
    buildInterestModifiers(params.structuredInterests as any, params.traits);

  const finalScene = sceneIndex === 0 ? `in ${interestScene}` : scene;
  const modifierStr = interestMods.length > 0 ? `. ${interestMods.join(", ")}` : "";
  const microStr = microDetails.join(", ");

  return (
    `${identity}. ${finalScene}. ${traitExpression}${modifierStr}. ${microStr}.${colorHint} ` +
    `${params.outfit ? `Wearing ${params.outfit.toLowerCase()} style clothing` : ""}. ` +
    `${styleDirective}, upper body focus, soft bokeh background, warm appealing lighting. ` +
    `Clean flawless skin, no scars, no blemishes. ` +
    `Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each. ` +
    `NOT a grid, NOT multiple panels, single character only, 3:4 portrait.`
  );
}

/**
 * Generate a single UGC avatar via Gemini Flash.
 */
export async function generateUgcAvatar(
  prompt: string,
): Promise<Uint8Array | null> {
  // Gemini primary for avatars (better Pixar style adherence), Qwen fallback
  const rawBytes = await callGeminiAvatar(prompt) ?? await callQwenAvatar(prompt);
  if (!rawBytes) return null;

  // Ensure output is JPEG — Gemini often returns webp which breaks Qwen reference later
  try {
    const isWebp = rawBytes[0] === 0x52 && rawBytes[1] === 0x49; // RIFF header
    if (isWebp) {
      console.log("[UGC_AVATAR] Converting webp→jpeg...");
      const blob = new Blob([rawBytes], { type: "image/webp" });
      const imageBitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(imageBitmap.width, imageBitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(imageBitmap, 0, 0);
      const jpegBlob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      const jpegBuffer = await jpegBlob.arrayBuffer();
      console.log(`[UGC_AVATAR] Converted: ${Math.round(rawBytes.length/1024)}KB webp → ${Math.round(jpegBuffer.byteLength/1024)}KB jpeg`);
      return new Uint8Array(jpegBuffer);
    }
  } catch (err) {
    console.error("[UGC_AVATAR] webp→jpeg conversion failed:", err);
  }
  return rawBytes;
}

async function callQwenAvatar(prompt: string): Promise<Uint8Array | null> {
  if (!ATLAS_API_KEY) {
    console.error("[UGC_AVATAR] ATLAS_API_KEY not set, skipping Qwen");
    return null;
  }

  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${ATLAS_API_KEY}`,
  };

  try {
    const submitResp = await fetch("https://api.atlascloud.ai/api/v1/model/generateImage", {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: IMAGE_GEN.QWEN_MODEL,
        prompt,
        images: [],
        size: "1024*1024", // 1:1 for avatars
        n: 1,
        seed: -1,
        enable_sync_mode: false,
        enable_base64_output: false,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!submitResp.ok) {
      console.error(`[UGC_AVATAR] Qwen submit error ${submitResp.status}: ${(await submitResp.text()).slice(0, 200)}`);
      return null;
    }

    const submitData = await submitResp.json();
    const predictionId = submitData?.data?.id;
    if (!predictionId) {
      console.error("[UGC_AVATAR] Qwen: no prediction ID");
      return null;
    }

    console.log(`[UGC_AVATAR] Qwen submitted: ${predictionId}`);

    // Poll (max 90s)
    const pollUrl = `https://api.atlascloud.ai/api/v1/model/prediction/${predictionId}`;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      try {
        const pollResp = await fetch(pollUrl, {
          headers: { "Authorization": `Bearer ${ATLAS_API_KEY}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (!pollResp.ok) continue;
        const pollData = await pollResp.json();
        const status = pollData?.data?.status;

        if (status === "completed" || status === "succeeded") {
          const outputUrl = pollData.data.outputs?.[0];
          if (!outputUrl) return null;
          const imgResp = await fetch(outputUrl, { signal: AbortSignal.timeout(15_000) });
          if (!imgResp.ok) return null;
          const buf = await imgResp.arrayBuffer();
          return new Uint8Array(buf);
        }
        if (status === "failed") {
          console.error(`[UGC_AVATAR] Qwen failed: ${pollData.data.error ?? "unknown"}`);
          return null;
        }
      } catch { /* poll error, retry */ }
    }

    console.error("[UGC_AVATAR] Qwen: timeout after 90s");
    return null;
  } catch (err) {
    console.error("[UGC_AVATAR] Qwen error:", err);
    return null;
  }
}

async function callGeminiAvatar(prompt: string): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      const body = {
        contents: [{ parts }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: "1:1" },
        },
      };

      const response = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Gemini API error ${response.status}: ${errText}`);
      }

      const data = await response.json();
      const candidates = data.candidates;
      if (!candidates?.[0]?.content?.parts) return null;

      for (const part of candidates[0].content.parts) {
        if (part.inlineData?.data) {
          const binaryStr = atob(part.inlineData.data);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          return bytes;
        }
      }
      return null;
    } catch (err) {
      const errStr = String(err);
      if (errStr.includes("429") || errStr.includes("RESOURCE_EXHAUSTED")) {
        if (attempt < MAX_RETRIES) {
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
      }
      console.error(`UGC avatar generation failed (attempt ${attempt + 1}):`, err);
    }
  }
  return null;
}

/**
 * Upload an avatar to ugc-avatars bucket.
 * Returns the public URL.
 */
export async function uploadUgcAvatar(
  imageBytes: Uint8Array,
  characterId: string,
  variantIndex: number,
): Promise<string | null> {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const storagePath = `${characterId}/variant_${variantIndex}.png`;

    // Gemini returns PNG bytes — use correct content type
    const { error: uploadError } = await supabase.storage
      .from("ugc-avatars")
      .upload(storagePath, imageBytes, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (uploadError) {
      console.error(`UGC avatar upload failed (variant ${variantIndex}):`, uploadError);
      return null;
    }

    // Public bucket — construct URL directly
    return `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${storagePath}`;
  } catch (err) {
    console.error("Error uploading UGC avatar:", err);
    return null;
  }
}

/**
 * Copy a variant to selected.png — used when user picks their avatar.
 */
export async function selectUgcAvatar(
  characterId: string,
  variantIndex: number,
): Promise<string | null> {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const sourcePath = `${characterId}/variant_${variantIndex}.png`;
    const destPath = `${characterId}/selected.png`;

    // Download the variant
    const { data: fileData, error: dlError } = await supabase.storage
      .from("ugc-avatars")
      .download(sourcePath);

    if (dlError || !fileData) {
      console.error("Failed to download variant for selection:", dlError);
      return null;
    }

    // Upload as selected.png
    const bytes = new Uint8Array(await fileData.arrayBuffer());
    const { error: upError } = await supabase.storage
      .from("ugc-avatars")
      .upload(destPath, bytes, {
        contentType: "image/webp",
        upsert: true,
      });

    if (upError) {
      console.error("Failed to upload selected avatar:", upError);
      return null;
    }

    return `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${destPath}`;
  } catch (err) {
    console.error("Error selecting UGC avatar:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Internal: Gemini image generation (same pattern as image_gen.ts)
// ---------------------------------------------------------------------------

async function _callGeminiImageGen(
  prompt: string,
): Promise<Uint8Array | null> {
  const parts: Array<Record<string, unknown>> = [];

  // No reference image for UGC — these are brand new characters
  parts.push({ text: prompt });

  const body = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: {
        aspectRatio: "1:1",
        imageSize: "512",
      },
    },
  };

  const response = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const candidates = data.candidates;
  if (!candidates?.[0]?.content?.parts) {
    console.error("No candidates in Gemini response for UGC avatar");
    return null;
  }

  for (const part of candidates[0].content.parts) {
    if (part.inlineData?.data) {
      const binaryStr = atob(part.inlineData.data);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return bytes;
    }
  }

  console.error("No image data in Gemini response for UGC avatar");
  return null;
}
