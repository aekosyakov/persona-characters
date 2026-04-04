// supabase/functions/_shared/selfie_tags.ts
// Detects and strips {{selfie: description}} and {{photo: type | description}} tags.

const SELFIE_TAG_PATTERN = /\{\{selfie:\s*(.+?)\s*\}\}/;
const PHOTO_TAG_PATTERN = /\{\{photo:\s*(pov|pet|atmosphere|workspace|selfie)\s*\|\s*(.+?)\s*\}\}/;

interface SelfieTag {
  /** The full matched tag including braces */
  tag: string;
  /** The scene description inside the tag */
  description: string;
}

export interface PhotoTag {
  /** The full matched tag including braces */
  tag: string;
  /** Photo type: pov, pet, atmosphere, workspace, selfie */
  type: "pov" | "pet" | "atmosphere" | "workspace" | "selfie";
  /** Scene description */
  description: string;
}

/**
 * Extracts the first {{selfie: ...}} tag from the text.
 */
export function extractSelfieTag(text: string): SelfieTag | null {
  const match = text.match(SELFIE_TAG_PATTERN);
  if (!match) return null;
  return { tag: match[0], description: match[1].trim() };
}

/**
 * Extracts the first {{photo: type | description}} tag from the text.
 */
export function extractPhotoTag(text: string): PhotoTag | null {
  const match = text.match(PHOTO_TAG_PATTERN);
  if (!match) return null;
  return {
    tag: match[0],
    type: match[1] as PhotoTag["type"],
    description: match[2].trim(),
  };
}

/**
 * Extracts ANY photo tag — tries {{photo:}} first, falls back to {{selfie:}}.
 */
export function extractAnyPhotoTag(text: string): PhotoTag | null {
  const photo = extractPhotoTag(text);
  if (photo) return photo;

  const selfie = extractSelfieTag(text);
  if (selfie) return { tag: selfie.tag, type: "selfie", description: selfie.description };

  return null;
}

/**
 * Strips any photo/selfie tags from the text.
 */
export function stripSelfieTag(text: string): string {
  return text
    .replace(PHOTO_TAG_PATTERN, "")
    .replace(SELFIE_TAG_PATTERN, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
