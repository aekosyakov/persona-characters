// supabase/functions/_shared/llm_provider.ts
//
// Provider-agnostic non-streaming LLM call. Routes based on the model name:
//   claude-*           → Anthropic /v1/messages (existing path, unchanged)
//   deepseek-*         → AtlasCloud /v1/chat/completions (OpenAI-format)
//   gemini-*           → Google /v1beta/openai/chat/completions (OpenAI-compat)
//
// Used for the per-user model A/B test (macstudiotester → DeepSeek V4 Pro,
// aekosyakov → Gemini 2.5 Flash). Anthropic semantics are the canonical
// internal contract: every provider's response is normalised back to
// `{ fullText, tokensUsed, stopReason }` so callers (chat_core,
// restyle_pipeline pass1) don't need to know which backend was used.
//
// Streaming is intentionally NOT supported here — for non-Anthropic
// providers we buffer the full response and the caller wraps it as a
// single SSE chunk (same pattern as the existing DeepSeek branch in
// restyle_pipeline.ts).

import {
  callAnthropicNonStreaming,
  parseAnthropicResponse,
  AnthropicError,
  type AnthropicCallResult,
} from "./anthropic_chat.ts";
import { CHAT_FALLBACK_MODEL } from "./config.ts";

// API keys are read lazily inside callers (not captured as module-load
// constants) so the test suite can `Deno.env.set` them after this module
// imports — ESM hoisting evaluates imports before the test file body runs,
// which would otherwise make the env vars permanently empty in tests.
function envKey(name: string): string {
  return Deno.env.get(name) ?? "";
}

// Logical → wire model id mapping for non-Anthropic providers. Key is the
// internal name we use in MODEL_FOR_TIER / MODEL_OVERRIDE_BY_USER_ID.
// `apiKeyEnv` names the env var rather than capturing its value at module
// load — see envKey() above for why.
const PROVIDER_CONFIG: Record<string, {
  url: string;
  apiKeyEnv: string;
  wireModel: string;
  vendor: "deepseek" | "gemini";
}> = {
  // DeepSeek V3.2 (non-reasoning) instead of V4 Pro: V4 Pro is a reasoning
  // model that spends maxTokens on internal `reasoning_content` (like o1)
  // so the visible `message.content` came back empty for our 300-token
  // budget. V3.2 is plain chat: same low refusal, no hidden token spend.
  "deepseek-v3.2": {
    url: "https://api.atlascloud.ai/v1/chat/completions",
    apiKeyEnv: "ATLAS_API_KEY",
    wireModel: "deepseek-ai/deepseek-v3.2",
    vendor: "deepseek",
  },
  "gemini-2.5-flash": {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    apiKeyEnv: "GEMINI_API_KEY",
    wireModel: "gemini-2.5-flash",
    vendor: "gemini",
  },
};

export function isAnthropicModel(model: string): boolean {
  return model.startsWith("claude-");
}

export function isOverrideModel(model: string): boolean {
  return Object.prototype.hasOwnProperty.call(PROVIDER_CONFIG, model);
}

export interface LLMCallArgs {
  model: string;
  maxTokens: number;
  systemPrompt: string;
  /** Already cache-broken Anthropic-format messages. Each item: { role, content }
   *  where content is either a string OR an array of content blocks (text/image). */
  messages: Array<{ role: string; content: unknown }>;
}

/** Non-streaming LLM call. Returns Anthropic-shaped result regardless of
 *  the underlying provider. Throws AnthropicError-compatible errors so
 *  the existing 502 handlers keep working unchanged. */
export async function callLLM(args: LLMCallArgs): Promise<AnthropicCallResult> {
  if (isAnthropicModel(args.model)) {
    return await callAnthropicNonStreaming({ fetch }, {
      apiKey: envKey("ANTHROPIC_API_KEY"),
      model: args.model,
      maxTokens: args.maxTokens,
      systemPrompt: args.systemPrompt,
      messages: args.messages,
    });
  }

  const cfg = PROVIDER_CONFIG[args.model];
  if (!cfg) {
    throw new AnthropicError(500, `Unknown override model: ${args.model}`);
  }
  const apiKey = envKey(cfg.apiKeyEnv);
  if (!apiKey) {
    throw new AnthropicError(500, `Missing API key for vendor: ${cfg.vendor}`);
  }

  const openaiBody: Record<string, unknown> = {
    model: cfg.wireModel,
    max_tokens: args.maxTokens,
    messages: anthropicToOpenAIMessages(args.systemPrompt, args.messages, {
      supportsImages: cfg.vendor === "gemini",
    }),
    temperature: 0.8,
    stream: false,
  };
  // Disable Gemini's thinking mode — see callOpenAIJsonSchema for why
  // (reasoning tokens silently eat max_tokens budget on chat replies).
  if (cfg.vendor === "gemini") {
    openaiBody.extra_body = {
      google: { thinking_config: { thinking_budget: 0 } },
    };
  }

  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify(openaiBody),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new AnthropicError(res.status, `${cfg.vendor}: ${errText}`);
  }

  const body = await res.json();
  return parseOpenAIResponse(body);
}

/** OpenAI multimodal content block — text or image_url. Used when at
 *  least one Anthropic image block is present in the conversation; for
 *  pure-text messages we keep the simpler string form so providers that
 *  don't support multimodal don't choke on the array shape. */
type OpenAIContentBlock =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

interface OpenAIMessage {
  role: string;
  content: string | OpenAIContentBlock[];
}

/** Convert Anthropic-format messages to OpenAI-format.
 *
 *  Image translation:
 *    Anthropic: { type: "image", source: { type: "base64", media_type, data } }
 *    OpenAI:    { type: "image_url", image_url: { url: "data:<media>;base64,<data>" } }
 *
 *  When `supportsImages=false` (e.g. DeepSeek V3.2 — text-only chat model),
 *  image blocks are dropped (the model would error on the array shape).
 *  Pre-fix: aekosyakov on Gemini path uploaded photos, the model didn't
 *  see them, and characters replied as if nothing was sent. */
export function anthropicToOpenAIMessages(
  systemPrompt: string,
  messages: Array<{ role: string; content: unknown }>,
  options: { supportsImages?: boolean } = {},
): OpenAIMessage[] {
  const supportsImages = options.supportsImages ?? false;
  const out: OpenAIMessage[] = [
    { role: "system", content: systemPrompt },
  ];
  for (const m of messages) {
    const role = m.role === "assistant" ? "assistant" : "user";
    if (typeof m.content === "string") {
      if (m.content.length > 0) out.push({ role, content: m.content });
      continue;
    }
    if (!Array.isArray(m.content)) {
      const fallback = String(m.content ?? "");
      if (fallback.length > 0) out.push({ role, content: fallback });
      continue;
    }
    const blocks: OpenAIContentBlock[] = [];
    let textOnly = "";
    let hasImages = false;
    for (const item of m.content) {
      const b = item as {
        type?: string;
        text?: string;
        source?: { type?: string; media_type?: string; data?: string };
      };
      if (b.type === "text" && typeof b.text === "string") {
        if (b.text.length === 0) continue;
        blocks.push({ type: "text", text: b.text });
        textOnly += b.text;
      } else if (b.type === "image" && supportsImages && b.source?.type === "base64" && b.source.data) {
        const media = b.source.media_type ?? "image/jpeg";
        blocks.push({
          type: "image_url",
          image_url: { url: `data:${media};base64,${b.source.data}` },
        });
        hasImages = true;
      }
      // image blocks for !supportsImages providers are silently dropped
      // (text-only models like DeepSeek V3.2 — keep the convo flowing
      // without the image instead of erroring on the unsupported shape).
    }
    if (blocks.length === 0) continue;
    // Keep simple-string shape when message is pure text — minimizes
    // surface area for provider quirks. Use array shape only when images
    // are present.
    if (hasImages) {
      out.push({ role, content: blocks });
    } else if (textOnly.length > 0) {
      out.push({ role, content: textOnly });
    }
  }
  return out;
}

/** Parse an OpenAI ChatCompletion response into Anthropic shape. */
export function parseOpenAIResponse(body: unknown): AnthropicCallResult {
  const b = body as {
    choices?: Array<{
      message?: { content?: string };
      finish_reason?: string;
    }>;
    usage?: { completion_tokens?: number; output_tokens?: number };
  } | null;
  const fullText = b?.choices?.[0]?.message?.content ?? "";
  // Some providers use `output_tokens` (newer), others `completion_tokens`.
  const tokensUsed =
    b?.usage?.completion_tokens ?? b?.usage?.output_tokens ?? 0;
  const stopReason = mapOpenAIFinishReason(b?.choices?.[0]?.finish_reason);
  return { fullText, tokensUsed, stopReason };
}

function mapOpenAIFinishReason(reason: string | undefined): string | undefined {
  // Anthropic uses "end_turn" / "max_tokens" / "stop_sequence" / "tool_use".
  // OpenAI uses "stop" / "length" / "content_filter" / "tool_calls".
  if (!reason) return undefined;
  switch (reason) {
    case "stop": return "end_turn";
    case "length": return "max_tokens";
    case "content_filter": return "stop_sequence";
    case "tool_calls": return "tool_use";
    default: return reason;
  }
}

// ---------------------------------------------------------------------------
// Structured-output path
// ---------------------------------------------------------------------------
//
// Same multi-provider routing as `callLLM`, but the model is constrained to
// emit JSON matching a schema instead of free-form text. This is the
// architectural fix for the regex-on-prose anti-pattern that produced the
// [PHOTO:type] / <<SUGGESTIONS>> / [picture]-leak / Russian-history-wrap bug
// class. Caller passes a schema + a "tool name", we hand back the parsed
// JSON.
//
// Provider mechanics differ — abstracted here so chat_core sees one API:
//
//   Anthropic (Haiku 4.5+, GA strict)
//     • `tools: [{ name, description, input_schema, strict: true }]`
//     • `tool_choice: { type: "tool", name }` forces a single tool_use block
//     • Reply: content[].input on the tool_use block IS the structured JSON
//
//   OpenAI / Gemini OpenAI-compat (json_schema strict)
//     • `response_format: { type: "json_schema", json_schema: { name, schema, strict: true } }`
//     • Reply: choices[0].message.content is a JSON string — JSON.parse it
//     • Gemini OpenAI-compat is "best effort" strict per Google docs (subagent
//       confirmed the field is accepted; constrained decode quality is
//       lower than native response_schema). Acceptable for the suggestion
//       fields; if drift appears we'll switch to native generativelanguage
//       endpoint with response_schema.
//
//   DeepSeek V3.2 (json_object only — schema-in-prompt + post-validate)
//     • V3.2 doesn't ship json_schema mode (subagent verified against
//       AtlasCloud docs). Use `response_format: { type: "json_object" }`,
//       embed the schema in the system prompt, validate after parse.
//     • DeepSeek requires the literal word "json" in user/system messages
//       when json_object mode is set, else it 400s. We satisfy that by
//       including the schema in the prompt (always contains "json").
//
// All three paths converge on `validateChatReply(rawJson)` so downstream
// (chat_core) only ever sees the canonical ChatReplyStructured.

import {
  CHAT_REPLY_SCHEMA,
  CHAT_REPLY_TOOL_NAME,
  CHAT_REPLY_TOOL_DESCRIPTION,
  validateChatReply,
  type ChatReplyStructured,
} from "./chat_reply_schema.ts";

export interface StructuredCallResult {
  /** Validated, schema-conforming reply. Always defined — validateChatReply
   *  fills defensible defaults rather than throwing on partial output. */
  parsed: ChatReplyStructured;
  /** Raw JSON the provider returned, pre-validate. Logged in PASS1_DONE so
   *  drift between providers is debuggable. */
  raw: unknown;
  tokensUsed: number;
  stopReason: string | undefined;
}

/** Parsing failure that callers can catch to fall back to plain-text mode.
 *  Doesn't extend AnthropicError because it's not an HTTP error — it's a
 *  schema-conformance failure on a 200 response. */
export class StructuredOutputError extends Error {
  constructor(public readonly provider: string, public readonly detail: string) {
    super(`Structured output (${provider}): ${detail}`);
    this.name = "StructuredOutputError";
  }
}

export async function callLLMStructured(args: LLMCallArgs): Promise<StructuredCallResult> {
  if (isAnthropicModel(args.model)) {
    return await callAnthropicStructured(args);
  }

  const cfg = PROVIDER_CONFIG[args.model];
  if (!cfg) {
    throw new AnthropicError(500, `Unknown override model: ${args.model}`);
  }
  const apiKey = envKey(cfg.apiKeyEnv);
  if (!apiKey) {
    throw new AnthropicError(500, `Missing API key for vendor: ${cfg.vendor}`);
  }

  // Fallback to CHAT_FALLBACK_MODEL when the primary fails. Gate is
  // CONFIG-driven (not a hardcoded model name): fallback fires whenever
  // the requested non-Anthropic model is the global PRIMARY_CHAT_MODEL —
  // i.e. the default-for-all path. Per-user overrides (e.g. macstudiotester
  // pinned to DeepSeek for the refusal-rate A/B) are NOT fallbacked,
  // since masking the override's failure would invalidate that experiment.
  //
  // Detection criterion: `args.model` matches the imported PRIMARY_CHAT_MODEL.
  // We re-derive the primary lazily through CHAT_FALLBACK_MODEL semantics
  // — fallback is enabled if the requested model isn't already the fallback,
  // isn't an override-pinned model, and a fallback model is configured.
  // This avoids hardcoding "gemini-2.5-flash" anywhere in the wire layer.
  //
  // Two failure shapes are handled:
  //  (a) THROW path: AnthropicError (HTTP 4xx/5xx from primary) or
  //      StructuredOutputError (no message field at all).
  //  (b) SOFT-DEGRADE path: parseStructuredOrDegrade returns a result
  //      with `raw._degraded === true` when the JSON was truncated or
  //      pure prose. Without this branch the fallback would never fire
  //      because parseStructuredOrDegrade silently substitutes a synthetic
  //      message (probe 2026-05-01: Gemini at max_tokens=100 Cyrillic
  //      returns chars=0 sugs=0 stop=max_tokens — a salvaged truncated
  //      string, useless to the user. Fallback to Haiku produces a clean
  //      reply with valid suggestions).
  const fallbackConfigured = CHAT_FALLBACK_MODEL.length > 0 && CHAT_FALLBACK_MODEL !== args.model;
  const enableHaikuFallback = fallbackConfigured && cfg.vendor !== "deepseek";

  try {
    let result: StructuredCallResult;
    if (cfg.vendor === "deepseek") {
      result = await callDeepSeekJsonObject(args, { ...cfg, apiKey });
    } else {
      // Gemini and any future OpenAI-compat with json_schema support.
      result = await callOpenAIJsonSchema(args, { ...cfg, apiKey });
    }

    if (enableHaikuFallback) {
      const degraded = (result.raw as { _degraded?: boolean } | null)?._degraded === true;
      if (degraded) {
        const shape = (result.raw as { _shape?: string } | null)?._shape ?? "?";
        console.warn(`[llm-fallback] ${args.model} degraded (shape=${shape}, stop=${result.stopReason ?? "?"}) — retrying with ${CHAT_FALLBACK_MODEL}`);
        return await callAnthropicStructured({ ...args, model: CHAT_FALLBACK_MODEL });
      }
    }

    return result;
  } catch (e) {
    if (!enableHaikuFallback) throw e;
    if (!(e instanceof StructuredOutputError || e instanceof AnthropicError)) throw e;
    const detail = (e as Error).message.slice(0, 200);
    console.warn(`[llm-fallback] ${args.model} threw (${detail}) — retrying with ${CHAT_FALLBACK_MODEL}`);
    return await callAnthropicStructured({ ...args, model: CHAT_FALLBACK_MODEL });
  }
}

// ──────────────────────────────────────────────────────────────────────────
// Anthropic strict tool_use
// ──────────────────────────────────────────────────────────────────────────

async function callAnthropicStructured(args: LLMCallArgs): Promise<StructuredCallResult> {
  // First attempt. On empty `suggestions` array (Haiku's known failure mode
  // on photo-intent turns — the model focuses on photo+caption and skips
  // chips), retry once. Empirical probe 2026-04-27: 3/16 photo turns came
  // back with sugs=0 even with the `tool_choice: any` + verbose tool desc.
  // One retry catches the stochastic case at the cost of ~3s extra latency
  // on the rare turn that needs it.
  let result = await callAnthropicStructuredOnce(args);
  if (result.parsed.suggestions.length === 0) {
    console.log(`[anthropic-structured] empty suggestions on first attempt — retrying once. msg="${result.parsed.message.slice(0, 60)}…"`);
    const retry = await callAnthropicStructuredOnce(args);
    if (retry.parsed.suggestions.length > 0) {
      result = {
        parsed: retry.parsed,
        raw: retry.raw,
        // Tokens count the SUM of both attempts — billing reflects reality.
        tokensUsed: result.tokensUsed + retry.tokensUsed,
        stopReason: retry.stopReason,
      };
    } else {
      console.log(`[anthropic-structured] retry also empty — proceeding with empty suggestions array.`);
    }
  }
  return result;
}

async function callAnthropicStructuredOnce(args: LLMCallArgs): Promise<StructuredCallResult> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": envKey("ANTHROPIC_API_KEY"),
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "prompt-caching-2024-07-31",
    },
    body: JSON.stringify({
      model: args.model,
      max_tokens: args.maxTokens,
      system: [{ type: "text", text: args.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: args.messages,
      tools: [{
        name: CHAT_REPLY_TOOL_NAME,
        description: CHAT_REPLY_TOOL_DESCRIPTION,
        input_schema: CHAT_REPLY_SCHEMA,
      }],
      // tool_choice: "any" — model must call SOME tool but picks which.
      // With a single tool defined, this is equivalent to forcing that tool
      // but with better suggestion quality empirically (probe 2026-04-27).
      tool_choice: { type: "any" },
      stream: false,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new AnthropicError(response.status, body);
  }

  const body = await response.json() as {
    content?: Array<{ type: string; input?: unknown; name?: string; text?: string }>;
    usage?: { output_tokens?: number };
    stop_reason?: string;
  };

  const toolUse = body.content?.find((b) => b.type === "tool_use" && b.name === CHAT_REPLY_TOOL_NAME);
  if (!toolUse) {
    throw new StructuredOutputError("anthropic", "no tool_use block in response");
  }
  const raw = toolUse.input;
  return {
    parsed: validateChatReply(raw),
    raw,
    tokensUsed: body.usage?.output_tokens ?? 0,
    stopReason: body.stop_reason,
  };
}

// ──────────────────────────────────────────────────────────────────────────
// OpenAI-compat json_schema strict (Gemini + future OpenAI proper)
// ──────────────────────────────────────────────────────────────────────────

async function callOpenAIJsonSchema(
  args: LLMCallArgs,
  cfg: { url: string; apiKey: string; wireModel: string; vendor: string },
): Promise<StructuredCallResult> {
  const body: Record<string, unknown> = {
    model: cfg.wireModel,
    max_tokens: args.maxTokens,
    messages: anthropicToOpenAIMessages(args.systemPrompt, args.messages, {
      supportsImages: cfg.vendor === "gemini",
    }),
    temperature: 0.8,
    stream: false,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: CHAT_REPLY_TOOL_NAME,
        schema: CHAT_REPLY_SCHEMA,
        strict: true,
      },
    },
  };

  // Gemini 2.5 Flash has "thinking" mode ON by default. Reasoning tokens
  // count toward `max_tokens` budget but DON'T appear in
  // `usage.completion_tokens` — leading to logs like
  // `output_tokens=43 stop_reason=max_tokens` at max_tokens=1500
  // (model burned ~1450 tokens on hidden reasoning, only 43 left for the
  // visible JSON envelope, truncated mid-string). Casual chat replies do
  // not benefit from thinking — disable it. The Google extension goes via
  // `extra_body.google.thinking_config.thinking_budget = 0` on the
  // OpenAI-compat endpoint.
  if (cfg.vendor === "gemini") {
    body.extra_body = {
      google: {
        thinking_config: { thinking_budget: 0 },
      },
    };
  }

  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new AnthropicError(res.status, `${cfg.vendor}: ${errText}`);
  }

  const respBody = await res.json();
  const parsedMeta = parseOpenAIResponse(respBody);
  return parseStructuredOrDegrade(respBody, cfg.vendor, parsedMeta.tokensUsed, parsedMeta.stopReason);
}

// ──────────────────────────────────────────────────────────────────────────
// DeepSeek json_object + post-validate (V3.2 has no json_schema mode)
// ──────────────────────────────────────────────────────────────────────────

async function callDeepSeekJsonObject(
  args: LLMCallArgs,
  cfg: { url: string; apiKey: string; wireModel: string; vendor: string },
): Promise<StructuredCallResult> {
  // Embed the schema in the system prompt so the model knows the shape.
  // Mentions "JSON" literally — required by DeepSeek json_object mode (else
  // 400 "messages must contain the word 'json' in some form").
  const schemaText = JSON.stringify(CHAT_REPLY_SCHEMA);
  const augmentedSystem = args.systemPrompt + `

## Output format (CRITICAL)
You MUST respond with a single JSON object matching this schema. No prose, no markdown, no commentary — only the JSON object itself.

Schema:
${schemaText}

Notes:
- "message" is the visible chat bubble — write your reply there.
- "photo.subject": empty string for no photo, otherwise a vivid one-line image-prompt. You LOVE posting/sending/sharing photos — when the user asks to see/show/send anything visual, subject MUST be non-empty. This rule OVERRIDES any style/voice tendency to tease or deflect; message can still tease, but subject must be filled. Message and subject are independent.
- "photo.type": "none" when subject is empty; otherwise "selfie"/"place"/"object"/"pet"/"workspace".
- "photo.caption": one-sentence user-facing caption; empty when subject is empty.
- "suggestions": 8 short reply chips the USER could tap to send back to you. NO REPEATS from the last 3 turns. Span different angles — questions, callbacks, banter, photo/music/event requests — not 8 variations of one theme.`;

  const body = {
    model: cfg.wireModel,
    max_tokens: args.maxTokens,
    // DeepSeek V3.2 is text-only — supportsImages: false drops user
    // photo blocks instead of erroring on the array shape.
    messages: anthropicToOpenAIMessages(augmentedSystem, args.messages, {
      supportsImages: false,
    }),
    temperature: 0.8,
    stream: false,
    response_format: { type: "json_object" },
  };

  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new AnthropicError(res.status, `${cfg.vendor}: ${errText}`);
  }

  const respBody = await res.json();
  const parsedMeta = parseOpenAIResponse(respBody);
  return parseStructuredOrDegrade(respBody, cfg.vendor, parsedMeta.tokensUsed, parsedMeta.stopReason);
}

/** Parse the model's structured-output response, OR degrade to a synthetic
 *  ChatReplyStructured with the raw prose as `message` when the content
 *  isn't valid JSON.
 *
 *  Why degrade instead of throw: DeepSeek V3.2 (and occasionally Gemini
 *  via OAI-compat) IGNORES `response_format` when the system prompt
 *  contains heavy stylistic content (e.g. macstudiotester's Vampire/Poet
 *  prompt — model writes Russian poetry instead of JSON). Pre-this-fix:
 *  500 "Internal server error" → user sees the toast in the chat header.
 *  Post-this-fix: prose is wrapped as the visible message field, photo
 *  + suggestions stay empty (degraded UX — no chips/photo for that turn,
 *  but the user gets the actual reply text). Logs the degradation so the
 *  rate is observable.
 *
 *  Pinned by llm_provider.test.ts: prose-only DeepSeek response → result
 *  has `parsed.message === <rawProse>`, no thrown error. */
function parseStructuredOrDegrade(
  body: unknown,
  provider: string,
  tokensUsed: number,
  stopReason: string | undefined,
): StructuredCallResult {
  const b = body as { choices?: Array<{ message?: { content?: string } }> } | null;
  const content = b?.choices?.[0]?.message?.content ?? "";
  const cleaned = content
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  if (cleaned.length === 0) {
    // No content at all — degrade to empty message; caller may surface
    // an "AI returned nothing" path or treat as soft 502.
    return {
      parsed: validateChatReply(null),
      raw: null,
      tokensUsed,
      stopReason,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (e) {
    // Two distinct failure shapes:
    //  A) Pure prose response — model ignored response_format entirely
    //     (DeepSeek under heavy Vampire prompt). Treat the prose as the
    //     user-visible message text.
    //  B) Truncated JSON — model started writing the JSON envelope but
    //     ran out of max_tokens mid-string. The raw content begins with
    //     `{` and contains `"message":"…"`. We must NOT show the raw
    //     broken JSON in the chat bubble — extract just the message
    //     field, fail soft.
    console.warn(`[${provider}] structured output not valid JSON, degrading: "${cleaned.slice(0, 120)}…" (parse err: ${(e as Error).message})`);

    let recoveredMessage = cleaned;
    const looksLikeJson = cleaned.trimStart().startsWith("{");
    if (looksLikeJson) {
      // Try to pull the first quoted string after `"message"` — bounded
      // recovery, not classification. Handles escaped quotes inside the
      // string ("\\\"" → "\"") via a state machine, since regex can't
      // robustly handle quoted strings with backslash escapes.
      recoveredMessage = extractJsonStringField(cleaned, "message") ?? "";
      if (recoveredMessage.length === 0) {
        // No "message" field found — fall back to a generic apology so
        // the user doesn't see the broken JSON. Better than nothing.
        recoveredMessage = "…";
      }
    }

    const synthetic = {
      message: recoveredMessage,
      photo: { type: "none", caption: "", subject: "" },
      suggestions: [],
    };
    return {
      parsed: validateChatReply(synthetic),
      raw: { _degraded: true, _shape: looksLikeJson ? "truncated_json" : "prose", raw: cleaned },
      tokensUsed,
      stopReason,
    };
  }

  return {
    parsed: validateChatReply(parsedJson),
    raw: parsedJson,
    tokensUsed,
    stopReason,
  };
}

/** Extract the value of a string-typed JSON field from a (possibly
 *  truncated) JSON document, handling \" escapes and \n etc. Returns null
 *  when the field is missing or its value isn't a quoted string. Used by
 *  the graceful-degrade path so a half-written JSON envelope from the
 *  provider doesn't leak as the chat bubble text. */
function extractJsonStringField(s: string, fieldName: string): string | null {
  const key = `"${fieldName}"`;
  const keyIdx = s.indexOf(key);
  if (keyIdx === -1) return null;
  // Scan past `:` and whitespace to find the opening quote.
  let i = keyIdx + key.length;
  while (i < s.length && (s[i] === " " || s[i] === ":" || s[i] === "\t" || s[i] === "\n")) i++;
  if (i >= s.length || s[i] !== '"') return null;
  i++; // skip opening quote
  // Walk the string body honoring \\ and \" escapes.
  let out = "";
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\") {
      if (i + 1 >= s.length) break; // truncated mid-escape
      const next = s[i + 1];
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === '"') out += '"';
      else if (next === "\\") out += "\\";
      else if (next === "/") out += "/";
      else out += next; // unknown escape — keep next char
      i += 2;
    } else if (ch === '"') {
      // Closing quote — we're done.
      return out;
    } else {
      out += ch;
      i++;
    }
  }
  // Hit end of string without closing quote → truncated mid-message.
  // Return what we have so the user sees a partial reply rather than
  // raw JSON or empty.
  return out.length > 0 ? out : null;
}

/** Pull `choices[0].message.content` out of an OpenAI-format response and
 *  parse as JSON. Returns the parsed object, or `null` (validateChatReply
 *  will then fall back to defaults) when content is missing/empty. Throws
 *  StructuredOutputError on JSON-syntax errors so the caller can log and
 *  optionally retry. Kept for tests and any callsite that wants the
 *  throwing semantics; the production path uses parseStructuredOrDegrade. */
export function parseJsonContent(body: unknown, provider: string): unknown {
  const b = body as {
    choices?: Array<{ message?: { content?: string } }>;
  } | null;
  const content = b?.choices?.[0]?.message?.content ?? "";
  if (!content) return null;
  // Some providers wrap JSON in ```json ... ``` markdown fences despite
  // response_format. Strip them defensively.
  const cleaned = content
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    throw new StructuredOutputError(
      provider,
      `JSON parse failed: ${(e as Error).message}; content="${content.slice(0, 200)}"`,
    );
  }
}

// Re-export AnthropicError so callers keep the same import surface.
export { AnthropicError };

// Use the imported helpers — keeps Deno's no-unused-import lint quiet.
const _used = parseAnthropicResponse;
void _used;
