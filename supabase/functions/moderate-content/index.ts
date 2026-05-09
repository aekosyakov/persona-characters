// supabase/functions/moderate-content/index.ts
// Multi-layer content safety checks for UGC characters.
// Two actions:
//   - check_name: instant banlist + normalization (Layer 1)
//   - check_publish: eligibility + Claude context check (Layer 2) → make public

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isNameBanned, normalizeName } from "../_shared/banned_names.ts";
import { selectUgcAvatar } from "../_shared/ugc_image_gen.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const edgeLog = createEdgeLogger("moderate-content", req);
  await edgeLog.entry();

  try {
    // --- Auth ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse(401, { error: "Missing authorization header" });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return errorResponse(401, { error: "Invalid or expired token" });
    }

    const body = await req.json();
    const action = body.action as string;

    // =========================================================================
    // ACTION: check_name — Layer 1 instant banlist check
    // =========================================================================
    if (action === "check_name") {
      const name = body.name as string;
      if (!name?.trim()) {
        return errorResponse(400, { error: "Name is required" });
      }

      const banned = isNameBanned(name);

      // Check duplicate name for this user
      let duplicate = false;
      if (!banned) {
        const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
        const { data: { user: authUser } } = await supabase.auth.getUser(token);
        if (authUser) {
          const { data: existing } = await supabase
            .from("characters")
            .select("id")
            .eq("creator_id", authUser.id)
            .eq("source", "ugc")
            .ilike("name", name.trim())
            .maybeSingle();
          duplicate = !!existing;
        }
      }

      return jsonResponse({
        allowed: !banned && !duplicate,
        normalized: normalizeName(name),
        reason: banned ? "This name isn't allowed" : duplicate ? "You already have a character with this name" : null,
      });
    }

    // =========================================================================
    // ACTION: check_publish — Eligibility + Claude Layer 2 → make character public
    // =========================================================================
    if (action === "check_publish" || action === "checkPublish") {
      const characterId = (body.character_id ?? body.characterId) as string;
      if (!characterId) {
        return errorResponse(400, { error: "character_id is required" });
      }

      // Verify ownership
      const { data: character, error: charError } = await supabase
        .from("characters")
        .select("id, name, source, creator_id, moderation_status, tags, bio_short, interests")
        .eq("id", characterId)
        .maybeSingle();

      if (charError || !character) {
        return errorResponse(404, { error: "Character not found" });
      }

      if (character.source !== "ugc" || character.creator_id !== user.id) {
        return errorResponse(403, { error: "You can only publish your own UGC characters" });
      }

      if (character.moderation_status === "rejected") {
        return jsonResponse({
          published: false,
          reason: "This character was previously rejected by moderation",
        });
      }

      // Check publish eligibility (account age >= 7 days OR >= 50 messages)
      const { data: eligible } = await supabase.rpc("check_publish_eligible", {
        p_user_id: user.id,
      });

      if (!eligible) {
        return jsonResponse({
          published: false,
          reason: "Your account must be at least 7 days old or have 50+ messages to publish characters",
          code: "NOT_ELIGIBLE",
        });
      }

      // Layer 2: Claude context check
      const traits = (character.tags as string[]) || [];
      const interests = (() => {
        try {
          return Array.isArray(character.interests)
            ? character.interests
            : JSON.parse(character.interests as string || "[]");
        } catch { return []; }
      })();

      const moderationPrompt = `Is this AI companion character profile safe for a general audience app?
Name: ${character.name}
Traits: ${traits.join(", ")}
Interests: ${interests.join(", ")}
Bio: ${character.bio_short || ""}

Answer ONLY as JSON: {"safe": boolean, "reason": string | null}
Block if: impersonation of a real living person, historical villain, dangerous ideology, hate speech, or explicit sexual content.
Allow if: fictional, original, even if unusual name or edgy personality.`;

      try {
        const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 200,
            messages: [{ role: "user", content: moderationPrompt }],
          }),
        });

        if (anthropicResponse.ok) {
          const result = await anthropicResponse.json();
          const rawText = (result.content?.[0]?.text ?? "").trim();

          let modResult: { safe: boolean; reason: string | null };
          try {
            let text = rawText;
            if (text.startsWith("```")) {
              text = text.replace(/^```(?:json)?\s*\n?/, "").replace(/\n?```\s*$/, "");
            }
            modResult = JSON.parse(text);
          } catch {
            // If Claude response is unparseable, assume safe (fail-open for UGC)
            modResult = { safe: true, reason: null };
          }

          if (!modResult.safe) {
            // Update character as rejected
            await supabase
              .from("characters")
              .update({ moderation_status: "rejected" })
              .eq("id", characterId);

            return jsonResponse({
              published: false,
              reason: modResult.reason || "Content doesn't meet community guidelines",
              code: "MODERATION_REJECTED",
            });
          }
        }
      } catch (err) {
        // Claude check failed — proceed anyway (fail-open)
        console.error("Claude moderation check failed:", err);
      }

      // All checks passed — publish the character
      await supabase
        .from("characters")
        .update({
          is_public: true,
          moderation_status: "approved",
          visible: true,
        })
        .eq("id", characterId);

      return jsonResponse({
        published: true,
        reason: null,
      });
    }

    // =========================================================================
    // ACTION: select_avatar — User picks an avatar variant
    // =========================================================================
    if (action === "select_avatar" || action === "selectAvatar") {
      const characterId = (body.character_id ?? body.characterId) as string;
      const variantIndex = (body.variant_index ?? body.variantIndex ?? body.selectedIndex ?? body.selected_index) as number;
      let jobId = (body.job_id ?? body.jobId) as string | undefined;
      // Creator's active app locale at avatar-pick time. Drives both the
      // returned greeting (we prefer the matching slot in
      // ugc_params.greeting_sequence_by_lang) and the language stamped on
      // the post-avatar Claude enrich pass.
      const rawLang = (body.app_language ?? body.appLanguage) as string | undefined;
      const appLanguage: "en" | "ru" = rawLang === "ru" ? "ru" : "en";

      if (!characterId || variantIndex === undefined || variantIndex === null) {
        return errorResponse(400, { error: "character_id and variant_index are required", received_keys: Object.keys(body) });
      }

      // job_id is optional — look it up from DB if not provided
      if (!jobId) {
        const { data: jobRow } = await supabase
          .from("character_generation_jobs")
          .select("id")
          .eq("character_id", characterId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        jobId = jobRow?.id;
      }

      // Verify ownership
      const { data: character } = await supabase
        .from("characters")
        .select("id, creator_id, source")
        .eq("id", characterId)
        .maybeSingle();

      if (!character || character.creator_id !== user.id || character.source !== "ugc") {
        return errorResponse(403, { error: "Not your character" });
      }

      const selectedUrl = await selectUgcAvatar(characterId, variantIndex);

      if (!selectedUrl) {
        return errorResponse(500, { error: "Failed to select avatar" });
      }

      // Update job results with selected flag
      const { data: job } = await supabase
        .from("character_generation_jobs")
        .select("results")
        .eq("id", jobId)
        .maybeSingle();

      if (job?.results) {
        const results = (job.results as Array<{ variant_index: number; image_url: string; selected: boolean }>)
          .map((r) => ({ ...r, selected: r.variant_index === variantIndex }));

        await supabase
          .from("character_generation_jobs")
          .update({ results })
          .eq("id", jobId);
      }

      // Approve character for private use and make visible to creator
      await supabase
        .from("characters")
        .update({
          moderation_status: "approved",
          visible: true,
          avatar_url: selectedUrl,
          chat_avatar_url: selectedUrl,
        })
        .eq("id", characterId);

      // Create initial relationship for the creator
      await supabase
        .from("relationship_levels")
        .upsert({
          user_id: user.id,
          character_id: characterId,
          level: 1,
          xp: 0,
          mode: "friend",
        }, { onConflict: "user_id,character_id" });

      // Fetch greeting sequence for the response (chat will handle typing animation)
      const { data: charData } = await supabase
        .from("characters")
        .select("ugc_params")
        .eq("id", characterId)
        .maybeSingle();

      // Prefer the locale-matched copy from greeting_sequence_by_lang. Falls
      // back to the legacy single-language field for characters created before
      // the bilingual blob was added (Phase B3 backfill repopulates _by_lang
      // for those characters; until that lands the legacy copy is what we
      // ship).
      const ugcParamsRaw = (charData?.ugc_params as Record<string, unknown>) ?? {};
      const byLang = ugcParamsRaw.greeting_sequence_by_lang as
        | Record<string, unknown>
        | undefined;
      const localised = byLang?.[appLanguage];
      const greetingSequence = Array.isArray(localised) && localised.length > 0
        ? (localised as string[])
        : (ugcParamsRaw.greeting_sequence as string[] | null);

      // Fire-and-forget: enrich profile with Claude (runs in background)
      const { data: ugcRow } = await supabase
        .from("characters")
        .select("ugc_params, name, gender")
        .eq("id", characterId)
        .maybeSingle();

      if (ugcRow?.ugc_params) {
        const p = ugcRow.ugc_params as Record<string, unknown>;
        // Hand straight to the dedicated enrich edge function — its own worker
        // pool runs the 50s Claude call so no other function is held waiting.
        // (Old path went through generate-character `_enrich` which awaited
        // the same Claude call inline — pinned a generate-character worker
        // for 50s, blocking other creations at scale.)
        const enrichFetch = fetch(`${SUPABASE_URL}/functions/v1/enrich-character-claude`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            character_id: characterId,
            enrich_params: {
              name: ugcRow.name,
              style: p.style ?? "pixar",
              traits: p.traits ?? [],
              interests: p.interests ?? [],
              formalityTone: p.formality_tone ?? 50,
              seriousnessTone: p.seriousness_tone ?? 50,
              gender: ugcRow.gender,
              appearance: p.appearance ?? {},
              outfit: p.outfit ?? "Casual",
              uniqueDetail: "",
            },
            app_language: appLanguage,
          }),
        }).catch((err) => console.error("enrich-character-claude trigger failed:", err));
        // @ts-ignore: keep worker alive long enough for the fetch to leave
        if (typeof EdgeRuntime !== "undefined") {
          // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
          EdgeRuntime.waitUntil(enrichFetch);
        }
      }

      return jsonResponse({
        selected_url: selectedUrl,
        character_id: characterId,
        greeting_sequence: greetingSequence ?? ["hey! 👋"],
      });
    }

    // =========================================================================
    // ACTION: report — submit a content report
    // =========================================================================
    if (action === "report") {
      const characterId = (body.character_id ?? body.characterId) as string;
      const reason = body.reason as string;
      const details = body.details as string | undefined;

      if (!characterId || !reason) {
        return errorResponse(400, { error: "character_id and reason are required" });
      }

      const validReasons = ["inappropriate", "real_person", "hate_speech", "spam", "other"];
      if (!validReasons.includes(reason)) {
        return errorResponse(400, { error: `Invalid reason. Must be one of: ${validReasons.join(", ")}` });
      }

      const { error: reportError } = await supabase
        .from("content_reports")
        .insert({
          reporter_id: user.id,
          character_id: characterId,
          reason,
          details: details || null,
        });

      if (reportError) {
        if (reportError.code === "23505") { // unique violation
          return jsonResponse({ reported: true, message: "Already reported" });
        }
        return errorResponse(500, { error: "Failed to submit report" });
      }

      return jsonResponse({ reported: true });
    }

    return errorResponse(400, { error: `Unknown action: ${action}` });
  } catch (err) {
    await edgeLog.crash(err);
    console.error("moderate-content error:", err);
    return errorResponse(500, { error: "Internal server error" });
  } finally {
    await edgeLog.exit();
  }
});
