// scripts/smoke_city_radar.ts
//
// Sub-spec K coordinator smoke. Runs the city_radar orchestrator
// against the live remote DB with a synthetic Thursday `now` so we
// can verify end-to-end without waiting until 2026-05-07.
//
// Usage:
//   deno run --allow-env --allow-net --allow-read \
//     scripts/smoke_city_radar.ts <user_id> <character_id> [tz] [date_iso]
//
// Defaults: tz="UTC", date_iso="2026-05-07T15:00:00Z" (Thursday).
// Override date_iso to test different Thursdays (e.g., 2026-05-14T15:00:00Z
// for re-surface prevention smoke).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { runCityRadarForUser } from "../supabase/functions/_shared/ritual_emit.ts";

const env = await loadDotEnv();

const SUPABASE_URL = env.SUPABASE_URL ?? Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ATLAS_API_KEY = env.ATLAS_API_KEY ?? Deno.env.get("ATLAS_API_KEY");
const GEMINI_API_KEY = env.GEMINI_API_KEY ?? Deno.env.get("GEMINI_API_KEY");
const ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY ??
  Deno.env.get("ANTHROPIC_API_KEY");
const TICKETMASTER_API_KEY = env.TICKETMASTER_API_KEY ??
  Deno.env.get("TICKETMASTER_API_KEY");

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  Deno.exit(1);
}

if (ATLAS_API_KEY) Deno.env.set("ATLAS_API_KEY", ATLAS_API_KEY);
if (GEMINI_API_KEY) Deno.env.set("GEMINI_API_KEY", GEMINI_API_KEY);
if (ANTHROPIC_API_KEY) Deno.env.set("ANTHROPIC_API_KEY", ANTHROPIC_API_KEY);
if (TICKETMASTER_API_KEY) Deno.env.set("TICKETMASTER_API_KEY", TICKETMASTER_API_KEY);

const [userId, characterId, tzArg, dateArg] = Deno.args;
if (!userId || !characterId) {
  console.error(
    "Usage: deno run ... scripts/smoke_city_radar.ts <user_id> <character_id> [tz] [date_iso]",
  );
  Deno.exit(1);
}

const timezone = tzArg ?? "UTC";
const fakeNow = new Date(dateArg ?? "2026-05-07T15:00:00Z");
const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(fakeNow);

console.log("Smoke args:", {
  userId,
  characterId,
  timezone,
  localDate,
  fakeNow: fakeNow.toISOString(),
});

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const outcome = await runCityRadarForUser(supabase, {
  userId,
  characterId,
  userTier: "pro",
  timezone,
  localDate,
  now: fakeNow,
});

console.log("Outcome:", JSON.stringify(outcome, null, 2));

const { data: run } = await supabase.from("ritual_runs")
  .select(
    "status, dedup_key, output_type, skip_reason, output_payload, delivered_at",
  )
  .eq("user_id", userId)
  .eq("character_id", characterId)
  .eq("ritual_id", "city_radar")
  .eq("dedup_key", localDate)
  .maybeSingle();

if (run) {
  const payload = run.output_payload as
    | {
      title?: string;
      text?: string;
      events?: Array<{ name: string; date: string; venue: string; reason: string }>;
      actions?: Array<{ type: string; label: string }>;
    }
    | null;
  console.log("ritual_runs row:");
  console.log({
    status: run.status,
    output_type: run.output_type,
    skip_reason: run.skip_reason,
    delivered_at: run.delivered_at,
    title: payload?.title,
    text_chars: payload?.text?.length,
    event_count: payload?.events?.length ?? 0,
    first_action: payload?.actions?.[0],
    events: payload?.events?.map((e) => `${e.name} (${e.date}) @ ${e.venue}`),
  });
} else {
  console.log("No ritual_runs row found.");
}

const { data: ucr } = await supabase.from("user_character_rituals")
  .select("settings")
  .eq("user_id", userId)
  .eq("character_id", characterId)
  .eq("ritual_id", "city_radar")
  .maybeSingle();

const settings = ucr?.settings as Record<string, unknown> | null;
const surfaced = (settings?.["surfaced_event_ids"] as string[] | undefined) ?? [];
console.log("Ring buffer (surfaced_event_ids):", {
  count: surfaced.length,
  preview: surfaced.slice(-5),
});

async function loadDotEnv(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const text = await Deno.readTextFile(".env");
    for (const line of text.split("\n")) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch {
    // .env missing is fine; rely on real env vars
  }
  return out;
}
