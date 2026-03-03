// supabase/functions/deliver-photos/index.ts
// Cron-triggered Edge Function that delivers queued gallery photos to users
// as between-session chat messages. Called every 15 minutes via pg_cron.
// Auth: Service-role key ONLY (same pattern as scheduled-messages).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

/** Public URL for a character's chat avatar in Supabase Storage. */
function characterAvatarUrl(characterId: string): string {
  return `${SUPABASE_URL}/storage/v1/object/public/character-images/${characterId}/chat_avatar.jpg`;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Minimum inactivity before delivering photos (45 minutes). */
const INACTIVITY_THRESHOLD_MS = 45 * 60 * 1000;

/** Minimum delay after level-up before delivering (1 hour). */
const MIN_DELIVERY_DELAY_MS = 60 * 60 * 1000;

/** Minimum spacing between deliveries for same user+character (4 hours). */
const DELIVERY_SPACING_MS = 4 * 60 * 60 * 1000;

/** Quiet hours: don't deliver between 23:00 and 08:00 in user's timezone. */
const QUIET_HOUR_START = 23;
const QUIET_HOUR_END = 8;

/** Max photos to deliver per cron run (safety limit). */
const MAX_DELIVERIES_PER_RUN = 50;

/**
 * Check if the current time is in quiet hours for the user's timezone.
 */
function isQuietHours(timezone: string | null): boolean {
  try {
    const tz = timezone || "UTC";
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
    });
    const hour = parseInt(formatter.format(new Date()), 10);
    return hour >= QUIET_HOUR_START || hour < QUIET_HOUR_END;
  } catch {
    // If timezone is invalid, assume not quiet hours (safer to deliver)
    return false;
  }
}

/**
 * Check if the request is authenticated with a service-role key.
 */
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

interface PendingDelivery {
  id: string;
  user_id: string;
  character_id: string;
  image_id: string;
  unlocked_at: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!isServiceRole(req)) {
      return new Response(
        JSON.stringify({ error: "Forbidden: internal use only" }),
        {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const now = Date.now();

    // --- 1. Query undelivered photos ---
    const { data: pendingRows, error: pendingError } = await supabase
      .from("pending_photo_deliveries")
      .select("id, user_id, character_id, image_id, unlocked_at")
      .eq("delivered", false)
      .order("unlocked_at", { ascending: true })
      .limit(MAX_DELIVERIES_PER_RUN * 3); // fetch extra, will filter below

    if (pendingError || !pendingRows) {
      console.error("Failed to query pending deliveries:", pendingError);
      return new Response(
        JSON.stringify({ error: "Failed to query pending deliveries", details: pendingError }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    if (pendingRows.length === 0) {
      return new Response(
        JSON.stringify({ delivered: 0, message: "No pending deliveries" }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 2. Load profile data for all unique users ---
    const userIds = [...new Set(pendingRows.map((r: PendingDelivery) => r.user_id))];
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, last_active_at, timezone, fcm_token, notification_preferences")
      .in("id", userIds);

    const profileMap = new Map<string, {
      last_active_at: string | null;
      timezone: string | null;
      fcm_token: string | null;
      notification_preferences: Record<string, unknown> | null;
    }>();
    for (const p of profiles ?? []) {
      profileMap.set(p.id, p);
    }

    // --- 3. Track recent deliveries for spacing enforcement ---
    // Key: "userId:characterId" → last delivery timestamp
    const recentDeliveries = new Map<string, number>();

    // Load recent deliveries from DB (last 4 hours) — both photos and secrets share spacing
    const recentCutoff = new Date(now - DELIVERY_SPACING_MS).toISOString();

    const { data: recentPhotoRows } = await supabase
      .from("pending_photo_deliveries")
      .select("user_id, character_id, delivered_at")
      .eq("delivered", true)
      .gte("delivered_at", recentCutoff);

    for (const r of recentPhotoRows ?? []) {
      const key = `${r.user_id}:${r.character_id}`;
      const ts = new Date(r.delivered_at).getTime();
      const existing = recentDeliveries.get(key) ?? 0;
      if (ts > existing) recentDeliveries.set(key, ts);
    }

    const { data: recentSecretRows } = await supabase
      .from("secret_unlocks")
      .select("user_id, character_id, delivered_at")
      .eq("delivered", true)
      .gte("delivered_at", recentCutoff);

    for (const r of recentSecretRows ?? []) {
      const key = `${r.user_id}:${r.character_id}`;
      const ts = new Date(r.delivered_at).getTime();
      const existing = recentDeliveries.get(key) ?? 0;
      if (ts > existing) recentDeliveries.set(key, ts);
    }

    // --- 4. Process each pending delivery ---
    let delivered = 0;
    let skipped = 0;
    let errors = 0;

    for (const row of pendingRows as PendingDelivery[]) {
      if (delivered >= MAX_DELIVERIES_PER_RUN) break;

      const profile = profileMap.get(row.user_id);
      if (!profile) {
        skipped++;
        continue;
      }

      // Check: user must be inactive for 45+ minutes
      if (profile.last_active_at) {
        const inactiveMs = now - new Date(profile.last_active_at).getTime();
        if (inactiveMs < INACTIVITY_THRESHOLD_MS) {
          skipped++;
          continue;
        }
      }

      // Check: photo must have been unlocked 1+ hour ago
      const unlockAge = now - new Date(row.unlocked_at).getTime();
      if (unlockAge < MIN_DELIVERY_DELAY_MS) {
        skipped++;
        continue;
      }

      // Check: not in quiet hours
      if (isQuietHours(profile.timezone)) {
        skipped++;
        continue;
      }

      // Check: 4-hour spacing between deliveries for same user+character
      const spacingKey = `${row.user_id}:${row.character_id}`;
      const lastDelivery = recentDeliveries.get(spacingKey) ?? 0;
      if (now - lastDelivery < DELIVERY_SPACING_MS) {
        skipped++;
        continue;
      }

      try {
        // --- 4a. Get or create conversation ---
        let conversationId: string | null = null;
        const { data: existingConv } = await supabase
          .from("conversations")
          .select("id, message_count")
          .eq("user_id", row.user_id)
          .eq("character_id", row.character_id)
          .maybeSingle();

        if (existingConv) {
          conversationId = existingConv.id;
        } else {
          // Create conversation (unlikely — photo delivery implies prior chat)
          const { data: newConv, error: convError } = await supabase
            .from("conversations")
            .insert({
              user_id: row.user_id,
              character_id: row.character_id,
              message_count: 0,
            })
            .select("id")
            .single();

          if (convError || !newConv) {
            console.error(`Failed to create conversation for ${row.user_id}/${row.character_id}:`, convError);
            errors++;
            continue;
          }
          conversationId = newConv.id;
        }

        // --- 4b. Get delivery message from gallery_photo_levels ---
        const { data: photoLevel } = await supabase
          .from("gallery_photo_levels")
          .select("delivery_message")
          .eq("character_id", row.character_id)
          .eq("image_id", row.image_id)
          .single();

        // Load character name + system_prompt for voice
        const { data: charInfo } = await supabase
          .from("characters")
          .select("name, system_prompt")
          .eq("id", row.character_id)
          .single();
        const charName = charInfo?.name ?? row.character_id;

        // LLM-wrap the photo caption using scene description from gallery_photo_levels
        const sceneDesc = photoLevel?.delivery_message || "";
        let caption = "📸";
        try {
          const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "x-api-key": ANTHROPIC_API_KEY,
              "anthropic-version": "2023-06-01",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              model: "claude-haiku-4-5-20251001",
              max_tokens: 150,
              system: `You are ${charName}. Write a short photo caption (1-2 sentences) in first person, in character voice. Include a 📸 emoji. Do not use quotes.`,
              messages: [{
                role: "user",
                content: sceneDesc
                  ? `Write a caption for a photo you're sending to a friend. The photo shows: "${sceneDesc}"`
                  : `Write a short, fun caption for a photo you're sending to a friend.`,
              }],
            }),
          });

          if (anthropicResponse.ok) {
            const aiData = await anthropicResponse.json();
            const aiText = aiData?.content?.[0]?.text;
            if (aiText) caption = aiText;
          } else {
            console.error(`Haiku photo caption failed: ${anthropicResponse.status}`);
            caption = "📸";
          }
        } catch (aiErr) {
          console.error("Haiku photo caption error:", aiErr);
          caption = "📸";
        }

        // --- 4c. Insert message ---
        const { data: insertedMsg, error: msgError } = await supabase
          .from("messages")
          .insert({
            conversation_id: conversationId,
            role: "assistant",
            content: caption,
            metadata: {
              type: "photo",
              image_id: row.image_id,
            },
          })
          .select("id")
          .single();

        if (msgError || !insertedMsg) {
          console.error(`Message insert failed for ${row.id}:`, msgError);
          errors++;
          continue;
        }

        // --- 4d. Update conversation metadata ---
        const messageCount = existingConv?.message_count ?? 0;
        await supabase
          .from("conversations")
          .update({
            last_message_preview: `📸 ${caption}`,
            last_message_at: new Date().toISOString(),
            message_count: messageCount + 1,
          })
          .eq("id", conversationId);

        // --- 4e. Mark delivery as complete ---
        await supabase
          .from("pending_photo_deliveries")
          .update({
            delivered: true,
            delivered_at: new Date().toISOString(),
            delivery_message_id: insertedMsg.id,
          })
          .eq("id", row.id);

        // Update spacing tracker
        recentDeliveries.set(spacingKey, now);

        // --- 4f. Send push notification ---
        const notifPrefs = profile.notification_preferences ?? {};
        const photoNotifEnabled = notifPrefs.gallery_photos !== false;

        if (profile.fcm_token && photoNotifEnabled) {
          await sendPush({
            token: profile.fcm_token,
            title: charName,
            body: `📸 ${charName} sent you a photo`,
            imageUrl: characterAvatarUrl(row.character_id),
            data: {
              type: "gallery_photo",
              character_id: row.character_id,
              conversation_id: conversationId!,
              image_id: row.image_id,
            },
          });
        }

        delivered++;
        console.log(`Delivered photo ${row.image_id} to ${row.user_id} (${charName})`);
      } catch (pairError) {
        console.error(`Error delivering ${row.id}:`, pairError);
        errors++;
      }
    }

    console.log(`deliver-photos: ${delivered} photos delivered, ${skipped} skipped, ${errors} errors`);

    // =================================================================
    // SECRET DELIVERY — same timing checks, shared 4hr spacing with photos
    // =================================================================
    let secretsDelivered = 0;
    let secretsSkipped = 0;
    let secretsErrors = 0;

    const { data: pendingSecrets, error: secretsError } = await supabase
      .from("secret_unlocks")
      .select("id, user_id, character_id, secret_number, unlocked_at")
      .eq("delivered", false)
      .order("unlocked_at", { ascending: true })
      .limit(MAX_DELIVERIES_PER_RUN * 3);

    if (secretsError) {
      console.error("Failed to query pending secrets:", secretsError);
    }

    for (const row of (pendingSecrets ?? []) as Array<{
      id: string;
      user_id: string;
      character_id: string;
      secret_number: number;
      unlocked_at: string;
    }>) {
      if (secretsDelivered >= MAX_DELIVERIES_PER_RUN) break;

      const profile = profileMap.get(row.user_id);
      if (!profile) {
        // Profile not loaded yet (user wasn't in the photo batch)
        const { data: freshProfile } = await supabase
          .from("profiles")
          .select("id, last_active_at, timezone, fcm_token, notification_preferences")
          .eq("id", row.user_id)
          .single();
        if (freshProfile) {
          profileMap.set(row.user_id, freshProfile);
        } else {
          secretsSkipped++;
          continue;
        }
      }

      const secretProfile = profileMap.get(row.user_id)!;

      // Check: user must be inactive for 45+ minutes
      if (secretProfile.last_active_at) {
        const inactiveMs = now - new Date(secretProfile.last_active_at).getTime();
        if (inactiveMs < INACTIVITY_THRESHOLD_MS) {
          secretsSkipped++;
          continue;
        }
      }

      // Check: secret must have been unlocked 1+ hour ago
      const unlockAge = now - new Date(row.unlocked_at).getTime();
      if (unlockAge < MIN_DELIVERY_DELAY_MS) {
        secretsSkipped++;
        continue;
      }

      // Check: not in quiet hours
      if (isQuietHours(secretProfile.timezone)) {
        secretsSkipped++;
        continue;
      }

      // Check: 4-hour spacing (shared key with photo deliveries)
      const spacingKey = `${row.user_id}:${row.character_id}`;
      const lastDelivery = recentDeliveries.get(spacingKey) ?? 0;
      if (now - lastDelivery < DELIVERY_SPACING_MS) {
        secretsSkipped++;
        continue;
      }

      try {
        // --- Get or create conversation ---
        let conversationId: string | null = null;
        const { data: existingConv } = await supabase
          .from("conversations")
          .select("id, message_count")
          .eq("user_id", row.user_id)
          .eq("character_id", row.character_id)
          .maybeSingle();

        if (existingConv) {
          conversationId = existingConv.id;
        } else {
          const { data: newConv, error: convError } = await supabase
            .from("conversations")
            .insert({
              user_id: row.user_id,
              character_id: row.character_id,
              message_count: 0,
            })
            .select("id")
            .single();

          if (convError || !newConv) {
            console.error(`Failed to create conversation for secret ${row.id}:`, convError);
            secretsErrors++;
            continue;
          }
          conversationId = newConv.id;
        }

        // --- Load secret content ---
        const { data: secretData } = await supabase
          .from("character_secrets")
          .select("content, depth_label")
          .eq("character_id", row.character_id)
          .eq("secret_number", row.secret_number)
          .single();

        if (!secretData) {
          console.error(`Secret data not found: ${row.character_id} #${row.secret_number}`);
          secretsErrors++;
          continue;
        }

        // --- Load character profile for voice ---
        const { data: charProfile } = await supabase
          .from("characters")
          .select("name, system_prompt")
          .eq("id", row.character_id)
          .single();

        const charName = charProfile?.name ?? row.character_id;

        // --- LLM wrap with Claude Haiku ---
        let wrappedContent = secretData.content; // fallback: raw content
        try {
          const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "x-api-key": ANTHROPIC_API_KEY,
              "anthropic-version": "2023-06-01",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              model: "claude-haiku-4-5-20251001",
              max_tokens: 300,
              system: `You are ${charName}. Write in first person, in character voice. 2-4 sentences.`,
              messages: [{
                role: "user",
                content: `Wrap this secret confession in your natural voice, as if sharing it spontaneously in a message:\n\n"${secretData.content}"`,
              }],
            }),
          });

          if (anthropicResponse.ok) {
            const aiData = await anthropicResponse.json();
            const aiText = aiData?.content?.[0]?.text;
            if (aiText) wrappedContent = aiText;
          } else {
            console.error(`Haiku wrap failed for secret ${row.id}: ${anthropicResponse.status}`);
          }
        } catch (aiErr) {
          console.error(`Haiku wrap error for secret ${row.id}:`, aiErr);
        }

        // --- Insert message ---
        const { data: insertedMsg, error: msgError } = await supabase
          .from("messages")
          .insert({
            conversation_id: conversationId,
            role: "assistant",
            content: wrappedContent,
            metadata: {
              type: "secret",
              secret_number: row.secret_number,
              depth_label: secretData.depth_label,
            },
          })
          .select("id")
          .single();

        if (msgError || !insertedMsg) {
          console.error(`Secret message insert failed for ${row.id}:`, msgError);
          secretsErrors++;
          continue;
        }

        // --- Update conversation metadata ---
        const messageCount = existingConv?.message_count ?? 0;
        await supabase
          .from("conversations")
          .update({
            last_message_preview: wrappedContent.slice(0, 100),
            last_message_at: new Date().toISOString(),
            message_count: messageCount + 1,
          })
          .eq("id", conversationId);

        // --- Mark delivered ---
        await supabase.from("secret_unlocks").update({
          delivered: true,
          delivered_at: new Date().toISOString(),
          delivery_message_id: insertedMsg.id,
        }).eq("id", row.id);

        // Update spacing tracker (shared with photos)
        recentDeliveries.set(spacingKey, now);

        // --- FCM push ---
        const notifPrefs = secretProfile.notification_preferences ?? {};
        const secretNotifEnabled = (notifPrefs as Record<string, unknown>).secrets !== false;

        if (secretProfile.fcm_token && secretNotifEnabled) {
          await sendPush({
            token: secretProfile.fcm_token,
            title: charName,
            body: `${charName} shared something personal with you`,
            imageUrl: characterAvatarUrl(row.character_id),
            data: {
              type: "secret",
              character_id: row.character_id,
              conversation_id: conversationId!,
            },
          });
        }

        secretsDelivered++;
        console.log(`Delivered secret #${row.secret_number} to ${row.user_id} (${charName})`);
      } catch (secretErr) {
        console.error(`Error delivering secret ${row.id}:`, secretErr);
        secretsErrors++;
      }
    }

    console.log(`deliver-photos complete: ${delivered} photos, ${secretsDelivered} secrets delivered`);

    const summary = {
      delivered,
      skipped,
      errors,
      secrets_delivered: secretsDelivered,
      secrets_skipped: secretsSkipped,
      secrets_errors: secretsErrors,
    };

    // Log success to cron_job_log for monitoring
    await supabase.from("cron_job_log").insert({
      function_name: "deliver-photos",
      status: "success",
      status_code: 200,
      result: summary,
      execution_time_ms: Math.round(performance.now()),
    });

    return new Response(
      JSON.stringify(summary),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("deliver-photos fatal error:", err);

    // Log error to cron_job_log for monitoring
    try {
      const errSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      await errSupabase.from("cron_job_log").insert({
        function_name: "deliver-photos",
        status: "error",
        status_code: 500,
        error_message: err instanceof Error ? err.message : String(err),
        execution_time_ms: Math.round(performance.now()),
      });
    } catch { /* don't fail on logging failure */ }

    return new Response(
      JSON.stringify({ error: "Internal error", details: String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
