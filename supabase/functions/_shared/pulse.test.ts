import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  flavorExamples,
  flavorSubtitle,
  foldMilestoneBonus,
  shouldShowForPersonality,
  type FeedItem,
} from "./pulse.ts";

function mockItem(over: Partial<FeedItem>): FeedItem {
  return {
    reward_id: "x",
    level: 1,
    category: "photo",
    type: "photo_pack",
    state: "next",
    title: "X",
    description: "",
    tier_required: "free",
    bonus: null,
    preview_image_url: null,
    accent_color: null,
    subtitle: null,
    examples: [],
    ...over,
  };
}

Deno.test("foldMilestoneBonus: lone non-milestone item passes through unchanged", () => {
  const items = [mockItem({
    reward_id: "pack_night",
    level: 5,
    type: "photo_pack",
    title: "Night Pack",
    preview_image_url: "https://cdn/x/pack_night.webp",
  })];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].title, "Night Pack");
  assertEquals(out[0].bonus, null);
  assertEquals(out[0].preview_image_url, "https://cdn/x/pack_night.webp");
});

Deno.test("foldMilestoneBonus: lone milestone item passes through; bonus stays null", () => {
  const items = [mockItem({
    reward_id: "milestone_lv50",
    level: 50,
    type: "milestone_credits",
    title: "+30 photo credits",
    preview_image_url: null,
  })];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].title, "+30 photo credits");
  assertEquals(out[0].bonus, null);
  assertEquals(out[0].preview_image_url, null);
});

Deno.test("foldMilestoneBonus: pack + milestone at same level → one item, bonus from milestone, preview from pack", () => {
  const items = [
    mockItem({
      reward_id: "pack_real",
      level: 25,
      type: "photo_pack",
      title: "Real Pack",
      preview_image_url: "https://cdn/x/pack_real.webp",
    }),
    mockItem({
      reward_id: "milestone_lv25",
      level: 25,
      type: "milestone_credits",
      title: "+15 photo credits",
      preview_image_url: null,
    }),
  ];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].reward_id, "pack_real");
  assertEquals(out[0].title, "Real Pack");
  assertEquals(out[0].bonus, "+15 photo credits");
  assertEquals(out[0].preview_image_url, "https://cdn/x/pack_real.webp");
});

Deno.test("foldMilestoneBonus: two non-milestones at same level emit separately (catalog drift)", () => {
  const items = [
    mockItem({ reward_id: "mode_noir",   level: 28, type: "mode_unlock" }),
    mockItem({ reward_id: "pack_active", level: 28, type: "photo_pack" }),
  ];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 2);
  assertEquals(
    out.map((i) => i.reward_id).sort(),
    ["mode_noir", "pack_active"],
  );
});

Deno.test("shouldShowForPersonality: null personalityType → show all rows", () => {
  assertEquals(shouldShowForPersonality(null, null), true);
  assertEquals(shouldShowForPersonality([], null), true);
  assertEquals(shouldShowForPersonality(["supportive"], null), true);
  assertEquals(
    shouldShowForPersonality(["mysterious", "intellectual"], null),
    true,
  );
});

Deno.test("shouldShowForPersonality: null/empty tags are universal — shown to every personality", () => {
  assertEquals(shouldShowForPersonality(null, "supportive"), true);
  assertEquals(shouldShowForPersonality(undefined, "provocative"), true);
  assertEquals(shouldShowForPersonality([], "mysterious"), true);
  assertEquals(shouldShowForPersonality([], "intellectual"), true);
});

Deno.test("shouldShowForPersonality: tag match → row visible to the matching personality", () => {
  assertEquals(shouldShowForPersonality(["supportive"], "supportive"), true);
  assertEquals(
    shouldShowForPersonality(["mysterious", "intellectual"], "intellectual"),
    true,
  );
});

Deno.test("shouldShowForPersonality: tag mismatch → row hidden from non-matching personality", () => {
  assertEquals(shouldShowForPersonality(["supportive"], "provocative"), false);
  assertEquals(
    shouldShowForPersonality(["mysterious", "intellectual"], "supportive"),
    false,
  );
  assertEquals(
    shouldShowForPersonality(["provocative"], "mysterious"),
    false,
  );
});

Deno.test("flavorSubtitle: picks the requested locale", () => {
  const flavor = { subtitle: { en: "EN copy", ru: "RU copy" } };
  assertEquals(flavorSubtitle(flavor, "en"), "EN copy");
  assertEquals(flavorSubtitle(flavor, "ru"), "RU copy");
});

Deno.test("flavorSubtitle: falls back to en when locale missing", () => {
  const flavor = { subtitle: { en: "EN only" } };
  assertEquals(flavorSubtitle(flavor, "ru"), "EN only");
  assertEquals(flavorSubtitle(flavor, "es"), "EN only");
});

Deno.test("flavorSubtitle: returns null when subtitle key missing or malformed", () => {
  assertEquals(flavorSubtitle({}, "en"), null);
  assertEquals(flavorSubtitle({ subtitle: null }, "en"), null);
  assertEquals(flavorSubtitle({ subtitle: "raw string" }, "en"), null);
  assertEquals(flavorSubtitle({ subtitle: { en: "" } }, "en"), null);
});

Deno.test("flavorExamples: picks the requested locale", () => {
  const flavor = {
    examples: { en: ["a", "b"], ru: ["а", "б"] },
  };
  assertEquals(flavorExamples(flavor, "en"), ["a", "b"]);
  assertEquals(flavorExamples(flavor, "ru"), ["а", "б"]);
});

Deno.test("flavorExamples: falls back to en when locale missing", () => {
  const flavor = { examples: { en: ["only", "english"] } };
  assertEquals(flavorExamples(flavor, "ru"), ["only", "english"]);
});

Deno.test("flavorExamples: returns [] for missing/malformed/empty entries", () => {
  assertEquals(flavorExamples({}, "en"), []);
  assertEquals(flavorExamples({ examples: null }, "en"), []);
  assertEquals(flavorExamples({ examples: { en: "not an array" } }, "en"), []);
  assertEquals(
    flavorExamples({ examples: { en: ["", "valid", null, 42] } }, "en"),
    ["valid"],
  );
});
