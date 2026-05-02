import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import {
  composeModeVisualPatch,
  getModeMetadata,
  MODE_METADATA,
} from "./mode_metadata.ts";

Deno.test("MODE_METADATA: 10 modes covered", () => {
  const expected = ["vampire", "noir", "samurai", "nerd", "poetic",
                    "rockstar", "royalty", "astrology", "anime", "gen_z"];
  for (const slug of expected) {
    if (!MODE_METADATA[slug]) throw new Error(`missing mode: ${slug}`);
  }
  assertEquals(Object.keys(MODE_METADATA).sort(), [...expected].sort());
});

Deno.test("getModeMetadata: known slug returns metadata", () => {
  const meta = getModeMetadata("vampire");
  assertEquals(meta?.slug, "vampire");
  assertEquals(meta?.icon, "🧛");
  if (!meta?.visual_patch.medium) throw new Error("missing medium patch");
  if (!meta?.card_bullets.voice) throw new Error("missing voice bullet");
});

Deno.test("getModeMetadata: tone slug returns null", () => {
  assertEquals(getModeMetadata("flirty"), null);
  assertEquals(getModeMetadata("sarcastic"), null);
  assertEquals(getModeMetadata("chill"), null);
  assertEquals(getModeMetadata("natural"), null);
});

Deno.test("getModeMetadata: unknown slug returns null", () => {
  assertEquals(getModeMetadata("nonsense"), null);
  assertEquals(getModeMetadata(null), null);
  assertEquals(getModeMetadata(undefined), null);
});

Deno.test("composeModeVisualPatch: vampire returns non-empty patch", () => {
  const patch = composeModeVisualPatch("vampire");
  if (patch.length < 50) throw new Error(`patch too short: ${patch}`);
  if (!patch.includes("MODE:")) throw new Error("missing MODE: prefix");
  if (!patch.includes("MODE NEGATIVE:")) throw new Error("missing MODE NEGATIVE:");
});

Deno.test("composeModeVisualPatch: null/tone returns empty", () => {
  assertEquals(composeModeVisualPatch(null), "");
  assertEquals(composeModeVisualPatch(undefined), "");
  assertEquals(composeModeVisualPatch("flirty"), "");
});
