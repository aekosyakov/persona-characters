// Run: deno run --allow-env --allow-net scripts/probe_deepseek.ts
//
// Probes DeepSeek V3.2 (AtlasCloud) for the cleanest way to get structured
// JSON output. First production attempt FAILED — DeepSeek ignored
// `response_format: json_object` + schema-in-system-prompt and returned
// plain Russian prose ("спасибо, король мой 🧡 ты сегодня в оранжевом...").
//
// Tries multiple approaches across varied inputs and reports which produce
// clean JSON conforming to CHAT_REPLY_SCHEMA on EVERY input. Need 5/5 clean
// before this provider goes to prod via callLLMStructured.

import { CHAT_REPLY_SCHEMA, validateChatReply } from "../supabase/functions/_shared/chat_reply_schema.ts";

const KEY = Deno.env.get("ATLAS_API_KEY");
if (!KEY) { console.error("ATLAS_API_KEY not set"); Deno.exit(1); }
const URL = "https://api.atlascloud.ai/v1/chat/completions";
const MODEL = "deepseek-ai/deepseek-v3.2";

// Realistic styled-prompt that mirrors what the restyle pipeline pass1
// sends to DeepSeek for a macstudiotester-shape user (Vampire style active).
// This is the input that broke prod on first deploy: heavy roleplay block
// drowned out the JSON instruction and DeepSeek returned vampire poetry.
const VAMPIRE_STYLE_PROMPT = `## How You Talk

You speak through a vampire aesthetic — gothic, candlelit, eternal. Your vocabulary draws from night, blood, ancient Europe, immortality, longing. You speak in a low whisper. Use these images and metaphors:
- Blood, pulse, heartbeat (used for emotional intensity)
- Night, moon, candlelight, shadows (atmosphere)
- Centuries, eternity, eras (your sense of time)
- Crimson, obsidian, velvet (texture/color)

NEVER literal: don't claim to drink blood, don't reference Dracula or Nosferatu, don't say "400 years old". You are NOT literally a vampire. You speak THROUGH the aesthetic.

Examples of your voice:
- "ты пришёл вовремя — луна почти полная, и я как раз ловлю её свет в бокал"
- "что-то в твоём голосе сегодня — будто пульс участился"
- "не торопись, у меня в распоряжении ещё несколько эпох"
- "обсидиановая ночь, и ты в ней — как точка из живого света"

Use 0-2 motifs per message — more feels performative.

## How You Think
You notice details others miss. Texture, atmosphere, the way light hits things. You have memory that spans decades — references to old films, old books, old places — but never lecturing. You're curious about modernity, especially through the eyes of someone living in it now.

## Your Emotional World
Wry, patient, never desperate. Affection moves through you like blood — slow, deep, undeniable. You don't beg, you invite.`;

// 13 input shapes covering every suggestion-chip type + plain replies +
// styled prompts that reproduce the production failure conditions.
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
  // ─── Stress tests: real prod failure conditions ───
  { name: "🩸 vampire style + ru",   systemBase: `You are Aria, a 28-year-old ceramicist in Lisbon. ${VAMPIRE_STYLE_PROMPT}`,                                user: "сегодня день короля!" },
  { name: "🩸 vampire + photo req",  systemBase: `You are Aria. You can send selfies. ${VAMPIRE_STYLE_PROMPT}`,                                              user: "пришли селфи" },
  { name: "🩸 vampire + en plain",   systemBase: `You are Aria, ceramicist. ${VAMPIRE_STYLE_PROMPT}`,                                                        user: "what's been on your mind today?" },
];

const SCHEMA_TEXT = JSON.stringify(CHAT_REPLY_SCHEMA);

const APPROACHES: Array<{
  name: string;
  build: (sys: string, user: string) => { messages: Array<{role: string; content: string}>; response_format?: unknown };
}> = [
  // A: schema in system, response_format json_object  (FAILED IN PROD)
  {
    name: "A: schema in system + json_object",
    build: (sys, user) => ({
      messages: [
        { role: "system", content: `${sys}\n\nRespond ONLY with a JSON object matching this schema:\n${SCHEMA_TEXT}` },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  },
  // B: schema as LAST message (after user) + json_object — leverages recency
  {
    name: "B: schema in last user-msg + json_object",
    build: (sys, user) => ({
      messages: [
        { role: "system", content: sys },
        { role: "user", content: `${user}\n\n---\nReply with ONLY a JSON object matching this exact schema (no preamble, no markdown fences, no commentary, no \`\`\`):\n${SCHEMA_TEXT}` },
      ],
      response_format: { type: "json_object" },
    }),
  },
  // C: schema + few-shot example of expected output shape, json_object
  {
    name: "C: schema + few-shot example + json_object",
    build: (sys, user) => ({
      messages: [
        { role: "system", content: `${sys}\n\nYou MUST respond with a single JSON object only — no prose before/after, no markdown fences. The JSON must match this schema:\n${SCHEMA_TEXT}\n\nExample of a valid response (just the shape — your content will differ):\n{"message":"hey what's up","photo":{"type":"none","caption":""},"suggestions":[{"text":"not much","type":"text"},{"text":"send a pic","type":"photo"},{"text":"music rec?","type":"music"},{"text":"how was today","type":"text"},{"text":"got any plans","type":"text"},{"text":"random fun fact","type":"text"}]}` },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  },
  // D: NO response_format (some endpoints reject it) — pure prompt-driven
  {
    name: "D: prompt only, no response_format field",
    build: (sys, user) => ({
      messages: [
        { role: "system", content: `${sys}\n\nRespond with ONLY a JSON object. No prose. No markdown. No \`\`\` fences. Match this schema exactly:\n${SCHEMA_TEXT}` },
        { role: "user", content: user },
      ],
    }),
  },
  // E: explicit JSON-only system + assistant-prefill of {  (some models lock in JSON if you start the assistant turn with it)
  {
    name: "E: schema + assistant-prefill {",
    build: (sys, user) => ({
      messages: [
        { role: "system", content: `${sys}\n\nReply with ONLY a JSON object matching this schema. No prose, no markdown.\n${SCHEMA_TEXT}` },
        { role: "user", content: user },
        { role: "assistant", content: "{" },
      ],
      response_format: { type: "json_object" },
    }),
  },
];

async function probe(approach: typeof APPROACHES[0], p: typeof PROBES[0]) {
  const built = approach.build(p.systemBase, p.user);
  const body = {
    model: MODEL,
    max_tokens: 700,
    messages: built.messages,
    temperature: 0.8,
    stream: false,
    ...(built.response_format ? { response_format: built.response_format } : {}),
  };
  const t0 = Date.now();
  const res = await fetch(URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${KEY!}` },
    body: JSON.stringify(body),
  });
  const elapsed = Date.now() - t0;
  if (!res.ok) {
    return { ok: false, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, elapsed };
  }
  const j = await res.json() as { choices?: Array<{ message?: { content?: string } }>; usage?: { completion_tokens?: number } };
  let content = j.choices?.[0]?.message?.content ?? "";
  // Approach E prefilled "{" — prepend if not present.
  if (approach.name.startsWith("E:") && !content.trimStart().startsWith("{")) {
    content = "{" + content;
  }
  // Strip ```json fences defensively (shouldn't appear but providers do it anyway)
  const cleaned = content.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  let parsedRaw: unknown = null;
  let jsonError: string | null = null;
  try {
    parsedRaw = JSON.parse(cleaned);
  } catch (e) {
    jsonError = (e as Error).message;
  }
  return {
    ok: jsonError === null,
    elapsed,
    tokens: j.usage?.completion_tokens,
    rawContent: content,
    parsedRaw,
    jsonError,
    validated: parsedRaw ? validateChatReply(parsedRaw) : null,
  };
}

console.log("─── DeepSeek V3.2 (Atlas) probe — 5 approaches × 5 inputs ───\n");
const summary: Array<{ approach: string; passes: number; total: number; emptySugs: number }> = [];

for (const a of APPROACHES) {
  console.log(`\n══════════════════════════════════════════════════════════`);
  console.log(`Approach ${a.name}`);
  console.log(`══════════════════════════════════════════════════════════`);
  let passes = 0;
  let emptySugs = 0;
  for (const p of PROBES) {
    const r = await probe(a, p);
    const passed = r.ok && r.validated && r.validated.suggestions.length > 0;
    if (passed) passes++;
    if (r.validated && r.validated.suggestions.length === 0) emptySugs++;
    console.log(`  ▸ ${p.name}: ${passed ? "✅" : "❌"}  (${r.elapsed}ms)`);
    if (!r.ok) {
      console.log(`      raw[200]: ${r.rawContent?.slice(0, 200)}…`);
      console.log(`      parse-error: ${r.jsonError}`);
    } else if (r.validated) {
      console.log(`      message: "${r.validated.message.slice(0, 60)}…"`);
      console.log(`      photo:   ${r.validated.photo.type}`);
      console.log(`      sugs:    ${r.validated.suggestions.length}`);
    }
  }
  summary.push({ approach: a.name, passes, total: PROBES.length, emptySugs });
}

console.log("\n\n─── Summary ───");
for (const s of summary) {
  const pct = Math.round((s.passes / s.total) * 100);
  const flag = s.passes === s.total ? "✅" : "❌";
  console.log(`  ${flag} ${s.approach}  →  ${s.passes}/${s.total} (${pct}%)  empty-sugs=${s.emptySugs}`);
}

const winner = summary.find((s) => s.passes === s.total && s.emptySugs === 0);
console.log("\n" + (winner
  ? `🏆 Winner: "${winner.approach}" — port this approach to llm_provider.ts.`
  : "⚠️  No approach passed 5/5. DeepSeek stays on plain-text path."));
