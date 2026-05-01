// supabase/functions/_shared/photo_intent.ts
//
// DEPRECATED — text-parse helpers superseded by chat_reply_schema.ts.
// Photo intent now travels as a structured field (`photo: { type, caption }`)
// via callLLMStructured (Anthropic strict tool_use / OpenAI json_schema /
// DeepSeek json_object + post-validate). The model never emits inline
// `[PHOTO:type]` markers in JSON-output mode, so these regex extractors
// are no longer reached on the production path.
//
// Kept as a defensive fallback inside processPhotoTags for one rollout
// cycle: if structured-output produces a malformed reply and the
// `claudePhotoIntent` field is null, we re-enter the legacy text-parse
// branch instead of dropping the photo silently. Once structured output
// is verified stable in production, delete extractPhotoIntent /
// extractCaptionAfterFlag / stripPhotoFlag wholesale (Phase 1.5).
//
// `stripHistoryWrapLeaks` is NOT deprecated — it cleans `[You sent a
// photo with caption: "..."]` injections from prior-turn history wraps
// that the model still pattern-matches on. Runs unconditionally.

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

/** Pull out the descriptive caption Claude wrote immediately after the
 *  photo flag — used as the Gemini image prompt so the rendered picture
 *  matches what Claude described to the user. Without this, the image
 *  was generated from a generic subcategory template (e.g. "casual
 *  setting, natural light") while Claude's caption talked about
 *  "headphones, phone, night city through the window" — image and bubble
 *  drifted apart (suki+alexdepijp 27 Apr 04:15).
 *
 *  Returns the trimmed caption (everything between the flag and the next
 *  blank line / SUGGESTIONS marker / end of text), or null when the flag
 *  was alone on its line. Caller decides whether to fall back to the
 *  template prompt. */
export function extractCaptionAfterFlag(text: string): string | null {
  if (!text) return null;
  // Match the flag and capture everything from there up to either:
  //   - a blank line (\n\n) — paragraph break, suggests new thought
  //   - the <<SUGGESTIONS>> marker
  //   - end of text
  const m = text.match(/\[PHOTO(?::\w+)?\]\s*([\s\S]*?)(?:\n{2,}|<<SUGGESTIONS>>|$)/i);
  if (!m) return null;
  const caption = m[1].trim();
  if (caption.length === 0) return null;
  return caption;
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
 *
 *  History-wrap leaks (`[You sent a photo with caption: "..."]` etc.) are
 *  handled by the separate stripHistoryWrapLeaks function — that one runs
 *  unconditionally on every reply, while stripPhotoFlag is gated on
 *  photo-flag detection so extractPhotoIntent can see the flag first.
 */
export function stripPhotoFlag(text: string): string {
  return text
    .replace(/\s*\[(?:PHOTO(?::\w+)?|picture)\]\s*/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Strip the chat_history.ts wrap formats from a reply — runs on every
 *  assistant reply, not just photo turns. Claude pattern-matches on the
 *  wrap when it appears in prior turns and copies the bracket prefix into
 *  its NEW reply, leaking it into the chat bubble.
 *
 *  Matches any `[...]` block that contains BOTH a colon AND a quoted
 *  string — the universal SHAPE of the wrap, language-agnostic:
 *    [You sent a photo with caption: "..."]                 (English)
 *    [Отправила фото с подписью: "..."]                     (Russian — restyle leak)
 *    [Te has enviado una foto con leyenda: "..."]           (any future translation)
 *
 *  Markdown links `[Title - Artist](url)` survive because there's no
 *  colon-quote pair inside the brackets. Plain bracketed asides like
 *  `[whispers]` or `[note to self]` survive for the same reason.
 *
 *  Originally surfaced in suki+alexdepijp 27 Apr ("держи 🍵 [You sent a
 *  photo with caption: \"...\"]" in the bubble); the language-specific
 *  v1 of this function missed the Russian translation when restyle
 *  Lena+macstudiotester echoed "[Отправила фото с подписью: \"...\"]"
 *  on 27 Apr 18:30. v2 matches by shape so any language wraps. */
export function stripHistoryWrapLeaks(text: string): string {
  // Bracket content must include `:` followed (any distance) by a quoted
  // string in any common quote pair. The `[\s\S]*?` is non-greedy so
  // multiple wraps in one message strip independently. No `[`/`]` allowed
  // inside the bracket content so we don't accidentally swallow nested
  // brackets or eat markdown link text + url together.
  const QUOTE_OPEN = /["«„''""]/u;
  const QUOTE_CLOSE = /["»''""]/u;
  const wrapRe = new RegExp(
    "\\s*\\[[^\\[\\]]*?:\\s*" +
      QUOTE_OPEN.source +
      "[\\s\\S]*?" +
      QUOTE_CLOSE.source +
      "[^\\[\\]]*?\\]\\s*",
    "gu",
  );
  return text
    .replace(wrapRe, " ")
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
