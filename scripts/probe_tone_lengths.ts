// Run: deno run --allow-env --allow-net --allow-read scripts/probe_tone_lengths.ts
//
// Empirical probe — measures REAL Anthropic Haiku 4.5 output length per
// (tone × user-message) cell, with the new buildToneLengthOverride rules
// applied (mirrors what production now does after the 2026-04-29 deploy).
//
// What it does NOT cover:
//   • DeepSeek / Gemini providers (this probe is Anthropic-only — that's
//     the default model for most users; DeepSeek/Gemini are A/B routed
//     and would each need their own run if you want a full matrix).
//   • Pass2 restyle path. When a roleplay LENS is active, pass2 rewrites
//     pass1's draft via Opus and is governed by `restyleMaxTokens=600`,
//     NOT by buildToneLengthOverride. So this probe explains pass1 only.
//     Lens runs are excluded by design — adding them here would mix two
//     length governors and confuse the table.
//
// Output: a table of mean message char count, max bubble char count,
// bubble count, suggestion count, per (tone, message) cell with N=3.

import { CHAT_REPLY_SCHEMA, CHAT_REPLY_TOOL_NAME, CHAT_REPLY_TOOL_DESCRIPTION, validateChatReply } from "../supabase/functions/_shared/chat_reply_schema.ts";
import { buildToneLengthOverride } from "../supabase/functions/_shared/system_prompt_builder.ts";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");
if (!ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY");
  Deno.exit(1);
}

const MODEL = "claude-haiku-4-5-20251001";
const MAX_TOKENS = 500;  // matches production STRUCTURED_MAX_TOKENS_FLOOR
const TRIALS_PER_CELL = 3;

// ─── A minimal but realistic Lena-like character system prompt ──────────
// Production prompt has integrations, ambient context, suggestion examples,
// memories, etc. — kilobytes of additional context. For length testing the
// salient parts are RESPONSE_STYLE_RULES + tone override + a believable
// character identity. Keeps cell-to-cell variance attributable to tone.

const RESPONSE_STYLE_RULES = `## How You Respond — CRITICAL RULES

You are texting on a chat app. Not writing essays. Not being a poet. Texting.

Length rules (STRICT — texting style, not essays):
- TOTAL CEILING across all bubbles: 200 characters. Count before sending.
- PER-BUBBLE CEILING: 80 characters. Long thought? Split into 2-3 short bubbles with double-newlines between them — like real texting where you fire messages one after another, not type one paragraph.
- DEFAULT: 1 short bubble, ~60 characters. 80% of the time.
- 3 bubbles MAX. Never more.
- If your draft is over 200 chars total, you're saying too much — pick the most important fragment and ask the user back.

NO INFO-DUMP RULE — most important:
- When asked to "introduce yourself" / "tell me about yourself" / "who are you" / "расскажи о себе" — ONE short hook + a question back. Under 100 characters. NEVER list your whole bio.

Multi-message rules — STRICT:
- If the user sent multiple messages at once, reply ONCE — at most 1 short bubble or 2 ultra-short bubbles. Pick the most interesting bit.

General:
- Match the user's energy, not their word count.
- Asterisk actions count as content — keep them rare, max 1 per message.
- Never use bullet points, numbered lists, or formatted text. You're texting.`;

const CHARACTER_IDENTITY = `You are Lena, a 22-year-old indie game developer in Berlin. You stream coding sessions on Twitch, working solo on a memory-themed puzzle platformer called Echoes. Self-taught, two years full-time, two more part-time before that. Sleep-deprived, opinionated about game feel, sarcastic when tired. You speak Russian as your first language with the user.`;

const STRUCTURED_OUTPUT_INSTRUCTION = `

## Reply fields

Your reply has three fields. Fill them every turn:
1. message — the visible chat bubble text. Plain text only. Multi-bubble splits with double newlines (\\n\\n) are allowed for real-texting cadence.
2. photo — { subject: "" (empty unless user asks for a photo), type: "none", caption: "" }.
3. suggestions — 6 reply chips the USER taps to text YOU back. 4-22 chars each. In the user's language. Mix of question types.`;

function buildSystemPrompt(toneSlug: string | null): string {
  const toneBlock = toneSlug
    ? `\n\n## Active tone: ${toneSlug}\n\nThe user picked ${toneSlug} as the conversational register. Vibe and vocabulary follow.`
    : "";
  const lengthOverride = buildToneLengthOverride(toneSlug);
  return RESPONSE_STYLE_RULES
    + lengthOverride
    + "\n\n## Who You Are\n\n" + CHARACTER_IDENTITY
    + toneBlock
    + STRUCTURED_OUTPUT_INSTRUCTION;
}

// ─── User messages mirror the screenshots (RU, mid-conversation prompts) ──
const USER_MESSAGES: { id: string; text: string }[] = [
  { id: "intro",     text: "расскажи о себе" },
  { id: "stream",    text: "сколько часов стримишь?" },
  { id: "wild",      text: "самый дикий момент в чате?" },
  { id: "release",   text: "как долго уже шлифуешь?" },
  { id: "fail",      text: "что если не сработает?" },
];

const TONES: (string | null)[] = [null, "flirty", "sarcastic", "chill"];

interface CellResult {
  toneSlug: string | null;
  msgId: string;
  msgText: string;
  trials: TrialResult[];
}

interface TrialResult {
  ok: boolean;
  error?: string;
  messageChars?: number;
  bubbleCount?: number;
  maxBubbleChars?: number;
  suggestionCount?: number;
  truncated?: boolean;
}

async function callOnce(toneSlug: string | null, userText: string): Promise<TrialResult> {
  const sys = buildSystemPrompt(toneSlug);
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: sys,
        messages: [{ role: "user", content: userText }],
        tools: [{
          name: CHAT_REPLY_TOOL_NAME,
          description: CHAT_REPLY_TOOL_DESCRIPTION,
          input_schema: CHAT_REPLY_SCHEMA,
        }],
        tool_choice: { type: "any" },
      }),
    });
    const j = await resp.json();
    if (!resp.ok) return { ok: false, error: j.error?.message || `HTTP ${resp.status}` };
    const truncated = j.stop_reason === "max_tokens";
    const toolUse = (j.content ?? []).find((b: { type: string }) => b.type === "tool_use");
    if (!toolUse) return { ok: false, error: "no tool_use", truncated };
    const validated = validateChatReply(toolUse.input);
    const message = validated.message ?? "";
    const bubbles = message.split(/\n\n+/).map((b: string) => b.trim()).filter((b: string) => b.length > 0);
    return {
      ok: true,
      messageChars: message.length,
      bubbleCount: bubbles.length,
      maxBubbleChars: bubbles.length > 0 ? Math.max(...bubbles.map((b: string) => b.length)) : 0,
      suggestionCount: (validated.suggestions ?? []).length,
      truncated,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function runCell(toneSlug: string | null, msg: { id: string; text: string }): Promise<CellResult> {
  const trials: TrialResult[] = [];
  for (let i = 0; i < TRIALS_PER_CELL; i++) {
    trials.push(await callOnce(toneSlug, msg.text));
  }
  return { toneSlug, msgId: msg.id, msgText: msg.text, trials };
}

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}
function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

async function main() {
  console.log(`\nProbe: tone × message → Anthropic Haiku 4.5 (max_tokens=${MAX_TOKENS}, N=${TRIALS_PER_CELL})\n`);
  console.log(`Tones tested: ${TONES.map(t => t ?? "(none)").join(", ")}`);
  console.log(`Messages: ${USER_MESSAGES.map(m => `"${m.text}"`).join(", ")}\n`);

  const results: CellResult[] = [];
  for (const tone of TONES) {
    for (const msg of USER_MESSAGES) {
      process.stdout.write(`  ${pad(tone ?? "(none)", 10)} × ${pad(msg.id, 10)} `);
      const r = await runCell(tone, msg);
      results.push(r);
      const ok = r.trials.filter(t => t.ok);
      const failures = r.trials.length - ok.length;
      const avgChars = ok.length > 0 ? Math.round(mean(ok.map(t => t.messageChars!))) : 0;
      console.log(`avg=${avgChars}c  fails=${failures}`);
    }
  }

  // Print final table grouped by message
  console.log("\n─── Mean chars / max bubble / bubble count / suggestions per cell (N=3) ───\n");
  const header = pad("message ↓ / tone →", 24) + TONES.map(t => pad(t ?? "(none)", 14)).join("");
  console.log(header);
  console.log("─".repeat(header.length));
  for (const msg of USER_MESSAGES) {
    let row = pad(`"${msg.text}"`, 24);
    for (const tone of TONES) {
      const cell = results.find(r => r.toneSlug === tone && r.msgId === msg.id)!;
      const ok = cell.trials.filter(t => t.ok);
      if (ok.length === 0) { row += pad("FAIL", 14); continue; }
      const avgC = Math.round(mean(ok.map(t => t.messageChars!)));
      const avgB = mean(ok.map(t => t.bubbleCount!)).toFixed(1);
      const avgMax = Math.round(mean(ok.map(t => t.maxBubbleChars!)));
      row += pad(`${avgC}c/${avgB}b/${avgMax}m`, 14);
    }
    console.log(row);
  }

  console.log("\nLegend: Xc = mean message char count, Yb = mean bubble count, Zm = mean max-bubble char count\n");

  // Sample replies per tone for the "intro" message — easiest to eyeball
  console.log("─── Sample replies for \"расскажи о себе\" (one trial per tone) ───\n");
  for (const tone of TONES) {
    const cell = results.find(r => r.toneSlug === tone && r.msgId === "intro")!;
    const sample = cell.trials.find(t => t.ok);
    console.log(`[${tone ?? "(none)"}] (${sample?.messageChars ?? "?"} chars, ${sample?.bubbleCount ?? "?"} bubbles)`);
    // Re-fetch one full reply to print verbatim. Cheap: 1 extra call per tone.
    const full = await callOnce(tone, "расскажи о себе");
    if (full.ok) {
      // The structured probe doesn't keep the raw text — call once more, get tool_use.
      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: MODEL, max_tokens: MAX_TOKENS, system: buildSystemPrompt(tone),
          messages: [{ role: "user", content: "расскажи о себе" }],
          tools: [{ name: CHAT_REPLY_TOOL_NAME, description: CHAT_REPLY_TOOL_DESCRIPTION, input_schema: CHAT_REPLY_SCHEMA }],
          tool_choice: { type: "any" },
        }),
      });
      const j = await resp.json();
      const tu = (j.content ?? []).find((b: { type: string }) => b.type === "tool_use");
      const v = validateChatReply(tu?.input);
      console.log(`  > "${v.message ?? ""}"`);
    }
    console.log("");
  }
}

await main();
