// Run with: deno test supabase/functions/_shared/style_restyle_builder.test.ts

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import {
  buildStyleRestyleData,
  type StyleRow,
  type BuildStyleRestyleDataArgs,
} from "./style_restyle_builder.ts";

// ─────────────────────────────────────────────────────────────────────────
// Fixtures — minimal-but-realistic style rows
// ─────────────────────────────────────────────────────────────────────────

const sarcasticRow: StyleRow = {
  id: "sarc-id",
  slug: "sarcastic",
  name: "Sarcastic",
  description: "dry humor, light teasing, irony",
  examples: { ru_f: ["вау, гениально"], en: ["wow, brilliant"] },
  prompt_text: null,
  axis: "tone",
};

const poeticRow: StyleRow = {
  id: "poet-id",
  slug: "poet",
  name: "Poetic",
  description: "rhymed verse, image-rich",
  examples: { ru_f: ["метафора"], en: ["metaphor"] },
  prompt_text: null,
  axis: "roleplay",
};

const baseArgs: BuildStyleRestyleDataArgs = {
  toneStyle: null,
  roleplayStyle: null,
  restyleExamples: [],
  characterVoice: "",
  baseVoiceExamples: [],
  characterInterests: "",
  characterGender: "female",
  userGender: null,
  characterName: "Lena",
  personalityType: undefined,
};

// ─────────────────────────────────────────────────────────────────────────
// Null path — neither tone nor lens
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildStyleRestyleData: returns null when neither tone nor lens is set", () => {
  // No restyle source → no restyle. Caller falls through to single-pass.
  assertEquals(buildStyleRestyleData(baseArgs), null);
});

// ─────────────────────────────────────────────────────────────────────────
// Happy path — tone + lens (the Lena case)
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildStyleRestyleData: tone + lens → full payload, no thrown ReferenceError", () => {
  // The exact regression scenario: Lena had Sarcastic tone + Poetic lens.
  // The previous inline code threw `ReferenceError: charGender is not
  // defined` on this exact path because a Phase-4 refactor dropped the
  // variable. The catch swallowed it, styleRestyleData stayed null, the
  // restyle pipeline silently skipped, and the user saw 800-char prose
  // instead of poetic restyle.
  //
  // This test runs the builder with the same inputs and asserts the
  // payload is non-null. If anyone ever reintroduces a missing-variable
  // bug here, this test fails immediately at TypeScript compile time
  // OR at runtime with a concrete diff.
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: sarcasticRow,
    roleplayStyle: poeticRow,
    restyleExamples: ["вау", "пример"],
    characterGender: "female",
    characterInterests: "art, gamedev",
  });
  assertNotEquals(result, null);
  assertEquals(result!.styleName, "Sarcastic"); // tone wins for restyle source
  assertEquals(result!.toneName, "Sarcastic");
  assertEquals(result!.lensName, "Poetic");
  assertEquals(result!.characterGender, "female");
  assertEquals(result!.examplePool, ["вау", "пример"]);
});

// ─────────────────────────────────────────────────────────────────────────
// Tone-only / lens-only — single-axis legacy behaviour
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildStyleRestyleData: tone only → restyle source is the tone", () => {
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: sarcasticRow,
    roleplayStyle: null,
    restyleExamples: ["sarc"],
  });
  assertEquals(result?.styleName, "Sarcastic");
  assertEquals(result?.toneName, "Sarcastic");
  assertEquals(result?.lensName, undefined);
});

Deno.test("buildStyleRestyleData: lens only → falls back to lens as restyle source (legacy behaviour)", () => {
  // Pre-tone-axis users who only had a "roleplay" style set still need
  // restyle. The fallback is `toneStyle ?? roleplayStyle`.
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: null,
    roleplayStyle: poeticRow,
    restyleExamples: ["метафора"],
  });
  assertEquals(result?.styleName, "Poetic");
  assertEquals(result?.toneName, undefined);
  assertEquals(result?.lensName, "Poetic");
});

// ─────────────────────────────────────────────────────────────────────────
// Required-fields invariant — the regression-pin core
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildStyleRestyleData: every required field present (catches missing-variable regressions)", () => {
  // The original bug shape: a missing variable in the inline object
  // literal threw ReferenceError. With the pure builder + this assertion
  // sweep, a missing field would either fail TypeScript at the call site
  // OR fail this test by leaving a field undefined that should be set.
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: sarcasticRow,
    roleplayStyle: poeticRow,
    restyleExamples: ["x"],
    characterVoice: "voice",
    baseVoiceExamples: ["base"],
    characterInterests: "art",
    characterGender: "female",
    userGender: "male",
    characterName: "Lena",
    personalityType: "warm",
  });
  // Every field that a downstream consumer relies on must be defined.
  // If a refactor drops a binding (the Phase-4 charGender bug), one of
  // these will be undefined and the test fails.
  assertEquals(typeof result?.styleName, "string");
  assertEquals(typeof result?.styleDescription, "string");
  assertEquals(Array.isArray(result?.examplePool), true);
  assertEquals(typeof result?.characterVoice, "string");
  assertEquals(Array.isArray(result?.baseVoiceExamples), true);
  assertEquals(typeof result?.characterInterests, "string");
  assertEquals(typeof result?.characterGender, "string");
  assertEquals(typeof result?.characterName, "string");
});

Deno.test("buildStyleRestyleData: characterGender is propagated verbatim, not transformed", () => {
  // The downstream restyle prompt uses characterGender for verb conjugation
  // hints in Russian. Anything other than "female" / "male" leaks through
  // (e.g. "Female" with capital F would slip past gender-suffix logic at
  // a different layer). This test pins: builder doesn't transform, it
  // just passes through. Normalisation is the caller's responsibility.
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: sarcasticRow,
    characterGender: "Female", // capitalised — caller didn't lowercase
  });
  assertEquals(result?.characterGender, "Female");
});

Deno.test("buildStyleRestyleData: optional fields default to undefined (not null, not empty string)", () => {
  // personalityType / toneName / lensName / userGender are optional —
  // downstream code branches on `truthy` checks. If they get set to
  // empty string instead of undefined, those branches misfire.
  const result = buildStyleRestyleData({
    ...baseArgs,
    roleplayStyle: poeticRow, // lens only
    personalityType: undefined,
    userGender: null,
  });
  assertEquals(result?.toneName, undefined);
  assertEquals(result?.toneDescription, undefined);
  assertEquals(result?.personalityType, undefined);
  assertEquals(result?.userGender, null);
});

Deno.test("buildStyleRestyleData: tone wins as restyle source when both are set", () => {
  // Documented contract: when both tone and lens are configured, the
  // RESTYLE EXAMPLES come from the tone (because the tone is the voice
  // register and the lens is just imagery flavour). Pinned because a
  // future refactor might "fix" this by using the lens — that would
  // change voice behaviour for every user with both axes set.
  const result = buildStyleRestyleData({
    ...baseArgs,
    toneStyle: sarcasticRow,
    roleplayStyle: poeticRow,
  });
  assertEquals(result?.styleName, "Sarcastic"); // tone, not Poetic
  assertEquals(result?.styleDescription, sarcasticRow.description);
});
