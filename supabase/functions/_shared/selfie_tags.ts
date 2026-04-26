// supabase/functions/_shared/selfie_tags.ts
// Photo tag types + parse/strip helpers.
//
// Two photo-intent channels live in this codebase, intentionally split:
//
// 1. Chat-stream replies (chat_core / photo_pipeline): Claude emits
//    `[PHOTO:type]` on the first line; the server treats that as a hard
//    signal and runs the full pipeline (slot claim, scene resolve, etc).
//    No regex sniffing of Claude's prose.
//
// 2. Proactive messages (scheduled-messages): Claude emits
//    `{{photo: type | description}}` (or `{{selfie: description}}`) at
//    the end of the message. The proactive prompt asks for it directly,
//    so this is also Claude declaring intent — not us guessing.
//    `extractAnyPhotoTag` parses that brace form, `stripSelfieTag` cleans
//    any straggler tags out of the bubble before saving.

export interface PhotoTag {
  tag: string;
  type: "pov" | "pet" | "atmosphere" | "workspace" | "selfie";
  description: string;
}

const PHOTO_TYPES = ["pov", "pet", "atmosphere", "workspace", "selfie"] as const;
type PhotoType = (typeof PHOTO_TYPES)[number];

/**
 * Parse the first photo tag from a proactive-message reply. Recognised forms:
 *   {{photo: pov | description}}
 *   {{photo: atmosphere | description}}
 *   {{selfie: description}}
 * Returns null if no tag is present or the type is unknown.
 *
 * Pure parser — does not strip the tag from the input. Caller runs
 * stripSelfieTag separately so we don't double-traverse on the happy path.
 */
export function extractAnyPhotoTag(text: string): PhotoTag | null {
  // {{photo: <type> | <description>}}  — type is required, description optional
  const photoMatch = text.match(
    /\{\{\s*photo\s*:\s*(\w+)\s*(?:\|\s*([\s\S]+?))?\s*\}\}/i,
  );
  if (photoMatch) {
    const rawType = photoMatch[1].toLowerCase();
    if ((PHOTO_TYPES as readonly string[]).includes(rawType)) {
      return {
        tag: photoMatch[0],
        type: rawType as PhotoType,
        description: (photoMatch[2] ?? "").trim(),
      };
    }
    // Unknown subtype — don't try to recover; let the caller log a no-tag.
  }

  // {{selfie: <description>}}
  const selfieMatch = text.match(/\{\{\s*selfie\s*:\s*([\s\S]+?)\s*\}\}/i);
  if (selfieMatch) {
    return {
      tag: selfieMatch[0],
      type: "selfie",
      description: selfieMatch[1].trim(),
    };
  }

  return null;
}

/**
 * Strips ALL legacy brace/marker photo tags from text.
 * Pure cleanup — never used to detect intent. Run on Claude's reply before
 * showing it to the user so any stray `{{selfie: ...}}` or `<<PHOTO: ...>>`
 * fragments don't surface in the chat bubble.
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
