// supabase/functions/_shared/selfie_tags.ts
// Photo tag types + the strip helper.
//
// The legacy parsers (extractAnyPhotoTag for `{{selfie:}}` / `{{photo:}}` /
// `<<PHOTO:>>` and detectLeakedDescription for keyword-sniffing Claude's prose)
// have been deleted. Photo intent now travels through ONE channel only:
// `[PHOTO:type]` on the first line of Claude's reply, parsed in
// photo_pipeline.ts. Claude tells us the type directly — no server-side
// regex guessing on user text or AI prose.
//
// stripSelfieTag is kept because old prompts/cached responses can still emit
// `{{selfie:}}` style tags and we don't want them to leak into the chat
// bubble. It's pure cleanup, not detection.

export interface PhotoTag {
  tag: string;
  type: "pov" | "pet" | "atmosphere" | "workspace" | "selfie";
  description: string;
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
