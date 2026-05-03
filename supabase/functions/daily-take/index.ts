// supabase/functions/daily-take/index.ts
//
// Daily Moment ("Lena's take") endpoint. POST { character_id }.
// Returns the cached take for today, or generates one on first call
// per user × character × local-calendar-day. Spec § 5.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getOrGenerateDailyTake } from "../_shared/daily_take.ts";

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
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  // ─── Auth: resolve user via JWT ────────────────────────────────────────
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

  // ─── Body ──────────────────────────────────────────────────────────────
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

  // ─── Resolve user TZ + today's local date via service-role client ──────
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: profile, error: profErr } = await service
    .from("profiles")
    .select("timezone")
    .eq("id", userId)
    .maybeSingle();
  if (profErr || !profile) {
    console.error("[daily-take] profile lookup failed", profErr);
    return jsonResponse({ error: "profile_not_found" }, 500);
  }
  const timezone = (profile.timezone as string) || "UTC";

  // Compute today's local date in the user's TZ. We round-trip via Postgres
  // to avoid timezone-name parsing in JS Intl (Deno's Intl supports IANA).
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "numeric",
  });
  const localDate = fmt.format(new Date()); // "YYYY-MM-DD"

  // ─── Orchestrator ──────────────────────────────────────────────────────
  const response = await getOrGenerateDailyTake(service, {
    userId,
    characterId,
    localDate,
    timezone,
    now: new Date(),
  });

  return jsonResponse(response as unknown as Record<string, unknown>);
});
