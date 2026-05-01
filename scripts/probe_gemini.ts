// Run: deno run --allow-env --allow-net scripts/probe_gemini.ts
//
// Probes Gemini 2.5 Flash for the cleanest way to get structured JSON.
// First production attempt FAILED — the OpenAI-compat endpoint at
// generativelanguage.googleapis.com/v1beta/openai/chat/completions accepted
// `response_format: { type: "json_schema", strict: true }` without 4xx-ing
// but did NOT enforce it: the model wrote `"Here is the JSON requested:\n```"`
// followed by truncation. Google's compat layer is lossy.
//
// Tries both endpoints (OpenAI-compat AND native Gemini) with multiple
// prompt strategies. Reports which approach gets 13/13 clean parses with
// non-empty suggestions before being eligible to ship to prod.

import { CHAT_REPLY_SCHEMA, validateChatReply } from "../supabase/functions/_shared/chat_reply_schema.ts";

const KEY = Deno.env.get("GEMINI_API_KEY");
if (!KEY) { console.error("GEMINI_API_KEY not set"); Deno.exit(1); }

const OAI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const NATIVE_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`;

const SCHEMA_TEXT = JSON.stringify(CHAT_REPLY_SCHEMA);

// Mirrors the macstudiotester-shape system prompt that broke prod first time.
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

interface ApproachResult {
  ok: boolean;
  elapsed: number;
  tokens?: number;
  rawContent?: string;
  parsedRaw?: unknown;
  jsonError?: string | null;
  validated?: ReturnType<typeof validateChatReply> | null;
}

// ─── OpenAI-compat approaches ────────────────────────────────────────────

async function callOAI(body: Record<string, unknown>): Promise<{ raw: string; tokens?: number }> {
  const res = await fetch(OAI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${KEY!}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json() as { choices?: Array<{ message?: { content?: string } }>; usage?: { completion_tokens?: number } };
  return { raw: j.choices?.[0]?.message?.content ?? "", tokens: j.usage?.completion_tokens };
}

async function approachA_oai_jsonschema_strict(sys: string, user: string): Promise<ApproachResult> {
  const t0 = Date.now();
  try {
    const { raw, tokens } = await callOAI({
      model: "gemini-2.5-flash",
      max_tokens: 1000,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: user },
      ],
      temperature: 0.8,
      response_format: {
        type: "json_schema",
        json_schema: { name: "chat_reply", schema: CHAT_REPLY_SCHEMA, strict: true },
      },
    });
    return parseAndValidate(raw, tokens, Date.now() - t0);
  } catch (e) {
    return { ok: false, elapsed: Date.now() - t0, jsonError: (e as Error).message };
  }
}

async function approachB_oai_explicit_json(sys: string, user: string): Promise<ApproachResult> {
  const t0 = Date.now();
  try {
    const { raw, tokens } = await callOAI({
      model: "gemini-2.5-flash",
      max_tokens: 1000,
      messages: [
        { role: "system", content: `${sys}\n\nReply with ONLY a JSON object matching this schema. No prose. No preamble. No markdown fences. No commentary.\n${SCHEMA_TEXT}` },
        { role: "user", content: user },
      ],
      temperature: 0.8,
      response_format: { type: "json_object" },
    });
    return parseAndValidate(raw, tokens, Date.now() - t0);
  } catch (e) {
    return { ok: false, elapsed: Date.now() - t0, jsonError: (e as Error).message };
  }
}

// ─── Native generateContent endpoint with response_schema ────────────────
//
// Gemini's native endpoint supports `responseSchema` + `responseMimeType:
// "application/json"` and is documented to actually constrain decoding,
// unlike the OpenAI-compat layer.

async function callNative(body: Record<string, unknown>): Promise<{ raw: string; tokens?: number }> {
  const res = await fetch(NATIVE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json() as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { candidatesTokenCount?: number };
  };
  const raw = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  return { raw, tokens: j.usageMetadata?.candidatesTokenCount };
}

// Native endpoint requires a "cleaned" schema — no `additionalProperties`,
// no `description` on most fields. Strip those before sending.
function geminiCleanSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(geminiCleanSchema);
  if (s && typeof s === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
      if (k === "additionalProperties") continue;
      out[k] = geminiCleanSchema(v);
    }
    return out;
  }
  return s;
}

async function approachC_native_responseschema(sys: string, user: string): Promise<ApproachResult> {
  const t0 = Date.now();
  try {
    const { raw, tokens } = await callNative({
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: geminiCleanSchema(CHAT_REPLY_SCHEMA),
        maxOutputTokens: 1000,
        temperature: 0.8,
      },
    });
    return parseAndValidate(raw, tokens, Date.now() - t0);
  } catch (e) {
    return { ok: false, elapsed: Date.now() - t0, jsonError: (e as Error).message };
  }
}

async function approachD_native_with_explicit_instruction(sys: string, user: string): Promise<ApproachResult> {
  const t0 = Date.now();
  try {
    const { raw, tokens } = await callNative({
      systemInstruction: { parts: [{ text: `${sys}\n\nReply with ONLY a JSON object matching the provided schema. No preamble.` }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: geminiCleanSchema(CHAT_REPLY_SCHEMA),
        maxOutputTokens: 1000,
        temperature: 0.8,
      },
    });
    return parseAndValidate(raw, tokens, Date.now() - t0);
  } catch (e) {
    return { ok: false, elapsed: Date.now() - t0, jsonError: (e as Error).message };
  }
}

// ─── shared parse/validate ───────────────────────────────────────────────

function parseAndValidate(raw: string, tokens: number | undefined, elapsed: number): ApproachResult {
  const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  try {
    const parsedRaw = JSON.parse(cleaned);
    return {
      ok: true,
      elapsed,
      tokens,
      rawContent: raw,
      parsedRaw,
      jsonError: null,
      validated: validateChatReply(parsedRaw),
    };
  } catch (e) {
    return {
      ok: false,
      elapsed,
      tokens,
      rawContent: raw,
      jsonError: (e as Error).message,
    };
  }
}

const APPROACHES = [
  { name: "A: OAI-compat json_schema strict", fn: approachA_oai_jsonschema_strict },
  { name: "B: OAI-compat json_object + explicit JSON-only system", fn: approachB_oai_explicit_json },
  { name: "C: Native generateContent + responseSchema", fn: approachC_native_responseschema },
  { name: "D: Native + responseSchema + explicit instruction", fn: approachD_native_with_explicit_instruction },
];

console.log("─── Gemini 2.5 Flash probe — 4 approaches × 13 inputs ───\n");
const summary: Array<{ approach: string; passes: number; total: number; emptySugs: number }> = [];

for (const a of APPROACHES) {
  console.log(`\n══════════════════════════════════════════════════════════`);
  console.log(`Approach ${a.name}`);
  console.log(`══════════════════════════════════════════════════════════`);
  let passes = 0;
  let emptySugs = 0;
  for (const p of PROBES) {
    const r = await a.fn(p.systemBase, p.user);
    const passed = r.ok && r.validated && r.validated.suggestions.length > 0;
    if (passed) passes++;
    if (r.validated && r.validated.suggestions.length === 0) emptySugs++;
    console.log(`  ▸ ${p.name}: ${passed ? "✅" : "❌"}  (${r.elapsed}ms${r.tokens ? `, tok=${r.tokens}` : ""})`);
    if (!r.ok) {
      console.log(`      raw[200]: ${r.rawContent?.slice(0, 200) ?? "(no content)"}…`);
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
  : "⚠️  No approach passed 13/13. Gemini stays on plain-text path."));
