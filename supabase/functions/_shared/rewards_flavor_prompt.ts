// supabase/functions/_shared/rewards_flavor_prompt.ts
//
// Prompt builder + response parser for the per-character rewards-flavor
// generator (generate-rewards-flavor edge function). Mirrors the curated-
// character convention: defaults in rewards_default_flavor.json supply
// the bilingual subtitle / examples for each flavor_key; per-character
// rows store ONLY the character-specific overrides (character_desc,
// scene_hint for packs; character_voice_intro, sample_line,
// mode_photo_addon for modes).
//
// We keep generation scoped to overrides — subtitle/examples are
// generic enough to share across all characters of one personality.

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

/**
 * Flavor override fields for a `pack_*` flavor_key. Server-side
 * `mergeFlavor` overlays this on top of the bundle default which
 * contains the bilingual `subtitle` and `examples` lists.
 */
export interface PackFlavorOverride {
  title?: string;
  character_desc: string;
  scene_hint: string;
}

/**
 * Flavor override fields for a `mode_*` flavor_key. The bundle default
 * supplies subtitle/examples; this layer adds the character's voice.
 */
export interface ModeFlavorOverride {
  title?: string;
  character_voice_intro: string;
  sample_line: string;
  mode_photo_addon: string;
}

export type FlavorOverride = PackFlavorOverride | ModeFlavorOverride;

/** Full generator response — flavor_key → override map. */
export type FlavorGenerationResult = Record<string, FlavorOverride>;

/**
 * Inputs the generator needs about the character. Keep this stable —
 * it's the contract between generate-character (caller) and
 * generate-rewards-flavor (worker).
 */
export interface FlavorCharacterContext {
  /** Display name. */
  name: string;
  /** Bio/voice samples — short paragraph or two. Drives Claude's
   *  understanding of how this character would describe themselves. */
  bio_short?: string;
  /** Free-form persona / backstory snippet. */
  persona?: string;
  /** Conversation starters or sample lines in the character's voice. */
  voice_samples?: string[];
  /** Personality archetype: supportive | mysterious | intellectual |
   *  provocative. Drives default tone and selects the relevant
   *  flavor_keys (each personality bundle ships its own pack/mode roster). */
  personality_type: string;
}

// ---------------------------------------------------------------------------
// Prompt builder
// ---------------------------------------------------------------------------

const SYSTEM_INTRO = `You are a copywriter generating per-character "flavor" overrides for a chat-companion app's reward catalog. Each character has a distinct voice; your job is to ground each reward (a photo pack or voice mode) in THAT specific character's life and aesthetic, in 1–2 short sentences.

Output VALID JSON only — no commentary, no markdown fences. Top-level shape:

{
  "<flavor_key>": { /* fields below */ },
  ...
}

For pack_* keys (photo packs), each value is:
  {
    "character_desc": "1 sentence (max ~20 words) describing how THIS character experiences the scene. First-person POV or close third. No quotes, no emoji.",
    "scene_hint": "8–14 words of concrete visual cues for the image generator: lighting, setting, props, mood. No emoji, no quotes."
  }

For mode_* keys (voice / aesthetic modes), each value is:
  {
    "character_voice_intro": "1 sentence (max ~20 words) the character would say to introduce trying this voice — in their authentic tone. No quotes around the whole string.",
    "sample_line": "A single short utterance the character would actually say while in this mode. ~6–14 words. No prefix like 'sample:'.",
    "mode_photo_addon": "6–12 words describing the visual add-on layered onto photos when this mode is active: lighting, palette, composition. Specific to this character's setting."
  }

Hard rules:
- Do NOT include subtitle, examples, or any field not listed above.
- All output fields are English.
- Every flavor_key requested below MUST appear in the output, no extras, no omissions.
- Strings are plain prose — no Markdown, no emoji, no escaped quotes wrapping the value.`;

const FEW_SHOT_PACK = `Example for a thoughtful, romance-leaning character with a rural Tuscany backstory and the flavor_key "pack_date":

{
  "pack_date": {
    "character_desc": "I love the slow ritual of getting ready when I know the night will be long.",
    "scene_hint": "warm dusk light, linen dress laid out, mirror with hand-written notes, anticipation"
  }
}`;

const FEW_SHOT_MODE = `Example for the same character with the flavor_key "mode_poetic":

{
  "mode_poetic": {
    "character_voice_intro": "Some nights demand longer sentences — give me a quiet hour and I'll find the right one.",
    "sample_line": "the olive trees are still waiting for the rain.",
    "mode_photo_addon": "soft window light, leather notebook open, slow film grain, warm muted palette"
  }
}`;

/**
 * Construct the prompt sent to Claude. Includes the character's persona
 * + voice samples and the exhaustive list of flavor_keys for which the
 * caller wants overrides. Keep the prompt deterministic — same inputs
 * should give Claude the same instructions every time so retries are
 * predictable.
 */
export function buildFlavorPrompt(
  character: FlavorCharacterContext,
  flavorKeys: string[],
): string {
  if (flavorKeys.length === 0) {
    throw new Error("buildFlavorPrompt: empty flavorKeys");
  }

  const personaSection = [
    `Character name: ${character.name}`,
    character.bio_short ? `Bio: ${character.bio_short}` : null,
    character.persona ? `Persona / backstory: ${character.persona}` : null,
    character.voice_samples && character.voice_samples.length > 0
      ? `Voice samples (how they actually speak):\n${
        character.voice_samples.map((s) => `  • ${s}`).join("\n")
      }`
      : null,
    `Personality archetype: ${character.personality_type}`,
  ].filter((s) => s !== null).join("\n");

  const keysList = flavorKeys.map((k) => `  - ${k}`).join("\n");

  return [
    SYSTEM_INTRO,
    "",
    "—".repeat(40),
    "Character to write for:",
    personaSection,
    "",
    "—".repeat(40),
    "Flavor keys requested (output one entry for EACH, no extras):",
    keysList,
    "",
    "—".repeat(40),
    FEW_SHOT_PACK,
    "",
    FEW_SHOT_MODE,
    "",
    "Now produce the JSON for the requested keys.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Response parser + validator
// ---------------------------------------------------------------------------

/**
 * Pull JSON out of Claude's raw response. Tolerates accidental ```json
 * fences and leading prose. Throws when no JSON object can be located.
 */
export function parseFlavorJson(rawText: string): unknown {
  if (!rawText) throw new Error("parseFlavorJson: empty input");
  // Strip Markdown fences if Claude added them despite the instruction.
  let text = rawText.trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  // Find the first `{` and the matching outermost `}` so leading prose
  // ("Here is the JSON:") doesn't blow up JSON.parse.
  const firstBrace = text.indexOf("{");
  if (firstBrace < 0) {
    throw new Error("parseFlavorJson: no JSON object found");
  }
  const lastBrace = text.lastIndexOf("}");
  if (lastBrace <= firstBrace) {
    throw new Error("parseFlavorJson: unterminated JSON object");
  }
  return JSON.parse(text.slice(firstBrace, lastBrace + 1));
}

/**
 * Walks [parsed] and returns valid override entries keyed by flavor_key.
 * Drops malformed entries silently (better to seed partial overrides
 * than to throw away the whole batch over one bad key) and reports
 * what was dropped via [warnings].
 */
export function validateFlavorResult(
  parsed: unknown,
  expectedKeys: string[],
): { result: FlavorGenerationResult; warnings: string[] } {
  const warnings: string[] = [];
  const result: FlavorGenerationResult = {};

  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    warnings.push("response is not a JSON object — discarded");
    return { result, warnings };
  }

  const obj = parsed as Record<string, unknown>;
  const expected = new Set(expectedKeys);

  for (const [flavorKey, raw] of Object.entries(obj)) {
    if (!expected.has(flavorKey)) {
      warnings.push(`unexpected key dropped: ${flavorKey}`);
      continue;
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      warnings.push(`${flavorKey}: value not an object`);
      continue;
    }
    const entry = raw as Record<string, unknown>;
    if (flavorKey.startsWith("pack_")) {
      const cd = entry.character_desc;
      const sh = entry.scene_hint;
      if (typeof cd !== "string" || cd.length === 0) {
        warnings.push(`${flavorKey}: missing character_desc`);
        continue;
      }
      if (typeof sh !== "string" || sh.length === 0) {
        warnings.push(`${flavorKey}: missing scene_hint`);
        continue;
      }
      result[flavorKey] = {
        character_desc: cd,
        scene_hint: sh,
        ...(typeof entry.title === "string" && entry.title.length > 0
          ? { title: entry.title }
          : {}),
      };
      continue;
    }
    if (flavorKey.startsWith("mode_")) {
      const cv = entry.character_voice_intro;
      const sl = entry.sample_line;
      const mp = entry.mode_photo_addon;
      if (typeof cv !== "string" || cv.length === 0) {
        warnings.push(`${flavorKey}: missing character_voice_intro`);
        continue;
      }
      if (typeof sl !== "string" || sl.length === 0) {
        warnings.push(`${flavorKey}: missing sample_line`);
        continue;
      }
      if (typeof mp !== "string" || mp.length === 0) {
        warnings.push(`${flavorKey}: missing mode_photo_addon`);
        continue;
      }
      result[flavorKey] = {
        character_voice_intro: cv,
        sample_line: sl,
        mode_photo_addon: mp,
        ...(typeof entry.title === "string" && entry.title.length > 0
          ? { title: entry.title }
          : {}),
      };
      continue;
    }
    warnings.push(`${flavorKey}: unrecognised prefix (expected pack_/mode_)`);
  }

  // Report missing keys so the caller can decide whether to retry. We
  // don't fail outright — partial seeds are still better than nothing.
  for (const expectedKey of expectedKeys) {
    if (!(expectedKey in result)) {
      warnings.push(`missing in response: ${expectedKey}`);
    }
  }

  return { result, warnings };
}

/**
 * Subset of progression bundle flavor_keys that this generator
 * targets. Skips milestone_*, ritual_*, feature_* — those use the
 * shared bundle defaults and don't get character-specific overrides
 * (no scene_hint or voice line makes sense for "+15 photo credits").
 */
export function relevantFlavorKeys(allKeys: string[]): string[] {
  return allKeys.filter((k) =>
    k.startsWith("pack_") || k.startsWith("mode_")
  );
}
