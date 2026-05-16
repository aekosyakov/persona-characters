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

Deno.test("isExplicitMenuPick: missing chip user_message + non-empty content → drop (the selfie_default regression)", () => {
  // Real prod 2026-05-07 20:11-20:13: client sent
  // subcategory='selfie_default' (sentinel — not a real PHOTO_MENU chip)
  // alongside free-text content "покажи фото с камеры" / "покажи закат"
  // / "покажи любимое место". The first version of this heuristic
  // returned true ("unknown chip — don't second-guess") and let the
  // MENU path force a misclassified selfie. The flip: empty chipMsg
  // with non-empty content is the strongest signal that photoRequest
  // is bogus, so return false → drop it.
  assertEquals(isExplicitMenuPick("покажи фото с камеры", ""), false);
  assertEquals(isExplicitMenuPick("покажи закат", null), false);
  assertEquals(isExplicitMenuPick("покажи любимое место", undefined), false);
  assertEquals(isExplicitMenuPick("hi", ""), false);
});

Deno.test("isExplicitMenuPick: empty content + missing chip → still trust (no signal at all)", () => {
  // Defensive corner case: we have neither a content signal nor a chip
  // text signal. Default to honoring whatever photoRequest the client
  // sent — there's nothing to second-guess against.
  assertEquals(isExplicitMenuPick("", ""), true);
  assertEquals(isExplicitMenuPick(null, undefined), true);
});

Deno.test("isExplicitMenuPick: locale mismatch — EN client text + label substring → menu pick", () => {
  // 2026-05-16 Ramón "Show me a photo in bed" incident: client shipped
  // a localized EN chip text that didn't equal the catalog's RU
  // user_message ("покажи фотку в кровати"). Without the label fallback
  // the server dropped photoRequest and Alina replied without a photo.
  // With chipLabel="In bed" passed in, the label substring match
  // accepts the EN variant as an explicit pick.
  assertEquals(
    isExplicitMenuPick("Show me a photo in bed", "покажи фотку в кровати", "In bed"),
    true,
  );
  assertEquals(
    isExplicitMenuPick("show me a photo at a cafe", "есть фото из кафе?", "At a cafe"),
    true,
  );
  assertEquals(
    isExplicitMenuPick("Got a windy day photo?", "есть фото в ветреный день?", "Windy day"),
    true,
  );
});

Deno.test("isExplicitMenuPick: locale fallback does NOT accept the 2026-05-07 client-bug case", () => {
  // The original protection — client sent photoRequest=selfie_cafe but
  // user actually typed "покажи свою камеру" — must still drop the
  // photoRequest. Catalog label for selfie_cafe is "At a cafe", which
  // is NOT a substring of "покажи свою камеру" → false → drop.
  assertEquals(
    isExplicitMenuPick("покажи свою камеру", "есть фото из кафе?", "At a cafe"),
    false,
  );
  assertEquals(
    isExplicitMenuPick("покажи Амстердам", "скинь зеркальное селфи", "Mirror selfie"),
    false,
  );
});

Deno.test("isExplicitMenuPick: label substring requires actual label words, not random overlap", () => {
  // Label "In bed" must appear as a substring of content. "into bed"
  // would match (substring "in bed" is there). Acceptable false-positive
  // risk vs. the locale-mismatch bug; labels are short noun phrases so
  // genuine ambiguous cases are rare.
  assertEquals(
    isExplicitMenuPick("hello world", "покажи фотку в кровати", "In bed"),
    false,
  );
  // Negative: label not in content even though chip user_message exists.
  assertEquals(
    isExplicitMenuPick("привет", "покажи фотку в кровати", "In bed"),
    false,
  );
});
