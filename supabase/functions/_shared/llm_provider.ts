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

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const ATLAS_API_KEY = Deno.env.get("ATLAS_API_KEY") ?? "";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";

// Logical → wire model id mapping for non-Anthropic providers. Key is the
// internal name we use in MODEL_FOR_TIER / MODEL_OVERRIDE_BY_USER_ID.
const PROVIDER_CONFIG: Record<string, {
  url: string;
  apiKey: string;
  wireModel: string;
  vendor: "deepseek" | "gemini";
}> = {
  // DeepSeek V3.2 (non-reasoning) instead of V4 Pro: V4 Pro is a reasoning
  // model that spends maxTokens on internal `reasoning_content` (like o1)
  // so the visible `message.content` came back empty for our 300-token
  // budget. V3.2 is plain chat: same low refusal, no hidden token spend.
  "deepseek-v3.2": {
    url: "https://api.atlascloud.ai/v1/chat/completions",
    apiKey: ATLAS_API_KEY,
    wireModel: "deepseek-ai/deepseek-v3.2",
    vendor: "deepseek",
  },
  "gemini-2.5-flash": {
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    apiKey: GEMINI_API_KEY,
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
      apiKey: ANTHROPIC_API_KEY,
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
  if (!cfg.apiKey) {
    throw new AnthropicError(500, `Missing API key for vendor: ${cfg.vendor}`);
  }

  const openaiBody = {
    model: cfg.wireModel,
    max_tokens: args.maxTokens,
    messages: anthropicToOpenAIMessages(args.systemPrompt, args.messages),
    temperature: 0.8,
    stream: false,
  };

  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${cfg.apiKey}`,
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

/** Convert Anthropic-format messages to OpenAI-format. Image blocks are
 *  dropped (the test cohort isn't sending images via this path); future
 *  expansion can map Anthropic image source → OpenAI image_url shape. */
export function anthropicToOpenAIMessages(
  systemPrompt: string,
  messages: Array<{ role: string; content: unknown }>,
): Array<{ role: string; content: string }> {
  const out: Array<{ role: string; content: string }> = [
    { role: "system", content: systemPrompt },
  ];
  for (const m of messages) {
    const text = flattenContent(m.content);
    if (text.length > 0) {
      out.push({ role: m.role === "assistant" ? "assistant" : "user", content: text });
    }
  }
  return out;
}

function flattenContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content ?? "");
  return content
    .map((block: unknown) => {
      const b = block as { type?: string; text?: string };
      return b.type === "text" ? (b.text ?? "") : "";
    })
    .filter((s) => s.length > 0)
    .join("");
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

// Re-export AnthropicError so callers keep the same import surface.
export { AnthropicError };

// Use the imported helpers — keeps Deno's no-unused-import lint quiet.
const _used = parseAnthropicResponse;
void _used;
