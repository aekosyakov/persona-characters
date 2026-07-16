// supabase/functions/cron-rituals/index.ts
//
// Scheduled by pg_cron every 15 min. Dispatches each per-Primary-character
// ritual to up to 100 users per tick. Idempotent via ritual_runs UNIQUE
// constraint on (user_id, character_id, ritual_id, dedup_key).
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 6
//       docs/superpowers/specs/2026-05-03-weekly-playlist-design.md § 9

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  runDailyLookForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";
import { RITUAL_DEFINITIONS } from "../_shared/rituals.ts";
import { isServiceRole } from "../_shared/is_service_role.ts";

// Only daily_look ships today. weekly_playlist / friday_watchlist /
// city_radar are paused (shipped:false in RITUAL_DEFINITIONS, no
// ritual_unlock rows in progression JSONs). The cron schedule itself
// stays in place so flipping these three back on is a one-line revert
// here plus shipped:true in rituals.ts.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const TICK_LIMIT = 100;

function localDateInTimezone(d: Date, timezone: string): string {
  // YYYY-MM-DD in user TZ. Both month and day 2-digit to avoid the
  // 'Invalid time value' bug from sub-spec H deploy.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function coerceTier(raw: string | null | undefined): SubscriptionTier {
  return raw === "plus" || raw === "pro" ? raw : "free";
}

interface RitualStats {
  delivered: number;
  skipped: number;
  failed: number;
}

const RITUALS = ["daily_look"] as const;
type RitualKey = typeof RITUALS[number];

Deno.serve(async (req) => {
  // Auth: cron-only. Reject anything without the service-role key so ritual
  // emission (Claude + image generation, up to 100 users/tick) can't be
  // triggered by anonymous callers.
  if (!isServiceRole(req)) {
    return new Response(JSON.stringify({ error: "Forbidden: internal use only" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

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

  const stats: Record<RitualKey, RitualStats> = {
    daily_look: { delivered: 0, skipped: 0, failed: 0 },
  };

  for (const row of candidates) {
    const userId = row.id as string;
    const characterId = row.primary_character_id as string;
    const timezone = (row.timezone as string | null) || "UTC";
    const userTier = coerceTier(row.subscription_tier as string | null);
    const localDate = localDateInTimezone(now, timezone);
    const args = { userId, characterId, userTier, timezone, localDate, now };

    // Per-user-character relationship level. Drives the unlock_level gate
    // below. Missing row → level 1 (defensive; the user must have at
    // least joined the character to be a valid candidate).
    const { data: rel } = await supabase
      .from("relationship_levels")
      .select("level")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .maybeSingle();
    const userLevel = (rel?.level as number | undefined) ?? 1;

    for (const ritualName of RITUALS) {
      // Level gate — skip silent (no ritual_run row) until the user crosses
      // the unlock threshold. The unlock itself is announced via the
      // ritual_unlock row in rewards_catalog (level-up celebration card +
      // Pulse "Что впереди" feed).
      const def = RITUAL_DEFINITIONS[ritualName];
      if (userLevel < def.unlock_level) {
        stats[ritualName].skipped++;
        continue;
      }

      try {
        let outcome;
        switch (ritualName) {
          case "daily_look":
            outcome = await runDailyLookForUser(supabase, args);
            break;
        }
        if (!outcome) {
          stats[ritualName].failed++;
          continue;
        }
        if (outcome.kind === "delivered") stats[ritualName].delivered++;
        else if (outcome.kind === "skipped") stats[ritualName].skipped++;
        else stats[ritualName].failed++;
      } catch (err) {
        console.error(`[cron-rituals] ${ritualName} threw`, err);
        stats[ritualName].failed++;
      }
    }
  }

  console.log("[cron-rituals] tick complete", {
    total: candidates.length,
    ...stats,
  });
  return new Response(JSON.stringify({
    ok: true,
    total: candidates.length,
    ...stats,
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
