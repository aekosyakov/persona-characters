// supabase/functions/health-check/index.ts
// Cron-triggered Edge Function that monitors cron jobs and sends hourly status.
// Called every hour via external cron. Always sends Telegram status report.
// Sends extra FCM push alert only when jobs are failing.
// Auth: Service-role key ONLY.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TG_TOKEN = Deno.env.get("TG_TOKEN");
const TG_CHAT_ID = Deno.env.get("TG_CHAT_ID");

// Admin users who receive FCM push alerts (by email)
const ADMIN_EMAILS = ["macstudiotester@gmail.com"];

// FCM alert if a function has this many consecutive failures
const FAILURE_THRESHOLD = 3;

// Don't re-send FCM alert more often than this
const FCM_ALERT_COOLDOWN_HOURS = 4;

// Monitored functions
const MONITORED_FUNCTIONS = ["scheduled-messages", "deliver-photos"];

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

/** Send a Telegram message via Bot API */
async function sendTelegram(text: string): Promise<boolean> {
  if (!TG_TOKEN || !TG_CHAT_ID) {
    console.log("Telegram not configured (missing TG_TOKEN or TG_CHAT_ID)");
    return false;
  }

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${TG_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TG_CHAT_ID,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          disable_notification: true, // silent for status, overridden for alerts
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text();
      console.error("Telegram send failed:", err);
      return false;
    }

    return true;
  } catch (err) {
    console.error("Telegram send error:", err);
    return false;
  }
}

/** Send Telegram with notification sound (for alerts) */
async function sendTelegramAlert(text: string): Promise<boolean> {
  if (!TG_TOKEN || !TG_CHAT_ID) return false;

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${TG_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TG_CHAT_ID,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          disable_notification: false, // alert with sound
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text();
      console.error("Telegram alert failed:", err);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Telegram alert error:", err);
    return false;
  }
}

interface JobStats {
  function_name: string;
  total: number;
  successes: number;
  errors: number;
  last_run: string | null;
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
    const lookbackHours = 1;
    const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000).toISOString();

    // --- 1. Gather stats per monitored function ---
    const stats: JobStats[] = [];

    for (const fn of MONITORED_FUNCTIONS) {
      const { data: logs } = await supabase
        .from("cron_job_log")
        .select("status, error_message, created_at")
        .eq("function_name", fn)
        .gte("created_at", since)
        .order("created_at", { ascending: false });

      const entries = logs ?? [];
      const successes = entries.filter((l: { status: string }) => l.status === "success").length;
      const errors = entries.filter((l: { status: string }) => l.status === "error").length;
      const lastError = entries.find((l: { status: string }) => l.status === "error");

      stats.push({
        function_name: fn,
        total: entries.length,
        successes,
        errors,
        last_run: entries.length > 0 ? entries[0].created_at : null,
        last_error: lastError?.error_message ?? null,
      });
    }

    // --- 2. Check for consecutive failures (for FCM alert) ---
    const { data: unhealthy } = await supabase.rpc(
      "get_unhealthy_cron_jobs",
      { lookback_hours: 2 }
    );

    const failingJobs = (unhealthy ?? []).filter(
      (j: { consecutive_failures: number }) => j.consecutive_failures >= FAILURE_THRESHOLD
    );

    const isHealthy = failingJobs.length === 0;

    // --- 3. Build Telegram status message (always sent) ---
    const now = new Date();
    const timeStr = now.toLocaleTimeString("en-US", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    const statusIcon = isHealthy ? "✅" : "🚨";
    const statusText = isHealthy ? "All systems OK" : "FAILURES DETECTED";

    const statLines = stats.map((s) => {
      const icon = s.errors > 0 ? "❌" : s.total === 0 ? "⚪" : "✅";
      const runInfo = s.total > 0
        ? `${s.successes}/${s.total} OK`
        : "no runs";
      return `${icon} <b>${s.function_name}</b>: ${runInfo}${s.errors > 0 && s.last_error ? `\n   └ ${s.last_error.slice(0, 80)}` : ""}`;
    });

    // Get latest spontaneous message stats
    const { data: recentSpontaneous } = await supabase
      .from("scheduled_message_log")
      .select("character_id, sent_at")
      .gte("sent_at", new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString())
      .order("sent_at", { ascending: false })
      .limit(20);

    const spontaneousCount = recentSpontaneous?.length ?? 0;

    const tgStatus =
      `${statusIcon} <b>Persona AI Status</b> — ${timeStr} MSK\n\n` +
      `${statusText}\n\n` +
      `<b>Cron Jobs (last hour):</b>\n${statLines.join("\n")}\n\n` +
      `<b>Spontaneous msgs (2h):</b> ${spontaneousCount} sent`;

    // Always send status to Telegram (silent notification)
    await sendTelegram(tgStatus);

    // --- 4. Send FCM alert only if failing (with cooldown) ---
    let fcmSent = 0;

    if (!isHealthy) {
      // Check cooldown for FCM
      const { data: recentAlerts } = await supabase
        .from("cron_job_log")
        .select("created_at")
        .eq("function_name", "health-check-alert")
        .gte("created_at", new Date(Date.now() - FCM_ALERT_COOLDOWN_HOURS * 60 * 60 * 1000).toISOString())
        .limit(1);

      const shouldSendFcm = !recentAlerts || recentAlerts.length === 0;

      if (shouldSendFcm) {
        // Send loud Telegram alert too
        const alertLines = failingJobs.map(
          (j: { function_name: string; consecutive_failures: number; last_error: string | null }) =>
            `• <b>${j.function_name}</b>: ${j.consecutive_failures} consecutive failures`
        );
        const tgAlert =
          `🚨🚨🚨 <b>CRON JOB FAILURE</b> 🚨🚨🚨\n\n` +
          `${alertLines.join("\n")}\n\n` +
          `Check immediately!`;
        await sendTelegramAlert(tgAlert);

        // FCM push to admin
        const shortBody = failingJobs
          .map((j: { function_name: string; consecutive_failures: number }) => `${j.function_name}: ${j.consecutive_failures}x`)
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
              data: {
                type: "admin_alert",
                failing_jobs: failingJobs.map((j: { function_name: string }) => j.function_name).join(","),
              },
            });
            if (sent) fcmSent++;
          }
        }

        // Log alert to prevent spam
        await supabase.from("cron_job_log").insert({
          function_name: "health-check-alert",
          status: "success",
          status_code: 200,
          result: { failing_jobs: failingJobs.length, fcm_sent: fcmSent },
        });
      }
    }

    // --- 5. Log health check run ---
    await supabase.from("cron_job_log").insert({
      function_name: "health-check",
      status: "success",
      status_code: 200,
      result: { healthy: isHealthy, stats, spontaneous_2h: spontaneousCount },
    });

    return new Response(
      JSON.stringify({
        status: isHealthy ? "healthy" : "unhealthy",
        stats,
        failing_jobs: failingJobs,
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
