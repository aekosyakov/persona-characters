// _shared/translate_starters.ts
//
// Helper that takes a primary-language `greeting_sequence` + `conversation_starters`
// pair and produces the missing-language counterpart so we can store both as
// `ugc_params.greeting_sequence_by_lang` / `ugc_params.conversation_starters_by_lang`.
//
// We translate via a one-shot Haiku call (cheapest fast model). Keeping the
// pipeline as a single batched JSON request matters because:
//   * fewer network roundtrips than per-string (greeting has 1-3 strings,
//     starters has exactly 3 — six calls would be wasteful),
//   * Haiku stays consistent in tone across the array when it sees them
//     together (translating a starter in isolation drifts toward a
//     literal/dictionary register; in batch it picks up the casual cadence
//     from the others).
//
// "Translate" is a slight misnomer — the prompt asks for a natural localisation,
// not a literal one. The Russian "yo, what's up?" should become "йоу, как
// сам?", not "эй, что вверх?". The fallback when Haiku fails is to copy the
// primary array unchanged into the missing-language slot — losing localisation
// but never losing data.

import { callLLM } from "./llm_provider.ts";

export type LangPair = "en" | "ru";

export interface TranslatedStarters {
  greetingSequence: string[];
  conversationStarters: string[];
}

const TRANSLATE_MODEL = "claude-haiku-4-5-20251001";

/**
 * Localise a starter pair (greeting_sequence + conversation_starters) from
 * `sourceLang` into `targetLang`. Returns the localised arrays or — on
 * Haiku failure — copies of the source arrays so the caller never has to
 * deal with `null`.
 */
export async function translateStarters(input: {
  sourceLang: LangPair;
  targetLang: LangPair;
  characterName: string;
  greetingSequence: string[];
  conversationStarters: string[];
}): Promise<TranslatedStarters> {
  if (input.sourceLang === input.targetLang) {
    return {
      greetingSequence: [...input.greetingSequence],
      conversationStarters: [...input.conversationStarters],
    };
  }

  const targetLangName = input.targetLang === "ru" ? "Russian" : "English";
  const sourceLangName = input.sourceLang === "ru" ? "Russian" : "English";

  const systemPrompt =
    `You localise short SMS-style chat openers from ${sourceLangName} to ${targetLangName}. ` +
    `Preserve casual tone, emoji, and the same number of items in each array. ` +
    `Do NOT translate the character's name (keep "${input.characterName}" as-is). ` +
    `Output ONLY the JSON object — no prose, no markdown.`;

  const userPrompt =
    `Localise these into ${targetLangName}. Keep them short, casual, and natural — ` +
    `like real text-message openers, not formal translations. Each conversation ` +
    `starter is written from the USER'S point of view (first-person), not the ` +
    `character's — preserve that voicing.\n\n` +
    `Input (${sourceLangName}):\n` +
    `${JSON.stringify(
      {
        greeting_sequence: input.greetingSequence,
        conversation_starters: input.conversationStarters,
      },
      null,
      2,
    )}\n\n` +
    `Reply with the same JSON shape in ${targetLangName}:\n` +
    `{\n` +
    `  "greeting_sequence": [/* same number of items as input */],\n` +
    `  "conversation_starters": [/* same number of items as input */]\n` +
    `}`;

  try {
    const result = await callLLM({
      model: TRANSLATE_MODEL,
      maxTokens: 600,
      systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    });

    const parsed = parseJsonRelaxed(result.fullText);
    if (!parsed) throw new Error("translate: non-JSON reply");

    const greetingOut = pickStringArray(parsed.greeting_sequence);
    const startersOut = pickStringArray(parsed.conversation_starters);

    if (
      greetingOut.length !== input.greetingSequence.length ||
      startersOut.length !== input.conversationStarters.length
    ) {
      throw new Error(
        `translate: shape mismatch (got greet=${greetingOut.length}/${input.greetingSequence.length} ` +
          `starters=${startersOut.length}/${input.conversationStarters.length})`,
      );
    }

    return {
      greetingSequence: greetingOut,
      conversationStarters: startersOut,
    };
  } catch (err) {
    console.warn("[translate_starters] fallback to source copy:", err);
    return {
      greetingSequence: [...input.greetingSequence],
      conversationStarters: [...input.conversationStarters],
    };
  }
}

// ---------------------------------------------------------------------------
// helpers (kept internal)
// ---------------------------------------------------------------------------

function parseJsonRelaxed(s: string): Record<string, unknown> | null {
  if (!s) return null;
  // Strip ``` fences if Haiku ignored "no markdown".
  const cleaned = s
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    // Last-resort: locate the first `{` and the matching final `}`.
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

function pickStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is string => typeof s === "string" && s.length > 0);
}
