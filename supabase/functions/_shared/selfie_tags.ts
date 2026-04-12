// supabase/functions/_shared/selfie_tags.ts
// Robust photo tag detection: handles all format variations from any model.
//
// Priority chain:
// 1. {{photo: type | desc}} — exact format
// 2. {{selfie: desc}} — exact format
// 3. {{photo: desc}} — missing type, infer from content
// 4. {{anything: long desc}} — any double-brace tag with scene content
// 5. Leaked description — long paragraph with visual keywords, no tags

export interface PhotoTag {
  tag: string;
  type: "pov" | "pet" | "atmosphere" | "workspace" | "selfie";
  description: string;
}

// --- Pattern 0: <<PHOTO: type | desc>> — new short marker format ---
const PHOTO_MARKER = /<<\s*PHOTO\s*:\s*(selfie|pov|pet|atmosphere|workspace)\s*\|\s*(.+?)\s*>>/i;

// --- Pattern 1: {{photo: type | desc}} ---
const PHOTO_TYPED = /\{\{\s*photo\s*:\s*(pov|pet|atmosphere|workspace|selfie)\s*\|\s*([\s\S]+?)\s*\}\}/i;

// --- Pattern 2: {{selfie: desc}} ---
const SELFIE_TAG = /\{\{\s*selfie\s*:\s*([\s\S]+?)\s*\}\}/i;

// --- Pattern 3: {{photo: desc}} without type ---
const PHOTO_UNTYPED = /\{\{\s*photo\s*:\s*([\s\S]+?)\s*\}\}/i;

// --- Pattern 4: any {{word: long content}} ---
const ANY_BRACE_TAG = /\{\{\s*\w+\s*:\s*([\s\S]{40,}?)\s*\}\}/i;

/** Infer photo type from description content */
function inferType(desc: string): PhotoTag["type"] {
  const d = desc.toLowerCase();
  if (/\b(pet|cat|dog|kitten|puppy|animal)\b/.test(d)) return "pet";
  if (/\b(desk|laptop|screen|workspace|monitor|keyboard)\b/.test(d)) return "workspace";
  if (/\b(no people|no person|empty|view from|window|room|street|park|bookshelf|kitchen|balcony)\b/.test(d)) return "pov";
  if (/\b(sky|sunset|sunrise|rain|clouds|cityscape|landscape|scenery)\b/.test(d)) return "atmosphere";
  return "selfie";
}

/**
 * Extracts ANY photo tag from text. Tries patterns in order of specificity.
 * Returns null only if absolutely no photo intent is found.
 */
export function extractAnyPhotoTag(text: string): PhotoTag | null {
  // 0. New marker: <<PHOTO: type | desc>>
  const m0 = text.match(PHOTO_MARKER);
  if (m0) return { tag: m0[0], type: m0[1].toLowerCase() as PhotoTag["type"], description: m0[2].trim() };

  // 1. Exact: {{photo: type | desc}}
  const m1 = text.match(PHOTO_TYPED);
  if (m1) return { tag: m1[0], type: m1[1].toLowerCase() as PhotoTag["type"], description: m1[2].trim() };

  // 2. Exact: {{selfie: desc}}
  const m2 = text.match(SELFIE_TAG);
  if (m2) return { tag: m2[0], type: "selfie", description: m2[1].trim() };

  // 3. Untyped: {{photo: desc}} — infer type
  const m3 = text.match(PHOTO_UNTYPED);
  if (m3) {
    const desc = m3[1].trim();
    return { tag: m3[0], type: inferType(desc), description: desc };
  }

  // 4. Any brace tag with long content: {{word: long description}}
  const m4 = text.match(ANY_BRACE_TAG);
  if (m4) {
    const desc = m4[1].trim();
    return { tag: m4[0], type: inferType(desc), description: desc };
  }

  return null;
}

// Keep for backward compat
export function extractSelfieTag(text: string): { tag: string; description: string } | null {
  const m = text.match(SELFIE_TAG);
  if (!m) return null;
  return { tag: m[0], description: m[1].trim() };
}

/**
 * Strips ALL brace-style photo tags from text.
 */
export function stripSelfieTag(text: string): string {
  return text
    // <<PHOTO: type | desc>> markers
    .replace(/<<\s*PHOTO\s*:\s*.+?\s*>>/gi, "")
    // {{photo: type | desc}} and {{photo: desc}}
    .replace(/\{\{\s*photo\s*:\s*[\s\S]+?\s*\}\}/gi, "")
    // {{selfie: desc}}
    .replace(/\{\{\s*selfie\s*:\s*[\s\S]+?\s*\}\}/gi, "")
    // Any remaining {{word: long content}} that looks like a photo tag
    .replace(/\{\{\s*\w+\s*:\s*[\s\S]{40,}?\s*\}\}/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Fallback: detect leaked scene descriptions — no tags at all.
 * Looks for long descriptive text with visual/scene keywords.
 */
export function detectLeakedDescription(
  text: string,
  characterName?: string,
): { description: string; cleanedText: string } | null {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 80) continue;

    // Must have visual keywords
    const hasVisual = /\b(wearing|standing|sitting|looking|leaning|lying|posing|holding|hair|outfit|dress|shirt|jeans|jacket|light|sunset|golden|window|beach|ocean|expression|warm|cozy|soft light|bokeh|cinematic|canopy|forest|street|rooftop|balcony|kitchen|morning|evening|afternoon)\b/i;
    if (!hasVisual.test(line)) continue;

    // Must have clothing OR scene-setting words
    const hasScene = /\b(wearing|dressed|outfit|a \w+ (top|shirt|dress|skirt|jacket|sweater)|warm light|golden hour|standing by|sitting on|sitting in|at the|in a|looking at|from .* window|cobblestone|terracotta|brick|canal|alley|rooftop|kelp|reef|ocean|mountain)\b/i;
    if (!hasScene.test(line)) continue;

    // Bonus confidence if starts with character name
    const startsWithName = characterName && line.toLowerCase().startsWith(characterName.toLowerCase());
    if (!startsWithName && line.length < 100) continue;

    const cleanedLines = lines.filter((_, j) => j !== i);
    return {
      description: line,
      cleanedText: cleanedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
    };
  }
  return null;
}
