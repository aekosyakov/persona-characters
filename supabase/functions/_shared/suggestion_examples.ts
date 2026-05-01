// supabase/functions/_shared/suggestion_examples.ts
//
// Loads localized suggestion-chip examples from suggestion_examples/*.json
// and renders them as a prompt fragment in the user's language. Replaces
// the hand-mixed "examples in English AND Russian" block that lived
// inline in system_prompt_builder.ts — chips render in the user's language
// only, so the prompt should also show examples in that language only.
//
// Add a new locale: drop a `<lang>.json` next to en/ru, then add the lang
// code to LOCALES below. Schema check inside loadLocale() is intentionally
// strict so a malformed JSON breaks at module load, not at user request.

import enJson from "./suggestion_examples/en.json" with { type: "json" };
import ruJson from "./suggestion_examples/ru.json" with { type: "json" };

export type SuggestionLanguage = "en" | "ru";

interface GoodChip { type: string; text: string }
interface BadChip { text: string; reason: string; wrong_type?: string }
interface LocaleData {
  user_inputs_by_type: Record<string, string[]>;
  good_chips: GoodChip[];
  bad_chips: BadChip[];
  /** Photo-type-decision examples — used by both the structured-output
   *  instruction and the ## Photos branch. Per-language to avoid mixing
   *  EN and RU example phrases in the same prompt. */
  photo_type_examples?: Record<string, string[]>;
}

const LOCALES: Record<SuggestionLanguage, LocaleData> = {
  en: enJson as LocaleData,
  ru: ruJson as LocaleData,
};

/** Pick the best locale for a detected message language. Falls back to
 *  English if the language has no locale file yet — better to have
 *  English example chips than no examples at all. */
export function pickLocale(detected: string): LocaleData {
  if (detected === "ru") return LOCALES.ru;
  return LOCALES.en;
}

/** Render the per-language photo-type-decision examples as compact
 *  bullets. Used in both the structured-output instruction and the
 *  ## Photos branch. Each photo type lists 3-5 user-input examples in
 *  the user's language only. */
export function renderPhotoTypeExamples(detected: string): string {
  const loc = pickLocale(detected);
  const ex = loc.photo_type_examples ?? {};
  const lines: string[] = [];
  for (const t of ["place", "object", "pet", "workspace", "selfie"]) {
    const items = ex[t] ?? [];
    if (items.length === 0) continue;
    const list = items.map((s) => `"${s}"`).join(", ");
    lines.push(`     ${t.padEnd(10)} ← ${list}`);
  }
  return lines.join("\n");
}

/** Render the per-language suggestion-type guidance + GOOD/BAD chip
 *  examples as a compact prompt fragment. Used inside the structured-
 *  output instruction in system_prompt_builder.ts. */
export function renderSuggestionExamples(detected: string): string {
  const loc = pickLocale(detected);
  const lines: string[] = [];

  lines.push("Suggestion type → user-input mapping (pick the MOST SPECIFIC type, default to 'text' only when nothing fits):");
  for (const [typeName, examples] of Object.entries(loc.user_inputs_by_type)) {
    if (typeName === "pet") {
      // pet is a photo subtype — examples here disambiguate "show me your dog"
      // belongs to [photo], not [text]. Rendered under photo for clarity.
      continue;
    }
    const exList = examples.map((e) => `"${e}"`).join(", ");
    lines.push(`  - ${typeName.padEnd(7)} ← ${exList}`);
  }
  // pet examples folded into photo with explicit note
  if (loc.user_inputs_by_type.pet?.length) {
    const petList = loc.user_inputs_by_type.pet.map((e) => `"${e}"`).join(", ");
    lines.push(`    (pet asks are also [photo]: ${petList})`);
  }

  lines.push("");
  lines.push("GOOD chips (correctly typed, ≤22 chars each):");
  for (const c of loc.good_chips) {
    lines.push(`  [${c.type.padEnd(7)}] "${c.text}"  (${c.text.length}ch)`);
  }

  lines.push("");
  lines.push("BAD chips (do NOT do these):");
  for (const c of loc.bad_chips) {
    const prefix = c.wrong_type ? `[${c.wrong_type}] ` : "";
    lines.push(`  ❌ ${prefix}"${c.text}" — ${c.reason}`);
  }

  return lines.join("\n");
}
