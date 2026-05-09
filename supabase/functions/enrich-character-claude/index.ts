// supabase/functions/enrich-character-claude/index.ts
//
// Background-only edge function: runs the slow (~50s) Claude profile enrichment
// for a character that was created by `generate-character`. Lives as its own
// edge function so the heavy Claude call doesn't pin the creation worker —
// `generate-character` returns to the user in ~5s, fires us via `fetch`
// without awaiting, and our isolated worker pool handles the long task.
//
// Auth: service-role only (called by generate-character).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  ugcProfileSchema,
  buildProfilePrompt,
  parseClaudeJson,
} from "../_shared/ugc_profile_schema.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";
import { persistStartersWithTranslate } from "../_shared/persist_starters.ts";
import { type LangPair } from "../_shared/translate_starters.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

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

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface EnrichRequest {
  character_id: string;
  enrich_params: Parameters<typeof buildProfilePrompt>[0];
  /** Creator's app locale at character creation time. Stamps the primary
   *  language slot of the bilingual greeting/starters blob in ugc_params,
   *  and drives which direction the post-save translate pass runs (en→ru
   *  or ru→en). Optional; defaults to "en" when omitted. */
  app_language?: LangPair;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const edgeLog = createEdgeLogger("enrich-character-claude", req);
  await edgeLog.entry();
  if (!isServiceRole(req)) {
    await edgeLog.log("AUTH_REJECT");
    await edgeLog.exit();
    return jsonResponse({ error: "Service role required" }, 403);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  let characterId: string | null = null;
  const _elog = async (msg: string, data?: Record<string, unknown>) => {
    try {
      await supabase.from("debug_log").insert({
        tag: "ENRICH",
        message: msg,
        data: data ?? null,
      });
    } catch { /* ignore */ }
  };

  try {
    const body = (await req.json()) as EnrichRequest;
    characterId = body.character_id;
    const enrichParams = body.enrich_params;
    const appLanguage: LangPair = body.app_language === "ru" ? "ru" : "en";

    if (!characterId || !enrichParams) {
      return jsonResponse({ error: "Missing character_id or enrich_params" }, 400);
    }

    await _elog("START", { characterId, name: enrichParams.name });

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
      // 90s — big prompt; edge function hard limit is 150s.
      signal: AbortSignal.timeout(90_000),
    });

    await _elog("API_RESPONSE", {
      status: anthropicResponse.status,
      ok: anthropicResponse.ok,
    });

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      await _elog("API_ERROR", {
        status: anthropicResponse.status,
        body: errBody.slice(0, 500),
      });
      return jsonResponse({ ok: false, reason: "anthropic_error" }, 200);
    }

    const claudeResult = await anthropicResponse.json();
    const rawText = claudeResult.content?.[0]?.text ?? "";
    await _elog("CLAUDE_RAW", {
      textLen: rawText.length,
      preview: rawText.slice(0, 300),
    });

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

    // Persist user-voice starters into ugc_params + bilingual blob, and
    // fire a background translate to fill the missing-language slot.
    // Wrapped in try/catch so a starters-merge blip can't fail the
    // already-applied profile update.
    if (validated.conversation_starters && validated.conversation_starters.length === 3) {
      try {
        await persistStartersWithTranslate(supabase, characterId, {
          openingLine: validated.opening_line,
          conversationStarters: validated.conversation_starters,
          primaryLang: appLanguage,
        });
      } catch (mergeErr) {
        await _elog("STARTERS_MERGE_FAILED", { error: String(mergeErr) });
      }
    }

    await _elog("OK", {
      characterId,
      backstoryLen: validated.backstory.length,
    });
    return jsonResponse({ ok: true, characterId });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await edgeLog.crash(err, { characterId });
    await _elog("FAILED", {
      characterId,
      error: errMsg,
      stack: (err as Error)?.stack?.slice(0, 500),
    });
    console.error(`enrich-character-claude failed for ${characterId}:`, err);
    return jsonResponse({ ok: false, reason: "exception", error: errMsg }, 200);
  } finally {
    await edgeLog.exit();
  }
});
