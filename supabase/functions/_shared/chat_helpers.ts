// supabase/functions/_shared/chat_helpers.ts
//
// Pure helpers extracted from chat_core.ts:postProcess so they can be unit
// tested in isolation. NO I/O — every function here is `(input) → output`.
// Production paths in chat_core.ts call these directly so the tests are
// regression tests, not parallel "mock" code.
//
// Each function pins a specific bug shape we shipped at least once:
//   parseSuggestionLine → numbered prefixes / [photo] action types leaked
//                         into chip text; suggestions weren't tagged with
//                         their action type so the client showed every chip
//                         icon-less even when phrased like "send a selfie"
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
const SUGGESTION_MAX_COUNT = 8;

/** All suggestion types Claude is allowed to tag. Keep in sync with the
 *  `## Reply Suggestions` section in system_prompt_builder.ts and with the
 *  client's chip-icon mapping. */
export const SUGGESTION_TYPES = [
  "text",
  "photo",
  "music",
  "youtube",
  "twitch",
  "events",
  "tv",
] as const;
export type SuggestionType = typeof SUGGESTION_TYPES[number];

export interface TypedSuggestion {
  text: string;
  type: SuggestionType;
}

// `picture` is the suggestion-chip wire tag for any photo request (selfie,
// view, object, pet — whatever). It maps to the internal SuggestionType
// "photo" — the rename is wire-only so the client (which switches on
// actionType === 'photo') doesn't need a coupled release. Why renamed:
// `[photo]` collided with the chat reply's `[PHOTO:type]` flag. Claude
// conflated them and started prefixing replies with bare `[photo]`, which
// photo_intent.ts case-insensitively caught as a bare-form photo intent
// and fired selfie gen on every chat turn. `picture` was chosen over
// `selfie` because the chip covers all photo kinds, not just self-portraits.
const TAG_PATTERN = /^\[(text|picture|photo|music|youtube|twitch|events|tv)\]\s*/i;
const NUMBER_PATTERN = /^\d+[\.\)]\s*/;

/** Parse one line from the <<SUGGESTIONS>> block. Strips Claude's optional
 *  numbering ("1. ", "2) ") and lifts the `[type]` tag into the returned
 *  object. Untagged lines fall back to `type: "text"` — never reclassify
 *  using regex on the body text; if Claude didn't tag, treat as plain text.
 *  Idempotent on the text portion. */
export function parseSuggestionLine(line: string): TypedSuggestion {
  const noNumber = line.replace(NUMBER_PATTERN, "");
  const tagMatch = noNumber.match(TAG_PATTERN);
  if (tagMatch) {
    const raw = tagMatch[1].toLowerCase();
    // Accept both [picture] (new wire tag) and [photo] (legacy from before
    // the rename) → emit "photo" so the client's chip-icon mapping stays
    // unchanged across the rollout.
    const type = (raw === "picture" ? "photo" : raw) as SuggestionType;
    const text = noNumber.replace(TAG_PATTERN, "").trim();
    return { text, type };
  }
  return { text: noNumber.trim(), type: "text" };
}

/** Length-filter the parsed suggestions and cap to the chip count. Drops
 *  truncation artifacts (too short) and Claude rambling (too long). */
export function filterSuggestions(raw: TypedSuggestion[]): TypedSuggestion[] {
  return raw
    .filter((s) => s.text.length >= SUGGESTION_MIN_LEN && s.text.length <= SUGGESTION_MAX_LEN)
    .slice(0, SUGGESTION_MAX_COUNT);
}

/** Normalize a chip text for cross-turn dedup. Lowercase, trim, drop
 *  trailing punctuation/emoji/whitespace so "ты мне нравишься?" and
 *  "ты мне нравишься 😏" collide with "ты мне нравишься". */
export function normalizeChipForDedup(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[\p{P}\p{S}\s]+$/gu, "")
    .replace(/^[\p{P}\p{S}\s]+/gu, "");
}

/** Fetch the union of `metadata.suggestions[].text` from the last
 *  `lookback` assistant TEXT messages on this conversation, normalized
 *  for dedup. Used to make the LLM's chips fresh across turns even when
 *  the prompt directive didn't fully comply.
 *
 *  Implementation note: photo placeholder rows (metadata.type ===
 *  "ai_generated") are saved with role="assistant" but never carry
 *  suggestions, so a naive `.limit(3)` against assistant rows can be
 *  filled entirely by photo placeholders during a photo-heavy session
 *  and dedup quietly disables itself. We over-fetch (`lookback * 4`),
 *  drop placeholder rows in memory, then take the first `lookback` real
 *  text messages with a suggestions array. The over-fetch ratio is
 *  bounded so the query stays cheap. Same fix applies to ritual cards
 *  (metadata.kind === "card") which also have no suggestions.
 */
export async function fetchRecentChipTexts(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  conversationId: string,
  lookback = 3,
): Promise<Set<string>> {
  const out = new Set<string>();
  try {
    const { data } = await supabase
      .from("messages")
      .select("metadata")
      .eq("conversation_id", conversationId)
      .eq("role", "assistant")
      .order("created_at", { ascending: false })
      .limit(lookback * 4);
    let kept = 0;
    for (const row of (data ?? []) as Array<{ metadata: Record<string, unknown> | null }>) {
      const meta = row.metadata ?? {};
      const sugs = meta["suggestions"];
      if (!Array.isArray(sugs)) continue;
      for (const s of sugs) {
        const t = (s as { text?: string }).text;
        if (typeof t === "string" && t.length > 0) {
          out.add(normalizeChipForDedup(t));
        }
      }
      kept++;
      if (kept >= lookback) break;
    }
  } catch { /* best-effort dedup; never block the reply */ }
  return out;
}

/** Drop suggestions whose normalized text matches anything in `recent`. */
export function dedupAgainstRecent(
  suggestions: TypedSuggestion[],
  recent: Set<string>,
): TypedSuggestion[] {
  if (recent.size === 0) return suggestions;
  return suggestions.filter((s) => !recent.has(normalizeChipForDedup(s.text)));
}

/** Pull the `<<SUGGESTIONS>>` block out of Claude's reply.
 *
 * Returns:
 *   `cleanedMessage` — text with the marker + everything after it removed,
 *                      so the chat bubble doesn't show "<<SUGGESTIONS>>".
 *   `suggestions`    — typed suggestions (≤6, ≥4 chars, type extracted from
 *                      Claude's `[tag] body` format).
 *   `hadBlock`       — whether Claude wrote the marker at all.
 */
export function extractSuggestionsBlock(text: string): {
  cleanedMessage: string;
  suggestions: TypedSuggestion[];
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
 *  Poetic styles  — collapse runs of ≥2 newlines into 1 (keep verse breaks
 *                   for the haiku/poet feel).
 *  Everything else — keep `\n\n` (deliberate bubble splits, like real
 *                    texting where you fire 2-3 short messages back to
 *                    back) but collapse any single `\n` inside a bubble
 *                    into a space (mid-sentence soft-break, not a bubble
 *                    boundary). Earlier policy collapsed everything to one
 *                    bubble; users found that produced wall-of-text replies
 *                    on long answers since Claude couldn't break them up.
 */
export function collapseNewlinesForBubbles(
  text: string,
  styleName: string | null | undefined,
): string {
  if (isPoeticStyle(styleName)) {
    return text.replace(/\n{2,}/g, "\n");
  }
  // Tokenize bubble boundaries with a sentinel so we can collapse single
  // \n's into spaces without eating the \n\n we want to preserve as
  // bubble splits. "BUBBLE" can't realistically appear in chat content.
  const BUBBLE = "BUBBLE";
  return text
    .replace(/\n{2,}/g, BUBBLE)
    .replace(/\n+/g, " ")
    .split(BUBBLE)
    .map((chunk) => chunk.replace(/[ \t]{2,}/g, " ").trim())
    .filter((chunk) => chunk.length > 0)
    .join("\n\n");
}
