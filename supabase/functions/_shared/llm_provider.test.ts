// Run with: deno test --allow-env supabase/functions/_shared/llm_provider.test.ts
//
// Pins the provider abstraction. The bug shape these tests pin: the A/B
// test sends macstudiotester through DeepSeek V4 Pro (AtlasCloud) and
// aekosyakov through Gemini 2.5 Flash. Both are OpenAI-format. If the
// translation drifts, characters silently get garbled responses.

Deno.env.set("ANTHROPIC_API_KEY", "test-anth");
Deno.env.set("ATLAS_API_KEY", "test-atlas");
Deno.env.set("GEMINI_API_KEY", "test-gemini");

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  isAnthropicModel,
  isOverrideModel,
  anthropicToOpenAIMessages,
  parseOpenAIResponse,
  parseJsonContent,
  parseStructuredOrDegrade,
  callLLMStructured,
  StructuredOutputError,
} from "./llm_provider.ts";
import { CHAT_REPLY_TOOL_NAME } from "./chat_reply_schema.ts";

// ─────────────────────────────────────────────────────────────────────────
// model classification
// ─────────────────────────────────────────────────────────────────────────

Deno.test("isAnthropicModel: claude-* models recognised", () => {
  assertEquals(isAnthropicModel("claude-haiku-4-5-20251001"), true);
  assertEquals(isAnthropicModel("claude-sonnet-4-6"), true);
  assertEquals(isAnthropicModel("claude-opus-4-7"), true);
});

Deno.test("isAnthropicModel: non-claude models rejected", () => {
  assertEquals(isAnthropicModel("gemini-2.5-flash"), false);
  assertEquals(isAnthropicModel("gpt-4o"), false);
  assertEquals(isAnthropicModel(""), false);
});

Deno.test("isOverrideModel: known overrides", () => {
  assertEquals(isOverrideModel("gemini-2.5-flash"), true);
});

Deno.test("isOverrideModel: unknown / claude rejected", () => {
  assertEquals(isOverrideModel("claude-haiku-4-5-20251001"), false);
  assertEquals(isOverrideModel("hermes-3-70b"), false);
  // DeepSeek was removed from PROVIDER_CONFIG 2026-05-07.
  assertEquals(isOverrideModel("deepseek-v3.2"), false);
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

Deno.test("anthropicToOpenAIMessages: image blocks DROPPED when supportsImages=false (DeepSeek)", () => {
  // DeepSeek V3.2 is text-only — image blocks must be silently dropped to
  // avoid 400 on unsupported content shape.
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "text", text: "look at this" },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "..." } },
      ],
    },
  ], { supportsImages: false });
  assertEquals(out[1].content, "look at this");
});

Deno.test("anthropicToOpenAIMessages: image blocks TRANSLATED when supportsImages=true (Gemini)", () => {
  // Real prod issue (2026-04-28): aekosyakov on Gemini path uploaded photos,
  // model never saw them — old flattenContent dropped image blocks for ALL
  // non-Anthropic providers. Gemini 2.5 Flash supports multimodal via
  // OpenAI-compat with `image_url` content blocks. Pin the translation:
  //   Anthropic { type:"image", source:{ type:"base64", media_type, data } }
  //   OpenAI    { type:"image_url", image_url:{ url:"data:<media>;base64,<data>" } }
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "text", text: "look at this" },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "ABC123" } },
      ],
    },
  ], { supportsImages: true });
  // Multi-block content goes as array (not string).
  const userMsg = out[1];
  if (typeof userMsg.content === "string") {
    throw new Error("expected array content for multimodal user message, got string");
  }
  assertEquals(userMsg.content.length, 2);
  assertEquals(userMsg.content[0], { type: "text", text: "look at this" });
  assertEquals(userMsg.content[1], {
    type: "image_url",
    image_url: { url: "data:image/jpeg;base64,ABC123" },
  });
});

Deno.test("anthropicToOpenAIMessages: image-only message with supportsImages=true still produces array", () => {
  // User sends just a photo, no caption. Don't accidentally collapse to empty string.
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data: "X" } },
      ],
    },
  ], { supportsImages: true });
  if (typeof out[1].content === "string") {
    throw new Error("image-only message must be array, not string");
  }
  assertEquals(out[1].content.length, 1);
});

Deno.test("anthropicToOpenAIMessages: defaults to supportsImages=false (safe fallback)", () => {
  // Existing callers that don't pass options should keep image-dropping
  // behavior — text-only providers stay safe by default.
  const out = anthropicToOpenAIMessages("sys", [
    {
      role: "user",
      content: [
        { type: "text", text: "hi" },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "..." } },
      ],
    },
  ]);
  assertEquals(out[1].content, "hi");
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

// ─────────────────────────────────────────────────────────────────────────
// Structured-output path
// ─────────────────────────────────────────────────────────────────────────
//
// callLLMStructured replaces the regex-on-prose pipeline with constrained
// JSON output. Each provider has different wire mechanics; these tests pin
// that we send the right shape to each and parse the right shape back.
// fetch is monkey-patched per test so we never touch the network.

type StubResponse = { status: number; body: unknown; capturedRequest?: { url: string; init: RequestInit } };

function stubFetch(stub: StubResponse): { restore: () => void; getCall: () => { url: string; init: RequestInit } | null } {
  const original = globalThis.fetch;
  let captured: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    captured = { url: String(url), init: init ?? {} };
    return Promise.resolve(
      new Response(typeof stub.body === "string" ? stub.body : JSON.stringify(stub.body), {
        status: stub.status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }) as typeof fetch;
  return {
    restore: () => { globalThis.fetch = original; },
    getCall: () => captured,
  };
}

// ─── Anthropic strict tool_use ──────────────────────────────────────────

Deno.test("callLLMStructured/anthropic: sends tools + tool_choice forcing the schema tool", async () => {
  const stub = stubFetch({
    status: 200,
    body: {
      content: [
        {
          type: "tool_use",
          name: CHAT_REPLY_TOOL_NAME,
          input: {
            message: "hey",
            photo: { type: "none", caption: "" },
            suggestions: [{ text: "hi back", type: "text" }],
          },
        },
      ],
      usage: { output_tokens: 12 },
      stop_reason: "tool_use",
    },
  });
  try {
    const r = await callLLMStructured({
      model: "claude-haiku-4-5-20251001",
      maxTokens: 300,
      systemPrompt: "you are X",
      messages: [{ role: "user", content: "hi" }],
    });
    assertEquals(r.parsed.message, "hey");
    assertEquals(r.parsed.photo.type, "none");
    assertEquals(r.parsed.suggestions.length, 1);
    assertEquals(r.tokensUsed, 12);
    assertEquals(r.stopReason, "tool_use");

    // Verify wire shape — what we SEND matters as much as what we get back.
    const call = stub.getCall();
    if (!call) throw new Error("fetch wasn't called");
    assertEquals(call.url, "https://api.anthropic.com/v1/messages");
    const sentBody = JSON.parse(call.init.body as string);
    assertEquals(Array.isArray(sentBody.tools), true);
    assertEquals(sentBody.tools[0].name, CHAT_REPLY_TOOL_NAME);
    // tool_choice: "any" pinned (NOT "tool" with name) — empirical probe
    // 2026-04-27 found forced tool_choice scored 15/16 with one empty-sugs
    // case, while "any" scored 16/16. Single tool defined, so "any" still
    // forces THAT tool but with better suggestion quality.
    assertEquals(sentBody.tool_choice, { type: "any" });
    // System prompt with cache_control breakpoint — preserved across the refactor.
    assertEquals(sentBody.system[0].cache_control, { type: "ephemeral" });
  } finally {
    stub.restore();
  }
});

Deno.test("callLLMStructured/anthropic: missing tool_use block → StructuredOutputError", async () => {
  // Pre-refactor bug shape we're explicitly preventing: Anthropic occasionally
  // returns a plain text block on simple turns even with tool_choice forcing.
  // We must NOT silently fall through to "" — caller needs to handle.
  const stub = stubFetch({
    status: 200,
    body: {
      content: [{ type: "text", text: "hi there" }],
      usage: { output_tokens: 3 },
      stop_reason: "end_turn",
    },
  });
  try {
    await assertRejects(
      () => callLLMStructured({
        model: "claude-haiku-4-5-20251001",
        maxTokens: 300,
        systemPrompt: "x",
        messages: [{ role: "user", content: "hi" }],
      }),
      StructuredOutputError,
    );
  } finally {
    stub.restore();
  }
});

// ─── OpenAI-compat json_schema (Gemini path) ────────────────────────────

Deno.test("callLLMStructured/gemini: sends response_format json_schema strict", async () => {
  const reply = {
    message: "hej",
    photo: { type: "selfie", caption: "balcony view", subject: "me on the balcony" },
    suggestions: [
      { text: "show more", type: "photo" },
      { text: "cool", type: "text" },
    ],
  };
  const stub = stubFetch({
    status: 200,
    body: {
      choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: "stop" }],
      usage: { completion_tokens: 30 },
    },
  });
  try {
    const r = await callLLMStructured({
      model: "gemini-2.5-flash",
      maxTokens: 300,
      systemPrompt: "you are X",
      messages: [{ role: "user", content: "hi" }],
    });
    assertEquals(r.parsed.message, "hej");
    assertEquals(r.parsed.photo.type, "selfie");
    assertEquals(r.parsed.photo.caption, "balcony view");
    assertEquals(r.parsed.suggestions[0].type, "photo");
    assertEquals(r.tokensUsed, 30);
    assertEquals(r.stopReason, "end_turn");

    const call = stub.getCall();
    if (!call) throw new Error("fetch wasn't called");
    const sentBody = JSON.parse(call.init.body as string);
    assertEquals(sentBody.response_format.type, "json_schema");
    assertEquals(sentBody.response_format.json_schema.name, CHAT_REPLY_TOOL_NAME);
    assertEquals(sentBody.response_format.json_schema.strict, true);
  } finally {
    stub.restore();
  }
});

// ─── parseStructuredOrDegrade — unit-tested directly ───────────────────
// These used to be tested via the DeepSeek route on the assumption that
// vendor==='deepseek' bypassed the Haiku fallback. The bypass was removed
// 2026-05-07 (DeepSeek users were seeing 57 % of restyle turns degrade
// silently with empty suggestions; the safety-net fallback now applies to
// every non-Anthropic provider). Test the parser directly so we still pin
// the recovery behavior without coupling to which providers do/don't
// trigger fallback.

Deno.test("parseStructuredOrDegrade: TRUNCATED JSON extracts message field, doesn't dump raw JSON", () => {
  // Real prod failure 2026-04-28: provider truncated mid-suggestion under
  // Cyrillic-heavy reply, max_tokens exhausted. Old graceful-degrade
  // dumped the WHOLE truncated JSON string as the chat bubble — user
  // saw raw `{ "message": "..." "suggestions": [...]` in the bubble.
  // Behavior pinned: extract just the message field, drop the rest.
  const truncated = `{ "message": "Мобильные приложения, круто!\\nA какие именно?", "photo": { "subject": "", "type": "none", "caption": "" }, "suggestions": [ { "text": "Что за Jungle?", "type": "music" }, { "text": "Про Röyksopp", "type": "music"`;
  const r = parseStructuredOrDegrade(
    { choices: [{ message: { content: truncated } }] },
    "deepseek",
    700,
    "max_tokens",
  );
  // Recovered message is just the message field (with \n unescaped),
  // NOT the full truncated JSON.
  assertEquals(r.parsed.message, "Мобильные приложения, круто!\nA какие именно?");
  assertEquals(r.parsed.photo.type, "none");
  assertEquals(r.parsed.suggestions.length, 0);
  const raw = r.raw as { _degraded?: boolean; _shape?: string };
  assertEquals(raw?._degraded, true);
  assertEquals(raw?._shape, "truncated_json");
});

Deno.test("parseStructuredOrDegrade: TRUNCATED JSON with no closing quote on message — partial recovery", () => {
  // Even worse: model truncated WHILE writing the message field itself.
  // Recover whatever was written before the cut. Better than empty.
  const truncated = `{ "message": "Мобильные приложения, круто! A какие имен`;
  const r = parseStructuredOrDegrade(
    { choices: [{ message: { content: truncated } }] },
    "deepseek",
    700,
    "max_tokens",
  );
  assertEquals(r.parsed.message, "Мобильные приложения, круто! A какие имен");
});

Deno.test("parseStructuredOrDegrade: prose response degrades to message — no 500", () => {
  // Real prod failure (2026-04-27): DeepSeek V3.2 with Vampire/Poet style
  // ignores response_format=json_object and writes Russian poetry. Pre-fix
  // the JSON parser threw → UNHANDLED_500 → user saw "Internal server
  // error" toast. Post-fix: prose lives in `parsed.message`, photo+sugs
  // empty, no thrown error. Degraded UX (no chips this turn) > 500 error.
  const prose = "у перил канала, смотрю как свет умирает в воде 🖤";
  const r = parseStructuredOrDegrade(
    { choices: [{ message: { content: prose } }] },
    "deepseek",
    30,
    "stop",
  );
  assertEquals(r.parsed.message, prose);
  assertEquals(r.parsed.photo.type, "none");
  assertEquals(r.parsed.suggestions.length, 0);
  // Raw is wrapped with _degraded marker so observability/logs can spot it.
  const raw = r.raw as { _degraded?: boolean };
  assertEquals(raw?._degraded, true);
});

Deno.test("callLLMStructured/gemini: degraded prose triggers Haiku fallback (the safety net)", async () => {
  // Gemini occasionally ignores response_format on heavy stylistic
  // prompts (Vampire/Poet) and writes prose. Pre-2026-05-07 only Gemini
  // hit this fallback; after the DeepSeek-vendor exclusion was removed
  // the path is uniform across every non-Anthropic provider. Stub
  // returns prose for Gemini and a valid tool_use for Anthropic — assert
  // the fallback's reply is what surfaces.
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = ((url: string | URL | Request) => {
    calls += 1;
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "raw poetry, no JSON" }, finish_reason: "stop" }],
            usage: { completion_tokens: 30 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (u.includes("api.anthropic.com")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            content: [
              {
                type: "tool_use",
                name: CHAT_REPLY_TOOL_NAME,
                input: {
                  message: "fallback worked",
                  photo: { type: "none", caption: "", subject: "" },
                  suggestions: [{ text: "ok cool", type: "text" }],
                },
              },
            ],
            usage: { output_tokens: 50 },
            stop_reason: "tool_use",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.reject(new Error(`unstubbed fetch: ${u}`));
  }) as typeof fetch;
  try {
    const r = await callLLMStructured({
      model: "gemini-2.5-flash",
      maxTokens: 300,
      systemPrompt: "x",
      messages: [{ role: "user", content: "hi" }],
    });
    assertEquals(r.parsed.message, "fallback worked");
    assertEquals(r.parsed.suggestions.length, 1);
    if (calls < 2) throw new Error(`expected ≥2 fetches (primary+fallback), got ${calls}`);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("callLLMStructured/gemini: empty content → empty parsed reply (no throw)", async () => {
  // Defensive: provider returns 200 with no content. Used to crash on
  // JSON.parse(""); now returns a defensible empty reply. Note: empty
  // content bypasses parseStructuredOrDegrade's degrade marker (it
  // distinguishes "no content" from "wrong content"), so the Haiku
  // fallback does NOT fire on this exact shape. That matches the prod
  // behavior: empty completion → degrade-but-don't-retry, since a retry
  // is unlikely to help and we don't want to double the cost on quiet
  // turns.
  const stub = stubFetch({
    status: 200,
    body: {
      choices: [{ message: { content: "" }, finish_reason: "stop" }],
      usage: { completion_tokens: 0 },
    },
  });
  try {
    const r = await callLLMStructured({
      model: "gemini-2.5-flash",
      maxTokens: 300,
      systemPrompt: "x",
      messages: [{ role: "user", content: "hi" }],
    });
    assertEquals(r.parsed.message, "");
    assertEquals(r.parsed.photo.type, "none");
    assertEquals(r.parsed.suggestions.length, 0);
  } finally {
    stub.restore();
  }
});

Deno.test("parseStructuredOrDegrade: prose response degrades gracefully (provider-agnostic)", () => {
  // Direct unit test now that parseStructuredOrDegrade is exported. The
  // previous version routed through callLLMStructured/deepseek; that's no
  // longer a useful proxy because every non-Anthropic degrade now triggers
  // the Haiku fallback (see the dedicated regression test above).
  const prose = "Here is something pretty without any JSON wrapper at all";
  const r = parseStructuredOrDegrade(
    { choices: [{ message: { content: prose } }] },
    "deepseek",
    12,
    "stop",
  );
  assertEquals(r.parsed.message, prose);
  assertEquals(r.parsed.photo.type, "none");
});

// ─── parseJsonContent — defensive markdown-fence stripping ──────────────

Deno.test("parseJsonContent: strips ```json fences some providers add despite response_format", () => {
  const body = {
    choices: [{ message: { content: '```json\n{"message":"x","photo":{"type":"none","caption":""},"suggestions":[]}\n```' } }],
  };
  const r = parseJsonContent(body, "test") as { message: string };
  assertEquals(r.message, "x");
});

Deno.test("parseJsonContent: empty content → null (validate fills defaults)", () => {
  assertEquals(parseJsonContent({ choices: [{ message: { content: "" } }] }, "test"), null);
  assertEquals(parseJsonContent({ choices: [] }, "test"), null);
  assertEquals(parseJsonContent(null, "test"), null);
});

Deno.test("parseJsonContent: bad JSON throws StructuredOutputError with provider tag", () => {
  let caught: unknown;
  try {
    parseJsonContent({ choices: [{ message: { content: "{not json" } }] }, "deepseek");
  } catch (e) {
    caught = e;
  }
  if (!(caught instanceof StructuredOutputError)) {
    throw new Error("expected StructuredOutputError");
  }
  assertEquals(caught.provider, "deepseek");
});
