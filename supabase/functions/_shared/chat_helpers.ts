// supabase/functions/_shared/chat_helpers.ts
//
// Pure helpers extracted from chat_core.ts:postProcess so they can be unit
// tested in isolation. NO I/O — every function here is `(input) → output`.
// Production paths in chat_core.ts call these directly so the tests are
// regression tests, not parallel "mock" code.
//
// Each function pins a specific bug shape we shipped at least once:
//   parseSuggestionLine → numbered prefixes / [photo] action types leaked
//                         into chip text
//   filterSuggestions   → Claude pass-1 hit max_tokens, last suggestion was
//                         a 2-3 char fragment ("я т") that surfaced as a
//                         standalone chip
//   extractSuggestionsBlock → the <<SUGGESTIONS>> marker leaked into the
//                             chat bubble when split was naive
//   extractCityTag      → [CITY:Utrecht] leaked into the chat bubble when
//                         geocode failed (the strip happened in the success
//                         path of the IIFE)
//   isPoeticStyle       → haiku/poet/samurai bubbles got their verse line
//                         breaks collapsed away (single bubble, no breath)
//   collapseNewlinesForBubbles → non-poetic styles produced multi-bubble
//                                replies because every "\n\n" became a
//                                bubble-split on the client

/** Stricter character-count bounds for legit suggestions. <4 = truncation
 *  artifact. >80 = Claude rambling, won't fit a chip. */
const SUGGESTION_MIN_LEN = 4;
const SUGGESTION_MAX_LEN = 80;
const SUGGESTION_MAX_COUNT = 6;

/** Strip the leading numbering Claude sometimes adds ("1. ", "2) ") and the
 *  inline action-type prefix ("[photo] ", "[music] ", "[text] ") so the chip
 *  text is just the suggestion. Idempotent. */
export function parseSuggestionLine(line: string): string {
  return line
    .replace(/^\d+[\.\)]\s*/, "")
    .replace(/^\[(text|photo|music)\]\s*/i, "")
    .trim();
}

/** Apply the length filter that drops max_tokens-truncation artifacts.
 *  Returns at most SUGGESTION_MAX_COUNT entries. */
export function filterSuggestions(raw: string[]): string[] {
  return raw
    .filter((s) => s.length >= SUGGESTION_MIN_LEN && s.length <= SUGGESTION_MAX_LEN)
    .slice(0, SUGGESTION_MAX_COUNT);
}

/** Pull the `<<SUGGESTIONS>>` block out of Claude's reply.
 *
 * Returns:
 *   `cleanedMessage` — text with the marker + everything after it removed,
 *                      so the chat bubble doesn't show "<<SUGGESTIONS>>".
 *   `suggestions`    — parsed + filtered suggestion strings (≤6, ≥4 chars,
 *                      stripped of numeric prefixes and `[type]` markers).
 *   `hadBlock`       — whether Claude wrote the marker at all (used to
 *                      decide whether to fall back to action suggestions).
 */
export function extractSuggestionsBlock(text: string): {
  cleanedMessage: string;
  suggestions: string[];
  hadBlock: boolean;
} {
  const idx = text.indexOf("<<SUGGESTIONS>>");
  if (idx === -1) {
    return { cleanedMessage: text, suggestions: [], hadBlock: false };
  }
  const block = text.slice(idx + "<<SUGGESTIONS>>".length).trim();
  const suggestions = filterSuggestions(
    block.split("\n").map(parseSuggestionLine),
  );
  return {
    cleanedMessage: text.slice(0, idx).trim(),
    suggestions,
    hadBlock: true,
  };
}

/** Pull the `[CITY:Name]` tag out of Claude's reply. The strip MUST happen
 *  before saving the message bubble — when geocode fails the city tag used
 *  to leak through to the user. */
export function extractCityTag(text: string): {
  cleanedMessage: string;
  city: string | null;
} {
  const m = text.match(/\[CITY:([^\]]+)\]/);
  if (!m) return { cleanedMessage: text, city: null };
  return {
    cleanedMessage: text.replace(/\s*\[CITY:[^\]]+\]/, "").trim(),
    city: m[1].trim(),
  };
}

/** True when the active style preserves verse line breaks (haiku/poet/samurai
 *  output is multi-line by design — collapsing kills the rhythm). */
export function isPoeticStyle(styleName: string | null | undefined): boolean {
  if (!styleName) return false;
  return /haiku|poet|samurai/i.test(styleName);
}

/** Apply the bubble-splitting whitespace policy:
 *
 *  Poetic styles  — collapse runs of ≥2 newlines into 1 (keep verse breaks).
 *  Everything else — replace every newline with a space, collapse double
 *                    spaces, trim. The client splits on `\n` into separate
 *                    bubbles; for non-poetic styles we want one bubble so
 *                    a casual reply doesn't fragment into 3 stuttery chunks.
 */
export function collapseNewlinesForBubbles(
  text: string,
  styleName: string | null | undefined,
): string {
  if (isPoeticStyle(styleName)) {
    return text.replace(/\n{2,}/g, "\n");
  }
  return text.replace(/\n+/g, " ").replace(/\s{2,}/g, " ").trim();
}
