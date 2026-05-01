// Run: deno run --allow-env --allow-net --allow-read scripts/probe_tones_real_chars.ts
//
// Real-character × real-tone probe. Loads Lena / Nadia / Marcus prompt
// fragments + tone styles from production Supabase, builds a near-prod
// systemPrompt via the actual buildSystemPrompt(), and calls Gemini
// (with Haiku fallback) just like prod. For each (character × tone) cell
// we print the model's reply so the user can eyeball whether each tone
// actually shifts the voice.
//
// Why this probe: chat_core.ts:659-672 wraps the tone description + 8
// examples into stylePromptText. system_prompt_builder.ts:353-354 then
// injects a misleading "(Note: a roleplay lens is active...)" annotation.
// We want empirical evidence of how much that noise costs us before fixing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildSystemPrompt, type SystemPromptInput } from "../supabase/functions/_shared/system_prompt_builder.ts";
import { callLLMStructured } from "../supabase/functions/_shared/llm_provider.ts";
import { PRIMARY_CHAT_MODEL } from "../supabase/functions/_shared/config.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const CHARACTERS = ["lena", "nadia", "marcus"];
const TONES: (string | null)[] = [null, "flirty", "sarcastic", "chill"];

// Two test prompts — one neutral question (forces tone to color voice),
// one situation-loaded (gives tone something to *react* to).
const USER_MSGS = [
  { id: "neutral",  text: "что делаешь?" },
  { id: "loaded",   text: "я тут случайно облил кофе ноутбук, он не включается. что делать?" },
];

interface CharacterRow {
  id: string;
  name: string;
  gender: string;
  occupation: string;
  system_prompt_fragments: {
    identity_block?: string;
    communication_block?: string;
    emotional_block?: string;
    relationship_blocks?: Record<string, string>;
  };
  canon: Record<string, unknown> | null;
  interests: string[] | null;
  favorites: Record<string, unknown> | null;
  personality_type: string | null;
  knowledge: Array<{ fact: string; category: string }> | null;
  domains_of_comfort: Array<{ title: string; keywords: string[] }> | null;
  voice_style: string | null;
  personality: { core_traits?: string[]; communication_style?: string } | null;
}

interface ToneRow {
  slug: string;
  name: string;
  description: string;
  examples: Record<string, string[]>;
  prompt_text: string | null;
}

async function loadCharacters(): Promise<CharacterRow[]> {
  const { data, error } = await supabase
    .from("characters")
    .select("id, name, gender, occupation, system_prompt_fragments, canon, interests, favorites, personality_type, knowledge, domains_of_comfort, voice_style, personality")
    .in("id", CHARACTERS);
  if (error) throw error;
  return data as CharacterRow[];
}

async function loadTones(): Promise<Map<string, ToneRow>> {
  const { data, error } = await supabase
    .from("communication_styles")
    .select("slug, name, description, examples, prompt_text")
    .eq("axis", "tone")
    .eq("is_active", true);
  if (error) throw error;
  const map = new Map<string, ToneRow>();
  for (const row of data as ToneRow[]) map.set(row.slug, row);
  return map;
}

function pickRussianFemaleExamples(examples: Record<string, string[]>, gender: string): string[] {
  const key = gender === "male" ? "ru_m" : "ru_f";
  return examples[key] ?? examples["ru"] ?? examples["en"] ?? [];
}

function sampleN<T>(xs: T[], n: number): T[] {
  const copy = [...xs];
  const out: T[] = [];
  while (out.length < n && copy.length > 0) {
    const i = Math.floor(Math.random() * copy.length);
    out.push(copy.splice(i, 1)[0]);
  }
  return out;
}

/** Mirror of chat_core.ts:659-672 stylePromptText composition. */
function buildStylePromptForTone(tone: ToneRow, gender: string): string {
  const pool = pickRussianFemaleExamples(tone.examples, gender);
  const samples = sampleN(pool, 8);
  if (samples.length > 0) {
    return `ACTIVE TONE: ${tone.name} — ${tone.description}

The user has picked this tone as your CONVERSATIONAL REGISTER. You remain YOU — same identity, personality, memories, biography, opinions. The tone shapes the vibe and vocabulary of WHAT you say — emotional pitch, formality, level of warmth/edge.

Examples of how this tone sounds:
${samples.map(e => `- "${e}"`).join("\n")}`;
  }
  return tone.prompt_text ?? "";
}

function buildPromptInput(char: CharacterRow, stylePromptText: string | null, toneSlug: string | null): SystemPromptInput {
  const fragments = char.system_prompt_fragments ?? {};
  const canon = char.canon as SystemPromptInput["canon"];
  return {
    characterName: char.name,
    characterOccupation: char.occupation,
    fragments: {
      identity_block: fragments.identity_block ?? "",
      communication_block: fragments.communication_block ?? "",
      emotional_block: fragments.emotional_block ?? "",
      relationship_blocks: fragments.relationship_blocks ?? {},
    },
    canon,
    interests: char.interests ?? [],
    favorites: char.favorites as SystemPromptInput["favorites"],
    knowledge: char.knowledge ?? [],
    domains: char.domains_of_comfort ?? [],
    voiceStyle: char.voice_style,
    personality: char.personality,
    currentLevel: 5,
    currentMode: "friend",
    activeMilestones: [],
    displayName: "test",
    userGender: "male",
    memories: null,
    userCity: null,
    cityAsked: false,
    stylePromptText,
    toneSlug,
    personalityPromptText: null,
    ambientContext: null,
    userContext: null,
    integrationContext: null,
    connectedIntegrations: new Set(),
    platform: "app",
    tier: "plus",
    imageQuotaRemaining: 5,
    suppressSelfie: false,
    photoRequest: null,
    currentMessageCount: 10,
    outfitHint: "",
    trigger: null,
    triggerContext: null,
    userLanguage: "ru",
    chipType: null,
  };
}

interface CellResult {
  character: string;
  toneSlug: string | null;
  msgId: string;
  msgText: string;
  reply: string;
  charsLen: number;
  bubbles: number;
  modelUsed: string;  // "gemini" or "haiku" (after fallback)
  fallback: boolean;
}

const fallbackEvents: string[] = [];
const origWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" ");
  if (line.startsWith("[llm-fallback]")) fallbackEvents.push(line);
  origWarn(...args);
};

async function runCell(char: CharacterRow, tone: ToneRow | null, msg: { id: string; text: string }): Promise<CellResult> {
  const stylePromptText = tone ? buildStylePromptForTone(tone, char.gender) : null;
  const toneSlug = tone?.slug ?? null;
  const input = buildPromptInput(char, stylePromptText, toneSlug);
  const systemPrompt = buildSystemPrompt(input);

  const before = fallbackEvents.length;
  let reply = "";
  try {
    const r = await callLLMStructured({
      model: PRIMARY_CHAT_MODEL,
      maxTokens: 1000,
      systemPrompt,
      messages: [{ role: "user", content: msg.text }],
    });
    reply = r.parsed.message ?? "";
  } catch (e) {
    reply = `(error: ${e instanceof Error ? e.message.slice(0, 80) : String(e)})`;
  }
  const fallback = fallbackEvents.length > before;
  const bubbles = reply.split(/\n\n+/).filter(b => b.trim().length > 0).length;
  return {
    character: char.name,
    toneSlug,
    msgId: msg.id,
    msgText: msg.text,
    reply,
    charsLen: reply.length,
    bubbles,
    modelUsed: fallback ? "haiku" : "gemini",
    fallback,
  };
}

async function main() {
  console.log(`\nProbe: real character prompts × tones via ${PRIMARY_CHAT_MODEL} (Haiku fallback enabled)\n`);
  const characters = await loadCharacters();
  if (characters.length !== 3) {
    console.error(`Expected 3 characters, got ${characters.length}: ${characters.map(c => c.id).join(", ")}`);
    Deno.exit(1);
  }
  const tones = await loadTones();
  console.log(`Loaded characters: ${characters.map(c => c.id).join(", ")}`);
  console.log(`Loaded tones: ${[...tones.keys()].join(", ")}\n`);

  const results: CellResult[] = [];
  for (const char of characters) {
    for (const msg of USER_MSGS) {
      for (const toneSlug of TONES) {
        const tone = toneSlug ? tones.get(toneSlug) ?? null : null;
        const r = await runCell(char, tone, msg);
        results.push(r);
        const t = toneSlug ?? "(none)";
        console.log(`  ${char.name.padEnd(7)} | ${t.padEnd(10)} | ${msg.id.padEnd(8)} | ${r.modelUsed.padEnd(6)} | ${r.charsLen}c | "${r.reply.slice(0, 90).replace(/\n/g, " ↵ ")}"`);
      }
    }
  }

  // Print full replies grouped by message
  for (const msg of USER_MSGS) {
    console.log(`\n═══ User said: "${msg.text}" ═══`);
    for (const char of characters) {
      console.log(`\n  ── ${char.name} ──`);
      for (const toneSlug of TONES) {
        const cell = results.find(r => r.character === char.name && r.toneSlug === toneSlug && r.msgId === msg.id);
        if (!cell) continue;
        const tag = `[${toneSlug ?? "(none)"}]`.padEnd(13);
        console.log(`  ${tag} ${cell.reply}`);
      }
    }
  }

  if (fallbackEvents.length > 0) {
    console.log(`\n  ${fallbackEvents.length} fallback events captured:`);
    for (const ev of fallbackEvents) console.log(`    ${ev}`);
  }
}

await main();
