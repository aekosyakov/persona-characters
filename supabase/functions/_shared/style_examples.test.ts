// Run with: deno test supabase/functions/_shared/style_examples.test.ts

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import {
  detectMessageLanguage,
  genderSuffixFor,
  pickExamplesPool,
  sampleExamples,
} from "./style_examples.ts";

// ─────────────────────────────────────────────────────────────────────────
// detectMessageLanguage — Cyrillic test
// ─────────────────────────────────────────────────────────────────────────

Deno.test("detectMessageLanguage: pure Cyrillic → 'ru'", () => {
  assertEquals(detectMessageLanguage("привет"), "ru");
});

Deno.test("detectMessageLanguage: pure Latin → 'en'", () => {
  assertEquals(detectMessageLanguage("hello"), "en");
});

Deno.test("detectMessageLanguage: any Cyrillic char wins (mixed message)", () => {
  // Even one Cyrillic char triggers Russian — Claude handles mixed text
  // fine but the example POOL we send should be the right language.
  assertEquals(detectMessageLanguage("hello мир"), "ru");
});

Deno.test("detectMessageLanguage: empty/null/undefined → 'en' (safe default)", () => {
  assertEquals(detectMessageLanguage(""), "en");
  assertEquals(detectMessageLanguage(null), "en");
  assertEquals(detectMessageLanguage(undefined), "en");
});

Deno.test("detectMessageLanguage: emojis only → 'en' (no Cyrillic)", () => {
  assertEquals(detectMessageLanguage("🔥💀✨"), "en");
});

// ─────────────────────────────────────────────────────────────────────────
// genderSuffixFor — string → 'f' | 'm'
// ─────────────────────────────────────────────────────────────────────────

Deno.test("genderSuffixFor: 'female' → 'f'", () => {
  assertEquals(genderSuffixFor("female"), "f");
});

Deno.test("genderSuffixFor: 'male' → 'm'", () => {
  assertEquals(genderSuffixFor("male"), "m");
});

Deno.test("genderSuffixFor: 'woman' / 'man' alternate spellings", () => {
  assertEquals(genderSuffixFor("woman"), "f");
  assertEquals(genderSuffixFor("man"), "m");
});

Deno.test("genderSuffixFor: case-insensitive", () => {
  assertEquals(genderSuffixFor("MALE"), "m");
  assertEquals(genderSuffixFor("Female"), "f");
});

Deno.test("genderSuffixFor: unknown / null → 'f' (historical default)", () => {
  assertEquals(genderSuffixFor("nonbinary"), "f");
  assertEquals(genderSuffixFor(null), "f");
  assertEquals(genderSuffixFor(undefined), "f");
  assertEquals(genderSuffixFor(""), "f");
});

// ─────────────────────────────────────────────────────────────────────────
// pickExamplesPool — fallback chain
// ─────────────────────────────────────────────────────────────────────────

const sampleStyle: Record<string, string[]> = {
  ru_f: ["вау, гениально"],
  ru_m: ["вау, гениальный"],
  ru: ["вау"],
  en: ["wow"],
};

Deno.test("pickExamplesPool: ru + female → ru_f", () => {
  assertEquals(pickExamplesPool(sampleStyle, "ru", "f"), ["вау, гениально"]);
});

Deno.test("pickExamplesPool: ru + male → ru_m", () => {
  assertEquals(pickExamplesPool(sampleStyle, "ru", "m"), ["вау, гениальный"]);
});

Deno.test("pickExamplesPool: missing lang_gender → falls back to plain lang", () => {
  // BUG: if a style ships only `ru:` without `ru_f`/`ru_m`, the old
  // code treated this case but the fallback chain MUST be preserved
  // when refactoring. This pins it.
  const noGender = { ru: ["один"], en: ["one"] };
  assertEquals(pickExamplesPool(noGender, "ru", "f"), ["один"]);
});

Deno.test("pickExamplesPool: missing lang entirely → falls back to en", () => {
  // Russian user, but the style only has English examples.
  const enOnly = { en: ["one"] };
  assertEquals(pickExamplesPool(enOnly, "ru", "f"), ["one"]);
});

Deno.test("pickExamplesPool: all keys missing → empty array, no crash", () => {
  assertEquals(pickExamplesPool({}, "ru", "f"), []);
});

Deno.test("pickExamplesPool: null examples → empty array, no crash", () => {
  assertEquals(pickExamplesPool(null, "ru", "f"), []);
});

Deno.test("pickExamplesPool: empty array under lang_gender skips to next fallback", () => {
  // Defensive: if `ru_f: []` (empty list), don't return empty — try `ru`
  // next. Otherwise we'd send no examples to Claude even though the
  // style has them under a less-specific key.
  const sparseFemale = { ru_f: [], ru: ["fallback"], en: ["en-fallback"] };
  assertEquals(pickExamplesPool(sparseFemale, "ru", "f"), ["fallback"]);
});

// ─────────────────────────────────────────────────────────────────────────
// sampleExamples — Fisher-Yates partial shuffle, deterministic with RNG
// ─────────────────────────────────────────────────────────────────────────

const tenItems = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

Deno.test("sampleExamples: returns exactly `count` items when pool is large enough", () => {
  const r = sampleExamples(tenItems, 6, () => 0);
  assertEquals(r.length, 6);
});

Deno.test("sampleExamples: returns at most pool.length when count > pool", () => {
  // Used to be `slice(0, count)` after shuffle which would also work,
  // but pinning here means an off-by-one in target calc fails the test.
  const r = sampleExamples(tenItems, 50, () => 0);
  assertEquals(r.length, 10);
});

Deno.test("sampleExamples: count=0 → empty array", () => {
  assertEquals(sampleExamples(tenItems, 0), []);
});

Deno.test("sampleExamples: empty pool + any count → empty array", () => {
  assertEquals(sampleExamples([], 5), []);
});

Deno.test("sampleExamples: deterministic with same RNG sequence", () => {
  // Inject a fixed RNG → same output every call. This is what tests rely on.
  const rng1 = makeFixedRng([0.1, 0.5, 0.9, 0.2, 0.7]);
  const rng2 = makeFixedRng([0.1, 0.5, 0.9, 0.2, 0.7]);
  const a = sampleExamples(tenItems, 5, rng1);
  const b = sampleExamples(tenItems, 5, rng2);
  assertEquals(a, b);
});

Deno.test("sampleExamples: different RNGs produce (likely) different samples", () => {
  // Two distinct fixed RNG streams should pick different items.
  const r0 = sampleExamples(tenItems, 5, makeFixedRng([0, 0, 0, 0, 0]));
  const r1 = sampleExamples(tenItems, 5, makeFixedRng([0.999, 0.999, 0.999, 0.999, 0.999]));
  // Not strictly required, but with extreme RNG values these should differ.
  assertNotEquals(r0[0], r1[0]);
});

Deno.test("sampleExamples: does NOT mutate input pool", () => {
  // Pure-function contract. The shuffle works on a copy.
  const before = tenItems.slice();
  sampleExamples(tenItems, 5, () => 0);
  assertEquals(tenItems, before);
});

Deno.test("sampleExamples: sample contains ONLY items from the pool (no foreign values)", () => {
  // Defensive: a buggy shuffle might index out of bounds → undefined sneaks in.
  const r = sampleExamples(tenItems, 8, () => 0.5);
  for (const item of r) {
    if (!tenItems.includes(item)) {
      throw new Error(`sample contained foreign value: ${JSON.stringify(item)}`);
    }
  }
});

Deno.test("sampleExamples: produces unique items (no duplicates within a sample)", () => {
  // Fisher-Yates property: each pool index appears at most once in the
  // output. The previous biased sort.then.slice variant could in theory
  // produce duplicates if the comparator was inconsistent (the V8 issue).
  const r = sampleExamples(tenItems, 8, () => 0.3);
  const set = new Set(r);
  assertEquals(set.size, r.length);
});

// helper
function makeFixedRng(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}
