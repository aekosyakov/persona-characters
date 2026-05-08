// Deno tests for character_catalog.ts pure helpers.
// Run: deno test --allow-env supabase/functions/_shared/character_catalog.test.ts

import { assertEquals } from "jsr:@std/assert@1";
import {
  buildCatalogItem,
  filterByPersonality,
  foldCatalogBonus,
  type CatalogItem,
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
  assertEquals(item.bonus, null);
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
  assertEquals(item.bonus, null);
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

// ---------------------------------------------------------------------------
// foldCatalogBonus
// ---------------------------------------------------------------------------

function _item(overrides: Partial<CatalogItem>): CatalogItem {
  return {
    id: "x",
    level: 1,
    tier_required: "free",
    category: "photo",
    type: "photo_pack",
    payload: {},
    flavor_key: "x",
    title: "X",
    subtitle: null,
    examples: [],
    bonus: null,
    ...overrides,
  };
}

Deno.test("foldCatalogBonus: lone item passes through unchanged", () => {
  const a = _item({ id: "a", level: 5 });
  const out = foldCatalogBonus([a]);
  assertEquals(out.length, 1);
  assertEquals(out[0].bonus, null);
});

Deno.test("foldCatalogBonus: milestone + non-milestone at same level → single item with bonus", () => {
  const pack = _item({
    id: "pack_real",
    level: 25,
    type: "photo_pack",
    title: "Real Pack",
  });
  const milestone = _item({
    id: "milestone_lv25",
    level: 25,
    type: "milestone_credits",
    title: "+15 photo credits",
  });
  const out = foldCatalogBonus([pack, milestone]);
  assertEquals(out.length, 1);
  assertEquals(out[0].id, "pack_real");
  assertEquals(out[0].bonus, "+15 photo credits");
});

Deno.test("foldCatalogBonus: lone milestone unchanged (it IS the main reward)", () => {
  const milestone = _item({
    id: "milestone_lv50",
    level: 50,
    type: "milestone_credits",
    title: "+30 photo credits",
  });
  const out = foldCatalogBonus([milestone]);
  assertEquals(out.length, 1);
  assertEquals(out[0].id, "milestone_lv50");
  assertEquals(out[0].bonus, null);
});

Deno.test("foldCatalogBonus: two non-milestone items at same level both emitted", () => {
  const a = _item({ id: "mode_noir", level: 28, type: "mode_unlock" });
  const b = _item({ id: "pack_active", level: 28, type: "photo_pack" });
  const out = foldCatalogBonus([a, b]);
  assertEquals(out.length, 2);
  assertEquals(out[0].bonus, null);
  assertEquals(out[1].bonus, null);
});

Deno.test("foldCatalogBonus: items at different levels both emitted independently", () => {
  const a = _item({ id: "x", level: 5 });
  const b = _item({ id: "y", level: 10, type: "milestone_credits" });
  const out = foldCatalogBonus([a, b]);
  assertEquals(out.length, 2);
});
