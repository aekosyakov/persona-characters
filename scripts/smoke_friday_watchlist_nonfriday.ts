// Cadence gate smoke — pass a non-Friday now and assert "not_friday".
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { runFridayWatchlistForUser } from "../supabase/functions/_shared/ritual_emit.ts";

const env: Record<string, string> = {};
try {
  for (const line of (await Deno.readTextFile(".env")).split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
} catch { /* ignore */ }

const SUPABASE_URL = env.SUPABASE_URL ?? Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// 2026-05-04 is Monday UTC. Cadence gate must reject.
const sundayNow = new Date("2026-05-04T15:00:00Z");
const outcome = await runFridayWatchlistForUser(supabase, {
  userId: "339ad2a0-3991-491e-8c70-3c79a0864c80",
  characterId: "maya",
  userTier: "pro",
  timezone: "UTC",
  localDate: "2026-05-04",
  now: sundayNow,
});
console.log("Cadence gate outcome:", JSON.stringify(outcome));

const { data: row } = await supabase.from("ritual_runs")
  .select("status, dedup_key")
  .eq("user_id", "339ad2a0-3991-491e-8c70-3c79a0864c80")
  .eq("character_id", "maya")
  .eq("ritual_id", "friday_watchlist")
  .eq("dedup_key", "2026-05-04")
  .maybeSingle();
console.log("Row for 2026-05-04 (should be null):", row);
