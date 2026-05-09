// supabase/functions/generate-rewards-flavor/index.ts
//
// Background-only edge function: generates per-character rewards-flavor
// overrides (character_desc / scene_hint for packs; voice_intro /
// sample_line / mode_photo_addon for modes) and writes them to
// `character_rewards_flavor`. Sibling of `enrich-character-claude` —
// fired by `generate-character` after finalize, fire-and-forget.
//
// Until this function persists rows, the catalog response uses the
// shared bundle defaults from `rewards_default_flavor.json` (see
// `_shared/character_catalog.ts:mergeFlavor`). When this completes, the
// merge picks up the character-specific overrides on top.
//
// Auth: service-role only (called by generate-character).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createEdgeLogger } from "../_shared/edge_log.ts";
import { getProgressionCatalog } from "../_shared/progression/index.ts";
import {
  buildFlavorPrompt,
  parseFlavorJson,
  relevantFlavorKeys,
  validateFlavorResult,
  type FlavorCharacterContext,
} from "../_shared/rewards_flavor_prompt.ts";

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

interface FlavorRequest {
  character_id: string;
  /**
   * When true, regenerate even for characters that already have rows.
   * Default (false) skips the Claude call when any row exists for this
   * character — useful for the fire-and-forget call from
   * generate-character which can be retried by the caller.
   */
  force?: boolean;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const edgeLog = createEdgeLogger("generate-rewards-flavor", req);
  await edgeLog.entry();
  if (!isServiceRole(req)) {
    await edgeLog.log("AUTH_REJECT");
    await edgeLog.exit();
    return jsonResponse({ error: "service_role_required" }, 403);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  let characterId: string | null = null;
  const _elog = async (msg: string, data?: Record<string, unknown>) => {
    try {
      await supabase.from("debug_log").insert({
        tag: "REWARDS_FLAVOR",
        message: msg,
        data: data ?? null,
      });
    } catch { /* ignore */ }
  };

  try {
    const body = (await req.json()) as FlavorRequest;
    characterId = body.character_id;
    const force = body.force === true;

    if (!characterId) {
      return jsonResponse({ error: "missing_character_id" }, 400);
    }

    // Skip when rows already exist (idempotent unless force=true). Cheap
    // counted query — much cheaper than a wasted Claude call on retry.
    if (!force) {
      const { count: existing, error: countErr } = await supabase
        .from("character_rewards_flavor")
        .select("flavor_key", { count: "exact", head: true })
        .eq("character_id", characterId);
      if (countErr) {
        await _elog("EXISTING_COUNT_FAILED", { error: countErr.message });
      } else if ((existing ?? 0) > 0) {
        await _elog("SKIP_EXISTING", { characterId, existing });
        await edgeLog.exit();
        return jsonResponse({ ok: true, skipped: "existing_rows", existing });
      }
    }

    // Pull the character context. Generate-character has at minimum
    // populated name + personality_type by the time finalize fires us;
    // bio_short and the conversation_starters land later via enrich's
    // DB UPDATE — we tolerate either present or missing.
    const { data: charRow, error: charErr } = await supabase
      .from("characters")
      .select(
        "name, personality_type, bio_short, system_prompt, ugc_params",
      )
      .eq("id", characterId)
      .maybeSingle();

    if (charErr || !charRow) {
      await _elog("CHARACTER_NOT_FOUND", {
        characterId,
        error: charErr?.message,
      });
      return jsonResponse(
        { ok: false, reason: "character_not_found" },
        200,
      );
    }

    const personalityType = charRow.personality_type as string | null;
    if (!personalityType) {
      await _elog("MISSING_PERSONALITY", { characterId });
      // Without a personality we can't pick the right flavor_keys.
      // Return ok so the caller doesn't retry — character will use
      // bundle defaults via mergeFlavor.
      return jsonResponse(
        { ok: false, reason: "missing_personality_type" },
        200,
      );
    }

    const bundle = getProgressionCatalog(personalityType);
    const allFlavorKeys = bundle.rewards.map((r) => r.flavor_key);
    const flavorKeys = relevantFlavorKeys(allFlavorKeys);
    if (flavorKeys.length === 0) {
      await _elog("NO_RELEVANT_KEYS", { characterId, personalityType });
      return jsonResponse(
        { ok: true, generated: 0, reason: "no_relevant_keys" },
        200,
      );
    }

    const ugcParams = (charRow.ugc_params ?? {}) as Record<string, unknown>;
    const voiceSamples = extractVoiceSamples(ugcParams);

    const character: FlavorCharacterContext = {
      name: typeof charRow.name === "string" ? charRow.name : "",
      personality_type: personalityType,
      bio_short: typeof charRow.bio_short === "string"
        ? charRow.bio_short
        : undefined,
      persona: typeof charRow.system_prompt === "string"
        ? charRow.system_prompt.slice(0, 1500)
        : undefined,
      voice_samples: voiceSamples,
    };

    await _elog("START", {
      characterId,
      personalityType,
      flavorKeyCount: flavorKeys.length,
      voiceSampleCount: voiceSamples.length,
    });

    const prompt = buildFlavorPrompt(character, flavorKeys);

    const anthropicResponse = await fetch(
      "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 4096,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(60_000),
      },
    );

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

    let parsed: unknown;
    try {
      parsed = parseFlavorJson(rawText);
    } catch (parseErr) {
      await _elog("PARSE_FAILED", {
        error: String(parseErr),
        preview: rawText.slice(0, 300),
      });
      return jsonResponse({ ok: false, reason: "parse_failed" }, 200);
    }

    const { result, warnings } = validateFlavorResult(parsed, flavorKeys);
    if (warnings.length > 0) {
      await _elog("VALIDATION_WARNINGS", {
        warnings,
        kept: Object.keys(result),
      });
    }

    const entries = Object.entries(result);
    if (entries.length === 0) {
      await _elog("NO_VALID_ENTRIES", { rawTextPreview: rawText.slice(0, 300) });
      return jsonResponse({ ok: false, reason: "no_valid_entries" }, 200);
    }

    // Upsert each row individually — small batches, the upsert overhead
    // is negligible vs the Claude call we just paid for.
    const rows = entries.map(([flavorKey, override]) => ({
      character_id: characterId,
      flavor_key: flavorKey,
      flavor: override,
    }));
    const { error: upsertErr } = await supabase
      .from("character_rewards_flavor")
      .upsert(rows, { onConflict: "character_id, flavor_key" });
    if (upsertErr) {
      await _elog("UPSERT_FAILED", {
        error: upsertErr.message,
        rowCount: rows.length,
      });
      return jsonResponse({ ok: false, reason: "upsert_failed" }, 200);
    }

    await _elog("OK", {
      characterId,
      generated: entries.length,
      requested: flavorKeys.length,
    });
    return jsonResponse({
      ok: true,
      generated: entries.length,
      requested: flavorKeys.length,
      warnings,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await edgeLog.crash(err, { characterId });
    await _elog("FAILED", {
      characterId,
      error: errMsg,
      stack: (err as Error)?.stack?.slice(0, 500),
    });
    console.error(
      `generate-rewards-flavor failed for ${characterId}:`,
      err,
    );
    return jsonResponse({ ok: false, reason: "exception", error: errMsg }, 200);
  } finally {
    await edgeLog.exit();
  }
});

/**
 * Pull conversation-starter snippets out of ugc_params for prompt
 * grounding. Tolerates several shapes: legacy `conversation_starters:
 * string[]`, the bilingual-blob shape `conversation_starters_by_lang:
 * { en?, ru?: string[] }`, and missing/null. Returns up to 4 lines.
 */
function extractVoiceSamples(
  ugcParams: Record<string, unknown>,
): string[] {
  const samples: string[] = [];
  const direct = ugcParams.conversation_starters;
  if (Array.isArray(direct)) {
    for (const s of direct) {
      if (typeof s === "string" && s.length > 0) samples.push(s);
    }
  }
  if (samples.length === 0) {
    const byLang = ugcParams.conversation_starters_by_lang;
    if (byLang !== null && typeof byLang === "object") {
      const map = byLang as Record<string, unknown>;
      // Prefer English samples for prompt grounding (Claude's strongest
      // language); fall back to ru.
      const pick = Array.isArray(map.en)
        ? map.en
        : Array.isArray(map.ru)
        ? map.ru
        : [];
      for (const s of pick) {
        if (typeof s === "string" && s.length > 0) samples.push(s);
      }
    }
  }
  // Greeting also reads as a voice sample.
  const greeting = ugcParams.opening_line;
  if (typeof greeting === "string" && greeting.length > 0) {
    samples.unshift(greeting);
  }
  return samples.slice(0, 4);
}
