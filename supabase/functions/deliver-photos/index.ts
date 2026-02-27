// supabase/functions/deliver-photos/index.ts
// Cron-triggered Edge Function that delivers queued gallery photos to users
// as between-session chat messages. Called every 15 minutes via pg_cron.
// Auth: Service-role key ONLY (same pattern as scheduled-messages).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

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
  relationship_type: string;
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
      .select("id, user_id, character_id, image_id, relationship_type, unlocked_at")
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

    // Load recent deliveries from DB (last 4 hours)
    const { data: recentRows } = await supabase
      .from("pending_photo_deliveries")
      .select("user_id, character_id, delivered_at")
      .eq("delivered", true)
      .gte("delivered_at", new Date(now - DELIVERY_SPACING_MS).toISOString());

    for (const r of recentRows ?? []) {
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

        // Load character name for notification
        const { data: charInfo } = await supabase
          .from("characters")
          .select("name")
          .eq("id", row.character_id)
          .single();
        const charName = charInfo?.name ?? row.character_id;

        const deliveryMessage = photoLevel?.delivery_message
          ?? `*sends you a photo* 📸`;

        // --- 4c. Insert message ---
        const { data: insertedMsg, error: msgError } = await supabase
          .from("messages")
          .insert({
            conversation_id: conversationId,
            role: "assistant",
            content: deliveryMessage,
            metadata: {
              type: "gallery_photo",
              image_id: row.image_id,
              relationship_type: row.relationship_type,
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
            last_message_preview: `📸 ${deliveryMessage.slice(0, 80)}`,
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

    console.log(`deliver-photos complete: ${delivered} delivered, ${skipped} skipped, ${errors} errors`);

    return new Response(
      JSON.stringify({ delivered, skipped, errors }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("deliver-photos fatal error:", err);
    return new Response(
      JSON.stringify({ error: "Internal error", details: String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
