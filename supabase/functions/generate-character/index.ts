// supabase/functions/generate-character/index.ts  [v30-fix]
// Orchestrates full UGC character creation (v3 guided flow):
//   1. JWT auth + tier limit check
//   2. Server-side name generation (dedup against user's existing characters)
//   3. Name moderation (Layer 1: instant banlist)
//   4. Claude profile enrichment (backstory, traits, favorites, secrets — fallback if fails)
//   5. INSERT into characters (source='ugc')
//   6. INSERT generation job
//   7. Fire-and-forget → generate-character-avatar
//   8. Return { character_id, job_id, profile }
//
// Supports both v3 (preset-based) and legacy (traits-based) request formats.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isNameBanned } from "../_shared/banned_names.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";
import {
  ugcProfileSchema,
  buildProfilePrompt,
  buildFallbackProfile,
  buildFallbackConversationStarters,
  generateGreetingSequence,
  parseClaudeJson,
  type UgcProfile as _UgcProfile,
} from "../_shared/ugc_profile_schema.ts";
import {
  PRESETS,
  PRESET_IDS,
  INTERESTS,
  INTEREST_RELATIONSHIP_IDS,
  assignMoodFromPreset,
  generateTagline,
  generateName,
  generateSummary,
  generateCtaText as taxonomyCtaText,
  ageVibeToAge,
  pickInterestRelationship,
} from "../_shared/creation_taxonomy.ts";
import { UGC_LIMITS } from "../_shared/config.ts";
import { type LangPair } from "../_shared/translate_starters.ts";
import { persistStartersWithTranslate } from "../_shared/persist_starters.ts";
import { normalizeTier } from "../_shared/normalize_tier.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

/**
 * Fire the slow (~50s) Claude profile enrichment as a SEPARATE edge function
 * invocation. Critical for concurrency: if we ran it inline as a fire-and-forget
 * promise, the runtime would keep this worker alive until enrich finished
 * (execution_time_ms ≈ 53s in logs), exhausting the worker pool when many users
 * create characters. By POSTing to a dedicated function we hand the work off in
 * <50ms and free this worker for the next request.
 *
 * Service-role-authenticated; safe to call from server-only edge functions.
 */
function fireBackgroundEnrich(
  characterId: string,
  enrichParams: Parameters<typeof buildProfilePrompt>[0],
  appLanguage?: LangPair,
): void {
  const p = fetch(`${SUPABASE_URL}/functions/v1/enrich-character-claude`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      character_id: characterId,
      enrich_params: enrichParams,
      app_language: appLanguage,
    }),
  }).then((res) => {
    if (!res.ok) {
      console.error(`enrich-character-claude returned ${res.status}`);
    }
  }).catch((err) => {
    console.error("Failed to fire enrich-character-claude:", err);
  });
  // Keep this worker alive long enough for the fetch to actually leave —
  // otherwise Deno cancels unawaited promises when the response is sent
  // and the enrich call never reaches the dedicated function.
  // @ts-ignore: EdgeRuntime is provided by Supabase Edge Runtime
  if (typeof EdgeRuntime !== "undefined") {
    // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
    EdgeRuntime.waitUntil(p);
  }
}

/**
 * Fire generate-rewards-flavor as a background side-effect — same
 * fire-and-forget pattern as fireBackgroundEnrich. The flavor function
 * generates per-character override fields (character_desc, scene_hint
 * for packs; voice_intro, sample_line, mode_photo_addon for modes) and
 * upserts them into character_rewards_flavor. Until it persists, the
 * catalog response uses the bundle defaults via mergeFlavor — UGC never
 * shows raw blank cells.
 *
 * Failures are logged and swallowed; the user's character creation
 * succeeds regardless of flavor generation.
 */
function fireBackgroundRewardsFlavor(characterId: string): void {
  const p = fetch(`${SUPABASE_URL}/functions/v1/generate-rewards-flavor`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({ character_id: characterId }),
  }).then((res) => {
    if (!res.ok) {
      console.error(
        `generate-rewards-flavor returned ${res.status} for ${characterId}`,
      );
    }
  }).catch((err) => {
    console.error("Failed to fire generate-rewards-flavor:", err);
  });
  // @ts-ignore: EdgeRuntime is provided by Supabase Edge Runtime
  if (typeof EdgeRuntime !== "undefined") {
    // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
    EdgeRuntime.waitUntil(p);
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/**
 * Call Claude to enrich a character profile and update the characters row.
 * Used both by the async `_enrich` endpoint and inline during V3 creation
 * (so the creation response already carries rich data — no client re-fetch needed).
 *
 * Returns the validated profile on success, or null on any failure (timeout,
 * API error, JSON parse, schema validation). Failure is non-fatal — caller
 * keeps its fallback values. Timeout defaults to 25s to stay under edge
 * function limits while giving Claude room to respond.
 */
async function enrichCharacterViaClaude(
  supabase: ReturnType<typeof createClient>,
  characterId: string,
  enrichParams: Parameters<typeof buildProfilePrompt>[0],
  // 90s — big prompt (backstory + 16 milestones + knowledge + favorites + traits
  // in one JSON). Earlier values (25s, 50s) were too tight — characters landed on
  // fallback data. Edge function hard limit is 150s, headroom kept for network +
  // DB update. Creation POST still fits well under the gateway timeout.
  timeoutMs = 90000,
  // The locale the creator's app was running in at character-creation time.
  // Used to label the primary copy of greeting_sequence / conversation_starters
  // (Claude follows the prompt's language) and to pick which direction the
  // post-save translate pass should run. Optional — the call still works
  // without it; we just default the primary slot to 'en' and skip translation.
  appLanguage?: LangPair,
): Promise<import("../_shared/ugc_profile_schema.ts").UgcProfile | null> {
  const _elog = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "ENRICH", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };
  await _elog("START", { characterId, name: enrichParams.name });

  try {
    const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 4096,
        messages: [{ role: "user", content: buildProfilePrompt(enrichParams) }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    await _elog("API_RESPONSE", { status: anthropicResponse.status, ok: anthropicResponse.ok });

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      await _elog("API_ERROR", { status: anthropicResponse.status, body: errBody.slice(0, 500) });
      return null;
    }

    const claudeResult = await anthropicResponse.json();
    const rawText = claudeResult.content?.[0]?.text ?? "";
    await _elog("CLAUDE_RAW", { textLen: rawText.length, preview: rawText.slice(0, 300) });

    const parsed = parseClaudeJson(rawText);
    const validated = ugcProfileSchema.parse(parsed);

    await supabase.from("characters").update({
      system_prompt_fragments: validated.system_prompt_fragments,
      system_prompt: validated.system_prompt_fragments.identity_block,
      milestones: validated.milestones,
      knowledge: validated.knowledge,
      knowledge_facts: validated.knowledge,
      backstory: validated.backstory,
      bio_short: validated.bio_short,
      interests: validated.interests,
      favorites: validated.favorites,
      personality_traits: validated.personality_traits,
      chip_palette: validated.chip_palette,
      compatibility_hint: validated.opening_line,
      tagline: validated.bio_short.split(".")[0] + ".",
    }).eq("id", characterId);

    // Merge Claude's user-voice conversation_starters into ugc_params if Claude
    // returned them. Optional in the schema — when missing we leave the existing
    // fallback starters in place. This is wrapped in try/catch so a transient
    // DB blip can't fail the rest of the enrich path.
    if (validated.conversation_starters && validated.conversation_starters.length === 3) {
      try {
        await persistStartersWithTranslate(supabase, characterId, {
          openingLine: validated.opening_line,
          conversationStarters: validated.conversation_starters,
          primaryLang: appLanguage ?? "en",
        });
      } catch (mergeErr) {
        await _elog("STARTERS_MERGE_FAILED", { error: String(mergeErr) });
      }
    }

    await _elog("OK", { characterId, backstoryLen: validated.backstory.length });
    return validated;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await _elog("FAILED", { characterId, error: errMsg, stack: (err as Error)?.stack?.slice(0, 500) });
    console.error(`Claude enrichment failed for ${characterId}:`, err);
    return null;
  }
}

/**
 * Mini Claude call — returns bio_short (2 sentences) + interest_chips (4-6 specific
 * tags) for the "Meet your character" card. Fast (~2-4s, uses Haiku with a tiny
 * prompt), so the card renders rich text immediately on creation.
 * Everything heavier (backstory, favorites, milestones, knowledge, personality traits)
 * runs via `enrichCharacterViaClaude` fire-and-forget.
 */
async function enrichBioShortOnly(
  supabase: ReturnType<typeof createClient>,
  characterId: string,
  params: {
    name: string;
    gender?: string;
    age?: number;
    city?: string;
    nationality?: string;
    preset?: string;
    modifiers?: string[];
    structuredInterests?: Array<{ category_id: string; subcategories: string[]; relationship?: string | null }>;
    signatureValue?: string | null;
  },
  timeoutMs = 10000,
): Promise<{ bio_short: string; interest_chips: string[] } | null> {
  const _log = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "BIO_SHORT", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };

  try {
    const interestsLine = (params.structuredInterests ?? []).map(i => {
      const rel = i.relationship ? ` (${i.relationship})` : "";
      const subs = i.subcategories.length ? `: ${i.subcategories.join(", ")}` : "";
      return `${i.category_id}${rel}${subs}`;
    }).join("; ");

    const prompt = `Generate a "Meet your character" card preview for an AI companion.

Name: ${params.name}
${params.age ? `Age: ${params.age}` : ""}
${params.gender ? `Gender: ${params.gender}` : ""}
Lives in: ${params.city || "unknown"}${params.nationality ? ` (${params.nationality.toUpperCase()})` : ""} — the character LIVES THERE NOW. Do NOT invent a different city.
Personality: ${params.preset || "balanced"}${params.modifiers?.length ? ` with ${params.modifiers.join(" + ")} modifiers` : ""}
Interests: ${interestsLine || "none specified"}
${params.signatureValue ? `Signature detail: "${params.signatureValue}"` : ""}

Output ONLY this JSON (no preamble, no markdown):

{
  "bio_short": "<2 sentences. Specific and characterful, not template. The 2nd sentence lands with a concrete behavioral detail you'd remember about them.>",
  "interest_chips": ["<tag 1>", "<tag 2>", "<tag 3>", "<tag 4>", "<tag 5>"]
}

Rules for interest_chips:
- 4 to 6 items, each 1-3 words, all lowercase (e.g. "graphic design", "specialty coffee", "architecture", "cooking", "running")
- MUST be specific within the user's picked categories — translate category+subcategory into a concrete chip (Food & Drinks > Coffee → "specialty coffee", not "food")
- Add 1-2 character-defining extras implied by the personality/modifiers/signature that weren't in the picks but fit
- No emojis, no hashtags`;

    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 400,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      await _log("API_ERROR", { status: response.status });
      return null;
    }

    const result = await response.json();
    const rawText = (result.content?.[0]?.text ?? "").trim();
    if (!rawText) {
      await _log("EMPTY");
      return null;
    }

    // Tolerate ```json fences
    let cleanText = rawText;
    if (cleanText.startsWith("```")) {
      cleanText = cleanText.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
    }

    const parsed = JSON.parse(cleanText);
    const bioShort = String(parsed.bio_short ?? "").trim();
    const chips = Array.isArray(parsed.interest_chips)
      ? parsed.interest_chips.filter((c: unknown): c is string => typeof c === "string" && c.trim().length > 0).slice(0, 6)
      : [];

    if (bioShort.length < 20) {
      await _log("TOO_SHORT", { bioLen: bioShort.length });
      return null;
    }

    // Persist so big Claude enrich won't race the card UI — big enrich may
    // overwrite with its own richer version later, which is fine.
    await supabase.from("characters").update({
      bio_short: bioShort,
      ...(chips.length > 0 ? { interests: chips } : {}),
    }).eq("id", characterId);

    await _log("OK", { bioLen: bioShort.length, chips: chips.length });
    return { bio_short: bioShort, interest_chips: chips };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await _log("FAILED", { error: errMsg });
    return null;
  }
}

/** Derive personality_type from traits/preset for UGC characters.
 *  Valid types: supportive | intellectual | mysterious | provocative.
 *  Ex-chaotic/chill traits collapse into the closest of these four. */
function derivePersonalityType(traits: string[], preset: string | null): string {
  const t = new Set(traits.map(s => s.toLowerCase()));
  if (t.has("mysterious") || t.has("intense") || t.has("brooding") || t.has("enigmatic")) return "mysterious";
  if (t.has("provocative") || t.has("bold") || t.has("rebellious") || t.has("daring") || t.has("fierce") ||
      t.has("chaotic") || t.has("spontaneous") || t.has("impulsive")) return "provocative";
  if (t.has("intellectual") || t.has("analytical") || t.has("philosophical") || t.has("witty") || t.has("nerdy") ||
      t.has("creative") || t.has("contemplative")) return "intellectual";
  if (t.has("supportive") || t.has("caring") || t.has("nurturing") || t.has("gentle") || t.has("warm") ||
      t.has("chill") || t.has("calm") || t.has("relaxed") || t.has("laid-back") || t.has("easygoing") ||
      t.has("energetic")) return "supportive";
  // Fallback from preset
  if (preset === "mysterious" || preset === "brooding") return "mysterious";
  if (preset === "bold" || preset === "rebel" || preset === "creative" || preset === "chaotic") return "provocative";
  if (preset === "nerd" || preset === "bookworm") return "intellectual";
  if (preset === "softie" || preset === "caretaker") return "supportive";
  return "supportive"; // safe default
}

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ─── Legacy helpers (for old client format) ──────────────────

/** Auto-assign mood_categories based on personality traits (legacy) */
function assignMoodCategories(traits: string[]): string[] {
  const traitSet = new Set(traits.map(t => t.toLowerCase()));
  const moods: string[] = [];

  if (traitSet.has("bold") || traitSet.has("sarcastic") || traitSet.has("provocative") || traitSet.has("confident")) moods.push("spicy");
  if (traitSet.has("intellectual") || traitSet.has("philosophical") || traitSet.has("mysterious") || traitSet.has("analytical")) moods.push("deep");
  if (traitSet.has("caring") || traitSet.has("warm") || traitSet.has("supportive") || traitSet.has("gentle")) moods.push("comfort");
  if (traitSet.has("playful") || traitSet.has("chaotic") || traitSet.has("adventurous") || traitSet.has("spontaneous")) moods.push("chaos");
  if (traitSet.has("relaxed") || traitSet.has("chill") || traitSet.has("laid-back") || traitSet.has("calm")) moods.push("chill");
  if (traitSet.has("romantic") || traitSet.has("flirty") || traitSet.has("passionate") || traitSet.has("charming")) moods.push("flirt");

  if (moods.length === 0) moods.push("chill", "comfort");
  if (moods.length === 1) moods.push("comfort");

  return moods.slice(0, 3);
}

// ─── hex to hair color name ──────────────────────────────────

const HAIR_HEX_MAP: Record<string, string> = {
  "#111111": "black", "#4A2F1A": "dark brown", "#8B5E3C": "auburn",
  "#D4A664": "golden brown", "#E8D5B7": "platinum blonde",
  "#C0392B": "red", "#8E44AD": "purple", "#E075C0": "pink",
  "#4169E1": "blue", "#2196F3": "blue", "#1E88E5": "blue",
  "#00BCD4": "teal", "#009688": "teal",
  "#4CAF50": "green", "#8BC34A": "lime green",
  "#FF5722": "fiery red", "#FF9800": "orange", "#FFC107": "golden",
  "#9E9E9E": "gray", "#607D8B": "silver gray", "#E8E8E8": "platinum",
};

/**
 * Load N real example phrases for a personality from communication_styles.examples.
 * Deterministic: same (slug, seed) pair always yields the same pick, so repeated
 * requests (regen, profile refetch) don't churn the "how they talk" block.
 *
 * Returns [] if the row is missing or examples are empty — caller must fall back
 * to the hardcoded FIRST_MESSAGES/CONV_STARTERS.
 */
async function loadPersonalitySamples(
  supabase: ReturnType<typeof createClient>,
  personalitySlug: string,
  name: string,
  gender: string,
  seed: string,
  count = 5,
): Promise<string[]> {
  // Legacy chars in DB may still carry chaotic/chill — collapse to nearest of the 4 valid types
  // so loadPersonalitySamples doesn't query a removed style row.
  const normalizedSlug =
    personalitySlug === "chaotic" ? "provocative" :
    personalitySlug === "chill" ? "supportive" :
    personalitySlug;
  try {
    const { data: styleRow } = await supabase
      .from("communication_styles")
      .select("examples")
      .eq("slug", normalizedSlug)
      .maybeSingle();

    const examples = (styleRow?.examples ?? null) as Record<string, string[]> | null;
    if (!examples || typeof examples !== "object") return [];

    // Pick language pool: Cyrillic name → ru (with f/m suffix by character gender), else en.
    const isCyrillic = /[а-яА-ЯёЁ]/.test(name);
    const g = gender?.toLowerCase() || "";
    const genderSuffix = (g === "woman" || g === "female") ? "f" : "m";
    const langKey = isCyrillic ? `ru_${genderSuffix}` : "en";

    const pool = examples[langKey] ?? examples["en"] ?? [];
    if (!Array.isArray(pool) || pool.length === 0) return [];

    // Seeded Fisher-Yates. Hash must match pool indices deterministically.
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
    }
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.abs((hash + i * 31) | 0) % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, Math.min(count, shuffled.length));
  } catch (err) {
    console.error("loadPersonalitySamples failed:", err);
    return [];
  }
}

/**
 * Resolve a concrete hairstyle from the user's coarse Short/Medium/Long pick.
 * Picks deterministically from gender-aware pools seeded by characterId so
 * regen stays stable, but two characters with the same length get different
 * styles ("Buzz cut" vs "Crew cut" vs "Pixie cut" etc.).
 *
 * Returned string is meant for direct interpolation into the avatar prompt:
 *   "...with short messy hair, light skin..."
 */
function resolveHairstyle(
  hairLength: string | null | undefined,
  gender: string | null | undefined,
  seed: string,
): string | null {
  if (!hairLength) return null;
  const isMan = (gender || "").toLowerCase() === "male" || (gender || "").toLowerCase() === "man";

  const pools: Record<string, { man: string[]; woman: string[] }> = {
    short: {
      man: [
        "short buzz cut", "short crew cut", "short messy crop", "short slicked-back",
        "short side part", "short textured crop", "short fade", "short curly crop",
      ],
      woman: [
        "short pixie cut", "short bob cut", "short tousled crop", "short sleek bob",
        "short wavy crop", "short undercut pixie", "short blunt bob",
      ],
    },
    medium: {
      man: [
        "medium-length wavy hair", "medium-length tousled hair", "medium-length side-part",
        "medium-length curly hair", "medium-length slicked back", "shoulder-length flowy hair",
      ],
      woman: [
        "shoulder-length wavy hair", "medium-length lob", "medium-length layered hair",
        "medium-length curly hair", "medium-length half-up half-down", "shoulder-length sleek hair",
      ],
    },
    long: {
      man: [
        "long flowing hair", "long hair tied in a man-bun", "long curly hair",
        "long hair with center part", "long wavy hair past shoulders",
      ],
      woman: [
        "long straight hair", "long wavy hair", "long curly hair", "long hair in a high ponytail",
        "long hair in a low bun", "long braided hair", "long beach-wave hair", "long hair with bangs",
      ],
    },
  };

  const pool = pools[hairLength.toLowerCase()];
  if (!pool) return hairLength;
  const styles = isMan ? pool.man : pool.woman;
  if (styles.length === 0) return hairLength;

  // Hash characterId + length to get a stable index.
  const seedStr = seed + hairLength;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = ((hash << 5) - hash + seedStr.charCodeAt(i)) | 0;
  }
  return styles[Math.abs(hash) % styles.length];
}

function hexToHairName(hex: string): string {
  if (!hex) return "";
  // Exact match
  const upper = hex.toUpperCase();
  for (const [k, v] of Object.entries(HAIR_HEX_MAP)) {
    if (k.toUpperCase() === upper) return v;
  }
  // If not hex, already a name
  if (!hex.startsWith("#")) return hex;
  // Fallback: guess from RGB
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (b > r && b > g && b > 150) return "blue";
  if (r > g && r > b && r > 180 && g < 100) return "red";
  if (r > 200 && g > 150 && b < 100) return "golden";
  if (r > 180 && g < 120 && b > 150) return "pink";
  if (g > r && g > b && g > 150) return "green";
  if (r > 100 && g < 80 && b > 100) return "purple";
  if (r < 50 && g < 50 && b < 50) return "black";
  if (r > 200 && g > 200 && b > 200) return "platinum blonde";
  if (r > 150 && g > 100 && b < 80) return "brown";
  return "dark";
}

// ─── v3 request interface ────────────────────────────────────

interface V3CreateRequest {
  preset: string;
  modifiers: string[];
  /**
   * Each interest has a category id, optional picked subcategories, and optional
   * relationship ("makes" | "collects" | "lives" | "argues" | "studies") that
   * defines HOW the character engages with this category (Phase 1 of Interest DNA).
   */
  interests: Array<{ id: string; subs: string[]; relationship?: string | null }>;
  signature_type: string | null;
  signature_value: string | null;
  visual_vibe: string | null;
  age_vibe: string;
  style: string;
  detail: string | null;
  accent_color: string;
  gender: string;
  skin_tone: string | null;
  hair_color: string | null;
  /** Coarse hair length picker on the client: "short" | "medium" | "long".
   * Server resolves a specific style (Buzz cut, Bob, Bun, etc.) under the hood. */
  hair_length: string | null;
  /** When true, skip Claude calls — character row is created with placeholder
   * interest data and avatar gen is triggered. Used for two-phase flow where
   * client calls finalize later to fill in interests + run Claude. */
  _prepare?: boolean;
  /** Creator's active app locale. Stored as `ugc_params.primary_language` and
   *  drives the bilingual translate pass for greeting_sequence/conversation_starters
   *  (see persistStartersWithTranslate). Optional; defaults to "en". */
  app_language?: LangPair;
}

/** Check if request uses v3 format (has `preset` field) */
function isV3Request(raw: Record<string, unknown>): boolean {
  return typeof raw.preset === "string" && PRESET_IDS.includes(raw.preset as string);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const edgeLog = createEdgeLogger("generate-character", req);
  await edgeLog.entry();

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const _topLog = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "GEN_CHAR", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };

  try {
    await _topLog("REQUEST", { method: req.method, url: req.url });

    // --- 0. Parse body first (needed to detect internal enrich calls) ---
    const raw = await req.json();

    // --- 0b. Internal enrich call — service-role auth, skip JWT ---
    const authHeader = req.headers.get("Authorization");
    if (raw._enrich && raw.character_id) {
      const token = authHeader?.replace("Bearer ", "") ?? "";
      if (token !== SUPABASE_SERVICE_ROLE_KEY) {
        await _topLog("ENRICH_AUTH_FAILED", { hasToken: !!token });
        return errorResponse(403, { error: "Forbidden" });
      }
      await _topLog("ENRICH_DISPATCH", { characterId: raw.character_id });
      // Fall through to enrich handler below
    }

    // --- 1. JWT auth (for user-facing requests) ---
    let user: { id: string } | null = null;
    if (!raw._enrich) {
      if (!authHeader) {
        await _topLog("NO_AUTH_HEADER");
        return errorResponse(401, { error: "Missing authorization header" });
      }

      const token = authHeader.replace("Bearer ", "");
      const { data: { user: authUser }, error: authError } = await supabase.auth.getUser(token);

      if (authError || !authUser) {
        await _topLog("AUTH_FAILED", { error: authError?.message });
        return errorResponse(401, { error: "Invalid or expired token" });
      }
      user = authUser;
    }

    await _topLog("PARSED", { userId: user?.id ?? "service-role", keys: Object.keys(raw), hasPreset: !!raw.preset, hasRegenerate: !!raw._regenerate, hasEnrich: !!raw._enrich });

    // --- Regenerate mode: re-trigger avatar generation for existing character ---
    if (raw._regenerate && raw.character_id && raw.job_id) {
      const charId = raw.character_id as string;
      const jobId = raw.job_id as string;

      const { data: charRow, error: charErr } = await supabase
        .from("characters")
        .select("id, creator_id, ugc_params")
        .eq("id", charId)
        .maybeSingle();

      if (charErr || !charRow || charRow.creator_id !== user?.id) {
        await _topLog("REGEN_403", { charId, charErr: charErr?.message, found: !!charRow, creatorMatch: charRow?.creator_id === user?.id });
        return errorResponse(403, { error: "Character not found or not yours" });
      }

      // Pass stored ugc_params to avatar gen (works for both v3 and legacy)
      const storedParams = (charRow.ugc_params ?? {}) as Record<string, unknown>;
      const avatarUrl = `${SUPABASE_URL}/functions/v1/generate-character-avatar`;
      // Map hair_color hex → human-readable name (model needs words, not hex).
      // Avatar function accepts either; pre-mapping here mirrors the path
      // generate-character takes on initial creation.
      const storedHairHex = (storedParams.hair_color as string | undefined) ?? null;
      const storedHairName = (storedParams.hair_color_name as string | undefined) ?? null;
      // Fresh salt every regen — shifts the deterministic seeds for scene
      // and visual vibe so the user gets a different trio of looks each
      // time they tap "Try another look", not the same set re-rendered.
      const varietySalt = `regen-${Date.now()}`;
      const regenFetch = fetch(avatarUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({
          job_id: jobId,
          character_id: charId,
          style: "pixar",
          name: raw.name ?? storedParams.name ?? "",
          // v3 visual identity params
          visual_vibe: storedParams.visual_vibe ?? raw.visual_vibe,
          age_vibe: storedParams.age_vibe ?? raw.age_vibe,
          visual_style: storedParams.style ?? raw.style,
          detail: storedParams.detail ?? raw.detail,
          preset: storedParams.preset ?? raw.preset,
          modifiers: storedParams.modifiers ?? raw.modifiers ?? [],
          accent_color: raw.accent_color ?? storedParams.accent_color ?? "#7f77dd",
          // Physical identity — must be re-passed so all 3 regenerated
          // variants stay the same skin/hair/hairstyle as the original
          // 3. Without this, the model rolls fresh tones and the user
          // gets a completely different-looking person on regen.
          skin_tone: storedParams.skin_tone ?? null,
          hair_color: storedHairName ?? storedHairHex,
          hairstyle: storedParams.hairstyle ?? null,
          // v3 interests — avatar function uses these for scene + visual mods.
          interests: storedParams.interests ?? raw.interests ?? null,
          variety_salt: varietySalt,
          // Legacy fallback
          gender: raw.gender ?? storedParams.gender ?? "female",
          age: raw.age ?? storedParams.age,
          appearance: raw.appearance ?? storedParams.appearance ?? {},
          outfit: raw.outfit ?? storedParams.outfit,
          traits: raw.traits ?? storedParams.traits ?? [],
          structured_interests: raw.structured_interests ?? storedParams.structured_interests ?? [],
        }),
      }).then((res) => {
        if (!res.ok) {
          console.error(`avatar regen returned ${res.status}`);
        }
      }).catch((err) => {
        console.error("Failed to trigger avatar regeneration:", err);
      });
      // @ts-ignore: EdgeRuntime is provided by Supabase Edge Runtime
      if (typeof EdgeRuntime !== "undefined") {
        // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
        EdgeRuntime.waitUntil(regenFetch);
      }

      console.log(`[regenerate] Triggered avatar regen for char=${charId} job=${jobId}`);
      return jsonResponse({ regenerated: true, job_id: jobId });
    }

    // --- Enrich mode: Claude profile generation for existing character ---
    if (raw._enrich && raw.character_id) {
      const enrichParams = {
        name: (raw.name as string) || "",
        style: (raw.style as string) || "pixar",
        traits: (raw.traits as string[]) || [],
        interests: (raw.interests as string[]) || [],
        formalityTone: (raw.formality_tone as number | undefined) ?? 50,
        seriousnessTone: (raw.seriousness_tone as number | undefined) ?? 50,
        gender: (raw.gender as string) || "female",
        age: (raw.age as string) || "adult",
        appearance: (raw.appearance as Record<string, string>) || {},
        outfit: (raw.outfit as string) || "Casual",
        uniqueDetail: (raw.unique_detail as string) || "",
        structuredInterests: (raw.structured_interests as Array<{category_id: string; subcategories: string[]}>) || [],
        city: raw.city as string | undefined,
        nationality: raw.nationality as string | undefined,
        preset: raw.preset as string | undefined,
        modifiers: raw.modifiers as string[] | undefined,
        signatureType: raw.signature_type as string | null | undefined,
        signatureValue: raw.signature_value as string | null | undefined,
        visualVibe: raw.visual_vibe as string | undefined,
        ageVibe: raw.age_vibe as string | undefined,
      };
      const enrichLang: LangPair | undefined =
        (raw.app_language as string) === "ru"
          ? "ru"
          : (raw.app_language as string) === "en"
            ? "en"
            : undefined;
      const enriched = await enrichCharacterViaClaude(
        supabase,
        raw.character_id as string,
        enrichParams,
        90000,
        enrichLang,
      );
      return jsonResponse({ enriched: !!enriched });
    }

    // ═══════════════════════════════════════════════════════════
    // DETECT v3 vs legacy format
    // ═══════════════════════════════════════════════════════════

    if (!user) {
      return errorResponse(401, { error: "Authentication required" });
    }

    // Two-phase v3 flow: client calls prepare after Visual step (photo gen
    // starts immediately, runs in background while user picks interests),
    // then finalize when user hits Generate. Backward compat: if neither flag
    // is set, fall through to the original one-shot create.
    if (raw._prepare === true && typeof raw.preset === "string") {
      return await handleV3Prepare(raw, user, supabase);
    }
    if (typeof raw._finalize_id === "string") {
      return await handleV3Finalize(raw, user, supabase);
    }

    if (isV3Request(raw)) {
      return await handleV3Create(raw, user, supabase);
    } else {
      return await handleLegacyCreate(raw, user, supabase);
    }
  } catch (err) {
    console.error("generate-character error:", err);
    await edgeLog.crash(err);
    return errorResponse(500, { error: "Internal server error" });
  } finally {
    await edgeLog.exit();
  }
});

// ═══════════════════════════════════════════════════════════════
// v3 GUIDED CREATE — preset-based
// ═══════════════════════════════════════════════════════════════

async function handleV3Create(
  raw: Record<string, unknown>,
  user: { id: string },
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const _log = async (message: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "GENERATE_V3", message, data: data ?? null }); } catch { /* ignore */ }
  };

  const body: V3CreateRequest = {
    preset: raw.preset as string,
    modifiers: (raw.modifiers as string[]) ?? [],
    interests: ((raw.interests as Array<{ id: string; subs: string[]; relationship?: string | null }>) ?? [])
      .map(i => ({
        id: i.id,
        subs: Array.isArray(i.subs) ? i.subs : [],
        relationship: INTEREST_RELATIONSHIP_IDS.includes(i.relationship ?? "") ? i.relationship! : null,
      })),
    signature_type: (raw.signature_type as string) ?? null,
    signature_value: (raw.signature_value as string) ?? null,
    // visual_vibe is auto-rolled per-avatar-variant downstream — leave null
    // when client doesn't pin it, so each of the 3 variants gets a different
    // weighted-random vibe (stylistically distinct interpretations).
    visual_vibe: (raw.visual_vibe as string) ?? null,
    age_vibe: (raw.age_vibe as string) ?? "mid20s",
    style: (raw.style as string) ?? "casual",
    detail: (raw.detail as string) ?? null,
    accent_color: (raw.accent_color as string) ?? PRESETS.find(p => p.id === (raw.preset as string))?.color ?? "#7f77dd",
    gender: (raw.gender as string) ?? "neutral",
    skin_tone: (raw.skin_tone ?? raw.skinTone) as string ?? null,
    hair_color: (raw.hair_color ?? raw.hairColor) as string ?? null,
    hair_length: (raw.hair_length ?? raw.hairLength) as string ?? null,
    _prepare: raw._prepare === true,
    app_language:
      (raw.app_language as string) === "ru"
        ? "ru"
        : (raw.app_language as string) === "en"
          ? "en"
          : undefined,
  };

  // Apply default modifiers if none provided
  if (!body.modifiers.length) {
    body.modifiers = PRESETS.find(p => p.id === body.preset)?.defaultMods ?? [];
  }

  console.log('[v3-create] Request:', JSON.stringify({
    user_id: user.id,
    preset: body.preset,
    modifiers: body.modifiers,
    visual_vibe: body.visual_vibe,
    interests: body.interests.map(i => i.id),
    skin_tone: body.skin_tone,
    hair_color: body.hair_color,
  }));

  // --- Tier limit check ---
  const { data: profileRow } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", user.id)
    .maybeSingle();

  const tier = normalizeTier(profileRow?.subscription_tier);
  const limit = UGC_LIMITS[tier] ?? UGC_LIMITS.free;

  const { data: countResult } = await supabase.rpc("count_user_ugc_characters", {
    p_user_id: user.id,
  });

  if ((countResult ?? 0) >= limit) {
    return errorResponse(403, { error: "Character limit reached", limit, current: countResult, tier });
  }

  // --- Rate limit check ---
  const { data: rateOk } = await supabase.rpc("check_avatar_gen_rate", {
    p_user_id: user.id,
  });

  if (!rateOk) {
    return errorResponse(429, { error: "Too many characters created today. Try again tomorrow.", code: "RATE_LIMITED" });
  }

  // --- Server-side name generation (dedup against ALL characters including curated) ---
  const { data: existingChars } = await supabase
    .from("characters")
    .select("name");

  const existingNames = (existingChars ?? []).map((c: { name: string }) => c.name);
  const nameResult = await generateName(existingNames, body.gender);
  const charName = nameResult.name;

  // Name moderation
  if (isNameBanned(charName)) {
    // Extremely unlikely with our pool, but safe
    return errorResponse(500, { error: "Name generation failed. Please try again." });
  }

  // --- Build taxonomy-driven fields from real character data ---
  // characterId generated up front so it can seed the personality_samples pick.
  const characterId = crypto.randomUUID();
  const moodCategories = assignMoodFromPreset(body.preset);
  // tagline / CTA / convStarters are computed AFTER personalitySamples below.

  // ── Phase 2: Auto-fill empty subs from hidden pool ──
  // If user picked a category but skipped subcategories, we pick 2 from the full
  // 16-sub pool (public + hidden) seeded by characterId. Keeps characters distinctive
  // even when user blasts through the picker without uncategorizing subcategories.
  for (const interest of body.interests) {
    if (interest.subs.length === 0) {
      const fullCat = INTERESTS.find(c => c.id === interest.id);
      if (fullCat && fullCat.subs.length > 0) {
        // Fisher-Yates seeded by characterId + category id (different picks per category)
        const seed = characterId + interest.id;
        let hash = 0;
        for (let i = 0; i < seed.length; i++) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
        const shuffled = [...fullCat.subs];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.abs((hash + i * 31) | 0) % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        interest.subs = shuffled.slice(0, 2);
      }
    }

    // ── Phase 1: Auto-pick relationship ──
    // Interests is the last step of creation, so we infer "how they engage"
    // from already-collected signals (preset + modifiers + category) plus
    // a characterId seed for variety. Client never needs to ask the user.
    if (!interest.relationship) {
      interest.relationship = pickInterestRelationship(
        interest.id,
        body.preset,
        body.modifiers,
        characterId,
      );
    }
  }

  // Derive traits + flat interests for profile generation
  const traits = [body.preset, ...body.modifiers];
  const flatInterests = body.interests.map(i => i.id);

  // --- Build profile via Claude (fallback to instant if Claude fails) ---
  const promptParams = {
    name: charName,
    traits,
    interests: flatInterests,
    gender: body.gender,
    age: ageVibeToAge(body.age_vibe),
    formalityTone: 50,
    seriousnessTone: 50,
    uniqueDetail: body.signature_value || "",
    structuredInterests: body.interests.map(i => ({
      category_id: i.id,
      subcategories: i.subs,
      relationship: i.relationship ?? null,
    })),
    // v3 fields for enriched profile
    preset: body.preset,
    modifiers: body.modifiers,
    signatureType: body.signature_type,
    signatureValue: body.signature_value,
    visualVibe: body.visual_vibe,
    ageVibe: body.age_vibe,
  };

  // Use fallback for instant response, then enrich via Claude async (fire-and-forget).
  // seed=characterId ensures every character gets unique favorites picks (name-hash collided).
  const profileData = buildFallbackProfile({ ...promptParams, city: nameResult.city, seed: characterId });

  // Load real example phrases from communication_styles.examples (seeded by characterId
  // so regen/refetch returns the same pick). Falls back to [] if row missing.
  const personalitySamples = await loadPersonalitySamples(
    supabase,
    body.preset,
    charName,
    body.gender,
    characterId,
    5,
  );

  // All visible copy is derived from real character data — no more preset→string maps.
  // If personalitySamples is empty (missing style row), fields fall back to empty strings
  // and the client's "hide block if empty" logic takes over.
  const firstMessage = personalitySamples[0] || "";
  const tagline = generateTagline(body.signature_value, personalitySamples);
  const ctaText = taxonomyCtaText(charName, body.signature_value);
  // User-voice openers (chips that fill the input). Was wrongly fed
  // personality_samples (character-voice phrases like "i'll wait. you're not
  // done"). Use a deterministic fallback now; Claude's enrich rewrites with
  // character-specific starters in ugc_params later.
  // body.interests in this scope is Array<{id,...}> — fallback handles both
  // shapes via runtime check.
  const convStarters = buildFallbackConversationStarters(charName, body.interests);

  // bio_short: built from user's picked interest category + subcategory + city + signature.
  // NO favorites-pool involvement — we don't claim the character is a "Dua Lipa fan" if
  // the user didn't pick Music. Hook noun varies per characterId so same-picks characters
  // still sound different ("fantasy reader" vs "fantasy fan", "foodie" vs "home cook").
  // Claude async-enrich overwrites it later (~5-10s) with a richer Claude-generated version.
  const summary = generateSummary(
    body.preset,
    body.interests,
    body.signature_value,
    body.visual_vibe,
    nameResult.city,
    characterId,
  );

  // --- INSERT character ---
  const accentColor = body.accent_color;

  // Resolve a concrete hairstyle once — stored in ugc_params so it's stable
  // across avatar regenerations, and passed to Gemini so all 3 variants get
  // the same hair shape (no more "young Pedro vs older Pedro" surprise).
  const resolvedHairstyle = resolveHairstyle(
    body.hair_length,
    body.gender,
    characterId,
  );

  const ageNum = (() => {
    const ranges: Record<string, [number, number]> = {
      youthful: [18, 23], early20s: [18, 23], mid20s: [25, 28],
      thirties: [30, 38], forties: [40, 48], fortyplus: [40, 50],
      mature: [29, 38], // legacy alias for old clients
    };
    const [min, max] = ranges[body.age_vibe] || ranges.mid20s;
    return Math.floor(Math.random() * (max - min + 1)) + min;
  })();

  const { error: insertError } = await supabase.from("characters").insert({
    id: characterId,
    name: charName,
    age: ageNum,
    occupation: flatInterests[0] ? `${flatInterests[0]} enthusiast` : "Creative soul",
    tagline,
    compatibility_hint: firstMessage,
    voice_style: body.modifiers.slice(0, 2).join(", ").toLowerCase() || body.preset,
    backstory: profileData.backstory,
    system_prompt: profileData.system_prompt_fragments.identity_block,
    tags: traits.map(t => t.toLowerCase()),
    gender: body.gender,
    color_primary: accentColor,
    scenarios: [],
    milestones: profileData.milestones,
    knowledge_facts: profileData.knowledge,
    system_prompt_fragments: profileData.system_prompt_fragments,
    knowledge: profileData.knowledge,
    canon: {
      current_city: nameResult.city,
      timezone: nameResult.timezone,
      nationality: nameResult.nationality,
      flag: nameResult.flag,
      profession: flatInterests[0] || "Creative",
    },

    // Taste profile
    bio_short: summary,
    interests: profileData.interests,
    favorites: profileData.favorites,
    personality_traits: profileData.personality_traits,
    accent_color: accentColor,
    chip_palette: profileData.chip_palette,

    // Home feed
    mood_categories: moodCategories,
    personality_type: derivePersonalityType(traits, body.preset),
    cta_text: ctaText,

    // UGC columns
    source: "ugc",
    creator_id: user.id,
    is_public: false,
    moderation_status: "pending",
    visible: false,
    generation_style: "pixar",
    ugc_params: {
      version: 3,
      preset: body.preset,
      modifiers: body.modifiers,
      interests: body.interests,
      signature_type: body.signature_type,
      signature_value: body.signature_value,
      visual_vibe: body.visual_vibe,
      age_vibe: body.age_vibe,
      style: body.style,
      detail: body.detail,
      accent_color: accentColor,
      name: charName,
      gender: body.gender,
      skin_tone: body.skin_tone,
      hair_color: body.hair_color,
      hair_color_name: body.hair_color ? hexToHairName(body.hair_color) : null,
      hair_length: body.hair_length,
      hairstyle: resolvedHairstyle,
      greeting_sequence: [firstMessage, ...convStarters.slice(0, 2)],
      conversation_starters: convStarters,
      personality_samples: personalitySamples,
    },

    // Build visual_identity from v3 params for selfie generation.
    // hairstyle (resolved short→"short messy crop" etc.) is included so chat
    // photo generation later can keep the look consistent.
    visual_identity: (body.skin_tone || body.hair_color || body.detail || resolvedHairstyle) ? {
      physical_description: [
        body.gender,
        body.age_vibe ? `${body.age_vibe} age appearance` : null,
        body.skin_tone ? `${body.skin_tone} skin` : null,
        body.hair_color
          ? `${hexToHairName(body.hair_color)} hair`
          : null,
        resolvedHairstyle, // e.g. "short messy crop"
        body.detail || null,
      ].filter(Boolean).join(", ") + ".",
    } : null,
  });

  if (insertError) {
    console.error("Character insert error:", insertError);
    return errorResponse(500, { error: "Failed to create character", details: insertError.message });
  }

  // --- INSERT structured interests into junction table ---
  if (body.interests.length) {
    const interestRows: Array<{ character_id: string; subcategory_id: string; specific_items: string[] }> = [];
    for (const cat of body.interests) {
      for (const sub of cat.subs) {
        interestRows.push({
          character_id: characterId,
          subcategory_id: `${cat.id}__${sub.toLowerCase().replace(/\s+/g, '_')}`,
          specific_items: [],
        });
      }
    }
    if (interestRows.length > 0) {
      const { error: interestError } = await supabase
        .from("character_interests")
        .insert(interestRows);
      if (interestError) {
        console.error("Interest insert error:", interestError);
      }
    }

    // Denormalized cache
    const structuredCache = body.interests.map(cat => ({
      category_id: cat.id,
      subcategories: cat.subs.map(sub => ({
        id: `${cat.id}__${sub.toLowerCase().replace(/\s+/g, '_')}`,
        name: sub,
        specific_items: [],
      })),
    }));
    await supabase.from("characters").update({
      structured_interests: structuredCache,
    }).eq("id", characterId);
  }

  // --- INSERT generation job ---
  const { data: job, error: jobError } = await supabase
    .from("character_generation_jobs")
    .insert({
      user_id: user.id,
      character_id: characterId,
      style: "pixar",
      params: {
        name: charName,
        visual_vibe: body.visual_vibe,
        age_vibe: body.age_vibe,
        visual_style: body.style,
        detail: body.detail,
        preset: body.preset,
        modifiers: body.modifiers,
        accent_color: accentColor,
      },
      status: "pending",
    })
    .select("id")
    .single();

  if (jobError) {
    console.error("Job insert error:", jobError);
  }

  const jobId = job?.id ?? null;

  // --- Fire-and-forget: trigger avatar generation ---
  if (jobId) {
    const avatarUrl = `${SUPABASE_URL}/functions/v1/generate-character-avatar`;
    const avatarFetch = fetch(avatarUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        job_id: jobId,
        character_id: characterId,
        style: "pixar",
        name: charName,
        visual_vibe: body.visual_vibe,
        age_vibe: body.age_vibe,
        visual_style: body.style,
        detail: body.detail,
        preset: body.preset,
        modifiers: body.modifiers,
        accent_color: accentColor,
        gender: body.gender,
        interests: body.interests,
        skin_tone: body.skin_tone,
        hair_color: body.hair_color ? hexToHairName(body.hair_color) : null,
        hairstyle: resolvedHairstyle,
      }),
    }).then((res) => {
      if (!res.ok) {
        console.error(`avatar trigger returned ${res.status}`);
      }
    }).catch((err) => {
      console.error("Failed to trigger avatar generation:", err);
    });
    // @ts-ignore: keep worker alive until fetch completes
    if (typeof EdgeRuntime !== "undefined") {
      // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
      EdgeRuntime.waitUntil(avatarFetch);
    }
  }

  // --- Mini Claude call (inline, ~3-5s) — just bio_short + interest chips for the
  // "Meet your character" card. Skipped in _prepare mode (no interests yet); will run
  // in handleV3Finalize when user lands the full param set.
  const miniBio = body._prepare
    ? null
    : await enrichBioShortOnly(supabase, characterId, {
        name: charName,
        gender: body.gender,
        age: ageNum,
        city: nameResult.city,
        nationality: nameResult.nationality,
        preset: body.preset,
        modifiers: body.modifiers,
        structuredInterests: body.interests.map(i => ({
          category_id: i.id,
          subcategories: i.subs,
          relationship: i.relationship ?? null,
        })),
        signatureValue: body.signature_value,
      });
  const finalBioShort = miniBio?.bio_short ?? summary;
  const finalInterestChips = miniBio?.interest_chips ?? profileData.interests;

  // --- Fire-and-forget Claude enrich — runs in background, updates DB later ---
  // Same pattern as avatar generation. Fills backstory, favorites, milestones,
  // knowledge, personality_traits. User will see them when they open Profile/About
  // after starting chat (~20-60s total). bio_short may also be overwritten with
  // Claude Sonnet's richer version at that point.
  const enrichParams = {
    name: charName,
    traits,
    interests: flatInterests,
    gender: body.gender,
    age: ageVibeToAge(body.age_vibe),
    city: nameResult.city,
    nationality: nameResult.nationality,
    structuredInterests: body.interests.map((i) => ({
      category_id: i.id,
      subcategories: i.subs,
      relationship: i.relationship ?? null,
    })),
    preset: body.preset,
    modifiers: body.modifiers,
    signatureType: body.signature_type,
    signatureValue: body.signature_value,
    visualVibe: body.visual_vibe,
    ageVibe: body.age_vibe,
  };
  // Hand off to a separate edge function so this worker is freed immediately
  // (see fireBackgroundEnrich docstring). Skipped in _prepare mode — interests
  // aren't picked yet so we wait until finalize to fire enrich.
  if (!body._prepare) {
    fireBackgroundEnrich(characterId, enrichParams, body.app_language);
    fireBackgroundRewardsFlavor(characterId);
  }

  // --- Return — fast response with fallback values; Claude refines via DB UPDATE later ---
  await _log("v3_done", { characterId, jobId, name: charName, samples: personalitySamples.length });
  return jsonResponse({
    character_id: characterId,
    job_id: jobId,
    profile: {
      name: charName,
      bio_short: finalBioShort,
      tagline,
      opening_line: firstMessage,
      accent_color: accentColor,
      conversation_starters: convStarters,
      personality_samples: personalitySamples,
      favorites: profileData.favorites,
      interests: finalInterestChips,
      personality_traits: profileData.personality_traits,
      chip_palette: profileData.chip_palette,
      backstory: profileData.backstory,
      // Grounding details for the Meet card:
      age: ageNum,
      city: nameResult.city,
      nationality: nameResult.nationality,
      flag: nameResult.flag,
      // Claude mini ran if bio came back rich; big enrich still runs in background.
      enriched: miniBio !== null,
    },
  });
}

// ═══════════════════════════════════════════════════════════════
// v3 PREPARE — phase 1 of two-phase flow
// ═══════════════════════════════════════════════════════════════
// Just calls handleV3Create with body._prepare=true and empty interests.
// Avatar gen starts immediately (uses visual params already collected at the
// Visual step), Claude calls are skipped. Client gets back character_id +
// job_id + grounding details, subscribes to the job, and continues the wizard
// while photos generate in the background.

async function handleV3Prepare(
  raw: Record<string, unknown>,
  user: { id: string },
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  // Reuse handleV3Create with _prepare=true and empty interests (interests come
  // in finalize). The flag tells handleV3Create to skip the Claude calls.
  return await handleV3Create(
    { ...raw, _prepare: true, interests: [] },
    user,
    supabase,
  );
}

// ═══════════════════════════════════════════════════════════════
// v3 FINALIZE — phase 2 of two-phase flow
// ═══════════════════════════════════════════════════════════════
// UPDATEs an existing character row (created via prepare) with interests data,
// runs auto-fill subs/relationships, kicks off mini-Claude (inline, returns
// rich bio_short + chips) and big Claude (background backstory/favorites/etc).
// Returns the same shape as the one-shot handleV3Create.

async function handleV3Finalize(
  raw: Record<string, unknown>,
  user: { id: string },
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const _log = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "FINALIZE_V3", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };

  try {
    return await _doFinalize(raw, user, supabase, _log);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const stack = (err as Error)?.stack?.slice(0, 500);
    await _log("UNCAUGHT", { error: errMsg, stack });
    console.error("handleV3Finalize uncaught:", err);
    return errorResponse(500, { error: "Finalize failed", details: errMsg });
  }
}

async function _doFinalize(
  raw: Record<string, unknown>,
  user: { id: string },
  supabase: ReturnType<typeof createClient>,
  _log: (msg: string, data?: Record<string, unknown>) => Promise<void>,
): Promise<Response> {
  const characterId = raw._finalize_id as string;
  await _log("START", { characterId, userId: user.id, hasInterests: Array.isArray(raw.interests) });

  if (!characterId) {
    await _log("MISSING_ID");
    return errorResponse(400, { error: "Missing _finalize_id" });
  }

  // --- Verify ownership ---
  await _log("FETCH_ROW");
  const { data: charRow, error: charErr } = await supabase
    .from("characters")
    .select("id, name, age, gender, creator_id, ugc_params, canon, accent_color")
    .eq("id", characterId)
    .maybeSingle();

  if (charErr || !charRow) {
    await _log("NOT_FOUND", { charErr: charErr?.message, found: !!charRow });
    return errorResponse(404, { error: "Character not found" });
  }
  if (charRow.creator_id !== user.id) {
    await _log("NOT_OWNER", { rowOwner: charRow.creator_id, requester: user.id });
    return errorResponse(403, { error: "Not your character" });
  }
  await _log("ROW_OK", { name: charRow.name });

  const charName = charRow.name as string;
  const ageNum = (charRow.age as number) ?? 25;
  const charGender = charRow.gender as string;
  const storedParams = (charRow.ugc_params ?? {}) as Record<string, unknown>;
  const canon = (charRow.canon ?? {}) as Record<string, unknown>;
  const cityFromCanon = (canon.current_city as string | undefined) ?? "";
  const flagFromCanon = (canon.flag as string | undefined) ?? "";
  const nationalityFromCanon = (canon.nationality as string | undefined) ?? "";
  const accentColor = (charRow.accent_color as string | undefined) ?? "#7f77dd";

  // --- Parse interests + signature from body ---
  const rawInterests = ((raw.interests as Array<{ id: string; subs: string[]; relationship?: string | null }>) ?? [])
    .map(i => ({
      id: i.id,
      subs: Array.isArray(i.subs) ? i.subs : [],
      relationship: INTEREST_RELATIONSHIP_IDS.includes(i.relationship ?? "") ? i.relationship! : null,
    }));
  const signatureType = (raw.signature_type as string) ?? null;
  const signatureValue = (raw.signature_value as string) ?? null;
  const preset = (storedParams.preset as string) ?? "";
  const modifiers = (storedParams.modifiers as string[]) ?? [];
  const visualVibe = (storedParams.visual_vibe as string) ?? "";

  // --- Auto-fill empty subs (same logic as handleV3Create) ---
  for (const interest of rawInterests) {
    if (interest.subs.length === 0) {
      const fullCat = INTERESTS.find(c => c.id === interest.id);
      if (fullCat && fullCat.subs.length > 0) {
        const seed = characterId + interest.id;
        let hash = 0;
        for (let i = 0; i < seed.length; i++) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
        const shuffled = [...fullCat.subs];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.abs((hash + i * 31) | 0) % (i + 1);
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        interest.subs = shuffled.slice(0, 2);
      }
    }
    if (!interest.relationship) {
      interest.relationship = pickInterestRelationship(
        interest.id,
        preset,
        modifiers,
        characterId,
      );
    }
  }

  const traits = [preset, ...modifiers];
  const flatInterests = rawInterests.map(i => i.id);

  // --- Reload personality samples (deterministic by characterId) ---
  const personalitySamples = await loadPersonalitySamples(
    supabase,
    preset,
    charName,
    charGender,
    characterId,
    5,
  );
  const firstMessage = personalitySamples[0] || "";
  const tagline = generateTagline(signatureValue, personalitySamples);
  const ctaText = taxonomyCtaText(charName, signatureValue);
  const convStarters = buildFallbackConversationStarters(charName, flatInterests);

  // --- Build fallback profile (mostly for fields Claude doesn't touch) ---
  const promptParams = {
    name: charName,
    traits,
    interests: flatInterests,
    gender: charGender,
    age: ageVibeToAge((storedParams.age_vibe as string) ?? "mid20s"),
    formalityTone: 50,
    seriousnessTone: 50,
    uniqueDetail: signatureValue || "",
    structuredInterests: rawInterests.map(i => ({
      category_id: i.id,
      subcategories: i.subs,
    })),
    preset,
    modifiers,
    signatureType,
    signatureValue,
    visualVibe,
    ageVibe: (storedParams.age_vibe as string) ?? "mid20s",
  };
  const profileData = buildFallbackProfile({
    ...promptParams,
    city: cityFromCanon,
    seed: characterId,
  });

  const summary = generateSummary(
    preset,
    rawInterests,
    signatureValue,
    visualVibe,
    cityFromCanon,
    characterId,
  );

  // --- Mini Claude call (rich bio + chips) ---
  await _log("MINI_CLAUDE_START");
  const miniBio = await enrichBioShortOnly(supabase, characterId, {
    name: charName,
    gender: charGender,
    age: ageNum,
    city: cityFromCanon,
    nationality: nationalityFromCanon,
    preset,
    modifiers,
    structuredInterests: rawInterests.map(i => ({
      category_id: i.id,
      subcategories: i.subs,
      relationship: i.relationship ?? null,
    })),
    signatureValue,
  });
  await _log("MINI_CLAUDE_DONE", { ok: miniBio !== null, hasChips: (miniBio?.interest_chips?.length ?? 0) });
  const finalBioShort = miniBio?.bio_short ?? summary;
  const finalInterestChips = miniBio?.interest_chips ?? profileData.interests;

  // --- UPDATE character row with interests data (most fields were placeholders) ---
  await _log("UPDATE_ROW_START");
  const { error: updateError } = await supabase
    .from("characters")
    .update({
      occupation: flatInterests[0] ? `${flatInterests[0]} enthusiast` : "Creative soul",
      tagline,
      compatibility_hint: firstMessage,
      voice_style: modifiers.slice(0, 2).join(", ").toLowerCase() || preset,
      bio_short: finalBioShort,
      interests: finalInterestChips,
      personality_traits: profileData.personality_traits,
      personality_type: derivePersonalityType(traits, preset),
      cta_text: ctaText,
      tags: traits.map(t => t.toLowerCase()),
      // Preserve existing ugc_params, just merge interest fields.
      ugc_params: {
        ...storedParams,
        interests: rawInterests,
        signature_type: signatureType,
        signature_value: signatureValue,
        greeting_sequence: [firstMessage, ...convStarters.slice(0, 2)],
        conversation_starters: convStarters,
        personality_samples: personalitySamples,
      },
    })
    .eq("id", characterId);

  if (updateError) {
    await _log("UPDATE_FAILED", { error: updateError.message });
    console.error("Finalize update error:", updateError);
    return errorResponse(500, { error: "Failed to finalize character", details: updateError.message });
  }
  await _log("UPDATE_OK");

  // --- INSERT structured interests into junction table ---
  if (rawInterests.length) {
    const interestRows: Array<{ character_id: string; subcategory_id: string; specific_items: string[] }> = [];
    for (const cat of rawInterests) {
      for (const sub of cat.subs) {
        interestRows.push({
          character_id: characterId,
          subcategory_id: `${cat.id}__${sub.toLowerCase().replace(/\s+/g, '_')}`,
          specific_items: [],
        });
      }
    }
    if (interestRows.length > 0) {
      // Wipe stale rows from any previous prepare/finalize cycle, then re-insert.
      await supabase.from("character_interests").delete().eq("character_id", characterId);
      await supabase.from("character_interests").insert(interestRows);
    }
  }

  // --- Fire-and-forget big Claude ---
  const enrichParams = {
    name: charName,
    traits,
    interests: flatInterests,
    gender: charGender,
    age: ageVibeToAge((storedParams.age_vibe as string) ?? "mid20s"),
    city: cityFromCanon,
    nationality: nationalityFromCanon,
    structuredInterests: rawInterests.map(i => ({
      category_id: i.id,
      subcategories: i.subs,
      relationship: i.relationship ?? null,
    })),
    preset,
    modifiers,
    signatureType,
    signatureValue,
    visualVibe,
    ageVibe: (storedParams.age_vibe as string) ?? "mid20s",
  };
  // Finalize is called from the iOS wizard whose locale we want to honor —
  // accept app_language straight off the raw body, same shape as V3 create.
  const finalizeAppLanguage: LangPair | undefined =
    (raw.app_language as string) === "ru"
      ? "ru"
      : (raw.app_language as string) === "en"
        ? "en"
        : undefined;
  fireBackgroundEnrich(characterId, enrichParams, finalizeAppLanguage);
  fireBackgroundRewardsFlavor(characterId);

  await _log("done", { characterId, samples: personalitySamples.length });

  // --- Return same shape as one-shot ---
  return jsonResponse({
    character_id: characterId,
    job_id: (storedParams.job_id as string) ?? null,
    profile: {
      name: charName,
      bio_short: finalBioShort,
      tagline,
      opening_line: firstMessage,
      accent_color: accentColor,
      conversation_starters: convStarters,
      personality_samples: personalitySamples,
      favorites: profileData.favorites,
      interests: finalInterestChips,
      personality_traits: profileData.personality_traits,
      chip_palette: profileData.chip_palette,
      backstory: profileData.backstory,
      age: ageNum,
      city: cityFromCanon,
      nationality: nationalityFromCanon,
      flag: flagFromCanon,
      enriched: miniBio !== null,
    },
  });
}

// ═══════════════════════════════════════════════════════════════
// LEGACY CREATE — traits-based (backward compat for old clients)
// ═══════════════════════════════════════════════════════════════

interface LegacyCreateRequest {
  name: string;
  style: string;
  traits: string[];
  interests: string[];
  formality_tone: number;
  seriousness_tone: number;
  gender: string;
  age: string;
  appearance: Record<string, string>;
  outfit: string;
  accent_color: string;
  unique_detail: string;
  structured_interests?: Array<{ category_id: string; subcategories: string[] }>;
}

async function handleLegacyCreate(
  raw: Record<string, unknown>,
  user: { id: string },
  supabase: ReturnType<typeof createClient>,
): Promise<Response> {
  const body: LegacyCreateRequest = {
    name: (raw.name ?? raw.characterName ?? raw.character_name ?? "") as string,
    style: (raw.style ?? raw.selectedStyle ?? raw.selected_style ?? raw.generationStyle ?? raw.generation_style ?? "") as string,
    traits: (raw.traits ?? raw.selectedTraits ?? raw.selected_traits ?? raw.personalityTraits ?? raw.personality_traits ?? []) as string[],
    interests: (raw.interests ?? raw.selectedInterests ?? raw.selected_interests ?? []) as string[],
    formality_tone: (raw.formality_tone ?? raw.formalityTone ?? raw.formality ?? (raw.tone as Record<string, unknown>)?.formality ?? 50) as number,
    seriousness_tone: (raw.seriousness_tone ?? raw.seriousnessTone ?? raw.seriousness ?? (raw.tone as Record<string, unknown>)?.seriousness ?? 50) as number,
    gender: (() => {
      const g = (raw.gender ?? raw.selectedGender ?? raw.selected_gender ?? "random") as string;
      if (g === "random") return Math.random() < 0.5 ? "woman" : "man";
      return g;
    })(),
    age: (raw.age ?? raw.selectedAge ?? raw.selected_age ?? "adult") as string,
    appearance: (raw.appearance ?? raw.look ?? {}) as Record<string, string>,
    outfit: (raw.outfit ?? raw.selectedOutfit ?? raw.selected_outfit ?? raw.outfitStyle ?? raw.outfit_style ?? "Casual") as string,
    accent_color: (raw.accent_color ?? raw.accentColor ?? raw.color ?? raw.accent ?? "#7f77dd") as string,
    unique_detail: (raw.unique_detail ?? raw.uniqueDetail ?? "") as string,
    structured_interests: (raw.structured_interests ?? []) as Array<{ category_id: string; subcategories: string[] }>,
  };

  if (!body.name?.trim()) {
    return errorResponse(400, { error: "Name is required", received_keys: Object.keys(raw) });
  }
  if (body.name.trim().length > 24) {
    return errorResponse(400, { error: "Name must be 24 characters or fewer" });
  }

  body.style = "pixar";
  if (!body.traits?.length) body.traits = ["Creative", "Warm"];
  if (!body.interests?.length) body.interests = ["Music", "Art"];

  console.log('[legacy-create] Request:', JSON.stringify({
    user_id: user.id,
    name: body.name,
    categories: body.structured_interests?.map((i) => i.category_id),
  }));

  // --- Tier limit check ---
  const { data: profileRow } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", user.id)
    .maybeSingle();

  const tier = normalizeTier(profileRow?.subscription_tier);
  const limit = UGC_LIMITS[tier] ?? UGC_LIMITS.free;

  const { data: countResult } = await supabase.rpc("count_user_ugc_characters", {
    p_user_id: user.id,
  });

  if ((countResult ?? 0) >= limit) {
    return errorResponse(403, { error: "Character limit reached", limit, current: countResult, tier });
  }

  // --- Name moderation ---
  if (isNameBanned(body.name)) {
    return errorResponse(400, { error: "This name isn't allowed. Please choose a different name.", code: "NAME_BANNED" });
  }

  // --- Rate limit check ---
  const { data: rateOk } = await supabase.rpc("check_avatar_gen_rate", {
    p_user_id: user.id,
  });

  if (!rateOk) {
    return errorResponse(429, { error: "Too many characters created today. Try again tomorrow.", code: "RATE_LIMITED" });
  }

  // --- Build instant profile ---
  const promptParams = {
    name: body.name.trim(),
    traits: body.traits,
    interests: body.interests,
    gender: body.gender || "female",
    age: body.age || "adult",
    formalityTone: body.formality_tone ?? 50,
    seriousnessTone: body.seriousness_tone ?? 50,
    uniqueDetail: body.unique_detail || "",
    structuredInterests: body.structured_interests,
  };
  // --- INSERT character ---
  // characterId generated first so it can seed fallback favorite picks.
  const characterId = crypto.randomUUID();
  const accentColor = body.accent_color || "#7f77dd";

  const profileData = buildFallbackProfile({ ...promptParams, seed: characterId });

  // Load real example phrases keyed by derived personality_type (supportive/intellectual/mysterious/provocative).
  // First sample overrides the templated opening_line so every character's first message
  // is a real line from their voice, not "hey! 👋 / I'm Dina / how's your day?"
  const legacyPersonalitySlug = derivePersonalityType(body.traits, null);
  const personalitySamples = await loadPersonalitySamples(
    supabase,
    legacyPersonalitySlug,
    body.name.trim(),
    body.gender || "female",
    characterId,
    5,
  );
  if (personalitySamples.length > 0) {
    profileData.opening_line = personalitySamples[0];
  }

  const { error: insertError } = await supabase.from("characters").insert({
    id: characterId,
    name: body.name.trim(),
    age: (() => {
      const ranges: Record<string, [number, number]> = {
        young: [18, 22], adult: [23, 28], mature: [29, 35],
      };
      const [min, max] = ranges[body.age] || ranges.adult;
      return Math.floor(Math.random() * (max - min + 1)) + min;
    })(),
    occupation: body.interests[0] ? `${body.interests[0]} enthusiast` : "Creative soul",
    tagline: profileData.bio_short.split(".")[0] + ".",
    compatibility_hint: profileData.opening_line,
    voice_style: body.traits.slice(0, 2).join(", ").toLowerCase(),
    backstory: profileData.backstory,
    system_prompt: profileData.system_prompt_fragments.identity_block,
    tags: body.traits.map((t: string) => t.toLowerCase()),
    gender: body.gender || "female",
    color_primary: accentColor,
    scenarios: [],
    milestones: profileData.milestones,
    knowledge_facts: profileData.knowledge,
    system_prompt_fragments: profileData.system_prompt_fragments,
    knowledge: profileData.knowledge,
    canon: {
      current_city: "Unknown",
      timezone: "UTC",
      profession: body.interests[0] || "Creative",
    },

    bio_short: profileData.bio_short,
    interests: profileData.interests,
    favorites: profileData.favorites,
    personality_traits: profileData.personality_traits,
    accent_color: accentColor,
    chip_palette: profileData.chip_palette,

    mood_categories: assignMoodCategories(body.traits),
    personality_type: derivePersonalityType(body.traits, null),
    cta_text: taxonomyCtaText(body.name.trim(), body.unique_detail),

    source: "ugc",
    creator_id: user.id,
    is_public: false,
    moderation_status: "pending",
    visible: false,
    generation_style: body.style,
    ugc_params: {
      version: 1,
      traits: body.traits,
      interests: body.interests,
      formality_tone: body.formality_tone,
      seriousness_tone: body.seriousness_tone,
      age: body.age,
      appearance: body.appearance,
      outfit: body.outfit,
      unique_detail: body.unique_detail || null,
      greeting_sequence: generateGreetingSequence(body.name.trim(), body.traits, body.interests),
      personality_samples: personalitySamples,
    },
  });

  if (insertError) {
    console.error("Character insert error:", insertError);
    return errorResponse(500, { error: "Failed to create character", details: insertError.message });
  }

  // --- INSERT structured interests ---
  if (body.structured_interests?.length) {
    const interestRows: Array<{ character_id: string; subcategory_id: string; specific_items: string[] }> = [];
    for (const cat of body.structured_interests) {
      for (const subId of cat.subcategories) {
        interestRows.push({ character_id: characterId, subcategory_id: subId, specific_items: [] });
      }
    }
    if (interestRows.length > 0) {
      const { error: interestError } = await supabase.from("character_interests").insert(interestRows);
      if (interestError) console.error("Interest insert error:", interestError);
    }

    const structuredCache = body.structured_interests.map(cat => ({
      category_id: cat.category_id,
      subcategories: cat.subcategories.map(subId => ({
        id: subId,
        name: subId.split('__').pop()?.replace(/_/g, ' ') || subId,
        specific_items: [],
      })),
    }));
    await supabase.from("characters").update({ structured_interests: structuredCache }).eq("id", characterId);
  }

  // --- INSERT generation job ---
  const { data: job, error: jobError } = await supabase
    .from("character_generation_jobs")
    .insert({
      user_id: user.id,
      character_id: characterId,
      style: body.style,
      params: {
        name: body.name.trim(),
        gender: body.gender,
        age: body.age,
        appearance: body.appearance,
        outfit: body.outfit,
        accent_color: accentColor,
      },
      status: "pending",
    })
    .select("id")
    .single();

  if (jobError) console.error("Job insert error:", jobError);

  const jobId = job?.id ?? null;

  // --- Fire-and-forget: trigger avatar generation ---
  if (jobId) {
    const avatarUrl = `${SUPABASE_URL}/functions/v1/generate-character-avatar`;
    const avatarFetch = fetch(avatarUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        job_id: jobId,
        character_id: characterId,
        style: "pixar",
        name: body.name.trim(),
        gender: body.gender,
        age: body.age,
        appearance: body.appearance,
        outfit: body.outfit,
        accent_color: accentColor,
        traits: body.traits,
        structured_interests: body.structured_interests,
      }),
    }).then((res) => {
      if (!res.ok) {
        console.error(`avatar trigger (legacy) returned ${res.status}`);
      }
    }).catch((err) => {
      console.error("Failed to trigger avatar generation:", err);
    });
    // @ts-ignore: keep worker alive until fetch completes
    if (typeof EdgeRuntime !== "undefined") {
      // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
      EdgeRuntime.waitUntil(avatarFetch);
    }
  }

  return jsonResponse({
    character_id: characterId,
    job_id: jobId,
    profile: {
      name: body.name.trim(),
      bio_short: profileData.bio_short,
      opening_line: profileData.opening_line,
      accent_color: accentColor,
      personality_samples: personalitySamples,
    },
  });
}
