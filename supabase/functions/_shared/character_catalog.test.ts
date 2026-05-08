// Deno tests for character_catalog.ts pure helpers.
// Run: deno test --allow-env supabase/functions/_shared/character_catalog.test.ts

import { assertEquals } from "jsr:@std/assert@1";
import {
  buildCatalogItem,
  filterByPersonality,
  type CatalogRow,
} from "./character_catalog.ts";

const baseRow: CatalogRow = {
  id: "mode_vampire",
  level: 18,
  tier_required: "free",
  category: "voice",
  type: "mode_unlock",
  payload: { mode_id: "vampire" },
  flavor_key: "mode_vampire",
  display_order: 0,
  personality_tags: null,
};

Deno.test("filterByPersonality: null personality returns all rows", () => {
  const rows = [baseRow, { ...baseRow, id: "x", personality_tags: ["intellectual"] }];
  const out = filterByPersonality(rows, null);
  assertEquals(out.length, 2);
});

Deno.test("filterByPersonality: matching tag included", () => {
  const row = { ...baseRow, personality_tags: ["supportive"] };
  const out = filterByPersonality([row], "supportive");
  assertEquals(out.length, 1);
});

Deno.test("filterByPersonality: non-matching tag excluded", () => {
  const row = { ...baseRow, personality_tags: ["intellectual"] };
  const out = filterByPersonality([row], "supportive");
  assertEquals(out.length, 0);
});

Deno.test("filterByPersonality: null/empty tags treated as universal", () => {
  const universal = { ...baseRow, personality_tags: null };
  const empty = { ...baseRow, id: "y", personality_tags: [] };
  const out = filterByPersonality([universal, empty], "supportive");
  assertEquals(out.length, 2);
});

Deno.test("buildCatalogItem: tier-gated row included with tier_required intact", () => {
  const row = { ...baseRow, id: "mode_rockstar", tier_required: "plus" as const };
  const item = buildCatalogItem(row, {}, "en");
  assertEquals(item.tier_required, "plus");
});

Deno.test("buildCatalogItem: locale picks ru subtitle when present", () => {
  const flavor = {
    title: "Vampire Voice",
    subtitle: { en: "EN sub", ru: "RU sub" },
    examples: { en: ["a"], ru: ["б"] },
  };
  const item = buildCatalogItem(baseRow, flavor, "ru");
  assertEquals(item.subtitle, "RU sub");
  assertEquals(item.examples, ["б"]);
});

Deno.test("buildCatalogItem: ru missing falls back to en subtitle", () => {
  const flavor = { subtitle: { en: "EN only" }, examples: { en: ["x"] } };
  const item = buildCatalogItem(baseRow, flavor, "ru");
  assertEquals(item.subtitle, "EN only");
  assertEquals(item.examples, ["x"]);
});

Deno.test("buildCatalogItem: missing subtitle returns null", () => {
  const item = buildCatalogItem(baseRow, {}, "en");
  assertEquals(item.subtitle, null);
  assertEquals(item.examples, []);
});

Deno.test("buildCatalogItem: title falls back to DEFAULT_TITLES via flavor_key", () => {
  const item = buildCatalogItem(baseRow, {}, "en");
  // mode_vampire has DEFAULT_TITLES entry "Vampire Voice"
  assertEquals(item.title, "Vampire Voice");
});

Deno.test("buildCatalogItem: examples array filters non-strings and empties", () => {
  const flavor = {
    examples: { en: ["good", "", null, 42, "also good"] as unknown[] },
  };
  const item = buildCatalogItem(baseRow, flavor, "en");
  assertEquals(item.examples, ["good", "also good"]);
});
