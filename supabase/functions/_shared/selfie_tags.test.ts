// Run with: deno test supabase/functions/_shared/selfie_tags.test.ts
//
// Pins the proactive-message photo-tag parser. The regression history:
// `extractAnyPhotoTag` was deleted as part of the chat-stream migration to
// `[PHOTO:type]`, but two call sites in scheduled-messages still imported
// it. The dynamic import failed silently inside a try/catch — every
// proactive photo for weeks went text-only and nobody noticed because the
// logs swallowed the import error. These tests are the gate so that path
// can't go dark again: if the function disappears or the parsing contract
// breaks, the suite turns red.

import { assertEquals } from "jsr:@std/assert@1";
import { extractAnyPhotoTag, stripSelfieTag } from "./selfie_tags.ts";

// ─────────────────────────────────────────────────────────────────────────
// Happy paths — every photo type the proactive prompt advertises
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractAnyPhotoTag: {{photo: pov | desc}} parses type+description", () => {
  const r = extractAnyPhotoTag(
    "look at this view\n{{photo: pov | sunset over the harbour, gold hour}}",
  );
  assertEquals(r?.type, "pov");
  assertEquals(r?.description, "sunset over the harbour, gold hour");
});

Deno.test("extractAnyPhotoTag: {{photo: atmosphere | desc}} parses", () => {
  const r = extractAnyPhotoTag("rainy mood\n{{photo: atmosphere | window streaked with rain}}");
  assertEquals(r?.type, "atmosphere");
  assertEquals(r?.description, "window streaked with rain");
});

Deno.test("extractAnyPhotoTag: {{photo: workspace | desc}} parses", () => {
  const r = extractAnyPhotoTag("{{photo: workspace | desk with two monitors and coffee}}");
  assertEquals(r?.type, "workspace");
});

Deno.test("extractAnyPhotoTag: {{photo: pet | desc}} parses", () => {
  const r = extractAnyPhotoTag("{{photo: pet | Mochi sprawled on the keyboard}}");
  assertEquals(r?.type, "pet");
});

Deno.test("extractAnyPhotoTag: {{selfie: desc}} normalises to selfie type", () => {
  const r = extractAnyPhotoTag("{{selfie: Yuna at the airport, half-smile}}");
  assertEquals(r?.type, "selfie");
  assertEquals(r?.description, "Yuna at the airport, half-smile");
});

// ─────────────────────────────────────────────────────────────────────────
// Edge cases — the bugs that bit us before
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractAnyPhotoTag: returns null for plain text — no false positives", () => {
  // Caller uses null to skip photo gen entirely. A false positive would
  // burn a Gemini call on every proactive that mentions the word "photo".
  assertEquals(extractAnyPhotoTag("just texting, no photo today"), null);
  assertEquals(extractAnyPhotoTag(""), null);
  assertEquals(
    extractAnyPhotoTag("I love this song {{track:Stromae - Alors on danse}}"),
    null,
  );
});

Deno.test("extractAnyPhotoTag: unknown subtype returns null (don't gen garbage)", () => {
  // Claude occasionally invents subtypes ({{photo: kitchen | ...}}). The
  // gen function only knows the 5 sanctioned types — anything else has
  // to be rejected so we don't silently fall through to a default.
  assertEquals(extractAnyPhotoTag("{{photo: kitchen | making pasta}}"), null);
  assertEquals(extractAnyPhotoTag("{{photo: random | foo}}"), null);
});

Deno.test("extractAnyPhotoTag: case-insensitive on the tag word and type", () => {
  // Claude sometimes capitalises tags; the gen pipeline is case-sensitive
  // on the type field, so we have to normalise before passing through.
  const r = extractAnyPhotoTag("{{Photo: POV | the view}}");
  assertEquals(r?.type, "pov");
});

Deno.test("extractAnyPhotoTag: multiline description survives", () => {
  // Sonnet sometimes line-wraps inside the tag. The regex must use the
  // dotall-equivalent `[\s\S]` form, not `.+?`.
  const r = extractAnyPhotoTag(
    "{{photo: atmosphere | dim listening room\nspeakers glowing\nrecord still spinning}}",
  );
  assertEquals(r?.type, "atmosphere");
  assertEquals(r?.description.includes("\n"), true);
  assertEquals(r?.description.includes("record still spinning"), true);
});

Deno.test("extractAnyPhotoTag: type-only photo tag (no description) still parses", () => {
  // The prompt asks for a description but Claude sometimes drops it. We
  // still want to hand off to the gen pipeline so it can fall back to
  // the character's default scene rather than skipping the photo.
  const r = extractAnyPhotoTag("{{photo: pov}}");
  assertEquals(r?.type, "pov");
  assertEquals(r?.description, "");
});

Deno.test("extractAnyPhotoTag: tolerates whitespace around colon and pipe", () => {
  const r = extractAnyPhotoTag("{{photo:   pov   |   the view  }}");
  assertEquals(r?.type, "pov");
  assertEquals(r?.description, "the view");
});

Deno.test("extractAnyPhotoTag: picks the FIRST tag when multiple are present", () => {
  // Belt-and-suspenders against Claude emitting two tags. Whichever the
  // server picks must be deterministic so the bubble matches the gen.
  const r = extractAnyPhotoTag(
    "{{photo: pov | first}} and also {{selfie: second}}",
  );
  assertEquals(r?.type, "pov");
  assertEquals(r?.description, "first");
});

// ─────────────────────────────────────────────────────────────────────────
// stripSelfieTag — bubble must not leak the tag
// ─────────────────────────────────────────────────────────────────────────

Deno.test("stripSelfieTag: removes the {{photo: ...}} tag from the bubble", () => {
  const stripped = stripSelfieTag(
    "look at this\n{{photo: pov | sunset over the harbour}}",
  );
  assertEquals(stripped.includes("{{photo"), false);
  assertEquals(stripped, "look at this");
});

Deno.test("stripSelfieTag: removes {{selfie: ...}} too", () => {
  const stripped = stripSelfieTag("here I am {{selfie: at the gate}}");
  assertEquals(stripped.includes("{{selfie"), false);
});

Deno.test("stripSelfieTag: leaves track tags alone (different system)", () => {
  // {{track:...}} is the inline-card channel; the bubble keeps it so the
  // client can render the music card. stripSelfieTag must not touch it.
  const stripped = stripSelfieTag("listening to {{track:Alors on danse - Stromae}}");
  assertEquals(stripped.includes("{{track"), true);
});

Deno.test("stripSelfieTag: idempotent on text with no tag", () => {
  assertEquals(stripSelfieTag("plain text"), "plain text");
});
