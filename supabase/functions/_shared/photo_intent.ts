// supabase/functions/_shared/photo_intent.ts
//
// Pure function that extracts the photo intent from Claude's reply.
// Lives in its own module so it can be unit-tested in isolation (see
// photo_intent.test.ts). The previous inline implementation lived inside
// `processPhotoTags`, which couldn't be tested without a full Supabase
// client + edge runtime mock — so it never was, and that's how the
// regex-on-user-content / `selfie_default` / Frank Ocean bugs all shipped
// silently for weeks.
//
// Channel: Claude writes `[PHOTO:type]` (or bare legacy `[PHOTO]`) on the
// first line of its reply. Server reads that one tag and routes. No
// keyword regex on user text. No prose-sniffing of Claude output.

/** Photo gen subsystem types — matches the values generate-photo accepts. */
export type GenType = "selfie" | "atmosphere" | "pov" | "pet" | "workspace";

/** PHOTO_MENU top-level category id. */
export type CategoryId = "selfie" | "place";

export interface PhotoIntent {
  /** Raw type Claude wrote, lowercased. "" for bare [PHOTO]. */
  rawType: string;
  /** PHOTO_MENU category to draw a subcategory from. */
  categoryId: CategoryId;
  /** Type passed to the image generator. */
  genType: GenType;
  /** The original tag literal so callers can preserve it through restyle. */
  tag: string;
}

/**
 * Extract the photo intent tag from text. Returns null if no tag present.
 * Recognised forms:
 *   [PHOTO:selfie]   → person in frame
 *   [PHOTO:place]    → POV/atmosphere of a location
 *   [PHOTO:object]   → POV close-up of a specific thing
 *   [PHOTO:pov]      → alias for object
 *   [PHOTO]          → legacy bare flag, treated as selfie
 *
 * Unknown types fall through to selfie. The Claude prompt is responsible for
 * keeping the type in the supported set; if it ever drifts we want a sane
 * default rather than a crash.
 */
export function extractPhotoIntent(text: string): PhotoIntent | null {
  if (!text) return null;

  // Typed form first — `[PHOTO:type]` anywhere in the text. Anchor not on ^ so
  // it survives a stray space/newline before the flag.
  const typedMatch = text.match(/\[PHOTO:(\w+)\]/i);
  if (typedMatch) {
    const rawType = typedMatch[1].toLowerCase();
    return { ...mapType(rawType), rawType, tag: typedMatch[0] };
  }

  // Legacy bare form.
  const bareMatch = text.match(/\[PHOTO\]/i);
  if (bareMatch) {
    return { ...mapType("selfie"), rawType: "", tag: bareMatch[0] };
  }

  return null;
}

/** Strip every form of the photo flag from text — used before saving the
 *  caption to the chat bubble so the marker doesn't leak into the UI.
 *
 *  Strips:
 *    [PHOTO]            — bare emit form
 *    [PHOTO:selfie]     — typed emit form (any type)
 *    [photo]            — lowercase variant (case-insensitive flag)
 *    [picture]          — leaked suggestion-chip tag (after the [photo]→
 *                         [picture] rename, Claude sometimes still prefixes
 *                         photo captions with [picture] from training inertia.
 *                         Doesn't trigger gen via extractPhotoIntent (regex
 *                         only matches PHOTO), but the literal text leaks
 *                         into the bubble. Strip here.)
 */
export function stripPhotoFlag(text: string): string {
  return text
    .replace(/\s*\[(?:PHOTO(?::\w+)?|picture)\]\s*/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function mapType(rawType: string): { categoryId: CategoryId; genType: GenType } {
  switch (rawType) {
    case "place":
      return { categoryId: "place", genType: "atmosphere" };
    case "object":
    case "pov":
      return { categoryId: "place", genType: "pov" };
    case "pet":
      return { categoryId: "selfie", genType: "pet" };
    case "workspace":
      return { categoryId: "selfie", genType: "workspace" };
    case "selfie":
    default:
      return { categoryId: "selfie", genType: "selfie" };
  }
}
