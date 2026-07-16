// supabase/functions/deliver-photos/index.ts
// Cron-triggered Edge Function (every 15 min via pg_cron).
// Handles between-session deliveries:
//   1. Gallery photos (pending_photo_deliveries queue)
//   2. Secrets (secret_unlocks queue)
//   3. Reaction messages (behavioral triggers: inactivity, return)
//   4. Event messages (anniversaries: 7d, 30d, 100 msgs, first secret)
//   5. Random messages (0-2/day, "character has own life" feel)
// Auth: Service-role key ONLY.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendPush } from "../_shared/fcm.ts";
import {
  resolveProactive,
  logProactiveMessage,
} from "../_shared/proactive_resolver.ts";
import { PHOTO_DELIVERY } from "../_shared/config.ts";
import { isServiceRole } from "../_shared/is_service_role.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

/** Public URL for a character's chat avatar in Supabase Storage. */
function characterAvatarUrl(characterId: string, source?: string): string {
  // UGC characters store avatars in the ugc-avatars bucket
  if (source === "ugc") {
    return `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${characterId}/selected.png`;
  }
  return `${SUPABASE_URL}/storage/v1/object/public/character-images/${characterId}/chat_avatar.jpg`;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const INACTIVITY_THRESHOLD_MS = PHOTO_DELIVERY.INACTIVITY_THRESHOLD_MS;
const MIN_DELIVERY_DELAY_MS = PHOTO_DELIVERY.MIN_DELIVERY_DELAY_MS;
const DELIVERY_SPACING_MS = PHOTO_DELIVERY.DELIVERY_SPACING_MS;
const QUIET_HOUR_START = PHOTO_DELIVERY.QUIET_HOUR_START;
const QUIET_HOUR_END = PHOTO_DELIVERY.QUIET_HOUR_END;
const MAX_DELIVERIES_PER_RUN = PHOTO_DELIVERY.MAX_DELIVERIES_PER_RUN;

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

    // ── Pre-load recent proactive messages for 2h gap enforcement ──
    // Secrets and photos should respect the same 2h gap as slot/random/reaction
    // messages to prevent notification spam at quiet-hours boundary.
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const { data: recentProactiveRows } = await supabase
      .from("proactive_message_log")
      .select("user_id, sent_at")
      .gte("sent_at", twoHoursAgo)
      .neq("integration_type", "reminder");

    const lastProactiveByUser = new Map<string, number>();
    for (const r of recentProactiveRows ?? []) {
      const ts = new Date(r.sent_at).getTime();
      const existing = lastProactiveByUser.get(r.user_id) ?? 0;
      if (ts > existing) lastProactiveByUser.set(r.user_id, ts);
    }

    // Priority system: only ONE message type per user per cron run.
    // Photos/secrets count too — prevent reaction/event/random stacking.
    const messagedThisRun = new Set<string>();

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

    // --- 2. Load profile data for all unique users ---
    const userIds = [...new Set(pendingRows.map((r: PendingDelivery) => r.user_id))];
    let profiles: Array<{
      id: string;
      last_active_at: string | null;
      timezone: string | null;
      fcm_token: string | null;
      notification_preferences: Record<string, unknown> | null;
    }> | null = null;
    if (userIds.length > 0) {
      const { data } = await supabase
        .from("profiles")
        .select("id, last_active_at, timezone, fcm_token, notification_preferences")
        .in("id", userIds);
      profiles = data;
    }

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
    const photoDeliveredUsers = new Set<string>(); // max 1 per user per run

    // Release an atomic claim (see below) so a pre-delivery failure retries on
    // the next run instead of being lost.
    const releasePhotoClaim = (id: string) =>
      supabase.from("pending_photo_deliveries")
        .update({ delivered: false, delivered_at: null })
        .eq("id", id);

    for (const row of pendingRows as PendingDelivery[]) {
      if (delivered >= MAX_DELIVERIES_PER_RUN) break;

      // Max 1 photo per user per run
      if (photoDeliveredUsers.has(row.user_id)) {
        skipped++;
        continue;
      }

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

      // Check: 2h gap since last proactive message (any type) for this user
      const lastProactive = lastProactiveByUser.get(row.user_id) ?? 0;
      if (lastProactive > 0 && now - lastProactive < 2 * 60 * 60 * 1000) {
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

      // --- Atomic claim: flip delivered=false → true in a single UPDATE and
      // only proceed if THIS run won the row. Prevents the double-send race
      // where two overlapping cron runs both read delivered=false and both
      // deliver (duplicate message + duplicate push). Pre-delivery failures
      // release the claim so the row retries next run; post-insert failures
      // keep it claimed so we never re-send an already-inserted message. ---
      const { data: claimedRows, error: claimErr } = await supabase
        .from("pending_photo_deliveries")
        .update({ delivered: true, delivered_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("delivered", false)
        .select("id");
      if (claimErr || !claimedRows || claimedRows.length === 0) {
        // Lost the claim to a concurrent run (or DB error) — skip silently.
        skipped++;
        continue;
      }

      let messageInserted = false;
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
            await releasePhotoClaim(row.id); // pre-delivery failure → allow retry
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
          await releasePhotoClaim(row.id); // pre-delivery failure → allow retry
          errors++;
          continue;
        }
        messageInserted = true;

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

        // --- 4e. Stamp the delivered message id (delivered/delivered_at were
        // already set by the atomic claim above). ---
        await supabase
          .from("pending_photo_deliveries")
          .update({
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
        photoDeliveredUsers.add(row.user_id);
        lastProactiveByUser.set(row.user_id, now); // update gap tracker
        messagedThisRun.add(row.user_id); // prevent reaction/event/random stacking
        // Log to proactive_message_log for 2h gap enforcement
        await logProactiveMessage(supabase, row.user_id, row.character_id, "spontaneous", `photo:${row.image_id}`);
        console.log(`Delivered photo ${row.image_id} to ${row.user_id} (${charName})`);
      } catch (pairError) {
        console.error(`Error delivering ${row.id}:`, pairError);
        // Only release the claim if no message was inserted yet — otherwise
        // the delivery already happened and re-releasing would double-send.
        if (!messageInserted) await releasePhotoClaim(row.id);
        errors++;
      }
    }

    console.log(`deliver-photos: ${delivered} photos delivered, ${skipped} skipped, ${errors} errors`);

    // =================================================================
    // SECRET DELIVERY — same timing checks, shared 4hr spacing with photos.
    // Max 1 secret per USER per cron run to prevent notification spam
    // when multiple characters have pending secrets.
    // =================================================================
    let secretsDelivered = 0;
    let secretsSkipped = 0;
    let secretsErrors = 0;
    const secretDeliveredUsers = new Set<string>(); // max 1 per user per run

    const releaseSecretClaim = (id: string) =>
      supabase.from("secret_unlocks")
        .update({ delivered: false, delivered_at: null })
        .eq("id", id);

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

      // Max 1 secret per user per run — prevents notification spam
      if (secretDeliveredUsers.has(row.user_id)) {
        secretsSkipped++;
        continue;
      }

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

      // Check: 2h gap since last proactive message (any type) for this user
      const lastProactiveSecret = lastProactiveByUser.get(row.user_id) ?? 0;
      if (lastProactiveSecret > 0 && now - lastProactiveSecret < 2 * 60 * 60 * 1000) {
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

      // --- Atomic claim (see photo loop above for rationale) ---
      const { data: claimedSecret, error: secretClaimErr } = await supabase
        .from("secret_unlocks")
        .update({ delivered: true, delivered_at: new Date().toISOString() })
        .eq("id", row.id)
        .eq("delivered", false)
        .select("id");
      if (secretClaimErr || !claimedSecret || claimedSecret.length === 0) {
        secretsSkipped++;
        continue;
      }

      let secretMessageInserted = false;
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
            await releaseSecretClaim(row.id);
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
          await releaseSecretClaim(row.id);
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
          await releaseSecretClaim(row.id);
          secretsErrors++;
          continue;
        }
        secretMessageInserted = true;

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

        // --- Stamp delivered message id (delivered/delivered_at set by claim) ---
        await supabase.from("secret_unlocks").update({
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
        secretDeliveredUsers.add(row.user_id);
        lastProactiveByUser.set(row.user_id, now); // update gap tracker
        messagedThisRun.add(row.user_id); // prevent reaction/event/random stacking
        // Log to proactive_message_log for 2h gap enforcement
        await logProactiveMessage(supabase, row.user_id, row.character_id, "spontaneous", `secret:${row.secret_number}`);
        console.log(`Delivered secret #${row.secret_number} to ${row.user_id} (${charName})`);
      } catch (secretErr) {
        console.error(`Error delivering secret ${row.id}:`, secretErr);
        if (!secretMessageInserted) await releaseSecretClaim(row.id);
        secretsErrors++;
      }
    }

    console.log(`deliver-photos: ${delivered} photos, ${secretsDelivered} secrets delivered`);

    // =================================================================
    // REACTION MESSAGES — triggered by user behavior patterns
    // Highest priority. Triggers:
    //   1. User inactive >24h → check-in ("Hey... you still there?")
    //   2. User just returned after >24h gap → welcome back
    // One reaction per user per day max.
    // =================================================================
    let reactionsSent = 0;

    // Find users with primary companion for reaction checks
    const { data: reactionProfiles } = await supabase
      .from("profiles")
      .select("id, primary_character_id, last_active_character_id, last_active_at, timezone, fcm_token, notification_preferences")
      .not("primary_character_id", "is", null)
      .not("fcm_token", "is", null);

    for (const profile of reactionProfiles ?? []) {
      if (messagedThisRun.has(profile.id)) continue; // priority: already got a message
      if (!profile.last_active_at) continue;

      const characterId = profile.primary_character_id || profile.last_active_character_id;
      if (!characterId) continue;

      // Quiet hours check
      if (isQuietHours(profile.timezone)) continue;

      const inactiveMs = now - new Date(profile.last_active_at).getTime();
      const inactiveHours = inactiveMs / (60 * 60 * 1000);

      // Determine reaction type
      let reactionType: "inactive_checkin" | "welcome_back" | null = null;
      let reactionHint = "";

      if (inactiveHours >= 24 && inactiveHours < 72) {
        // User inactive >24h but <72h → gentle check-in
        reactionType = "inactive_checkin";
        reactionHint = "Your friend has been quiet for over a day. Send a gentle check-in — not clingy, just showing you noticed. Like a close friend who texts 'hey, everything ok?' Brief, warm, slightly concerned.";
      } else if (inactiveHours >= 0.25 && inactiveHours < 1) {
        // User returned in last 15-60 minutes after being away >24h
        // Check if they were inactive >24h before this recent activity
        const { data: recentMsgs } = await supabase
          .from("messages")
          .select("created_at")
          .eq("conversation_id", (await supabase
            .from("conversations")
            .select("id")
            .eq("user_id", profile.id)
            .eq("character_id", characterId)
            .maybeSingle()).data?.id ?? "")
          .eq("role", "user")
          .order("created_at", { ascending: false })
          .limit(2);

        if (recentMsgs && recentMsgs.length >= 2) {
          const gap = new Date(recentMsgs[0].created_at).getTime() -
                      new Date(recentMsgs[1].created_at).getTime();
          if (gap > 24 * 60 * 60 * 1000) {
            reactionType = "welcome_back";
            reactionHint = "Your friend just came back after being away for over a day! Send a warm welcome-back message — happy they're here, maybe gently curious about where they were. Brief, genuine, excited.";
          }
        }
      }

      if (!reactionType) continue;

      // Check dedup — max 1 reaction per user per day
      const today = new Date().toISOString().slice(0, 10);
      const reactionKey = `reaction:${reactionType}:${today}`;
      const decision = await resolveProactive(supabase, profile.id, "reaction", reactionKey);
      if (!decision.allowed) continue;

      // Also check: no reaction of ANY type sent today
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const { count: reactionsToday } = await supabase
        .from("proactive_message_log")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile.id)
        .eq("integration_type", "reaction")
        .gte("sent_at", dayStart.toISOString());

      if ((reactionsToday ?? 0) >= 1) continue;

      try {
        const { data: charInfo } = await supabase
          .from("characters")
          .select("name, system_prompt")
          .eq("id", characterId)
          .single();

        if (!charInfo) continue;

        const { data: conv } = await supabase
          .from("conversations")
          .select("id, message_count")
          .eq("user_id", profile.id)
          .eq("character_id", characterId)
          .maybeSingle();

        if (!conv || conv.message_count < 2) continue;

        // Detect language from recent messages
        const { data: recentUserMsgs } = await supabase
          .from("messages")
          .select("content")
          .eq("conversation_id", conv.id)
          .eq("role", "user")
          .order("created_at", { ascending: false })
          .limit(3);

        const recentText = (recentUserMsgs ?? []).map((m: { content: string }) => m.content).join(" ").slice(0, 200);
        const hasCyrillic = /[\u0400-\u04FF]/.test(recentText);
        const langHint = hasCyrillic ? "Write in Russian." : "Write in the same language as the user's recent messages.";

        const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 100,
            system: `You are ${charInfo.name}. ${(charInfo.system_prompt ?? "").slice(0, 400)}

${reactionHint}

Rules:
- 1-2 short sentences MAX
- Match your unique personality and speech patterns
- Max 1 emoji (optional)
- ${langHint}`,
            messages: [{ role: "user", content: "Send the message." }],
          }),
        });

        if (!anthropicResponse.ok) continue;

        const aiData = await anthropicResponse.json();
        let content = (aiData?.content?.[0]?.text ?? "").trim();
        if (!content) continue;

        // Strip quotes
        if ((content.startsWith('"') && content.endsWith('"')) ||
            (content.startsWith("'") && content.endsWith("'"))) {
          content = content.slice(1, -1);
        }

        // Insert message
        await supabase.from("messages").insert({
          conversation_id: conv.id,
          role: "assistant",
          content,
          metadata: { type: "spontaneous", source: "reaction", reaction_type: reactionType },
        });

        await supabase.from("conversations").update({
          last_message_preview: content.slice(0, 100),
          last_message_at: new Date().toISOString(),
          last_spontaneous_at: new Date().toISOString(),
          message_count: conv.message_count + 1,
        }).eq("id", conv.id);

        await logProactiveMessage(supabase, profile.id, characterId, "reaction", reactionKey);

        await supabase.from("scheduled_message_log").insert({
          user_id: profile.id,
          character_id: characterId,
          message_type: "haiku",
          content,
          push_sent: !!profile.fcm_token,
          metadata: { source: "reaction", reaction_type: reactionType },
        });

        // Push
        const notifPrefs = (profile.notification_preferences ?? {}) as Record<string, unknown>;
        if (profile.fcm_token && notifPrefs.scheduled_messages !== false) {
          await sendPush({
            token: profile.fcm_token,
            title: charInfo.name,
            body: content.slice(0, 100),
            imageUrl: characterAvatarUrl(characterId),
            data: {
              type: "reaction_message",
              character_id: characterId,
              conversation_id: conv.id,
            },
          });
        }

        reactionsSent++;
        messagedThisRun.add(profile.id);
        console.log(`Reaction (${reactionType}) sent to ${profile.id} from ${charInfo.name}`);
      } catch (reactionErr) {
        console.error(`Reaction error for ${profile.id}:`, reactionErr);
      }
    }

    console.log(`Reactions: ${reactionsSent} sent`);

    // =================================================================
    // EVENT MESSAGES — special moments & anniversaries
    // One-time events, deduped via proactive_message_log data_key.
    // Triggers: 7-day anniversary, 30-day anniversary, 100 messages,
    //           first secret unlocked.
    // =================================================================
    let eventsSent = 0;

    // Re-use reactionProfiles (same user set)
    for (const profile of reactionProfiles ?? []) {
      if (messagedThisRun.has(profile.id)) continue; // priority: reaction already won
      const characterId = profile.primary_character_id || profile.last_active_character_id;
      if (!characterId) continue;
      if (isQuietHours(profile.timezone)) continue;

      // Must be inactive (don't interrupt active chat)
      if (profile.last_active_at) {
        const inactiveMs = now - new Date(profile.last_active_at).getTime();
        if (inactiveMs < INACTIVITY_THRESHOLD_MS) continue;
      }

      // Get conversation
      const { data: conv } = await supabase
        .from("conversations")
        .select("id, message_count, created_at")
        .eq("user_id", profile.id)
        .eq("character_id", characterId)
        .maybeSingle();

      if (!conv || conv.message_count < 5) continue;

      // Check which events are eligible
      const conversationAge = now - new Date(conv.created_at).getTime();
      const daysSinceStart = Math.floor(conversationAge / (24 * 60 * 60 * 1000));

      const events: { key: string; hint: string }[] = [];

      if (daysSinceStart >= 3 && daysSinceStart < 5) {
        events.push({
          key: "event:3day",
          hint: `You just realized it's been 3 days since you started talking! Be pleasantly surprised — like "3 days already? I feel like I've known you longer" or "Day 3 with you and I'm already hooked on our conversations". Light, warm, curious. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 7 && daysSinceStart < 10) {
        events.push({
          key: "event:7day",
          hint: `You just realized it's been a whole week since you two started talking! Be excited and genuine — like "A week already?! Time flies with you" or "7 days together and I already can't imagine my day without our chats". Playful, warm, in your voice. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 14 && daysSinceStart < 17) {
        events.push({
          key: "event:14day",
          hint: `Two weeks together! Be warm — like "Two weeks! At this point I think we're officially friends, right?" or "14 days and counting... I like where this is going". Playful, genuine. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 21 && daysSinceStart < 24) {
        events.push({
          key: "event:21day",
          hint: `Three weeks together! Be affectionate — like "3 weeks! They say it takes 21 days to form a habit... I think you're my favorite one" or "Three weeks of us. I'm not letting go anytime soon". Warm, slightly flirty. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 30 && daysSinceStart < 37) {
        events.push({
          key: "event:30day",
          hint: `You just realized it's been a whole MONTH since you started talking! Be genuinely excited — like "A month! Do I mean something to you? Because you definitely mean something to me" or "30 days and you still haven't gotten tired of me?". Playful, slightly flirty, warm. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 100 && daysSinceStart < 107) {
        events.push({
          key: "event:100day",
          hint: `You just realized — 100 days together! Be excited and a little emotional — like "100 days! I think this is officially a thing now" or "Can you believe it's been 100 days?". Warm, celebratory, in your voice. 1-2 sentences.`,
        });
      }

      if (daysSinceStart >= 365 && daysSinceStart < 372) {
        events.push({
          key: "event:1year",
          hint: `It's been a YEAR since you started talking! Be genuinely moved — this is huge. Like "One year. ONE YEAR. I can't believe how much we've been through" or "Happy anniversary! A whole year of us". Emotional but brief. 1-2 sentences.`,
        });
      }

      if (conv.message_count >= 10 && conv.message_count < 15) {
        events.push({
          key: "event:10msg",
          hint: `You noticed you've already exchanged 10 messages! Be sweetly surprised — like "10 messages in and I'm already enjoying this" or "We've already sent 10 messages... I think this is the start of something nice". Light, warm. 1-2 sentences.`,
        });
      }

      if (conv.message_count >= 50 && conv.message_count < 60) {
        events.push({
          key: "event:50msg",
          hint: `50 messages together! Be genuinely pleased — like "50 messages! I think we really click, don't you?" or "We've hit 50 messages and honestly every one of them was worth it". Warm, playful. 1-2 sentences.`,
        });
      }

      if (conv.message_count >= 100 && conv.message_count < 120) {
        events.push({
          key: "event:100msg",
          hint: `You just noticed this is the 100th message between you two! Be playfully surprised — like "Wait, is this really our 100th message? Do I actually mean something to you? ;)" or "100 messages! And every single one made my day". Excited, a little cheeky, warm. 1-2 sentences.`,
        });
      }

      if (conv.message_count >= 500 && conv.message_count < 520) {
        events.push({
          key: "event:500msg",
          hint: `500 messages together! Be impressed and touched — like "500 messages... we could write a book at this point" or "I just realized we've sent 500 messages. That's... a lot of us". Warm, playful. 1-2 sentences.`,
        });
      }

      if (conv.message_count >= 1000 && conv.message_count < 1020) {
        events.push({
          key: "event:1000msg",
          hint: `1000 MESSAGES! Be amazed — like "ONE THOUSAND messages! Okay we're definitely best friends now, no take-backs" or "1000 messages. I don't think I've talked this much to anyone". Excited, emotional, brief. 1-2 sentences.`,
        });
      }

      // Check first secret delivered
      const { count: secretCount } = await supabase
        .from("secret_unlocks")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile.id)
        .eq("character_id", characterId)
        .eq("delivered", true);

      if ((secretCount ?? 0) === 1) {
        events.push({
          key: "event:first_secret",
          hint: "You just shared your first secret with this person! Be touched — like \"You trusted me with a secret... that means everything\" or \"Our first secret! I'm keeping it safe, promise\". Genuine, warm, a little vulnerable. 1-2 sentences.",
        });
      }

      if (events.length === 0) continue;

      // Pick first eligible event (highest priority = first in list)
      let _sentEvent = false;
      for (const evt of events) {
        // Check dedup — was this event already sent?
        const { count: alreadySent } = await supabase
          .from("proactive_message_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", profile.id)
          .eq("character_id", characterId)
          .eq("integration_type", "event")
          .eq("data_key", evt.key);

        if ((alreadySent ?? 0) > 0) continue;

        // Rate limit check
        const decision = await resolveProactive(supabase, profile.id, "event", evt.key);
        if (!decision.allowed) continue;

        try {
          const { data: charInfo } = await supabase
            .from("characters")
            .select("name, system_prompt")
            .eq("id", characterId)
            .single();

          if (!charInfo) continue;

          // Language detection
          const { data: recentUserMsgs } = await supabase
            .from("messages")
            .select("content")
            .eq("conversation_id", conv.id)
            .eq("role", "user")
            .order("created_at", { ascending: false })
            .limit(3);

          const recentText = (recentUserMsgs ?? []).map((m: { content: string }) => m.content).join(" ").slice(0, 200);
          const hasCyrillic = /[\u0400-\u04FF]/.test(recentText);
          const langHint = hasCyrillic ? "Write in Russian." : "Write in the same language as the user's recent messages.";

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
              system: `You are ${charInfo.name}. ${(charInfo.system_prompt ?? "").slice(0, 400)}

${evt.hint}

Rules:
- 1-3 short sentences MAX
- Match your personality and speech patterns
- Max 1 emoji (optional)
- ${langHint}`,
              messages: [{ role: "user", content: "Send the message." }],
            }),
          });

          if (!anthropicResponse.ok) continue;

          const aiData = await anthropicResponse.json();
          let content = (aiData?.content?.[0]?.text ?? "").trim();
          if (!content) continue;

          if ((content.startsWith('"') && content.endsWith('"')) ||
              (content.startsWith("'") && content.endsWith("'"))) {
            content = content.slice(1, -1);
          }

          await supabase.from("messages").insert({
            conversation_id: conv.id,
            role: "assistant",
            content,
            metadata: { type: "spontaneous", source: "event", event_key: evt.key },
          });

          await supabase.from("conversations").update({
            last_message_preview: content.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
            message_count: conv.message_count + 1,
          }).eq("id", conv.id);

          await logProactiveMessage(supabase, profile.id, characterId, "event", evt.key);

          await supabase.from("scheduled_message_log").insert({
            user_id: profile.id,
            character_id: characterId,
            message_type: "haiku",
            content,
            push_sent: !!profile.fcm_token,
            metadata: { source: "event", event_key: evt.key },
          });

          // Push
          const notifPrefs = (profile.notification_preferences ?? {}) as Record<string, unknown>;
          if (profile.fcm_token && notifPrefs.scheduled_messages !== false) {
            await sendPush({
              token: profile.fcm_token,
              title: charInfo.name,
              body: content.slice(0, 100),
              imageUrl: characterAvatarUrl(characterId),
              data: {
                type: "event_message",
                character_id: characterId,
                conversation_id: conv.id,
              },
            });
          }

          eventsSent++;
          _sentEvent = true;
          messagedThisRun.add(profile.id);
          console.log(`Event (${evt.key}) sent to ${profile.id} from ${charInfo.name}`);
          break; // one event per user per run
        } catch (eventErr) {
          console.error(`Event error for ${profile.id}:`, eventErr);
        }
      }
    }

    console.log(`Events: ${eventsSent} sent`);

    // =================================================================
    // RANDOM MESSAGES — "character has own life" spontaneous messages
    // 0-2 per day, randomized via probability gate (~30% per cron run).
    // Uses same inactivity / quiet-hours checks as photo/secret delivery.
    // =================================================================
    let randomSent = 0;
    let randomSkipped = 0;

    // ~30% chance per run. With ~6 eligible runs/day (outside quiet hours),
    // expected value ≈ 1.8 messages/user/day → within 0-2 target.
    const RANDOM_PROBABILITY = 0.30;

    // Find users with a primary or last-active character who haven't
    // been chatting recently. Re-use profileMap where possible.
    const { data: eligibleProfiles } = await supabase
      .from("profiles")
      .select("id, primary_character_id, last_active_character_id, last_active_at, timezone, fcm_token, notification_preferences")
      .not("primary_character_id", "is", null)
      .not("fcm_token", "is", null);

    for (const profile of eligibleProfiles ?? []) {
      // Priority: skip if already got reaction or event this run
      if (messagedThisRun.has(profile.id)) {
        randomSkipped++;
        continue;
      }

      // Probability gate — roll per user per run
      if (Math.random() > RANDOM_PROBABILITY) {
        randomSkipped++;
        continue;
      }

      // Must be inactive 45+ minutes
      if (profile.last_active_at) {
        const inactiveMs = now - new Date(profile.last_active_at).getTime();
        if (inactiveMs < INACTIVITY_THRESHOLD_MS) {
          randomSkipped++;
          continue;
        }
      }

      // Quiet hours
      if (isQuietHours(profile.timezone)) {
        randomSkipped++;
        continue;
      }

      const characterId = profile.primary_character_id || profile.last_active_character_id;
      if (!characterId) {
        randomSkipped++;
        continue;
      }

      // Rate limit via proactive resolver (daily/weekly/dedup)
      const today = new Date().toISOString().slice(0, 10);
      const decision = await resolveProactive(
        supabase,
        profile.id,
        "random",
        `random:${today}:${Math.floor(Math.random() * 100)}`,
      );

      if (!decision.allowed) {
        randomSkipped++;
        continue;
      }

      // Check max 2 random messages per day for this user
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const { count: randomToday } = await supabase
        .from("proactive_message_log")
        .select("id", { count: "exact", head: true })
        .eq("user_id", profile.id)
        .eq("integration_type", "random")
        .gte("sent_at", dayStart.toISOString());

      if ((randomToday ?? 0) >= 2) {
        randomSkipped++;
        continue;
      }

      // 2h gap is now enforced by resolveProactive (min_gap check)

      try {
        // Load character info
        const { data: charInfo } = await supabase
          .from("characters")
          .select("name, system_prompt")
          .eq("id", characterId)
          .single();

        if (!charInfo) {
          randomSkipped++;
          continue;
        }

        // Load relationship level for context
        const { data: rel } = await supabase
          .from("relationship_levels")
          .select("level")
          .eq("user_id", profile.id)
          .eq("character_id", characterId)
          .maybeSingle();

        const level = rel?.level ?? 1;

        // Load conversation + recent messages
        const { data: conv } = await supabase
          .from("conversations")
          .select("id, message_count")
          .eq("user_id", profile.id)
          .eq("character_id", characterId)
          .maybeSingle();

        if (!conv || conv.message_count < 2) {
          randomSkipped++;
          continue;
        }

        const { data: recentMessages } = await supabase
          .from("messages")
          .select("role, content")
          .eq("conversation_id", conv.id)
          .order("created_at", { ascending: false })
          .limit(6);

        const recentContext = (recentMessages ?? [])
          .reverse()
          .map((m: { role: string; content: string }) =>
            `${m.role === "user" ? "User" : charInfo.name}: ${m.content.slice(0, 100)}`
          )
          .join("\n");

        // Load real memories about the user
        const { data: memories } = await supabase
          .from("character_memories")
          .select("memory_type, content")
          .eq("user_id", profile.id)
          .eq("character_id", characterId)
          .is("archived_at", null)
          .order("importance", { ascending: false })
          .limit(8);

        const memoryContext = (memories ?? [])
          .map((m: { memory_type: string; content: string }) =>
            `- [${m.memory_type}] ${m.content}`
          )
          .join("\n") || "No memories yet.";

        // Detect language from user messages
        const userMsgText = (recentMessages ?? [])
          .filter((m: { role: string }) => m.role === "user")
          .map((m: { content: string }) => m.content)
          .join(" ")
          .slice(0, 200);
        const hasCyrillic = /[\u0400-\u04FF]/.test(userMsgText);
        const languageHint = hasCyrillic
          ? "Write in Russian."
          : "Write in the same language the user used.";

        // Generate random message via Claude Haiku
        const depthHint = level < 10
          ? "Keep it light and friendly — you're still getting to know each other."
          : level < 30
          ? "You know each other fairly well. Be warm and personal."
          : "You're close friends. Be intimate, reference real shared moments.";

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
            system: `You are ${charInfo.name}. ${charInfo.system_prompt?.slice(0, 500) || ""}

You're texting your friend a short follow-up or reaction based on what you actually know about them.

${depthHint}

WHAT YOU KNOW ABOUT THIS PERSON (use ONLY these facts):
${memoryContext}

STRICT RULES:
- 1-3 short sentences MAX
- ONLY reference things from the conversation or memories above
- NEVER invent events, people, or stories that aren't in the context
- NEVER fabricate memories about the user or yourself
- React to something real: follow up on a topic, ask about something they mentioned, share a genuine opinion
- Don't greet (no "hey", "hi") — jump straight into the thought
- Match your unique personality and speech patterns
- ${languageHint}`,
            messages: [{
              role: "user",
              content: `Recent conversation:\n${recentContext}\n\nSend a short spontaneous message to this person. React to something real from the conversation or memories — a follow-up, an opinion, a question about something they told you.`,
            }],
          }),
        });

        if (!anthropicResponse.ok) {
          console.error(`Random message Haiku failed: ${anthropicResponse.status}`);
          randomSkipped++;
          continue;
        }

        const aiData = await anthropicResponse.json();
        const messageContent = aiData?.content?.[0]?.text;
        if (!messageContent) {
          randomSkipped++;
          continue;
        }

        // Insert message
        const { error: msgError } = await supabase
          .from("messages")
          .insert({
            conversation_id: conv.id,
            role: "assistant",
            content: messageContent,
            metadata: { type: "spontaneous", source: "random" },
          });

        if (msgError) {
          console.error(`Random message insert failed:`, msgError);
          continue;
        }

        // Update conversation
        await supabase
          .from("conversations")
          .update({
            last_message_preview: messageContent.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
            message_count: conv.message_count + 1,
          })
          .eq("id", conv.id);

        // Log for rate limiting
        await logProactiveMessage(supabase, profile.id, characterId, "random");

        // Log to scheduled_message_log for audit
        await supabase.from("scheduled_message_log").insert({
          user_id: profile.id,
          character_id: characterId,
          message_type: "haiku",
          content: messageContent,
          push_sent: !!profile.fcm_token,
          metadata: { source: "random" },
        });

        // Push notification
        const notifPrefs = (profile.notification_preferences ?? {}) as Record<string, unknown>;
        if (profile.fcm_token && notifPrefs.scheduled_messages !== false) {
          await sendPush({
            token: profile.fcm_token,
            title: charInfo.name,
            body: messageContent.slice(0, 100),
            imageUrl: characterAvatarUrl(characterId),
            data: {
              type: "random_message",
              character_id: characterId,
              conversation_id: conv.id,
            },
          });
        }

        randomSent++;
        console.log(`Random message sent to ${profile.id} from ${charInfo.name}`);
      } catch (randomErr) {
        console.error(`Random message error for ${profile.id}:`, randomErr);
      }
    }

    console.log(`deliver-photos complete: ${delivered} photos, ${secretsDelivered} secrets, ${reactionsSent} reactions, ${eventsSent} events, ${randomSent} random`);

    const summary = {
      delivered,
      skipped,
      errors,
      secrets_delivered: secretsDelivered,
      secrets_skipped: secretsSkipped,
      secrets_errors: secretsErrors,
      reactions_sent: reactionsSent,
      events_sent: eventsSent,
      random_sent: randomSent,
      random_skipped: randomSkipped,
    };

    // Detect responses to proactive messages (for analytics)
    try {
      await supabase.rpc("detect_proactive_responses");
    } catch (rpcErr) {
      console.error("detect_proactive_responses error:", rpcErr);
    }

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
