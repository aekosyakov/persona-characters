// Run with: deno test --allow-env supabase/functions/_shared/chat_reply_schema.test.ts
//
// Pins the structured-output contract that replaces the old regex
// pipeline. Bug shapes these tests pin (each one shipped at least once
// pre-refactor):
//
//  - photo absent → was parsed as "no [PHOTO]", now must be type="none"
//  - photo with bogus type → must coerce to "none" not crash gen
//  - suggestions over 6 items → was clamping correctly, but make sure
//    the new path keeps that cap (DeepSeek liked to emit 7-8)
//  - suggestion items with bad type tag → was reclassifying to "text",
//    keep that fallback
//  - missing fields entirely (provider returned `{}` after refusal) →
//    must produce defensible defaults, never throw

import { assertEquals } from "jsr:@std/assert@1";
import {
  validateChatReply,
  photoTypeToCategory,
  CHAT_REPLY_SCHEMA,
} from "./chat_reply_schema.ts";

Deno.test("validateChatReply: well-formed reply passes through", () => {
  const r = validateChatReply({
    message: "hey, what's up?",
    photo: { type: "none", caption: "", subject: "" },
    suggestions: [
      { text: "not much", type: "text" },
      { text: "send a pic", type: "photo" },
    ],
  });
  assertEquals(r.message, "hey, what's up?");
  assertEquals(r.photo.type, "none");
  assertEquals(r.photo.subject, "");
  assertEquals(r.suggestions.length, 2);
  assertEquals(r.suggestions[1].type, "photo");
});

Deno.test("validateChatReply: subject empty → type forced to 'none' (gating invariant)", () => {
  // Server gates generation on subject. If subject is empty but model
  // confusedly set type=selfie, we coerce type back to 'none' so the
  // pipeline doesn't try to render an empty prompt.
  const r = validateChatReply({
    message: "x",
    photo: { type: "selfie", caption: "", subject: "" },
    suggestions: [],
  });
  assertEquals(r.photo.type, "none");
  assertEquals(r.photo.subject, "");
});

Deno.test("validateChatReply: subject filled + type='none' → type kept as 'none' (server falls back)", () => {
  // The "show me your studio" failure shape: model wrote subject but
  // tagged type=none. Validator preserves both — server-side
  // processPhotoTags maps type=none + filled subject → place routing.
  const r = validateChatReply({
    message: "вот моя студия",
    photo: {
      type: "none",
      caption: "мой угол с гончарным кругом",
      subject: "ceramics studio interior, throwing wheel, glaze shelves at golden hour",
    },
    suggestions: [],
  });
  assertEquals(r.photo.type, "none");
  if (r.photo.subject.length === 0) {
    throw new Error("subject must be preserved when filled");
  }
});

Deno.test("validateChatReply: subject trimmed before length check", () => {
  // "  " → empty → type forced to none.
  const r = validateChatReply({
    message: "x",
    photo: { type: "place", caption: "", subject: "   " },
    suggestions: [],
  });
  assertEquals(r.photo.subject, "");
  assertEquals(r.photo.type, "none");
});

Deno.test("validateChatReply: missing fields → defensible defaults, never throws", () => {
  const r = validateChatReply({});
  assertEquals(r.message, "");
  assertEquals(r.photo.type, "none");
  assertEquals(r.photo.caption, "");
  assertEquals(r.suggestions, []);
});

Deno.test("validateChatReply: array-wrapped reply unwrapped (DeepSeek quirk)", () => {
  // Real prod failure 2026-04-28: DeepSeek returned `[{message: "...", ...}]`
  // (single-element array wrap) instead of bare object. Old validator saw
  // an array → r.message=undefined → empty message → empty chat bubble
  // saved to DB. Now: unwrap single-element array of object.
  const arrayWrapped = [{
    message: "привет, дорогой 💛 время — иллюзия",
    photo: { type: "none", caption: "", subject: "" },
    suggestions: [
      { text: "что слушаешь?", type: "music" },
    ],
  }];
  const r = validateChatReply(arrayWrapped);
  assertEquals(r.message, "привет, дорогой 💛 время — иллюзия");
  assertEquals(r.photo.type, "none");
  assertEquals(r.suggestions.length, 1);
  assertEquals(r.suggestions[0].type, "music");
});

Deno.test("validateChatReply: history-wrap echo in message → stripped to empty (prod 2026-04-28 Nadia/Vampire)", () => {
  // Real prod 2026-04-28 (macstudiotester, Nadia, Vampire lens, Russian):
  // pass1 returned message field equal to a verbatim echo of the prior-turn
  // history-wrap format. Pass2 then "restyled" it into "[photo]", which
  // postProcess stripped to "" — leaving a 52-second pending placeholder
  // bubble in the UI while burst-batching waited for the next user message.
  // Strip the echo at validator level so pass2 receives empty input and
  // the row never gets inserted (length-0 gate in chat_core).
  const r = validateChatReply({
    message: '[You sent a photo with caption: "[photo]"]',
    photo: { type: "none", caption: "", subject: "" },
    suggestions: [],
  });
  assertEquals(r.message, "");
});

Deno.test("validateChatReply: history-wrap echo Russian variant stripped", () => {
  // Same shape, Russian (DeepSeek translates the wrap when echoing —
  // 27 Apr 18:30 Lena/macstudiotester). Language-agnostic strip catches
  // it by SHAPE: bracket containing colon + quoted string.
  const r = validateChatReply({
    message: '[Отправила фото с подписью: "вот моя уличная версия"]',
    photo: { type: "none", caption: "", subject: "" },
    suggestions: [],
  });
  assertEquals(r.message, "");
});

Deno.test("validateChatReply: history-wrap echo MIXED with real reply → only echo stripped", () => {
  // Defensive: when the model echoes the wrap inline alongside a real
  // reply, strip ONLY the wrap and keep the rest. Pinned because the v1
  // strip happened to eat surrounding text in some bracket arrangements.
  const r = validateChatReply({
    message: 'держи 🍵 [You sent a photo with caption: "knit sweater, armchair"] вот так',
    photo: { type: "none", caption: "", subject: "" },
    suggestions: [],
  });
  assertEquals(r.message, "держи 🍵 вот так");
});

Deno.test("validateChatReply: array with junk value → defaults (no crash)", () => {
  // Defensive: prod observed raw=[2024.1] (single number in array).
  // Don't crash, return empty defaults so caller can degrade gracefully.
  const r = validateChatReply([2024.1]);
  assertEquals(r.message, "");
  assertEquals(r.photo.type, "none");
  assertEquals(r.suggestions, []);
});

Deno.test("validateChatReply: null input → defaults", () => {
  // Some providers return null on hard refusal — we must not crash chat.
  const r = validateChatReply(null);
  assertEquals(r.message, "");
  assertEquals(r.photo.type, "none");
});

Deno.test("validateChatReply: bogus photo type coerces to 'none'", () => {
  // Pre-refactor bug shape: extractPhotoIntent fell through to selfie on
  // unknown types ("[PHOTO:meme]" → selfie gen fired). New behavior: bad
  // value → no photo at all. Safer default — no quota burned on garbage.
  const r = validateChatReply({
    message: "x",
    photo: { type: "WHATEVER", caption: "huh" },
    suggestions: [],
  });
  assertEquals(r.photo.type, "none");
});

Deno.test("validateChatReply: suggestions clamped to 8", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    text: `reply ${i}`,
    type: "text",
  }));
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: items,
  });
  assertEquals(r.suggestions.length, 8);
  assertEquals(r.suggestions[0].text, "reply 0");
  assertEquals(r.suggestions[7].text, "reply 7");
});

Deno.test("validateChatReply: suggestion with bad type → falls back to 'text'", () => {
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [{ text: "hello", type: "garbage_action" }],
  });
  assertEquals(r.suggestions[0].type, "text");
});

Deno.test("validateChatReply: too-short / too-long suggestions dropped (>30 chars cut)", () => {
  // Short = max_tokens truncation artifact ("я т"). Long = chip would
  // overflow the UI width and render with "..." cut mid-sentence — drop
  // entirely. Real prod observation 2026-04-27: "Покажи своё любимое
  // место в городе" (34 chars) and "Дай мне список ч[его]" both visibly
  // truncated on iPhone. UI fits ~25-28 chars, schema cap at 30.
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "ok", type: "text" }, // 2 chars — accepted
      { text: "x", type: "text" }, // 1 char — dropped
      { text: "Покажи своё любимое место в городе", type: "photo" }, // 34 chars — dropped (would visually cut)
      { text: "real reply", type: "text" }, // accepted
      { text: "exactly thirty chars total ok!", type: "text" }, // exactly 30 — accepted
      { text: "a".repeat(31), type: "text" }, // 31 chars — dropped
    ],
  });
  assertEquals(r.suggestions.length, 3);
  assertEquals(r.suggestions[0].text, "ok");
  assertEquals(r.suggestions[1].text, "real reply");
  assertEquals(r.suggestions[2].text, "exactly thirty chars total ok!");
});

Deno.test("validateChatReply: suggestion missing 'text' dropped", () => {
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "ok", type: "text" },
      { type: "text" } as { type: "text" },
      { text: "yes", type: "text" },
    ],
  });
  assertEquals(r.suggestions.length, 2);
});

Deno.test("validateChatReply: trims suggestion text", () => {
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [{ text: "  spaced  ", type: "text" }],
  });
  assertEquals(r.suggestions[0].text, "spaced");
});

// ─────────────────────────────────────────────────────────────────────
// photoTypeToCategory — preserves the legacy mapping
// ─────────────────────────────────────────────────────────────────────

Deno.test("photoTypeToCategory: 'none' returns null (no photo this turn)", () => {
  assertEquals(photoTypeToCategory("none"), null);
});

Deno.test("photoTypeToCategory: matches legacy mapType", () => {
  // These bindings are load-bearing — PHOTO_MENU lookups, outfit pools,
  // and analytics rows all key on (categoryId, genType). Pinning the
  // mapping prevents silent drift if someone adds a new PhotoTypeValue.
  assertEquals(photoTypeToCategory("selfie"), {
    categoryId: "selfie",
    genType: "selfie",
  });
  assertEquals(photoTypeToCategory("place"), {
    categoryId: "place",
    genType: "atmosphere",
  });
  assertEquals(photoTypeToCategory("object"), {
    categoryId: "place",
    genType: "pov",
  });
  assertEquals(photoTypeToCategory("pet"), {
    categoryId: "selfie",
    genType: "pet",
  });
  assertEquals(photoTypeToCategory("workspace"), {
    categoryId: "selfie",
    genType: "workspace",
  });
});

// ─────────────────────────────────────────────────────────────────────
// Schema shape sanity — pins the constraints that all three providers'
// strict-mode validators enforce. If a future edit relaxes any of these,
// strict mode breaks silently for one provider and we get JSON drift.
// ─────────────────────────────────────────────────────────────────────

// Cast through `unknown` because CHAT_REPLY_SCHEMA is `as const` (readonly)
// for callsite ergonomics; tests poke at the runtime shape, not the
// readonly compile-time projection.
type AnyRecord = Record<string, unknown>;
const schema = CHAT_REPLY_SCHEMA as unknown as AnyRecord;

Deno.test("CHAT_REPLY_SCHEMA: top-level has additionalProperties: false", () => {
  // OpenAI strict refuses schemas that don't say this explicitly.
  assertEquals(schema.additionalProperties, false);
});

Deno.test("CHAT_REPLY_SCHEMA: every property is required", () => {
  // OpenAI strict drops the `required` constraint and treats every
  // missing property as optional unless ALL keys are listed. This test
  // catches "I added a new optional field" drift.
  const props = Object.keys(schema.properties as AnyRecord);
  const required = schema.required as string[];
  for (const p of props) {
    if (!required.includes(p)) {
      throw new Error(`property ${p} not in required[]; OpenAI strict will silently allow it to be missing`);
    }
  }
});

Deno.test("CHAT_REPLY_SCHEMA: nested photo + suggestion objects also have additionalProperties: false", () => {
  const photo = (schema.properties as AnyRecord).photo as AnyRecord;
  assertEquals(photo.additionalProperties, false);

  const suggestions = (schema.properties as AnyRecord).suggestions as AnyRecord;
  const sugItem = suggestions.items as AnyRecord;
  assertEquals(sugItem.additionalProperties, false);
});

Deno.test("CHAT_REPLY_SCHEMA: photo type enum includes 'none' sentinel", () => {
  // Pinned because we deliberately chose enum-with-"none" over
  // ["object", "null"] for cross-provider portability — see header
  // comment in chat_reply_schema.ts.
  const photo = (schema.properties as AnyRecord).photo as AnyRecord;
  const photoProps = photo.properties as AnyRecord;
  const photoType = photoProps.type as AnyRecord;
  const enums = photoType.enum as string[];
  if (!enums.includes("none")) {
    throw new Error("photo.type enum must contain 'none' as the no-photo sentinel");
  }
});

// ─── Type-distribution cap (added 2026-05-09) ────────────────────────────
// Prod 2026-05-09: chat-stream returned two `tv` chips in the same batch
// ("а про Fleabag?" + "какие ещё фильмы..."). The schema asks the model
// for variety in prose but does not enforce it. The validator now drops
// duplicates of any special type and caps the total special count at 2.
// "text" chips are not counted and never dropped by this rule.

Deno.test("validateChatReply: drops 2nd chip of same special type — keeps the first", () => {
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "send a photo", type: "photo" },
      { text: "another photo", type: "photo" },
      { text: "and one more", type: "text" },
    ],
  });
  assertEquals(r.suggestions.length, 2);
  assertEquals(r.suggestions[0].text, "send a photo");
  assertEquals(r.suggestions[0].type, "photo");
  assertEquals(r.suggestions[1].text, "and one more");
  assertEquals(r.suggestions[1].type, "text");
});

Deno.test("validateChatReply: caps special chips at 2 total — drops the third", () => {
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "send a pic", type: "photo" },
      { text: "drop a track", type: "music" },
      { text: "show a stream", type: "twitch" }, // 3rd special — DROPPED
      { text: "tell me more", type: "text" },
    ],
  });
  assertEquals(r.suggestions.length, 3);
  assertEquals(r.suggestions[0].type, "photo");
  assertEquals(r.suggestions[1].type, "music");
  assertEquals(r.suggestions[2].type, "text");
});

Deno.test("validateChatReply: text chips never counted toward special cap", () => {
  // 8 "text" chips + 1 photo + 1 music — all 8 text + 2 specials kept,
  // capped to 8 by the per-batch limit. Special cap doesn't kick in
  // since text is excluded from the count.
  const items = [
    ...Array.from({ length: 8 }, (_, i) => ({ text: `reply ${i}`, type: "text" })),
    { text: "send a pic", type: "photo" },
    { text: "drop a track", type: "music" },
  ];
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: items,
  });
  // Per-batch sanitiser cap is 8; specials at the tail get cut by that cap,
  // not by the special-cap. Test pins that text isn't preferentially dropped
  // to make room for specials — order of input wins.
  assertEquals(r.suggestions.length, 8);
  for (const s of r.suggestions) {
    assertEquals(s.type, "text");
  }
});

Deno.test("validateChatReply: 2 different special types — both kept", () => {
  // Negative space test: {photo, music} is a valid distribution; rule
  // doesn't punish diversity, only repeats and overflow.
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "send a pic", type: "photo" },
      { text: "drop a track", type: "music" },
    ],
  });
  assertEquals(r.suggestions.length, 2);
  assertEquals(r.suggestions[0].type, "photo");
  assertEquals(r.suggestions[1].type, "music");
});

Deno.test("validateChatReply: 3rd chip of same type AND a 3rd special together — both dropped", () => {
  // Combined rule. {photo, photo, music, music, tv, text}:
  //   - photo[0] kept (1st special, 1st of type)
  //   - photo[1] dropped (duplicate type)
  //   - music[0] kept (2nd special, 1st of type)
  //   - music[1] dropped (duplicate type)
  //   - tv dropped (special cap reached)
  //   - text kept
  const r = validateChatReply({
    message: "x",
    photo: { type: "none", caption: "" },
    suggestions: [
      { text: "pic 1", type: "photo" },
      { text: "pic 2", type: "photo" },
      { text: "track 1", type: "music" },
      { text: "track 2", type: "music" },
      { text: "tv 1", type: "tv" },
      { text: "okay", type: "text" },
    ],
  });
  assertEquals(r.suggestions.length, 3);
  assertEquals(r.suggestions.map((s) => s.type), ["photo", "music", "text"]);
});
