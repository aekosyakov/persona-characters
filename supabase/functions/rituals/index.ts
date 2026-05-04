// supabase/functions/rituals/index.ts
//
// GET /functions/v1/rituals?character_id=X — returns the user's ritual
// list for the Insights tab. V1: only daily_look ships; the other 3 are
// returned with state="not_implemented_yet" as preview placeholders.
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 7

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  RITUAL_DEFINITIONS, cadenceLabel,
  type RitualDefinition, type RitualState, type RitualId,
} from "../_shared/rituals.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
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

interface RitualResponseItem {
  id: RitualId;
  title: string;
  title_ru: string;
  icon: string;
  category: RitualDefinition["category"];
  cadence_label: string;
  state: RitualState;
  enabled: boolean;
  shipped: boolean;
  requirement_label: string | null;
  cta: { label: string; action: string } | null;
  next_run_at: string | null;
  last_run_at: string | null;
}

function requirementLabel(def: RitualDefinition, state: RitualState): string | null {
  if (state === "not_implemented_yet") return "Coming soon";
  if (state === "locked_level") return `Reach Lv ${def.unlock_level}`;
  if (state === "needs_integration") {
    if (def.category === "music") return "Needs Music";
    if (def.category === "tv") return "Needs TV";
    if (def.category === "events") return "Needs setup";
    return "Needs integration";
  }
  if (state === "needs_city") return "Needs city";
  return null;
}

function ctaFor(def: RitualDefinition, state: RitualState): { label: string; action: string } | null {
  if (!def.shipped) return null;
  if (state === "active") return { label: "Manage", action: "manage" };
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);

  // ─── Auth ──────────────────────────────────────────────────────────────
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

  // ─── Query param ───────────────────────────────────────────────────────
  const url = new URL(req.url);
  const characterId = url.searchParams.get("character_id");
  if (!characterId) return jsonResponse({ error: "missing_character_id" }, 400);

  // ─── Fetch user's Primary + ritual state rows ─────────────────────────
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const [{ data: profile }, { data: ucrRows }, { data: rel }] = await Promise.all([
    service.from("profiles").select("primary_character_id").eq("id", userId).maybeSingle(),
    service
      .from("user_character_rituals")
      .select("ritual_id, enabled, state, next_run_at, last_run_at")
      .eq("user_id", userId)
      .eq("character_id", characterId),
    service
      .from("relationship_levels")
      .select("level")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .maybeSingle(),
  ]);

  const isPrimary = profile?.primary_character_id === characterId;
  const userLevel = (rel?.level as number | undefined) ?? 1;
  const stateByRitual = new Map<string, {
    enabled: boolean; state: string; next_run_at: string | null; last_run_at: string | null;
  }>();
  for (const r of ucrRows ?? []) {
    stateByRitual.set(r.ritual_id as string, {
      enabled: r.enabled as boolean,
      state: r.state as string,
      next_run_at: (r.next_run_at as string | null) ?? null,
      last_run_at: (r.last_run_at as string | null) ?? null,
    });
  }

  const items: RitualResponseItem[] = [];
  for (const id of Object.keys(RITUAL_DEFINITIONS) as RitualId[]) {
    const def = RITUAL_DEFINITIONS[id];

    // primary_only filter — rituals with primary_only=true are not surfaced
    // for non-Primary characters.
    if (def.primary_only && !isPrimary) continue;

    const stored = stateByRitual.get(id);
    let state: RitualState;
    let enabled: boolean;
    let lastRunAt: string | null = null;
    let nextRunAt: string | null = null;

    if (!def.shipped) {
      state = "not_implemented_yet";
      enabled = false;
    } else if (userLevel < def.unlock_level) {
      // Level-gated: cron-rituals skips dispatching until the user
      // crosses unlock_level. Stored state (if any) is overridden so the
      // UI consistently shows "Reach Lv N" until the gate clears.
      state = "locked_level";
      enabled = stored?.enabled ?? def.default_enabled;
      lastRunAt = stored?.last_run_at ?? null;
      nextRunAt = stored?.next_run_at ?? null;
    } else if (stored) {
      state = stored.state as RitualState;
      enabled = stored.enabled;
      lastRunAt = stored.last_run_at;
      nextRunAt = stored.next_run_at;
    } else {
      // No row yet — cron will lazily create on next tick.
      state = "active";
      enabled = def.default_enabled;
    }

    items.push({
      id: def.id,
      title: def.title,
      title_ru: def.title_ru,
      icon: def.icon,
      category: def.category,
      cadence_label: cadenceLabel(def),
      state,
      enabled,
      shipped: def.shipped,
      requirement_label: requirementLabel(def, state),
      cta: ctaFor(def, state),
      next_run_at: nextRunAt,
      last_run_at: lastRunAt,
    });
  }

  return jsonResponse({ rituals: items });
});
