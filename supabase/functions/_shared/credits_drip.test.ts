import { assertStrictEquals } from "jsr:@std/assert@1";
import { dripAmountForLevel } from "./credits_drip.ts";

Deno.test("dripAmountForLevel: Lv 1 returns 1 (band 1-15)", () => {
  assertStrictEquals(dripAmountForLevel(1), 1);
});

Deno.test("dripAmountForLevel: Lv 15 returns 1 (band 1-15 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(15), 1);
});

Deno.test("dripAmountForLevel: Lv 16 returns 2 (band 16-30 lower boundary)", () => {
  assertStrictEquals(dripAmountForLevel(16), 2);
});

Deno.test("dripAmountForLevel: Lv 30 returns 2 (band 16-30 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(30), 2);
});

Deno.test("dripAmountForLevel: Lv 31 returns 3 (band 31-50 lower boundary)", () => {
  assertStrictEquals(dripAmountForLevel(31), 3);
});

Deno.test("dripAmountForLevel: Lv 50 returns 3 (band 31-50 upper boundary)", () => {
  assertStrictEquals(dripAmountForLevel(50), 3);
});

Deno.test("dripAmountForLevel: Lv 100 returns 3 (above max level — defensive)", () => {
  assertStrictEquals(dripAmountForLevel(100), 3);
});
