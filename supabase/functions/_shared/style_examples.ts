// supabase/functions/_shared/style_examples.ts
//
// Pure helpers for picking communication-style example phrases. Pulled
// out of chat_core.ts:prepareChat (the style/personality loading block,
// lines 455-580) so the language/gender detection + shuffle/sample
// algorithm is testable without a Supabase mock.
//
// Bug-pin rationale per helper:
//
//   detectMessageLanguage:
//     If we mis-detect language we send Russian examples to an English
//     speaker (or vice versa), and Claude either ignores them or
//     produces broken bilingual replies.
//
//   pickExamplesPool:
//     Tier of fallbacks `ru_f → ru → en → []` matches what the prompt
//     builder expects. If we drop the `ru` fallback (e.g. typo `r`),
//     a character without ru_f-specific examples gets English ones
//     fed into a Russian conversation.
//
//   sampleExamples:
//     The previous shuffle was `[...pool].sort(() => Math.random()-0.5)`,
//     which is BIASED — `Array.sort` with a non-deterministic comparator
//     doesn't produce a uniform permutation. Fisher-Yates fixes the
//     bias and the injected RNG makes tests deterministic.

/** Russian if the input has any Cyrillic letter, English otherwise.
 *  This matches the simple pre-extraction rule (`/[а-яА-ЯёЁ]/.test(s)`).
 *  We don't try to detect Spanish/French/etc — those fall through to
 *  English which is the safe default for the example library. */
export function detectMessageLanguage(text: string | null | undefined): "ru" | "en" {
  if (!text) return "en";
  return /[а-яА-ЯёЁ]/.test(text) ? "ru" : "en";
}

export type GenderSuffix = "f" | "m";

/** Map "female"/"male"/"woman"/"man" character-gender strings to the
 *  suffix the examples object uses. Default is "f" (matches the historical
 *  default; most curated characters are female). */
export function genderSuffixFor(gender: string | null | undefined): GenderSuffix {
  if (!gender) return "f";
  const g = gender.toLowerCase();
  return g === "male" || g === "man" ? "m" : "f";
}

/** Pick the right example pool from a `{ru_f: [...], ru_m: [...],
 *  ru: [...], en: [...] }` shape. Tries `<lang>_<gender>` first, falls
 *  back to `<lang>`, then to `en`, then empty. */
export function pickExamplesPool(
  examples: Record<string, string[]> | null | undefined,
  lang: "ru" | "en",
  gender: GenderSuffix,
): string[] {
  if (!examples) return [];
  const langGender = `${lang}_${gender}`;
  if (examples[langGender]?.length) return examples[langGender];
  if (examples[lang]?.length) return examples[lang];
  if (examples["en"]?.length) return examples["en"];
  return [];
}

/** Pseudo-RNG signature accepted by [sampleExamples]. Production wraps
 *  Math.random; tests inject a deterministic stream so the sample is
 *  reproducible. */
export type Rng = () => number;
const defaultRng: Rng = () => Math.random();

/** Take a uniform random sample of size `count` from `pool` using
 *  Fisher-Yates. Returns at most `pool.length` items even when count
 *  exceeds it. Doesn't mutate the input array.
 *
 *  Replaces the biased `[...pool].sort(() => Math.random() - 0.5)` —
 *  see comment at top of file. */
export function sampleExamples(
  pool: string[],
  count: number,
  rng: Rng = defaultRng,
): string[] {
  if (count <= 0 || pool.length === 0) return [];
  const target = Math.min(count, pool.length);
  // Fisher-Yates partial shuffle: only swap the first `target` slots.
  const work = pool.slice();
  for (let i = 0; i < target; i++) {
    const j = i + Math.floor(rng() * (work.length - i));
    const tmp = work[i];
    work[i] = work[j];
    work[j] = tmp;
  }
  return work.slice(0, target);
}
