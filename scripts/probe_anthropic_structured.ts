// Run: deno run --allow-env --allow-net scripts/probe_anthropic_structured.ts
//
// Hits the real Anthropic API with the EXACT request shape callLLMStructured
// builds, for Haiku 4.5 strict tool_use. Validates that:
//   1. The response contains a tool_use block with the correct name
//   2. The input matches CHAT_REPLY_SCHEMA structure
//   3. With max_tokens=700, suggestions array is reliably non-empty
//
// Run BEFORE deploying. If this fails, the deploy will fail.

import { CHAT_REPLY_SCHEMA, CHAT_REPLY_TOOL_NAME, CHAT_REPLY_TOOL_DESCRIPTION, validateChatReply } from "../supabase/functions/_shared/chat_reply_schema.ts";

const KEY = Deno.env.get("ANTHROPIC_API_KEY");
if (!KEY) {
  console.error("ANTHROPIC_API_KEY not set");
  Deno.exit(1);
}

const PROBES = [
  {
    name: "plain reply (English)",
    systemPrompt: "You are Aria, a 28-year-old ceramicist in Lisbon. Talk casually like real texting.",
    userMsg: "hey what are you up to?",
  },
  {
    name: "plain reply (Russian)",
    systemPrompt: "You are Aria. Reply in the user's language. Casual texting tone.",
    userMsg: "привет, как дела?",
  },
  {
    name: "photo request",
    systemPrompt: "You are Aria, a ceramicist. You can send selfies/photos. Casual texting.",
    userMsg: "пришли селфи",
  },
  {
    name: "short reaction",
    systemPrompt: "You are Aria.",
    userMsg: "❤️",
  },
  {
    name: "intro request (info-dump risk)",
    systemPrompt: "You are Nikki, a history major. Texting style. Short replies.",
    userMsg: "tell me about yourself",
  },
];

async function probe(p: { name: string; systemPrompt: string; userMsg: string }) {
  const body = {
    model: "claude-haiku-4-5-20251001",
    max_tokens: 700,
    system: [{ type: "text", text: p.systemPrompt }],
    messages: [{ role: "user", content: p.userMsg }],
    tools: [{
      name: CHAT_REPLY_TOOL_NAME,
      description: CHAT_REPLY_TOOL_DESCRIPTION,
      input_schema: CHAT_REPLY_SCHEMA,
    }],
    tool_choice: { type: "tool", name: CHAT_REPLY_TOOL_NAME },
    stream: false,
  };
  const t0 = Date.now();
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": KEY!,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  const elapsed = Date.now() - t0;
  if (!res.ok) {
    const errText = await res.text();
    return { name: p.name, ok: false, error: `HTTP ${res.status}: ${errText.slice(0, 300)}`, elapsed };
  }
  const j = await res.json() as {
    content?: Array<{ type: string; name?: string; input?: unknown }>;
    usage?: { output_tokens?: number };
    stop_reason?: string;
  };
  const toolUse = j.content?.find((b) => b.type === "tool_use" && b.name === CHAT_REPLY_TOOL_NAME);
  if (!toolUse) {
    return { name: p.name, ok: false, error: "no tool_use block", raw: j, elapsed };
  }
  const parsed = validateChatReply(toolUse.input);
  return {
    name: p.name,
    ok: true,
    elapsed,
    tokens: j.usage?.output_tokens,
    stop: j.stop_reason,
    message: parsed.message,
    photo_type: parsed.photo.type,
    photo_caption: parsed.photo.caption,
    suggestions: parsed.suggestions,
  };
}

console.log("─── Anthropic Haiku 4.5 strict tool_use probe ───\n");
let allOk = true;
let anyEmptySuggestions = false;
for (const p of PROBES) {
  const r = await probe(p);
  console.log(`▸ ${r.name}  (${r.elapsed}ms, tokens=${"tokens" in r ? r.tokens : "?"}, stop=${"stop" in r ? r.stop : "?"})`);
  if (!r.ok) {
    console.log(`  ❌ ${r.error}`);
    allOk = false;
    continue;
  }
  console.log(`  message: ${JSON.stringify(r.message).slice(0, 140)}${r.message.length > 140 ? "…" : ""}`);
  console.log(`  photo:   ${r.photo_type}${r.photo_caption ? ` — "${r.photo_caption.slice(0, 80)}"` : ""}`);
  console.log(`  suggestions (${r.suggestions.length}):`);
  for (const s of r.suggestions) {
    console.log(`    [${s.type}] ${s.text}`);
  }
  if (r.suggestions.length === 0) {
    console.log(`  ⚠️  SUGGESTIONS EMPTY — model exhausted budget before reaching the array.`);
    anyEmptySuggestions = true;
  }
  if (r.stop === "max_tokens") {
    console.log(`  ⚠️  STOP=max_tokens — JSON likely truncated.`);
  }
  console.log();
}

console.log("─── Summary ───");
console.log(`all-ok: ${allOk}`);
console.log(`any-empty-suggestions: ${anyEmptySuggestions}`);
if (!allOk || anyEmptySuggestions) {
  console.log("\n❌ DO NOT DEPLOY — at least one probe failed or returned empty suggestions.");
  Deno.exit(1);
} else {
  console.log("\n✅ All probes returned valid structured replies with non-empty suggestions.");
}
