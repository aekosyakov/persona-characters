// supabase/functions/_shared/avatar_prompts.ts
// Shared style constants for avatar generation (curated + UGC).
// Single source of truth for Pixar style, safety rules, scene pools, and mood triples.

/** Core Pixar style directive — used by both curated selfies and UGC avatars */
export const PIXAR_STYLE_SUFFIX =
  "Pixar-style 3D render, smooth stylized skin, cinematic lighting, warm tones, " +
  "expressive eyes, soft bokeh, polished animated film quality, single character only, " +
  "NOT a grid, NOT multiple panels";

/** Safety suffix appended to all avatar prompts */
export const SAFETY_SUFFIX =
  "Clean flawless skin, no scars, no scratches, no wounds, no blemishes. " +
  "Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each. " +
  "No extra limbs, no deformed hands, no missing fingers. " +
  "Cute, friendly, attractive character — warm and appealing look.";

/** Style directives per generation_style */
export const STYLE_DIRECTIVES: Record<string, string> = {
  pixar: PIXAR_STYLE_SUFFIX,
  anime:
    "Japanese anime style, clean linework, vibrant colors, large expressive eyes, " +
    "cel-shading, soft gradients, beautiful anime character, single character only, " +
    "NOT a grid, NOT multiple panels",
  semi_realistic:
    "Semi-realistic digital painting, photorealistic skin with slight stylization, " +
    "dramatic lighting, detailed eyes, portrait photography quality, single character only, " +
    "NOT a grid, NOT multiple panels",
  game_character:
    "Video game character render, Unreal Engine 5 quality, stylized realism, " +
    "dynamic lighting, detailed textures, single character only, " +
    "NOT a grid, NOT multiple panels",
  soft_illustration:
    "Soft watercolor illustration, gentle colors, dreamy atmosphere, delicate linework, " +
    "storybook quality, warm pastel tones, single character only, " +
    "NOT a grid, NOT multiple panels",
  chibi:
    "Chibi style, oversized head, small cute body, round features, kawaii aesthetic, " +
    "bright colors, adorable expressions, single character only, " +
    "NOT a grid, NOT multiple panels",
  cyberpunk:
    "Cyberpunk aesthetic, neon-lit, holographic accents, futuristic fashion, " +
    "dramatic neon lighting, single character only, " +
    "NOT a grid, NOT multiple panels",
  gothic:
    "Dark gothic art style, dramatic shadows, moody atmosphere, ornate details, " +
    "rich dark palette, single character only, " +
    "NOT a grid, NOT multiple panels",
  watercolor:
    "Watercolor painting style, visible brush strokes, flowing colors, delicate washes, " +
    "gallery-quality fine art portrait, single character only, " +
    "NOT a grid, NOT multiple panels",
};

/** Scene pools for female avatars */
export const FEMALE_SCENES = [
  "on a rooftop at golden hour, off-shoulder top, wind playing with hair, looking at you with sparkling flirty eyes",
  "curled up on a window seat, oversized sweater slipping off one shoulder, looking up with soft eyes and a coy smile",
  "at a beach at golden hour, sundress with thin straps, wind in hair, looking back over shoulder with a gorgeous smile",
];

/** Scene pools for male avatars */
export const MALE_SCENES = [
  "on a rooftop at golden hour, top buttons of shirt undone, wind in hair, smoldering eye contact with a confident smile",
  "lounging at home in a fitted white t-shirt, arm stretched along the back of the couch, lazy confident smile, warm lamplight",
  "at a rooftop bar at night, city lights behind, fitted dark shirt, giving you a half-smile",
];

/** Mood word triples for prompt variation */
export const MOOD_TRIPLES = [
  "sultry, magnetic, captivating",
  "flirty, radiant, breathtaking",
  "playful, hot, inviting",
];
