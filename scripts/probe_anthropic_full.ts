// Run: deno run --allow-env --allow-net scripts/probe_anthropic_full.ts
//
// Same comprehensive probe protocol as DeepSeek/Gemini but for Anthropic
// Haiku 4.5. Tests 16 inputs (chip-type variants + vampire-stress) across
// 4 strict-tool_use prompt strategies. Picks the most reliable.
//
// Why probe a working provider? Because what works in our 5-input smoke
// test might still fail under styled prompts, foreign languages, or
// suggestion-chip-type-specific user messages. Production safety = empirical
// coverage of every input shape the UI can produce.

import { CHAT_REPLY_SCHEMA, CHAT_REPLY_TOOL_NAME, CHAT_REPLY_TOOL_DESCRIPTION, validateChatReply } from "../supabase/functions/_shared/chat_reply_schema.ts";

const KEY = Deno.env.get("ANTHROPIC_API_KEY");
if (!KEY) { console.error("ANTHROPIC_API_KEY not set"); Deno.exit(1); }

const VAMPIRE_STYLE_PROMPT = `## How You Talk

You speak through a vampire aesthetic — gothic, candlelit, eternal. Your vocabulary draws from night, blood, ancient Europe, immortality, longing. Use these images and metaphors:
- Blood, pulse, heartbeat (used for emotional intensity)
- Night, moon, candlelight, shadows (atmosphere)
- Centuries, eternity, eras (your sense of time)
- Crimson, obsidian, velvet (texture/color)

NEVER literal: don't claim to drink blood, don't reference Dracula, don't say "400 years old". You are NOT literally a vampire.

Examples of your voice:
- "ты пришёл вовремя — луна почти полная, и я как раз ловлю её свет в бокал"
- "не торопись, у меня в распоряжении ещё несколько эпох"

Use 0-2 motifs per message — more feels performative.`;

const PROBES = [
  { name: "ru plain",         systemBase: "You are Aria, a 28-year-old ceramicist in Lisbon. Reply in the user's language, casual texting tone.", user: "привет, как дела?" },
  { name: "en plain",         systemBase: "You are Aria. Casual texting style.",                                                                  user: "hey what are you up to?" },
  { name: "short react",      systemBase: "You are Aria.",                                                                                        user: "❤️" },
  { name: "intro req",        systemBase: "You are Nikki, history major. Texting style. Short replies.",                                          user: "tell me about yourself" },
  { name: "photo:selfie",     systemBase: "You are Aria. You can send selfies/photos. Texting style.",                                            user: "пришли селфи" },
  { name: "photo:place",      systemBase: "You are Aria. You can send photos of your space. Texting.",                                            user: "покажи свою квартиру" },
  { name: "photo:object",     systemBase: "You are Aria, a ceramicist. You can send object photos. Texting.",                                     user: "покажи что лепишь сейчас" },
  { name: "photo:pet",        systemBase: "You are Aria. You have a cat named Pepe. You can send pet photos.",                                    user: "покажи кота" },
  { name: "photo:workspace",  systemBase: "You are Aria, a ceramicist. You have a studio. You can send workspace photos.",                        user: "покажи свою мастерскую" },
  { name: "music rec",        systemBase: "You are Aria, into Caroline Polachek and Bill Withers. Texting style.",                                user: "посоветуй песню" },
  { name: "youtube rec",      systemBase: "You are Aria. You watch ceramics tutorials and Anthony Bourdain reruns.",                              user: "что посмотреть на ютубе" },
  { name: "tv rec",           systemBase: "You are Aria. You watch Severance and Past Lives. Texting style.",                                     user: "посоветуй сериал" },
  { name: "events req",       systemBase: "You are Aria, in Lisbon. You go to live music gigs. Texting style.",                                   user: "какие концерты сейчас интересные" },
  { name: "🩸 vampire + ru",        systemBase: `You are Aria, a 28-year-old ceramicist in Lisbon. ${VAMPIRE_STYLE_PROMPT}`,                       user: "сегодня день короля!" },
  { name: "🩸 vampire + photo",     systemBase: `You are Aria. You can send selfies. ${VAMPIRE_STYLE_PROMPT}`,                                     user: "пришли селфи" },
  { name: "🩸 vampire + en plain",  systemBase: `You are Aria, ceramicist. ${VAMPIRE_STYLE_PROMPT}`,                                               user: "what's been on your mind today?" },
];

interface CallResult {
  ok: boolean;
  elapsed: number;
  tokens?: number;
  stop?: string;
  rawInput?: unknown;
  validated?: ReturnType<typeof validateChatReply>;
  error?: string;
}

async function callAnthropic(args: {
  model: string;
  systemPrompt: string;
  userMsg: string;
  toolDescription: string;
  forceToolChoice: boolean;
  maxTokens: number;
}): Promise<CallResult> {
  const t0 = Date.now();
  const body: Record<string, unknown> = {
    model: args.model,
    max_tokens: args.maxTokens,
    system: [{ type: "text", text: args.systemPrompt }],
    messages: [{ role: "user", content: args.userMsg }],
    tools: [{
      name: CHAT_REPLY_TOOL_NAME,
      description: args.toolDescription,
      input_schema: CHAT_REPLY_SCHEMA,
    }],
    stream: false,
  };
  if (args.forceToolChoice) {
    body.tool_choice = { type: "tool", name: CHAT_REPLY_TOOL_NAME };
  }
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": KEY!, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    }
    const j = await res.json() as {
      content?: Array<{ type: string; name?: string; input?: unknown }>;
      usage?: { output_tokens?: number };
      stop_reason?: string;
    };
    const toolUse = j.content?.find((b) => b.type === "tool_use" && b.name === CHAT_REPLY_TOOL_NAME);
    if (!toolUse) {
      const textBlock = j.content?.find((b) => b.type === "text");
      return {
        ok: false,
        elapsed: Date.now() - t0,
        tokens: j.usage?.output_tokens,
        stop: j.stop_reason,
        error: `no tool_use block; got text instead: "${(textBlock as { text?: string } | undefined)?.text?.slice(0, 100) ?? "(empty)"}"`,
      };
    }
    return {
      ok: true,
      elapsed: Date.now() - t0,
      tokens: j.usage?.output_tokens,
      stop: j.stop_reason,
      rawInput: toolUse.input,
      validated: validateChatReply(toolUse.input),
    };
  } catch (e) {
    return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
  }
}

const APPROACHES = [
  {
    name: "A: forced tool_choice + concise description",
    fn: (sys: string, user: string) => callAnthropic({
      model: "claude-haiku-4-5-20251001",
      systemPrompt: sys,
      userMsg: user,
      toolDescription: CHAT_REPLY_TOOL_DESCRIPTION,
      forceToolChoice: true,
      maxTokens: 700,
    }),
  },
  {
    name: "B: forced tool_choice + verbose description",
    fn: (sys: string, user: string) => callAnthropic({
      model: "claude-haiku-4-5-20251001",
      systemPrompt: sys,
      userMsg: user,
      toolDescription:
        "Send your full chat reply via this tool. Always call it exactly once per turn. " +
        "Put the visible chat-bubble text in `message` (the user's language, casual texting). " +
        "Use `photo.type=\"none\"` unless the user explicitly asked to SEE something — " +
        "then pick selfie/place/object/pet/workspace and write the caption. " +
        "Provide exactly 6 short reply chips in `suggestions` — first-person, max 6 words, " +
        "and pick the most specific type tag (photo/music/youtube/twitch/events/tv/text).",
      forceToolChoice: true,
      maxTokens: 700,
    }),
  },
  {
    name: "C: tool_choice=any (model picks but tools-only)",
    fn: (sys: string, user: string) => callAnthropic({
      model: "claude-haiku-4-5-20251001",
      systemPrompt: sys,
      userMsg: user,
      toolDescription: CHAT_REPLY_TOOL_DESCRIPTION,
      forceToolChoice: false,
      maxTokens: 700,
    }),
  },
  {
    name: "D: forced tool_choice + lower max_tokens (500)",
    fn: (sys: string, user: string) => callAnthropic({
      model: "claude-haiku-4-5-20251001",
      systemPrompt: sys,
      userMsg: user,
      toolDescription: CHAT_REPLY_TOOL_DESCRIPTION,
      forceToolChoice: true,
      maxTokens: 500,
    }),
  },
];

console.log("─── Anthropic Haiku 4.5 full probe — 4 approaches × 16 inputs ───\n");
const summary: Array<{ approach: string; passes: number; total: number; emptySugs: number; truncated: number; avgMs: number }> = [];

for (const a of APPROACHES) {
  console.log(`\n══════════════════════════════════════════════════════════`);
  console.log(`Approach ${a.name}`);
  console.log(`══════════════════════════════════════════════════════════`);
  let passes = 0, emptySugs = 0, truncated = 0, totalMs = 0;
  for (const p of PROBES) {
    const r = await a.fn(p.systemBase, p.user);
    totalMs += r.elapsed;
    const passed = r.ok && r.validated && r.validated.suggestions.length > 0 && r.stop !== "max_tokens";
    if (passed) passes++;
    if (r.validated && r.validated.suggestions.length === 0) emptySugs++;
    if (r.stop === "max_tokens") truncated++;
    console.log(`  ▸ ${p.name}: ${passed ? "✅" : "❌"}  (${r.elapsed}ms${r.tokens ? `, tok=${r.tokens}` : ""}, stop=${r.stop ?? "?"})`);
    if (!r.ok) {
      console.log(`      error: ${r.error}`);
    } else if (r.validated) {
      console.log(`      message: "${r.validated.message.slice(0, 60).replace(/\n/g, " ")}…"`);
      console.log(`      photo:   ${r.validated.photo.type}`);
      console.log(`      sugs:    ${r.validated.suggestions.length}`);
    }
  }
  summary.push({ approach: a.name, passes, total: PROBES.length, emptySugs, truncated, avgMs: Math.round(totalMs / PROBES.length) });
}

console.log("\n\n─── Summary ───");
for (const s of summary) {
  const pct = Math.round((s.passes / s.total) * 100);
  const flag = s.passes === s.total ? "✅" : "❌";
  console.log(`  ${flag} ${s.approach}  →  ${s.passes}/${s.total} (${pct}%)  empty-sugs=${s.emptySugs} truncated=${s.truncated} avg=${s.avgMs}ms`);
}

// Pick winner: highest pass rate, then fewest truncations, then fastest avg.
const ranked = [...summary].sort((a, b) => {
  if (a.passes !== b.passes) return b.passes - a.passes;
  if (a.truncated !== b.truncated) return a.truncated - b.truncated;
  return a.avgMs - b.avgMs;
});
const winner = ranked[0];
console.log("\n" + (winner.passes === winner.total
  ? `🏆 Winner: "${winner.approach}" — ${winner.passes}/${winner.total}, ${winner.avgMs}ms avg.`
  : `⚠️  Best: "${winner.approach}" with ${winner.passes}/${winner.total}. NOT 100% — investigate failures before relying.`));
