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
import {
  ugcProfileSchema,
  buildProfilePrompt,
  buildFallbackProfile,
  generateGreetingSequence,
  parseClaudeJson,
  type UgcProfile as _UgcProfile,
} from "../_shared/ugc_profile_schema.ts";
import {
  PRESETS,
  PRESET_IDS,
  assignMoodFromPreset,
  generateTagline,
  generateName,
  generateSummary,
  generateCtaText as taxonomyCtaText,
  getFirstMessage,
  getConvStarters,
  ageVibeToAge,
} from "../_shared/creation_taxonomy.ts";
import { UGC_LIMITS } from "../_shared/config.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Derive personality_type from traits/preset for UGC characters */
function derivePersonalityType(traits: string[], preset: string | null): string {
  const t = new Set(traits.map(s => s.toLowerCase()));
  if (t.has("mysterious") || t.has("intense") || t.has("brooding") || t.has("enigmatic")) return "mysterious";
  if (t.has("provocative") || t.has("bold") || t.has("rebellious") || t.has("daring") || t.has("fierce")) return "provocative";
  if (t.has("intellectual") || t.has("analytical") || t.has("philosophical") || t.has("witty") || t.has("nerdy")) return "intellectual";
  if (t.has("chaotic") || t.has("spontaneous") || t.has("creative") || t.has("energetic") || t.has("impulsive")) return "chaotic";
  if (t.has("supportive") || t.has("caring") || t.has("nurturing") || t.has("gentle") || t.has("warm")) return "supportive";
  if (t.has("chill") || t.has("calm") || t.has("relaxed") || t.has("laid-back") || t.has("easygoing")) return "chill";
  // Fallback from preset
  if (preset === "mysterious" || preset === "brooding") return "mysterious";
  if (preset === "bold" || preset === "rebel") return "provocative";
  if (preset === "nerd" || preset === "bookworm") return "intellectual";
  if (preset === "creative" || preset === "chaotic") return "chaotic";
  if (preset === "softie" || preset === "caretaker") return "supportive";
  return "chill"; // safe default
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

/** Generate a personality-appropriate CTA (legacy) */
function legacyCtaText(_name: string, traits: string[]): string {
  const traitSet = new Set(traits.map(t => t.toLowerCase()));
  if (traitSet.has("mysterious") || traitSet.has("provocative")) return "Enter if you dare";
  if (traitSet.has("romantic") || traitSet.has("flirty")) return "See if you can keep up";
  if (traitSet.has("intellectual") || traitSet.has("philosophical")) return "Discover their world";
  if (traitSet.has("caring") || traitSet.has("warm")) return "Start a cozy chat";
  if (traitSet.has("adventurous") || traitSet.has("bold")) return "Join the adventure";
  return "Say hello";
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
  interests: Array<{ id: string; subs: string[] }>;
  signature_type: string | null;
  signature_value: string | null;
  visual_vibe: string;
  age_vibe: string;
  style: string;
  detail: string | null;
  accent_color: string;
  gender: string;
  skin_tone: string | null;
  hair_color: string | null;
}

/** Check if request uses v3 format (has `preset` field) */
function isV3Request(raw: Record<string, unknown>): boolean {
  return typeof raw.preset === "string" && PRESET_IDS.includes(raw.preset as string);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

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
      const storedParams = charRow.ugc_params ?? {};
      const avatarUrl = `${SUPABASE_URL}/functions/v1/generate-character-avatar`;
      fetch(avatarUrl, {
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
          // Legacy fallback
          gender: raw.gender ?? storedParams.gender ?? "female",
          age: raw.age ?? storedParams.age,
          appearance: raw.appearance ?? storedParams.appearance ?? {},
          outfit: raw.outfit ?? storedParams.outfit,
          traits: raw.traits ?? storedParams.traits ?? [],
          structured_interests: raw.structured_interests ?? storedParams.structured_interests ?? [],
        }),
      }).catch((err) => {
        console.error("Failed to trigger avatar regeneration:", err);
      });

      console.log(`[regenerate] Triggered avatar regen for char=${charId} job=${jobId}`);
      return jsonResponse({ regenerated: true, job_id: jobId });
    }

    // --- Enrich mode: Claude profile generation for existing character ---
    if (raw._enrich && raw.character_id) {
      const _elog = async (msg: string, data?: Record<string, unknown>) => {
        try { await supabase.from("debug_log").insert({ tag: "ENRICH", message: msg, data: data ?? null }); } catch { /* ignore */ }
      };
      await _elog("START", { characterId: raw.character_id, name: raw.name });
      try {
        const enrichParams = {
          name: raw.name || "",
          style: raw.style || "pixar",
          traits: raw.traits || [],
          interests: raw.interests || [],
          formalityTone: raw.formality_tone ?? 50,
          seriousnessTone: raw.seriousness_tone ?? 50,
          gender: raw.gender || "female",
          age: raw.age || "adult",
          appearance: raw.appearance || {},
          outfit: raw.outfit || "Casual",
          uniqueDetail: raw.unique_detail || "",
          structuredInterests: raw.structured_interests || [],
          city: raw.city as string | undefined,
          nationality: raw.nationality as string | undefined,
          // v3 fields
          preset: raw.preset,
          modifiers: raw.modifiers,
          signatureType: raw.signature_type,
          signatureValue: raw.signature_value,
          visualVibe: raw.visual_vibe,
          ageVibe: raw.age_vibe,
        };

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
        });

        await _elog("API_RESPONSE", { status: anthropicResponse.status, ok: anthropicResponse.ok });

        if (anthropicResponse.ok) {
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
          }).eq("id", raw.character_id);

          await _elog("OK", { characterId: raw.character_id, backstoryLen: validated.backstory.length });
        } else {
          const errBody = await anthropicResponse.text();
          await _elog("API_ERROR", { status: anthropicResponse.status, body: errBody.slice(0, 500) });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await _elog("FAILED", { characterId: raw.character_id, error: errMsg, stack: (err as Error)?.stack?.slice(0, 500) });
        console.error(`Claude enrichment failed for ${raw.character_id}:`, err);
      }
      return jsonResponse({ enriched: true });
    }

    // ═══════════════════════════════════════════════════════════
    // DETECT v3 vs legacy format
    // ═══════════════════════════════════════════════════════════

    if (!user) {
      return errorResponse(401, { error: "Authentication required" });
    }

    if (isV3Request(raw)) {
      return await handleV3Create(raw, user, supabase);
    } else {
      return await handleLegacyCreate(raw, user, supabase);
    }
  } catch (err) {
    console.error("generate-character error:", err);
    return errorResponse(500, { error: "Internal server error" });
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
    interests: (raw.interests as Array<{ id: string; subs: string[] }>) ?? [],
    signature_type: (raw.signature_type as string) ?? null,
    signature_value: (raw.signature_value as string) ?? null,
    visual_vibe: (raw.visual_vibe as string) ?? "soft",
    age_vibe: (raw.age_vibe as string) ?? "mid20s",
    style: (raw.style as string) ?? "casual",
    detail: (raw.detail as string) ?? null,
    accent_color: (raw.accent_color as string) ?? PRESETS.find(p => p.id === (raw.preset as string))?.color ?? "#7f77dd",
    gender: (raw.gender as string) ?? "neutral",
    skin_tone: (raw.skin_tone ?? raw.skinTone) as string ?? null,
    hair_color: (raw.hair_color ?? raw.hairColor) as string ?? null,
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

  const tier = profileRow?.subscription_tier || "free";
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

  // --- Build tagline, moods, CTA from taxonomy ---
  const tagline = generateTagline(body.preset, body.modifiers);
  const moodCategories = assignMoodFromPreset(body.preset);
  const ctaText = taxonomyCtaText(body.preset, charName);
  const firstMessage = getFirstMessage(body.preset);
  const convStarters = getConvStarters(body.preset);
  const summary = generateSummary(
    body.preset,
    body.modifiers,
    body.interests,
    body.signature_value,
    body.visual_vibe,
  );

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
    })),
    // v3 fields for enriched profile
    preset: body.preset,
    modifiers: body.modifiers,
    signatureType: body.signature_type,
    signatureValue: body.signature_value,
    visualVibe: body.visual_vibe,
    ageVibe: body.age_vibe,
  };

  // Use fallback for instant response, then enrich via Claude async (fire-and-forget)
  const profileData = buildFallbackProfile({ ...promptParams, city: nameResult.city });

  // --- INSERT character ---
  const characterId = crypto.randomUUID();
  const accentColor = body.accent_color;

  const ageNum = (() => {
    const ranges: Record<string, [number, number]> = {
      youthful: [18, 22], mid20s: [25, 28], mature: [29, 35],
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
      greeting_sequence: [firstMessage, ...convStarters.slice(0, 2)],
      conversation_starters: convStarters,
    },

    // Build visual_identity from v3 params for selfie generation
    visual_identity: (body.skin_tone || body.hair_color || body.detail) ? {
      physical_description: [
        body.gender,
        body.age_vibe ? `${body.age_vibe} age appearance` : null,
        body.skin_tone ? `${body.skin_tone} skin` : null,
        body.hair_color ? `${hexToHairName(body.hair_color)} hair` : null,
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
    fetch(avatarUrl, {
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
      }),
    }).catch((err) => {
      console.error("Failed to trigger avatar generation:", err);
    });
  }

  // --- Fire-and-forget: Claude profile enrichment (runs after response) ---
  const enrichUrl = `${SUPABASE_URL}/functions/v1/generate-character`;
  fetch(enrichUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({
      _enrich: true,
      character_id: characterId,
      name: charName,
      traits,
      interests: flatInterests,
      gender: body.gender,
      age: ageVibeToAge(body.age_vibe),
      city: nameResult.city,
      nationality: nameResult.nationality,
      structured_interests: body.interests.map((i: { id: string; subs: string[] }) => ({
        category_id: i.id,
        subcategories: i.subs,
      })),
      preset: body.preset,
      modifiers: body.modifiers,
      signature_type: body.signature_type,
      signature_value: body.signature_value,
      visual_vibe: body.visual_vibe,
      age_vibe: body.age_vibe,
    }),
  }).catch((err) => {
    console.error("Failed to trigger Claude enrichment:", err);
  });

  // --- Return ---
  await _log("v3_done", { characterId, jobId, name: charName });
  return jsonResponse({
    character_id: characterId,
    job_id: jobId,
    profile: {
      name: charName,
      bio_short: summary,
      tagline,
      opening_line: firstMessage,
      accent_color: accentColor,
      conversation_starters: convStarters,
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

  const tier = profileRow?.subscription_tier || "free";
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
  const profileData = buildFallbackProfile(promptParams);

  // --- INSERT character ---
  const characterId = crypto.randomUUID();
  const accentColor = body.accent_color || "#7f77dd";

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
    cta_text: legacyCtaText(body.name.trim(), body.traits),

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
    fetch(avatarUrl, {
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
    }).catch((err) => {
      console.error("Failed to trigger avatar generation:", err);
    });
  }

  return jsonResponse({
    character_id: characterId,
    job_id: jobId,
    profile: {
      name: body.name.trim(),
      bio_short: profileData.bio_short,
      opening_line: profileData.opening_line,
      accent_color: accentColor,
    },
  });
}
