// Deno tests for character_catalog.ts pure helpers.
// Run: deno test --allow-env supabase/functions/_shared/character_catalog.test.ts

import { assertEquals } from "jsr:@std/assert@1";
import {
  buildCatalogItem,
  foldCatalogBonus,
  mergeFlavor,
  type CatalogItem,
  type CatalogRow,
} from "./character_catalog.ts";

// Note: `filterByPersonality` was removed when the catalog moved from
// `rewards_catalog` DB table to JSON bundles per personality
// (`_shared/progression/{personality}.json`). The bundle is already
// personality-filtered at build time, so the runtime filter became dead
// code. Tests below cover the helpers that survived: buildCatalogItem
// (flavor → display row) and foldCatalogBonus (milestone collapse).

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

// ---------------------------------------------------------------------------
// mergeFlavor — bundle default fallback for UGC characters
// ---------------------------------------------------------------------------

Deno.test("mergeFlavor: undefined per-character returns bundle default for known key", () => {
  // pack_date is in rewards_default_flavor.json with subtitle + examples.
  const merged = mergeFlavor("pack_date", undefined);
  assertEquals(typeof merged.subtitle, "object");
  // sanity-check one bundled field — the en subtitle copy is fixed in
  // characters/_shared/rewards_default_flavor.json.
  const sub = merged.subtitle as Record<string, string>;
  assertEquals(typeof sub.en, "string");
});

Deno.test("mergeFlavor: empty per-character returns bundle default", () => {
  const merged = mergeFlavor("pack_date", {});
  // Same shape as the undefined case — empty {} is treated as "no override".
  assertEquals(typeof merged.subtitle, "object");
});

Deno.test("mergeFlavor: per-character title overrides default, other fields fall through", () => {
  const merged = mergeFlavor("pack_date", { title: "Lena's Romance" });
  assertEquals(merged.title, "Lena's Romance");
  // examples should still come from the bundle default — the override
  // didn't supply them.
  const examples = merged.examples as Record<string, unknown> | undefined;
  assertEquals(typeof examples, "object");
});

Deno.test("mergeFlavor: per-character full record wins over default field-by-field", () => {
  const merged = mergeFlavor("pack_date", {
    subtitle: { en: "OVERRIDE EN", ru: "OVERRIDE RU" },
    examples: { en: ["one"], ru: ["один"] },
  });
  const sub = merged.subtitle as Record<string, string>;
  assertEquals(sub.en, "OVERRIDE EN");
  const examples = merged.examples as Record<string, unknown[]>;
  assertEquals(examples.en, ["one"]);
});

Deno.test("mergeFlavor: unknown flavor_key returns empty object when no override", () => {
  const merged = mergeFlavor("pack_does_not_exist", undefined);
  assertEquals(Object.keys(merged).length, 0);
});

Deno.test("mergeFlavor: unknown flavor_key with override returns the override unchanged", () => {
  const override = { title: "Custom" };
  const merged = mergeFlavor("pack_does_not_exist", override);
  assertEquals(merged.title, "Custom");
});
