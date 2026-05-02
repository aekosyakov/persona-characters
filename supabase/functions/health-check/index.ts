// supabase/functions/health-check/index.ts
// Cron-triggered monitoring. Two report modes:
//   HOURLY  — infrastructure health + companion activity + engagement
//   12H     — above + users by tier, characters, memories, content systems
// Auth: service-role only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";
import { HEALTH } from "../_shared/config.ts";
import { normalizeTier } from "../_shared/normalize_tier.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TG_TOKEN = Deno.env.get("TG_TOKEN");
const TG_CHAT_ID = Deno.env.get("TG_CHAT_ID");

const ADMIN_EMAILS = HEALTH.ADMIN_EMAILS;
const FAILURE_THRESHOLD = HEALTH.FAILURE_THRESHOLD;
const FCM_ALERT_COOLDOWN_HOURS = HEALTH.FCM_ALERT_COOLDOWN_HOURS;

// Functions that run on cron and log to cron_job_log
const CRON_FUNCTIONS = ["scheduled-messages", "consolidate-memories"];

// Hours in MSK when detailed report is sent
const DETAILED_REPORT_HOURS = HEALTH.DETAILED_REPORT_HOURS;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Helpers ────────────────────────────────────────────────────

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

async function sendTelegram(text: string): Promise<boolean> {
  if (!TG_TOKEN || !TG_CHAT_ID) {
    console.log("Telegram not configured");
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        disable_notification: true,
      }),
    });
    if (!res.ok) {
      console.error("Telegram send failed:", await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("Telegram send error:", err);
    return false;
  }
}

async function sendTelegramAlert(text: string): Promise<boolean> {
  if (!TG_TOKEN || !TG_CHAT_ID) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        disable_notification: false,
      }),
    });
    if (!res.ok) {
      console.error("Telegram alert failed:", await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("Telegram alert error:", err);
    return false;
  }
}

function slotIcon(slot: string): string {
  if (slot.includes("morning") || slot.includes("weekend")) return "🌅";
  if (slot.includes("evening")) return "🌆";
  if (slot.includes("night")) return "🌙";
  return "💬";
}

function slotLabel(slot: string): string {
  if (slot.includes("weekend_youtube")) return "Weekend";
  if (slot.includes("morning")) return "Morning";
  if (slot.includes("evening")) return "Evening";
  if (slot.includes("night")) return "Night";
  return slot;
}

function _slotTimeRange(slot: string): string {
  if (slot.includes("weekend_youtube") || slot.includes("morning")) return "08–10";
  if (slot.includes("evening")) return "17–19";
  if (slot.includes("night")) return "21–23";
  return "";
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// ── Main ───────────────────────────────────────────────────────

interface CronStats {
  function_name: string;
  total: number;
  successes: number;
  errors: number;
  total_sent: number;
  last_error: string | null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!isServiceRole(req)) {
      return new Response(
        JSON.stringify({ error: "Forbidden: internal use only" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const since1h = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    // --- Time info ---
    const now = new Date();
    const mskHour = parseInt(
      now.toLocaleTimeString("en-US", { timeZone: "Europe/Moscow", hour: "2-digit", hour12: false })
    );
    const timeStr = now.toLocaleTimeString("en-US", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const isDetailed = DETAILED_REPORT_HOURS.includes(mskHour);

    // ── 1. Cron health ─────────────────────────────────────────
    const cronStats: CronStats[] = [];

    for (const fn of CRON_FUNCTIONS) {
      const { data: logs } = await supabase
        .from("cron_job_log")
        .select("status, error_message, result")
        .eq("function_name", fn)
        .gte("created_at", since1h)
        .order("created_at", { ascending: false });

      const entries = logs ?? [];
      const successes = entries.filter((l) => l.status === "success").length;
      const errors = entries.filter((l) => l.status === "error").length;
      const lastError = entries.find((l) => l.status === "error");

      // Sum "sent" from result JSON for scheduled-messages
      let totalSent = 0;
      for (const e of entries) {
        if (e.status === "success" && e.result?.sent) {
          totalSent += e.result.sent;
        }
      }

      cronStats.push({
        function_name: fn,
        total: entries.length,
        successes,
        errors,
        total_sent: totalSent,
        last_error: lastError?.error_message ?? null,
      });
    }

    // Consecutive failures check
    const { data: unhealthy } = await supabase.rpc("get_unhealthy_cron_jobs", { lookback_hours: 2 });
    const failingJobs = (unhealthy ?? []).filter(
      (j: { consecutive_failures: number }) => j.consecutive_failures >= FAILURE_THRESHOLD
    );
    const isHealthy = failingJobs.length === 0;

    // ── 2. Companion activity ──────────────────────────────────
    const { data: companionUsers } = await supabase
      .from("profiles")
      .select("id, display_name, primary_character_id, last_active_character_id, subscription_tier, timezone")
      .or("primary_character_id.not.is.null,last_active_character_id.not.is.null");

    const companionSections: string[] = [];
    const todayDate = now.toISOString().split("T")[0]; // YYYY-MM-DD

    for (const user of companionUsers ?? []) {
      const charId = user.primary_character_id || user.last_active_character_id;
      if (!charId) continue;

      const userName = user.display_name?.split("@")[0] ?? "user";
      const tier = normalizeTier(user.subscription_tier);
      const tierBadge = tier === "free" ? "🆓" : tier === "plus" ? "⭐" : "💎";

      // Today's proactive messages for this user
      const { data: todayMsgs } = await supabase
        .from("proactive_message_log")
        .select("integration_type, data_key, sent_at")
        .eq("user_id", user.id)
        .gte("sent_at", todayDate + "T00:00:00Z")
        .order("sent_at", { ascending: true });

      // Get message content from scheduled_message_log
      const { data: todayContent } = await supabase
        .from("scheduled_message_log")
        .select("character_id, content, push_sent, sent_at")
        .eq("user_id", user.id)
        .gte("sent_at", todayDate + "T00:00:00Z")
        .neq("message_type", "reminder")
        .order("sent_at", { ascending: true });

      // Week count (non-reminder)
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { count: weekCount } = await supabase
        .from("proactive_message_log")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .neq("integration_type", "reminder")
        .gte("sent_at", weekAgo);

      // Build slot status
      const msgs = todayMsgs ?? [];
      const content = todayContent ?? [];
      const dailyCount = msgs.filter((m) => m.integration_type !== "reminder").length;
      const pushCount = content.filter((c) => c.push_sent).length;

      // Map slots to their messages
      const SLOTS = ["morning", "evening", "night"];
      const slotLines: string[] = [];

      for (const slot of SLOTS) {
        // Check if any message matches this slot (or weekend variant)
        const slotMsg = msgs.find((m) =>
          m.data_key?.includes(`slot:${slot}:`) ||
          (slot === "morning" && m.data_key?.includes("slot:weekend"))
        );

        if (slotMsg) {
          // Find corresponding content
          const msgTime = new Date(slotMsg.sent_at);
          const timeLabel = msgTime.toLocaleTimeString("en-US", {
            timeZone: "Europe/Moscow",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          });

          // Match content by closest timestamp
          const matchedContent = content.find((c) => {
            const diff = Math.abs(new Date(c.sent_at).getTime() - msgTime.getTime());
            return diff < 5000; // within 5 seconds
          });

          const preview = matchedContent
            ? `"${truncate(matchedContent.content, 35)}"`
            : slotMsg.integration_type;
          const pushIcon = matchedContent?.push_sent ? "📲" : "";

          slotLines.push(
            `  ${slotIcon(slot)} ${slotLabel(slot)}: ✅ ${preview} ${pushIcon} (${timeLabel})`
          );
        } else {
          // Check if we're past this slot's window
          const ranges: Record<string, [number, number]> = {
            morning: [8, 10],
            evening: [17, 19],
            night: [21, 23],
          };
          const [start, end] = ranges[slot];

          if (mskHour >= end) {
            slotLines.push(`  ${slotIcon(slot)} ${slotLabel(slot)}: ❌ missed`);
          } else if (mskHour >= start) {
            slotLines.push(`  ${slotIcon(slot)} ${slotLabel(slot)}: ⏳ window open (${start}–${end})`);
          } else {
            slotLines.push(`  ${slotIcon(slot)} ${slotLabel(slot)}: ⏳ ${start}:00–${end}:00`);
          }
        }
      }

      // Check today's reminders separately
      const reminders = msgs.filter((m) => m.integration_type === "reminder");
      if (reminders.length > 0) {
        slotLines.push(`  🔔 Reminders: ${reminders.length} sent`);
      }

      companionSections.push(
        `<b>${charId}</b> → ${userName} ${tierBadge}\n` +
        `${slotLines.join("\n")}\n` +
        `  📊 Today: ${dailyCount}/3 · Week: ${weekCount ?? 0}/25 · Push: ${pushCount}/${dailyCount}`
      );
    }

    // ── 3. Engagement metrics ──────────────────────────────────
    const { count: msgsLastHour } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .gte("created_at", since1h);

    const { count: activeUsers24h } = await supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .gte("last_active_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    // ── 4. Build hourly report ─────────────────────────────────
    const statusIcon = isHealthy ? "✅" : "🚨";
    const statusText = isHealthy ? "All systems OK" : "⚠️ FAILURES DETECTED";

    const cronLines = cronStats.map((s) => {
      const icon = s.errors > 0 ? "❌" : s.total === 0 ? "⚪" : "✅";
      let info = s.total > 0 ? `${s.successes}/${s.total} runs` : "no runs";
      if (s.total_sent > 0) info += ` · ${s.total_sent} sent`;
      const errSuffix = s.errors > 0 && s.last_error
        ? `\n     └ ${s.last_error.slice(0, 60)}`
        : "";
      return `  ${icon} ${s.function_name}: ${info}${errSuffix}`;
    });

    let report =
      `${statusIcon} <b>Persona AI</b> — ${timeStr} MSK\n` +
      `${statusText}\n\n` +
      `<b>━━ Infrastructure ━━</b>\n` +
      `${cronLines.join("\n")}\n\n`;

    if (companionSections.length > 0) {
      report +=
        `<b>━━ Companions ━━</b>\n` +
        `${companionSections.join("\n\n")}\n\n`;
    }

    report +=
      `<b>━━ Engagement ━━</b>\n` +
      `  💬 ${msgsLastHour ?? 0} msgs (1h) · 👤 ${activeUsers24h ?? 0} active (24h)`;

    // ── 5. Add detailed section if 12h window ──────────────────
    if (isDetailed) {
      const detailedSection = await buildDetailedSection(supabase);
      report += `\n\n${detailedSection}`;
    }

    await sendTelegram(report);

    // ── 6. FCM alert if failing ────────────────────────────────
    let fcmSent = 0;
    if (!isHealthy) {
      const { data: recentAlerts } = await supabase
        .from("cron_job_log")
        .select("created_at")
        .eq("function_name", "health-check-alert")
        .gte("created_at", new Date(Date.now() - FCM_ALERT_COOLDOWN_HOURS * 60 * 60 * 1000).toISOString())
        .limit(1);

      if (!recentAlerts || recentAlerts.length === 0) {
        const alertLines = failingJobs.map(
          (j: { function_name: string; consecutive_failures: number }) =>
            `• <b>${j.function_name}</b>: ${j.consecutive_failures} consecutive failures`
        );
        await sendTelegramAlert(
          `🚨🚨🚨 <b>CRON JOB FAILURE</b> 🚨🚨🚨\n\n${alertLines.join("\n")}\n\nCheck immediately!`
        );

        const shortBody = failingJobs
          .map((j: { function_name: string; consecutive_failures: number }) =>
            `${j.function_name}: ${j.consecutive_failures}x`)
          .join(", ");

        for (const email of ADMIN_EMAILS) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("fcm_token")
            .eq("email", email)
            .single();
          if (profile?.fcm_token) {
            const sent = await sendPush({
              token: profile.fcm_token,
              title: "Cron Job Alert",
              body: shortBody.slice(0, 200),
              data: { type: "admin_alert" },
            });
            if (sent) fcmSent++;
          }
        }

        await supabase.from("cron_job_log").insert({
          function_name: "health-check-alert",
          status: "success",
          status_code: 200,
          result: { failing_jobs: failingJobs.length, fcm_sent: fcmSent },
        });
      }
    }

    // ── 7. Log run ─────────────────────────────────────────────
    await supabase.from("cron_job_log").insert({
      function_name: "health-check",
      status: "success",
      status_code: 200,
      result: {
        healthy: isHealthy,
        cron: cronStats,
        companions: companionSections.length,
        detailed: isDetailed,
      },
    });

    try { await supabase.rpc("cleanup_cron_job_log"); } catch { /* ignore */ }
    try { await supabase.rpc("refresh_chatters_count"); } catch { /* ignore */ }

    return new Response(
      JSON.stringify({
        status: isHealthy ? "healthy" : "unhealthy",
        cron: cronStats,
        companions: companionSections.length,
        detailed: isDetailed,
        fcm_alerts_sent: fcmSent,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Health check error:", err);
    return new Response(
      JSON.stringify({ error: "Internal error", message: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// ── Detailed 12h section ───────────────────────────────────────

async function buildDetailedSection(
  supabase: ReturnType<typeof createClient>,
): Promise<string> {
  const day = 24 * 60 * 60 * 1000;

  // Users by tier
  const { data: profiles } = await supabase
    .from("profiles")
    .select("subscription_tier, last_active_at, created_at");

  const p = profiles ?? [];
  const now = Date.now();
  const tiers = { free: 0, plus: 0, pro: 0 };
  let active24h = 0;
  let active7d = 0;
  let new7d = 0;
  for (const u of p) {
    const t = normalizeTier(u.subscription_tier) as keyof typeof tiers;
    if (t in tiers) tiers[t]++;
    if (u.last_active_at && new Date(u.last_active_at).getTime() > now - day) active24h++;
    if (u.last_active_at && new Date(u.last_active_at).getTime() > now - 7 * day) active7d++;
    if (new Date(u.created_at).getTime() > now - 7 * day) new7d++;
  }

  // Messages
  const { count: msgs24h } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .gte("created_at", new Date(now - day).toISOString());

  const { count: msgs7d } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .gte("created_at", new Date(now - 7 * day).toISOString());

  const { count: msgsTotal } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true });

  const { count: convsTotal } = await supabase
    .from("conversations")
    .select("id", { count: "exact", head: true });

  // Today's token usage
  const today = new Date().toISOString().split("T")[0];
  const { data: todayUsage } = await supabase
    .from("daily_usage")
    .select("messages_sent, tokens_used")
    .eq("date", today);

  const todayMsgs = (todayUsage ?? []).reduce((s, r) => s + (r.messages_sent ?? 0), 0);
  const todayTokens = (todayUsage ?? []).reduce((s, r) => s + (r.tokens_used ?? 0), 0);

  // Top characters by message count
  const { data: topConvs } = await supabase
    .from("conversations")
    .select("character_id, message_count")
    .order("message_count", { ascending: false })
    .limit(20);

  const charMap = new Map<string, number>();
  for (const c of topConvs ?? []) {
    charMap.set(c.character_id, (charMap.get(c.character_id) ?? 0) + (c.message_count ?? 0));
  }
  const topChars = [...charMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Top relationship levels
  const { data: topLevels } = await supabase
    .from("relationship_levels")
    .select("character_id, level, xp")
    .order("xp", { ascending: false })
    .limit(6);

  // Memory system
  const { count: totalMemories } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .is("reminder_date", null);

  const { count: memFacts } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .is("reminder_date", null)
    .eq("memory_type", "fact");

  const { count: memPrefs } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .is("reminder_date", null)
    .eq("memory_type", "preference");

  const { count: memEmotions } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .is("reminder_date", null)
    .eq("memory_type", "emotion");

  // Content systems
  const { count: secretsDefined } = await supabase
    .from("character_secrets")
    .select("id", { count: "exact", head: true });

  const { count: secretsUnlocked } = await supabase
    .from("secret_unlocks")
    .select("id", { count: "exact", head: true });

  const { count: diaryEntries } = await supabase
    .from("character_diary_entries")
    .select("id", { count: "exact", head: true });

  const { count: galleryUnlocks } = await supabase
    .from("gallery_unlocks")
    .select("id", { count: "exact", head: true });

  // Cron errors (7d)
  const { count: cronErrors7d } = await supabase
    .from("cron_job_log")
    .select("id", { count: "exact", head: true })
    .eq("status", "error")
    .gte("created_at", new Date(now - 7 * day).toISOString());

  // Build
  const charsStr = topChars.map(([id, msgs]) => `  ${id}: ${msgs}`).join("\n") || "  (none)";
  const levelsStr = (topLevels ?? [])
    .map((r) => `  ${r.character_id}: L${r.level} (${(r.xp / 1000).toFixed(1)}k)`)
    .join("\n") || "  (none)";

  return (
    `<b>━━ Users ━━</b>\n` +
    `  Total: ${p.length} (🆓${tiers.free} ⭐${tiers.plus} 💎${tiers.pro})\n` +
    `  Active: ${active24h} (24h) · ${active7d} (7d) · New: ${new7d}\n\n` +

    `<b>━━ Messages ━━</b>\n` +
    `  Today: ${todayMsgs} msgs · ${(todayTokens / 1000).toFixed(1)}k tokens\n` +
    `  24h: ${msgs24h ?? 0} · 7d: ${msgs7d ?? 0} · Total: ${msgsTotal ?? 0}\n` +
    `  Conversations: ${convsTotal ?? 0}\n\n` +

    `<b>━━ Characters (msgs) ━━</b>\n` +
    `${charsStr}\n\n` +

    `<b>━━ Top Levels ━━</b>\n` +
    `${levelsStr}\n\n` +

    `<b>━━ Memories ━━</b>\n` +
    `  Total: ${totalMemories ?? 0} (facts: ${memFacts ?? 0} · prefs: ${memPrefs ?? 0} · emotions: ${memEmotions ?? 0})\n\n` +

    `<b>━━ Content ━━</b>\n` +
    `  Secrets: ${secretsUnlocked ?? 0}/${secretsDefined ?? 0} unlocked\n` +
    `  Diary: ${diaryEntries ?? 0} entries · Gallery: ${galleryUnlocks ?? 0} unlocks\n\n` +

    `<b>━━ Errors (7d) ━━</b>\n` +
    `  Cron failures: ${cronErrors7d ?? 0}`
  );
}
