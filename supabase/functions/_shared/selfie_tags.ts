// supabase/functions/_shared/selfie_tags.ts
// Detects and strips {{selfie: description}} tags from AI responses.
// Mirrors the {{track:...}} pattern from music_links.ts.

const SELFIE_TAG_PATTERN = /\{\{selfie:\s*(.+?)\s*\}\}/;

interface SelfieTag {
  /** The full matched tag including braces, e.g. "{{selfie: sitting at desk}}" */
  tag: string;
  /** The scene description inside the tag */
  description: string;
}

/**
 * Extracts the first {{selfie: ...}} tag from the text.
 * Returns null if no tag is found. Only the first tag is extracted
 * (max 1 selfie per response).
 */
export function extractSelfieTag(text: string): SelfieTag | null {
  const match = text.match(SELFIE_TAG_PATTERN);
  if (!match) return null;

  return {
    tag: match[0],
    description: match[1].trim(),
  };
}

/**
 * Strips the {{selfie: ...}} tag from the text, returning the cleaned text.
 * Cleans up any resulting double newlines or trailing whitespace.
 */
export function stripSelfieTag(text: string): string {
  return text
    .replace(SELFIE_TAG_PATTERN, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
