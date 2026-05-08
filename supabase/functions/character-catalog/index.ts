// supabase/functions/character-catalog/index.ts
//
// Returns the FULL rewards_catalog filtered by character personality_type.
// POST { character_id }. Sibling of /pulse — same auth + locale handling.
//
// Spec: persona_ai/docs/superpowers/specs/2026-05-08-character-catalog-endpoint-design.md

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCharacterCatalog } from "../_shared/character_catalog.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return jsonResponse({ error: "missing_auth" }, 401);

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) {
    return jsonResponse({ error: "invalid_auth" }, 401);
  }
  const userId = userData.user.id;

  let body: { character_id?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const characterId = body.character_id;
  if (typeof characterId !== "string" || characterId.length === 0) {
    return jsonResponse({ error: "missing_character_id" }, 400);
  }

  const acceptLang = req.headers.get("Accept-Language") ?? "";
  const localeCode = acceptLang.slice(0, 2).toLowerCase();
  const locale = localeCode === "ru" ? "ru" : "en";

  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const response = await getCharacterCatalog(service, {
      userId,
      characterId,
      locale,
    });
    return jsonResponse(response as unknown as Record<string, unknown>);
  } catch (err) {
    console.error("[character-catalog] orchestrator threw", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
});
