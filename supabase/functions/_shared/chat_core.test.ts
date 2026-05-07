// Run: deno test --allow-env supabase/functions/_shared/chat_core.test.ts
//
// Pure-helper tests for the chat_core photo-routing rules. The full
// processChat / processChatStreaming path needs a real Supabase client +
// LLM stubs and is exercised end-to-end by scripts/probe_*.ts; this file
// holds only the functions that are pure transforms over input data.
//
// `isExplicitMenuPick` lives in photo_menu.ts (topic-fits) but is the
// rule that gates chat_core's deferToLlmForFreeTextPhoto, so the tests
// belong with the chat-routing surface they pin.

import { assertEquals } from "jsr:@std/assert@1";
import { isExplicitMenuPick } from "./photo_menu.ts";

Deno.test("isExplicitMenuPick: empty content → trust photoRequest (legacy menu picker sends content='')", () => {
  assertEquals(isExplicitMenuPick("", "скинь зеркальное селфи"), true);
  assertEquals(isExplicitMenuPick("   ", "скинь зеркальное селфи"), true);
  assertEquals(isExplicitMenuPick(null, "x"), true);
  assertEquals(isExplicitMenuPick(undefined, "x"), true);
});

Deno.test("isExplicitMenuPick: content matches chip user_message → menu pick", () => {
  // Camera-button picks send the chip's user_message as content.
  assertEquals(isExplicitMenuPick("скинь зеркальное селфи", "скинь зеркальное селфи"), true);
  assertEquals(isExplicitMenuPick("Скинь Зеркальное Селфи", "скинь зеркальное селфи"), true);
  assertEquals(isExplicitMenuPick("  есть фото из кафе?  ", "есть фото из кафе?"), true);
});

Deno.test("isExplicitMenuPick: free-text mismatch → drop photoRequest", () => {
  // The 2026-05-07 prod regression: client sent
  // photoRequest={subcategory:'selfie_cafe', user_message:'есть фото из кафе?'}
  // for free-text "покажи свою камеру". Must return false → drops PR,
  // LLM classifies camera as object instead of cafe selfie.
  assertEquals(isExplicitMenuPick("покажи свою камеру", "есть фото из кафе?"), false);
  assertEquals(isExplicitMenuPick("покажи другой вид", "bare face after skincare routine"), false);
  assertEquals(isExplicitMenuPick("покажи Амстердам", "скинь зеркальное селфи"), false);
});

Deno.test("isExplicitMenuPick: missing chip user_message → trust photoRequest (defensive)", () => {
  // If the picked subcategory wasn't found in PHOTO_MENU we have no
  // chip text to compare against — don't second-guess the client.
  assertEquals(isExplicitMenuPick("hi", ""), true);
  assertEquals(isExplicitMenuPick("hi", null), true);
  assertEquals(isExplicitMenuPick("hi", undefined), true);
});
