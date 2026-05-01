// Run: deno run --allow-env --allow-net --allow-read scripts/probe_tone_plus_lens.ts
//
// Verifies that when BOTH a tone and a roleplay lens are active:
//   1. Pass1 system prompt contains the tone (with all examples).
//   2. Pass2 restyle prompt contains the lens (with all examples).
//   3. Counts of injected examples match the new "inject all" policy.
//
// We don't run the full executeRestylePipeline (it requires the entire
// prepareChat machinery + DB / image / waitUntil plumbing). Instead we
// rebuild the two prompts the way chat_core would, count what's in them,
// and call Gemini pass1 with the tone-active system prompt to see actual
// output. Pass2 (Opus restyle) is invoked separately to demonstrate that
// the lens block is wired and effective.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildSystemPrompt, type SystemPromptInput } from "../supabase/functions/_shared/system_prompt_builder.ts";
import { callLLMStructured } from "../supabase/functions/_shared/llm_provider.ts";
import { PRIMARY_CHAT_MODEL } from "../supabase/functions/_shared/config.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

interface CharacterRow {
  id: string;
  name: string;
  gender: string;
  occupation: string;
  system_prompt_fragments: Record<string, unknown>;
  canon: Record<string, unknown> | null;
  interests: string[] | null;
  favorites: Record<string, unknown> | null;
  personality_type: string | null;
  knowledge: Array<{ fact: string; category: string }> | null;
  domains_of_comfort: Array<{ title: string; keywords: string[] }> | null;
  voice_style: string | null;
  personality: { core_traits?: string[]; communication_style?: string } | null;
}

interface StyleRow {
  slug: string;
  name: string;
  description: string;
  axis: string;
  examples: Record<string, string[]>;
  prompt_text: string | null;
}

const TEST_CASES = [
  { character: "lena",   tone: "sarcastic", lens: "vampire" },  // user's screenshot scenario
  { character: "lena",   tone: "flirty",    lens: "poet" },
  { character: "marcus", tone: "chill",     lens: "noir" },
];

const USER_MSG = "что делаешь сегодня вечером?";

async function loadAll() {
  const charIds = [...new Set(TEST_CASES.map(t => t.character))];
  const styleSlugs = [...new Set(TEST_CASES.flatMap(t => [t.tone, t.lens]))];

  const [{ data: charData }, { data: styleData }] = await Promise.all([
    supabase.from("characters").select("id, name, gender, occupation, system_prompt_fragments, canon, interests, favorites, personality_type, knowledge, domains_of_comfort, voice_style, personality").in("id", charIds),
    supabase.from("communication_styles").select("slug, name, description, axis, examples, prompt_text").in("slug", styleSlugs),
  ]);

  return {
    chars: new Map((charData as CharacterRow[]).map(c => [c.id, c])),
    styles: new Map((styleData as StyleRow[]).map(s => [s.slug, s])),
  };
}

function genderSuffixFor(g: string): "f" | "m" {
  return g === "male" || g === "man" ? "m" : "f";
}
function pickPool(examples: Record<string, string[]>, gender: "f" | "m"): string[] {
  const key = `ru_${gender}`;
  return examples[key] ?? examples["ru"] ?? examples["en"] ?? [];
}

function buildPass1SystemPrompt(char: CharacterRow, tone: StyleRow): string {
  const gender = genderSuffixFor(char.gender);
  const pool = pickPool(tone.examples, gender);
  // Mirror chat_core.ts:661 — samplesFor(toneStyle, 200, 0). 200 caps at pool size.
  const toneSamples = pool.slice(0, 200);
  const stylePromptText = `ACTIVE TONE: ${tone.name} — ${tone.description}

The user has picked this tone as your CONVERSATIONAL REGISTER. You remain YOU — same identity, personality, memories, biography, opinions. The tone shapes the vibe and vocabulary of WHAT you say — emotional pitch, formality, level of warmth/edge.

Examples of how this tone sounds:
${toneSamples.map(e => `- "${e}"`).join("\n")}`;

  const fragments = char.system_prompt_fragments as { identity_block?: string; communication_block?: string; emotional_block?: string; relationship_blocks?: Record<string, string> };
  const input: SystemPromptInput = {
    characterName: char.name,
    characterOccupation: char.occupation,
    fragments: {
      identity_block: fragments.identity_block ?? "",
      communication_block: fragments.communication_block ?? "",
      emotional_block: fragments.emotional_block ?? "",
      relationship_blocks: fragments.relationship_blocks ?? {},
    },
    canon: char.canon as SystemPromptInput["canon"],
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
    toneSlug: tone.slug,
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
  return buildSystemPrompt(input);
}

/** Mirror of restyle_pipeline.ts buildPass2SystemPrompt — minimal version,
 *  enough to count examples and exercise the lens block. */
function buildPass2RestylePrompt(char: CharacterRow, tone: StyleRow, lens: StyleRow): { prompt: string; lensExamples: string[] } {
  const gender = genderSuffixFor(char.gender);
  const lensPool = pickPool(lens.examples, gender);
  const lensExamples = lensPool.slice(0, 200);  // matches new chat_core.ts:684 — samplesFor(roleplayStyle, 0, 200)
  const charName = char.name;

  // Real prompt scaffold — copies the structure from restyle_pipeline.ts:306-334
  const applyBlock = `- Tone: ${tone.name} — ${tone.description}\n- Lens: ${lens.name} — ${lens.description}`;
  const blendInteraction = `- The Tone uses the Lens — do NOT alternate between them. ${tone.name} energy should be expressed THROUGH ${lens.name} imagery (e.g. Flirty through vampire/night imagery, not Flirty in one sentence and vampire in the next).\n- Use 0-2 lens motifs per message. More than that feels performative.`;

  const prompt = `Rewrite the draft reply in ${charName}'s voice.

CORE RULE:
Tone uses Lens. Lens does not replace identity. Personality decides what matters.

PRESERVE (do not alter):
- meaning, facts, intent of the draft
- safety boundaries
- language (same as user's message)
- ${charName}'s real identity, biography, memories, current life context

APPLY:
${applyBlock}

Examples of ${lens.name} voice (use as texture reference, NOT as facts about ${charName}):
${lensExamples.map(e => `- "${e}"`).join("\n")}

BLEND RULE:
${blendInteraction}
- Keep it chat-like — text messages, not monologues. 1-3 sentences

Output ONLY the reply, nothing else — no commentary, no meta-text, no explanations.`;

  return { prompt, lensExamples };
}

async function callPass1(systemPrompt: string, userMsg: string): Promise<string> {
  const r = await callLLMStructured({
    model: PRIMARY_CHAT_MODEL,
    maxTokens: 1000,
    systemPrompt,
    messages: [{ role: "user", content: userMsg }],
  });
  return r.parsed.message ?? "";
}

async function callPass2Restyle(systemPrompt: string, userMsg: string, draft: string): Promise<string> {
  const userContent = `User said: "${userMsg.trim()}"\n\nDraft idea/intent to convey: "${draft}"\n\nReply to the user in style.`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-opus-4-6",
      max_tokens: 200,  // matches restyle_pipeline.ts:340 (current prod value)
      system: [{ type: "text", text: systemPrompt }],
      messages: [{ role: "user", content: userContent }],
      stream: false,
    }),
  });
  if (!r.ok) {
    return `(restyle error: HTTP ${r.status})`;
  }
  const j = await r.json();
  return j.content?.[0]?.text ?? "";
}

async function main() {
  console.log(`\nProbe: tone + lens stacking (real chars from prod)\n`);
  const { chars, styles } = await loadAll();

  for (const tc of TEST_CASES) {
    const char = chars.get(tc.character)!;
    const tone = styles.get(tc.tone)!;
    const lens = styles.get(tc.lens)!;

    const gender = genderSuffixFor(char.gender);
    const tonePool = pickPool(tone.examples, gender);
    const lensPool = pickPool(lens.examples, gender);

    const pass1Sys = buildPass1SystemPrompt(char, tone);
    const { prompt: pass2Sys, lensExamples } = buildPass2RestylePrompt(char, tone, lens);

    // Count examples actually injected into each prompt by counting "- " bullet lines after the tone/lens section header.
    const toneInjected = (pass1Sys.match(/Examples of how this tone sounds:\n([\s\S]*?)(\n\n|\n##|$)/)?.[1].split("\n").filter(l => l.startsWith('- "')).length) ?? 0;
    const lensInjected = lensExamples.length;

    console.log(`══ ${char.name} × ${tone.name} (tone) + ${lens.name} (lens) ══`);
    console.log(`  Pool sizes: tone=${tonePool.length} (ru_${gender}), lens=${lensPool.length} (ru_${gender})`);
    console.log(`  Injected:   tone=${toneInjected} into pass1 sys, lens=${lensInjected} into pass2 restyle`);
    console.log(`  Pass1 sys total length: ${pass1Sys.length} chars`);
    console.log(`  Pass2 restyle prompt length: ${pass2Sys.length} chars`);
    console.log(`  First 3 tone examples: ${tonePool.slice(0, 3).map(s => `"${s}"`).join(", ")}`);
    console.log(`  First 3 lens examples: ${lensPool.slice(0, 3).map(s => `"${s}"`).join(", ")}`);

    // Run actual full chain
    const pass1Msg = await callPass1(pass1Sys, USER_MSG);
    const pass2Msg = await callPass2Restyle(pass2Sys, USER_MSG, pass1Msg);

    console.log(`\n  User said:    "${USER_MSG}"`);
    console.log(`  Pass1 (tone): "${pass1Msg}"`);
    console.log(`  Pass2 (lens): "${pass2Msg}"`);
    console.log("");
  }
}

await main();
