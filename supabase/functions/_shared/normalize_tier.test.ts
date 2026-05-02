import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import { normalizeTier } from "./normalize_tier.ts";

Deno.test("normalizeTier: maps unlimited → pro", () => {
  assertEquals(normalizeTier("unlimited"), "pro");
});

Deno.test("normalizeTier: passes pro through", () => {
  assertEquals(normalizeTier("pro"), "pro");
});

Deno.test("normalizeTier: passes plus through", () => {
  assertEquals(normalizeTier("plus"), "plus");
});

Deno.test("normalizeTier: passes free through", () => {
  assertEquals(normalizeTier("free"), "free");
});

Deno.test("normalizeTier: unknown tier defaults to free", () => {
  assertEquals(normalizeTier("nonsense"), "free");
});

Deno.test("normalizeTier: null/undefined defaults to free", () => {
  assertEquals(normalizeTier(null), "free");
  assertEquals(normalizeTier(undefined), "free");
});
