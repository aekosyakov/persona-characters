// supabase/functions/health-check/index.ts
// Cron-triggered Edge Function that monitors other cron jobs for failures.
// Called every hour via external cron. Sends Telegram + FCM alerts if jobs are failing.
// Auth: Service-role key ONLY.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TG_TOKEN = Deno.env.get("TG_TOKEN");
const TG_CHAT_ID = Deno.env.get("TG_CHAT_ID");

// Admin users who receive FCM push alerts (by email)
const ADMIN_EMAILS = ["macstudiotester@gmail.com"];

// Alert if a function has this many consecutive failures
const FAILURE_THRESHOLD = 3;

// Don't re-alert more often than this
const ALERT_COOLDOWN_HOURS = 4;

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

    // --- 1. Check for unhealthy cron jobs ---
    const { data: unhealthy, error: rpcError } = await supabase.rpc(
      "get_unhealthy_cron_jobs",
      { lookback_hours: 2 }
    );

    if (rpcError) {
      console.error("Failed to check health:", rpcError);
      return new Response(
        JSON.stringify({ error: "Health check query failed", details: rpcError }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const failingJobs = (unhealthy ?? []).filter(
      (j: { consecutive_failures: number }) => j.consecutive_failures >= FAILURE_THRESHOLD
    );

    if (failingJobs.length === 0) {
      console.log("All cron jobs healthy");
      return new Response(
        JSON.stringify({ status: "healthy", checked_at: new Date().toISOString() }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // --- 2. Check if we already alerted recently (avoid spam) ---
    const { data: recentAlerts } = await supabase
      .from("cron_job_log")
      .select("created_at")
      .eq("function_name", "health-check-alert")
      .gte("created_at", new Date(Date.now() - ALERT_COOLDOWN_HOURS * 60 * 60 * 1000).toISOString())
      .limit(1);

    if (recentAlerts && recentAlerts.length > 0) {
      console.log("Alert already sent recently, skipping");
      return new Response(
        JSON.stringify({
          status: "unhealthy",
          alert_suppressed: true,
          failing_jobs: failingJobs.map((j: { function_name: string }) => j.function_name),
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // --- 3. Build alert message ---
    const jobLines = failingJobs.map(
      (j: { function_name: string; consecutive_failures: number; last_error: string | null }) =>
        `• <b>${j.function_name}</b>: ${j.consecutive_failures} failures\n  ${j.last_error ? j.last_error.slice(0, 100) : "no error message"}`
    );

    const tgMessage =
      `🚨 <b>Persona AI — Cron Alert</b>\n\n` +
      `Failing cron jobs:\n${jobLines.join("\n\n")}\n\n` +
      `Check: <code>SELECT * FROM cron_job_log WHERE status = 'error' ORDER BY created_at DESC LIMIT 10;</code>`;

    const shortBody = failingJobs
      .map((j: { function_name: string; consecutive_failures: number }) => `${j.function_name}: ${j.consecutive_failures}x`)
      .join(", ");

    // --- 4. Send alerts ---
    let tgSent = false;
    let pushesSent = 0;

    // Telegram (primary)
    tgSent = await sendTelegram(tgMessage);

    // FCM push to admin users (backup)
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
        if (sent) pushesSent++;
      }
    }

    console.log(`Alert sent: telegram=${tgSent}, fcm_pushes=${pushesSent}`);

    // --- 5. Log alert to prevent spam ---
    await supabase.from("cron_job_log").insert({
      function_name: "health-check-alert",
      status: "success",
      status_code: 200,
      result: {
        failing_jobs: failingJobs.map((j: { function_name: string; consecutive_failures: number }) => ({
          name: j.function_name,
          failures: j.consecutive_failures,
        })),
        telegram_sent: tgSent,
        pushes_sent: pushesSent,
      },
    });

    return new Response(
      JSON.stringify({
        status: "unhealthy",
        alert_sent: true,
        telegram_sent: tgSent,
        pushes_sent: pushesSent,
        failing_jobs: failingJobs,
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
