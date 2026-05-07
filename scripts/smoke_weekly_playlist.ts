// scripts/smoke_weekly_playlist.ts
//
// Force-fire a weekly_playlist ritual for one (user, character) pair.
// Mirrors smoke_friday_watchlist.ts. Safe to re-run — pre-deletes any
// existing ritual_runs row + messages card for the target dedup_key
// before invoking the orchestrator.
//
// Usage:
//   deno run --allow-env --allow-net --allow-read \
//     scripts/smoke_weekly_playlist.ts <user_id> <character_id> [tz] [date_iso]
//
// Defaults: tz="Europe/Amsterdam", date_iso="2026-05-04T15:00:00Z"
// (Monday in UTC). Override date_iso to test other Mondays.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { runWeeklyPlaylistForUser } from "../supabase/functions/_shared/ritual_emit.ts";

const env: Record<string, string> = {};
try {
  for (const line of (await Deno.readTextFile(".env")).split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
} catch { /* fine */ }
for (const [k, v] of Object.entries(env)) {
  if (!Deno.env.get(k)) Deno.env.set(k, v);
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const [userId, characterId, tzArg, dateArg] = Deno.args;
if (!userId || !characterId) {
  console.error("Usage: scripts/smoke_weekly_playlist.ts <user_id> <character_id> [tz] [date_iso]");
  Deno.exit(1);
}

const timezone = tzArg ?? "Europe/Amsterdam";
const fakeNow = new Date(dateArg ?? "2026-05-04T15:00:00Z");
const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(fakeNow);

console.log(`\n→ Force-firing weekly_playlist for ${userId}/${characterId} (${timezone}, ${localDate})`);

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

// Pre-delete existing dedup row + matching messages so the orchestrator
// doesn't return already_ran_this_week.
const { data: existing } = await supabase.from("ritual_runs")
  .select("created_at, output_payload")
  .eq("user_id", userId).eq("character_id", characterId)
  .eq("ritual_id", "weekly_playlist").eq("dedup_key", localDate)
  .maybeSingle();
if (existing) {
  const ts = new Date(existing.created_at as string);
  const before = new Date(ts.getTime() + 60 * 1000).toISOString();
  const after = new Date(ts.getTime() - 60 * 1000).toISOString();
  await supabase.from("messages").delete()
    .gte("created_at", after).lte("created_at", before)
    .eq("metadata->>card_kind", "weekly_playlist");
  await supabase.from("ritual_runs").delete()
    .eq("user_id", userId).eq("character_id", characterId)
    .eq("ritual_id", "weekly_playlist").eq("dedup_key", localDate);
  console.log("  pre-deleted existing dedup row");
}

const outcome = await runWeeklyPlaylistForUser(supabase, {
  userId, characterId, userTier: "pro",
  timezone, localDate, now: fakeNow,
});

console.log(`  outcome: ${JSON.stringify(outcome)}`);

const { data: run } = await supabase.from("ritual_runs")
  .select("status, output_type, output_payload")
  .eq("user_id", userId).eq("character_id", characterId)
  .eq("ritual_id", "weekly_playlist").eq("dedup_key", localDate)
  .maybeSingle();

if (run) {
  const payload = run.output_payload as
    | { title?: string; text?: string; tracks?: Array<{ title: string; artist: string }>; actions?: Array<{ type: string; label: string }> }
    | null;
  console.log(`  ${run.status} · ${run.output_type}`);
  console.log(`  text: "${payload?.text?.slice(0, 80)}..."`);
  console.log(`  tracks: ${payload?.tracks?.map((t) => `${t.artist} — ${t.title}`).join("; ")}`);
  console.log(`  first_action: ${payload?.actions?.[0]?.type} (${payload?.actions?.[0]?.label})`);
}
