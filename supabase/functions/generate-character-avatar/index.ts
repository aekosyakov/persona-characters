// supabase/functions/generate-character-avatar/index.ts
// Internal service-role endpoint: generates N avatar variants via Gemini
// (N = TOTAL_VARIANTS constant, currently 3).
// Updates character_generation_jobs progressively — Realtime pushes updates to client.
// Auth: service-role only (called by generate-character fire-and-forget).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildUgcAvatarPrompt,
  generateUgcAvatar,
  uploadUgcAvatar,
  type UgcAvatarParams,
} from "../_shared/ugc_image_gen.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const TOTAL_VARIANTS = 3;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function isServiceRole(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) return true;
  const token = authHeader.replace("Bearer ", "");
  if (token) {
    try {
      const parts = token.split(".");
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1]));
        if (payload.role === "service_role") return true;
      }
    } catch { /* ignore */ }
  }
  return false;
}

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface AvatarGenRequest {
  job_id: string;
  character_id: string;
  style: string;
  name: string;
  gender: string;
  age?: string;
  appearance?: Record<string, string>;
  outfit?: string;
  accent_color: string;
  traits?: string[];
  structured_interests?: Array<{category_id: string; subcategories: string[]}>;
  // v3 visual identity fields
  visual_vibe?: string;
  age_vibe?: string;
  visual_style?: string;
  detail?: string;
  preset?: string;
  modifiers?: string[];
  interests?: Array<{ id: string; subs: string[] }>;
  skin_tone?: string;
  hair_color?: string;
  /** Resolved by generate-character (e.g. "short messy crop", "long ponytail")
   *  — locks the hair shape so all 3 variants render the same. */
  hairstyle?: string;
  /** Salt that varies per regeneration call. Passed through to scene + vibe
   *  picking so "Try another look" actually produces fresh scenes/vibes
   *  rather than the same deterministic set seeded on characterId alone.
   *  Empty/undefined for the first generation. */
  variety_salt?: string;
  // camelCase variants (legacy)
  skinTone?: string;
  hairColor?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const edgeLog = createEdgeLogger("generate-character-avatar", req);
  await edgeLog.entry();

  // Service-role only
  if (!isServiceRole(req)) {
    await edgeLog.log("AUTH_REJECT");
    await edgeLog.exit();
    return errorResponse(403, { error: "Service role required" });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  let jobId: string | null = null;

  try {
    const body = (await req.json()) as AvatarGenRequest;
    jobId = body.job_id;

    if (!jobId || !body.character_id || !body.style) {
      return errorResponse(400, { error: "Missing required fields: job_id, character_id, style" });
    }

    // --- 1. Mark job as processing ---
    await supabase
      .from("character_generation_jobs")
      .update({ status: "processing" })
      .eq("id", jobId);

    // --- 2. Build prompts for all variants ---
    // Map v3 interests format to structured_interests for scene selection
    const mappedInterests = body.interests
      ? body.interests.map(i => ({ category_id: i.id, subcategories: i.subs ?? [] }))
      : body.structured_interests;

    const avatarParams: UgcAvatarParams = {
      characterId: body.character_id,
      name: body.name,
      style: body.style,
      gender: body.gender || "female",
      age: body.age || "adult",
      appearance: body.appearance || {},
      outfit: body.outfit || "Casual",
      accentColor: body.accent_color || "#7f77dd",
      traits: body.traits,
      structuredInterests: mappedInterests,
      // v3 visual identity fields
      visualVibe: body.visual_vibe,
      ageVibe: body.age_vibe,
      visualStyle: body.visual_style,
      detail: body.detail,
      preset: body.preset,
      modifiers: body.modifiers,
      skinTone: body.skin_tone ?? body.skinTone,
      hairColor: body.hair_color ?? body.hairColor,
      hairstyle: body.hairstyle,
      varietySalt: body.variety_salt,
    };

    const prompts = Array.from({ length: TOTAL_VARIANTS }, (_, i) =>
      buildUgcAvatarPrompt(avatarParams, i)
    );
    console.log("Flash prompt[0]:", prompts[0].slice(0, 200));

    // --- 3. Generate variants in parallel via Gemini Flash ---
    const results: Array<{ variant_index: number; image_url: string; selected: boolean }> = [];

    await Promise.allSettled(
      prompts.map(async (prompt, index) => {
        const imageBytes = await generateUgcAvatar(prompt);
        if (!imageBytes) return;

        const imageUrl = await uploadUgcAvatar(imageBytes, body.character_id, index);
        if (!imageUrl) return;

        results.push({ variant_index: index, image_url: imageUrl, selected: false });

        // Progressive update — Realtime broadcasts to client
        await supabase
          .from("character_generation_jobs")
          .update({ results: results.slice() })
          .eq("id", jobId!);
      })
    );

    // --- 4. Finalize job ---
    const finalStatus = results.length > 0 ? "completed" : "failed";
    const finalError = results.length === 0
      ? "All avatar generation attempts failed"
      : null;

    await supabase
      .from("character_generation_jobs")
      .update({
        status: finalStatus,
        results,
        error: finalError,
        completed_at: new Date().toISOString(),
      })
      .eq("id", jobId);

    console.log(`Job ${jobId} ${finalStatus}: ${results.length}/${TOTAL_VARIANTS} variants`);

    return new Response(
      JSON.stringify({
        status: finalStatus,
        variants_generated: results.length,
        total_requested: TOTAL_VARIANTS,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    await edgeLog.crash(err, { jobId });
    console.error("generate-character-avatar error:", err);

    // Try to mark job as failed
    if (jobId) {
      await supabase
        .from("character_generation_jobs")
        .update({
          status: "failed",
          error: String(err),
          completed_at: new Date().toISOString(),
        })
        .eq("id", jobId)
        .catch(() => {});
    }

    return errorResponse(500, { error: "Avatar generation failed" });
  } finally {
    await edgeLog.exit();
  }
});
