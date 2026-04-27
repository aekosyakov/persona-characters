// Run with: deno test --allow-env supabase/functions/_shared/llm_provider.test.ts
//
// Pins the provider abstraction. The bug shape these tests pin: the A/B
// test sends macstudiotester through DeepSeek V4 Pro (AtlasCloud) and
// aekosyakov through Gemini 2.5 Flash. Both are OpenAI-format. If the
// translation drifts, characters silently get garbled responses.

Deno.env.set("ANTHROPIC_API_KEY", "test-anth");
Deno.env.set("ATLAS_API_KEY", "test-atlas");
Deno.env.set("GEMINI_API_KEY", "test-gemini");

import { assertEquals } from "jsr:@std/assert@1";
import {
  isAnthropicModel,
  isOverrideModel,
  anthropicToOpenAIMessages,
  parseOpenAIResponse,
} from "./llm_provider.ts";

// ─────────────────────────────────────────────────────────────────────────
// model classification
// ─────────────────────────────────────────────────────────────────────────

Deno.test("isAnthropicModel: claude-* models recognised", () => {
  assertEquals(isAnthropicModel("claude-haiku-4-5-20251001"), true);
  assertEquals(isAnthropicModel("claude-sonnet-4-6"), true);
  assertEquals(isAnthropicModel("claude-opus-4-7"), true);
});

Deno.test("isAnthropicModel: non-claude models rejected", () => {
  assertEquals(isAnthropicModel("deepseek-v4-pro"), false);
  assertEquals(isAnthropicModel("gemini-2.5-flash"), false);
  assertEquals(isAnthropicModel("gpt-4o"), false);
  assertEquals(isAnthropicModel(""), false);
});

Deno.test("isOverrideModel: known overrides", () => {
  assertEquals(isOverrideModel("deepseek-v4-pro"), true);
  assertEquals(isOverrideModel("gemini-2.5-flash"), true);
});

Deno.test("isOverrideModel: unknown / claude rejected", () => {
  assertEquals(isOverrideModel("claude-haiku-4-5-20251001"), false);
  assertEquals(isOverrideModel("hermes-3-70b"), false);
  assertEquals(isOverrideModel(""), false);
});

// ─────────────────────────────────────────────────────────────────────────
// anthropicToOpenAIMessages — content shape conversion
// ─────────────────────────────────────────────────────────────────────────

Deno.test("anthropicToOpenAIMessages: prepends system prompt as 'system' role", () => {
  const out = anthropicToOpenAIMessages("You are X.", []);
  assertEquals(out.length, 1);
  assertEquals(out[0], { role: "system", content: "You are X." });
});

Deno.test("anthropicToOpenAIMessages: string content passes through", () => {
  const out = anthropicToOpenAIMessages("sys", [
    { role: "user", content: "hi" },
    { role: "assistant", content: "hey" },
  ]);
  assertEquals(out.length, 3);
  assertEquals(out[1], { role: "user", content: "hi" });
  assertEquals(out[2], { role: "assistant", content: "hey" });
});

Deno.test("anthropicToOpenAIMessages: array content (text blocks) flattened", () => {
  // Anthropic format with cache_control or multiple text blocks → flatten.
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "text", text: "first " },
        { type: "text", text: "second" },
      ],
    },
  ]);
  assertEquals(out[1].content, "first second");
});

Deno.test("anthropicToOpenAIMessages: image blocks dropped (test cohort is text-only)", () => {
  // We don't translate Anthropic image blocks → OpenAI image_url for the
  // initial test. Photos still go through generate-photo separately.
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "text", text: "look at this" },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "..." } },
      ],
    },
  ]);
  assertEquals(out[1].content, "look at this");
});

Deno.test("anthropicToOpenAIMessages: empty content messages dropped", () => {
  // Defensive: an empty assistant message (e.g. all-image stripped) shouldn't
  // produce a blank turn. OpenAI rejects messages with empty content.
  const out = anthropicToOpenAIMessages("sys", [
    { role: "user", content: "real" },
    { role: "assistant", content: [] },
    { role: "user", content: "next" },
  ]);
  // System + 2 real (the empty one is dropped).
  assertEquals(out.length, 3);
  assertEquals(out[1].role, "user");
  assertEquals(out[2].role, "user");
});

Deno.test("anthropicToOpenAIMessages: roles other than 'user'/'assistant' coerced to 'user'", () => {
  // Defensive — providers reject unknown roles.
  const out = anthropicToOpenAIMessages("sys", [
    { role: "tool", content: "noop" } as { role: string; content: unknown },
  ]);
  assertEquals(out[1].role, "user");
});

// ─────────────────────────────────────────────────────────────────────────
// parseOpenAIResponse — normalise to Anthropic shape
// ─────────────────────────────────────────────────────────────────────────

Deno.test("parseOpenAIResponse: extracts message content + completion_tokens + finish_reason", () => {
  const body = {
    choices: [{
      message: { content: "hello world" },
      finish_reason: "stop",
    }],
    usage: { completion_tokens: 42 },
  };
  const r = parseOpenAIResponse(body);
  assertEquals(r.fullText, "hello world");
  assertEquals(r.tokensUsed, 42);
  assertEquals(r.stopReason, "end_turn"); // OpenAI "stop" → Anthropic "end_turn"
});

Deno.test("parseOpenAIResponse: falls back to output_tokens when completion_tokens missing", () => {
  // Some OpenAI-compat providers use the newer `output_tokens` name.
  const body = {
    choices: [{ message: { content: "x" }, finish_reason: "stop" }],
    usage: { output_tokens: 10 },
  };
  const r = parseOpenAIResponse(body);
  assertEquals(r.tokensUsed, 10);
});

Deno.test("parseOpenAIResponse: maps finish_reason 'length' → 'max_tokens'", () => {
  const body = {
    choices: [{ message: { content: "x" }, finish_reason: "length" }],
    usage: { completion_tokens: 1 },
  };
  assertEquals(parseOpenAIResponse(body).stopReason, "max_tokens");
});

Deno.test("parseOpenAIResponse: handles missing fields without crashing", () => {
  // Defensive: provider shape changes shouldn't crash chat.
  assertEquals(parseOpenAIResponse({}).fullText, "");
  assertEquals(parseOpenAIResponse({}).tokensUsed, 0);
  assertEquals(parseOpenAIResponse({}).stopReason, undefined);
  assertEquals(parseOpenAIResponse(null).fullText, "");
});

Deno.test("parseOpenAIResponse: empty choices array → empty result", () => {
  const r = parseOpenAIResponse({ choices: [] });
  assertEquals(r.fullText, "");
});
