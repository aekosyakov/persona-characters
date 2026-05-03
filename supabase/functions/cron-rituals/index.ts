// supabase/functions/cron-rituals/index.ts
//
// Scheduled by pg_cron every 15 min. Fans out Daily Look ritual to up
// to 100 users per tick (rate limit). Idempotent via ritual_runs UNIQUE
// constraint on (user_id, character_id, ritual_id, dedup_key).
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 6

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { runDailyLookForUser, type SubscriptionTier }
  from "../_shared/ritual_emit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const TICK_LIMIT = 100;

function localDateInTimezone(d: Date, timezone: string): string {
  // Returns "YYYY-MM-DD" in the given IANA timezone.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "numeric",
  }).format(d);
}

function coerceTier(raw: string | null | undefined): SubscriptionTier {
  return raw === "plus" || raw === "pro" ? raw : "free";
}

Deno.serve(async (_req) => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const now = new Date();

  const { data: candidates, error: candErr } = await supabase
    .from("profiles")
    .select("id, primary_character_id, timezone, subscription_tier")
    .not("primary_character_id", "is", null)
    .limit(TICK_LIMIT);

  if (candErr || !candidates) {
    console.error("[cron-rituals] candidate fetch failed", candErr);
    return new Response(JSON.stringify({ ok: false, error: "fetch_failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const stats = { total: candidates.length, delivered: 0, skipped: 0, failed: 0 };

  for (const row of candidates) {
    const userId = row.id as string;
    const characterId = row.primary_character_id as string;
    const timezone = (row.timezone as string | null) || "UTC";
    const userTier = coerceTier(row.subscription_tier as string | null);
    const localDate = localDateInTimezone(now, timezone);

    try {
      const outcome = await runDailyLookForUser(supabase, {
        userId,
        characterId,
        userTier,
        timezone,
        localDate,
        now,
      });
      if (outcome.kind === "delivered") stats.delivered++;
      else if (outcome.kind === "skipped") stats.skipped++;
      else stats.failed++;
    } catch (err) {
      console.error("[cron-rituals] runDailyLookForUser threw", err);
      stats.failed++;
    }
  }

  console.log("[cron-rituals] tick complete", stats);
  return new Response(JSON.stringify({ ok: true, ...stats }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
