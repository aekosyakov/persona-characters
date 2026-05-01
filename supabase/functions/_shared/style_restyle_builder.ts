// supabase/functions/_shared/style_restyle_builder.ts
//
// Pure builder for the `styleRestyleData` object that drives the pass-2
// restyle pipeline. Extracted from chat_core.ts:prepareChat after a real
// production regression: a Phase-4 refactor accidentally dropped a
// `charGender` variable from scope, the resulting `ReferenceError` was
// swallowed by the surrounding catch, `styleRestyleData` silently
// returned null, and the entire restyle pipeline got skipped — Lena
// (Sarcastic + Poetic) started writing 800-char prose instead of short
// rhymed restyle output.
//
// The bug shipped because the construction was inlined as an object
// literal that referenced ~10 variables; if any one wasn't defined, the
// `try` block would throw on the OBJECT LITERAL evaluation itself,
// before STYLE_APPLIED could log. Pulling it into a pure function with
// an explicit `args` parameter means: (a) TypeScript checks every input
// at the call site, and (b) the test below construct it with a minimal
// fixture and asserts it doesn't throw + every required field is set.

export interface StyleRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  examples: Record<string, string[]> | null;
  prompt_text: string | null;
  axis: string;
}

export interface StyleRestyleData {
  styleName: string;
  styleDescription: string;
  examplePool: string[];
  characterVoice: string;
  baseVoiceExamples: string[];
  characterInterests: string;
  characterGender: string;
  userGender: string | null;
  characterName: string;
  personalityType: string | undefined;
  toneName: string | undefined;
  toneDescription: string | undefined;
  /** Tone slug (lowercase, e.g. "flirty" / "sarcastic" / "chill") — used
   *  by restyle_pipeline to inject buildToneLengthOverride into the
   *  pass2 restyle system prompt. Without this, pass2 (Opus) ignores
   *  the per-tone length envelope from pass1 and expands a 124-char
   *  Sarcastic draft into a 1500-char Nerd-flavored monologue. */
  toneSlug: string | undefined;
  lensName: string | undefined;
  lensDescription: string | undefined;
}

export interface BuildStyleRestyleDataArgs {
  /** Tone style (e.g. Sarcastic). null if user didn't set a tone. */
  toneStyle: StyleRow | null;
  /** Roleplay/lens style (e.g. Poetic). null if user didn't set one. */
  roleplayStyle: StyleRow | null;
  /** Restyle-pass example sample (already shuffled + sliced). */
  restyleExamples: string[];
  /** Communication-block snippet from the character's voice fragments. */
  characterVoice: string;
  /** Personality-type baseline examples for restyle blending. */
  baseVoiceExamples: string[];
  /** Joined string of character interests (for metaphor coloring). */
  characterInterests: string;
  /** Character's lowercase gender string ("female" / "male"). */
  characterGender: string;
  /** User's grammatical gender if known (for "ты — мужского рода" style). */
  userGender: string | null;
  /** Character display name (falls back to id at the call site). */
  characterName: string;
  /** Character's personality_type (e.g. "warm", "intellectual"). */
  personalityType: string | undefined;
  /** Tone slug for the per-tone LENGTH OVERRIDE injected into the pass2
   *  restyle system prompt. Distinct from `toneStyle` (which is null on
   *  the lens-active path to avoid double-applying the tone register).
   *  We forward only the slug so restyle_pipeline can call
   *  buildToneLengthOverride(slug) — the tone's voice/register stays
   *  pass1-only as intended; only the length rules cross over. */
  toneSlugForLength?: string | null;
}

/** Build the styleRestyleData payload, or null if neither tone nor lens
 *  is active.
 *
 *  Pure function — no I/O, no closure over module state. Throws ONLY if
 *  one of the required arguments is missing (which would be a TypeScript
 *  bug at the call site). The previous inline code threw a generic
 *  ReferenceError on missing variables and the catch above swallowed it
 *  silently; this version's failure mode is "TypeScript wouldn't compile". */
export function buildStyleRestyleData(
  args: BuildStyleRestyleDataArgs,
): StyleRestyleData | null {
  // If only roleplay is set (no tone), still run restyle with roleplay
  // examples — preserves the legacy behaviour where one-axis users get
  // restyle too.
  const restyleSource = args.toneStyle ?? args.roleplayStyle;
  if (!restyleSource) return null;

  return {
    styleName: restyleSource.name,
    styleDescription: restyleSource.description,
    examplePool: args.restyleExamples,
    characterVoice: args.characterVoice,
    baseVoiceExamples: args.baseVoiceExamples,
    characterInterests: args.characterInterests,
    characterGender: args.characterGender,
    userGender: args.userGender,
    characterName: args.characterName,
    personalityType: args.personalityType,
    toneName: args.toneStyle?.name,
    toneDescription: args.toneStyle?.description,
    toneSlug: args.toneSlugForLength ?? args.toneStyle?.slug ?? undefined,
    lensName: args.roleplayStyle?.name,
    lensDescription: args.roleplayStyle?.description,
  };
}
