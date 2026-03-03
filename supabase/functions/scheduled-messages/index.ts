// supabase/functions/scheduled-messages/index.ts
// Cron-triggered Edge Function that sends proactive spontaneous messages
// to eligible user+character pairs. Called every 15 minutes via external cron.
// Auth: Service-role key ONLY (same pattern as extract-memories).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "../_shared/ambient_context.ts";
import { buildUserContext } from "../_shared/user_context.ts";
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

/** Determine time_of_day bucket from a timezone string */
function getTimeOfDay(timezone: string | null): "morning" | "afternoon" | "evening" {
  try {
    const tz = timezone || "UTC";
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
    });
    const hour = parseInt(formatter.format(now), 10);

    if (hour >= 6 && hour < 12) return "morning";
    if (hour >= 12 && hour < 18) return "afternoon";
    return "evening";
  } catch {
    // Fallback: treat as afternoon (safest default)
    return "afternoon";
  }
}

interface EligiblePair {
  user_id: string;
  character_id: string;
  level: number;
  mode: string;
  subscription_tier: string;
  fcm_token: string | null;
  notification_preferences: Record<string, unknown> | null;
  timezone: string | null;
  display_name: string | null;
  conversation_id: string;
  last_message_at: string | null;
  last_spontaneous_at: string | null;
  message_count: number;
}

interface TemplateRow {
  id: string;
  content: string;
  photo_tag: string | null;
}

interface MemoryRow {
  memory_type: string;
  content: string;
  importance: number;
}

interface ReminderRow {
  id: string;
  content: string;
  character_id: string;
  user_id: string;
  conversation_id: string;
}

/**
 * Check if the request is authenticated with a service-role key.
 * Supports two methods:
 * 1. Direct key comparison (Edge Function → Edge Function calls)
 * 2. JWT role claim check (pg_net/cron via Supabase gateway, which may
 *    rewrite the Authorization header)
 */
function isServiceRole(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  // Method 1: exact match (direct calls bypass gateway)
  if (authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) return true;

  // Method 2: decode JWT and check role claim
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

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // --- 0. Verify caller is internal (service-role only) ---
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

    // --- 1. Query eligible user+character pairs ---
    let eligiblePairs: EligiblePair[] | null = null;
    let queryError: { message: string } | null = null;
    try {
      const rpcResult = await supabase.rpc("get_eligible_scheduled_pairs");
      eligiblePairs = rpcResult.data;
      queryError = rpcResult.error;
    } catch (_e) {
      queryError = { message: "RPC call failed" };
    }

    // Fallback: raw query if RPC doesn't exist or fails
    let pairs: EligiblePair[] = [];

    if (queryError || !eligiblePairs) {
      // Direct query fallback
      const { data: rawPairs, error: rawError } = await supabase
        .from("relationship_levels")
        .select(`
          user_id, character_id, level, mode,
          profiles!inner(subscription_tier, fcm_token, notification_preferences, timezone, display_name),
          conversations!inner(id, last_message_at, last_spontaneous_at, message_count)
        `)
        .gte("level", 1);

      if (rawError || !rawPairs) {
        console.error("Failed to query eligible pairs:", rawError);
        return new Response(
          JSON.stringify({ error: "Failed to query eligible pairs", details: rawError }),
          {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }

      // Filter in code since complex date comparisons are harder via the API
      const now = Date.now();
      const TWO_HOURS = 2 * 60 * 60 * 1000;
      const SIX_HOURS = 6 * 60 * 60 * 1000;

      for (const row of rawPairs) {
        const profile = row.profiles as Record<string, unknown>;
        const conv = row.conversations as Record<string, unknown>;

        // Must have at least 2 messages (one exchange)
        if ((conv.message_count as number) < 2) continue;

        // last_spontaneous_at must be >6h ago or null
        if (conv.last_spontaneous_at) {
          const spontaneousAge = now - new Date(conv.last_spontaneous_at as string).getTime();
          if (spontaneousAge < SIX_HOURS) continue;
        }

        // last_message_at must be >2h ago or null (avoid interrupting active chats)
        if (conv.last_message_at) {
          const lastMsgAge = now - new Date(conv.last_message_at as string).getTime();
          if (lastMsgAge < TWO_HOURS) continue;
        }

        // last_interaction_at on relationship must be >6h ago
        if (row.last_interaction_at) {
          const interactionAge = now - new Date(row.last_interaction_at as string).getTime();
          if (interactionAge < SIX_HOURS) continue;
        }

        pairs.push({
          user_id: row.user_id,
          character_id: row.character_id,
          level: row.level,
          mode: (row.mode as string) ?? "friend",
          subscription_tier: (profile.subscription_tier as string) ?? "free",
          fcm_token: (profile.fcm_token as string) ?? null,
          notification_preferences: (profile.notification_preferences as Record<string, unknown>) ?? null,
          timezone: (profile.timezone as string) ?? null,
          display_name: (profile.display_name as string) ?? null,
          conversation_id: conv.id as string,
          last_message_at: (conv.last_message_at as string) ?? null,
          last_spontaneous_at: (conv.last_spontaneous_at as string) ?? null,
          message_count: (conv.message_count as number) ?? 0,
        });
      }
    } else {
      pairs = eligiblePairs as EligiblePair[];
    }

    console.log(`Found ${pairs.length} eligible pairs to process`);

    let processed = 0;
    let sent = 0;
    let errors = 0;
    let remindersSent = 0;

    // --- 2. Process each eligible pair ---
    for (const pair of pairs) {
      try {
        processed++;

        // Skip if deliver-photos already sent (or is about to send) a photo
        // to this user+character recently — avoids photo + text in same window.
        const { count: recentPhotoCount } = await supabase
          .from("pending_photo_deliveries")
          .select("id", { count: "exact", head: true })
          .eq("user_id", pair.user_id)
          .eq("character_id", pair.character_id)
          .or(`delivered_at.gte.${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()},delivered.eq.false`);

        if ((recentPhotoCount ?? 0) > 0) {
          console.log(`Skipping ${pair.character_id} for ${pair.user_id}: recent/pending photo delivery`);
          continue;
        }

        const timeOfDay = getTimeOfDay(pair.timezone);

        // Load recent memories for this user+character
        const { data: memories } = await supabase
          .from("character_memories")
          .select("memory_type, content, importance")
          .eq("user_id", pair.user_id)
          .eq("character_id", pair.character_id)
          .order("importance", { ascending: false })
          .limit(5);

        const recentMemories = (memories ?? []) as MemoryRow[];

        let messageContent: string;
        let messageType: "template" | "haiku";
        let templateId: string | null = null;

        // --- 3. Hybrid decision: Haiku vs Template ---
        const useHaiku = recentMemories.length > 0 && pair.message_count > 10;

        if (useHaiku) {
          // --- Haiku branch: AI-generated personalized message ---
          const { data: character } = await supabase
            .from("characters")
            .select("name, system_prompt, canon")
            .eq("id", pair.character_id)
            .single();

          if (!character) {
            console.error(`Character not found: ${pair.character_id}`);
            errors++;
            continue;
          }

          const charContext = (character.system_prompt ?? "").slice(0, 500);
          const memorySummary = recentMemories
            .map((m) => `- ${m.content}`)
            .join("\n");

          // Use ambient context for richer, location-aware messages
          // Pass canon from character data if available for DB-driven locations
          const canon = (character as any).canon as { current_city: string; timezone: string; lat: number; lon: number } | null;
          const ambientCtx = await buildAmbientContext(pair.character_id, canon ?? undefined);

          // User world context (music, etc.)
          const userCtx = await buildUserContext(supabase, pair.user_id);

          const timeContext =
            timeOfDay === "morning"
              ? "It's morning for the user."
              : timeOfDay === "afternoon"
                ? "It's afternoon for the user."
                : "It's evening for the user.";

          const userName = pair.display_name ?? "the user";

          const prompt = `You are ${character.name}. Here is your personality context:
${charContext}

${timeContext}
${ambientCtx ? `\n${ambientCtx}\n` : ""}${userCtx ? `\n${userCtx}\n` : ""}
Things you know about ${userName}:
${memorySummary}

Write a short (1-2 sentence) spontaneous message from ${character.name} to ${userName}. As if you were thinking of them and decided to text them. Reference a memory naturally. You may also reference your current surroundings (weather, time of day in your city) or what they're listening to if it fits. Keep it casual, warm, like texting a close friend. Max 1 emoji. Do NOT use quotation marks around your message. Just write the message directly.`;

          const anthropicResponse = await fetch(
            "https://api.anthropic.com/v1/messages",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-api-key": ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
              },
              body: JSON.stringify({
                model: "claude-haiku-4-5-20251001",
                max_tokens: 256,
                messages: [{ role: "user", content: prompt }],
              }),
            }
          );

          if (!anthropicResponse.ok) {
            const errText = await anthropicResponse.text();
            console.error(`Haiku API error for ${pair.user_id}/${pair.character_id}:`, errText);
            errors++;
            continue;
          }

          const result = await anthropicResponse.json();
          messageContent = (result.content?.[0]?.text ?? "").trim();

          if (!messageContent) {
            console.error(`Empty Haiku response for ${pair.user_id}/${pair.character_id}`);
            errors++;
            continue;
          }

          // Strip surrounding quotes if Claude added them
          if (
            (messageContent.startsWith('"') && messageContent.endsWith('"')) ||
            (messageContent.startsWith("'") && messageContent.endsWith("'"))
          ) {
            messageContent = messageContent.slice(1, -1);
          }

          messageType = "haiku";
        } else {
          // --- Template branch: pick a random matching template ---

          // Get recently used template IDs (last 7 days) to avoid repeats
          const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
          const { data: recentLogs } = await supabase
            .from("scheduled_message_log")
            .select("template_id")
            .eq("user_id", pair.user_id)
            .eq("character_id", pair.character_id)
            .gte("sent_at", sevenDaysAgo)
            .not("template_id", "is", null);

          const recentTemplateIds = new Set(
            (recentLogs ?? []).map((l: { template_id: string }) => l.template_id)
          );

          // Query matching templates
          // Map mode to relationship_type for template matching:
          // message_templates.relationship_types still uses 'friend'/'romantic' keys
          const templateRelType = pair.mode === "flirt" ? "romantic" : "friend";
          let query = supabase
            .from("message_templates")
            .select("id, content, photo_tag")
            .eq("character_id", pair.character_id)
            .lte("min_level", pair.level)
            .gte("max_level", pair.level)
            .contains("relationship_types", [templateRelType]);

          // Filter by time_of_day: match specific or 'any'
          query = query.or(`time_of_day.eq.${timeOfDay},time_of_day.eq.any`);

          const { data: templates, error: tmplError } = await query;

          if (tmplError || !templates || templates.length === 0) {
            console.log(
              `No templates found for ${pair.character_id} (time=${timeOfDay}, level=${pair.level}, mode=${pair.mode})`
            );
            // Skip this pair -- no template available and not eligible for Haiku
            continue;
          }

          // Filter out recently used
          const available = (templates as TemplateRow[]).filter(
            (t) => !recentTemplateIds.has(t.id)
          );

          if (available.length === 0) {
            // All templates used recently; just pick any to avoid sending nothing
            const fallback = templates[Math.floor(Math.random() * templates.length)] as TemplateRow;
            messageContent = fallback.content;
            templateId = fallback.id;
          } else {
            const chosen = available[Math.floor(Math.random() * available.length)];
            messageContent = chosen.content;
            templateId = chosen.id;
          }

          messageType = "template";
        }

        // --- 4. Insert message into messages table ---
        const { error: msgInsertError } = await supabase.from("messages").insert({
          conversation_id: pair.conversation_id,
          role: "assistant",
          content: messageContent,
          metadata: {
            type: "spontaneous",
            source: messageType,
            template_id: templateId,
          },
        });

        if (msgInsertError) {
          console.error(`Message insert error for ${pair.conversation_id}:`, msgInsertError);
          errors++;
          continue;
        }

        // --- 5. Update conversation metadata ---
        const { error: convUpdateError } = await supabase
          .from("conversations")
          .update({
            last_message_preview: messageContent.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
            message_count: pair.message_count + 1,
          })
          .eq("id", pair.conversation_id);

        if (convUpdateError) {
          console.error(`Conversation update error for ${pair.conversation_id}:`, convUpdateError);
        }

        // --- 6. Log to scheduled_message_log ---
        await supabase.from("scheduled_message_log").insert({
          user_id: pair.user_id,
          character_id: pair.character_id,
          message_type: messageType,
          template_id: templateId,
          content: messageContent,
          photo_id: null,
          push_sent: false,
        });

        // --- 7. Push notification ---
        const notifPrefs = pair.notification_preferences ?? {};
        const scheduledNotifEnabled = notifPrefs.scheduled_messages !== false;

        if (pair.fcm_token && scheduledNotifEnabled) {
          // Load character name for notification title
          let charName = pair.character_id;
          const { data: charInfo } = await supabase
            .from("characters")
            .select("name")
            .eq("id", pair.character_id)
            .single();
          if (charInfo) charName = charInfo.name;

          const pushSent = await sendPush({
            token: pair.fcm_token,
            title: charName,
            body: messageContent.slice(0, 100),
            imageUrl: characterAvatarUrl(pair.character_id),
            data: {
              type: "spontaneous_message",
              character_id: pair.character_id,
              conversation_id: pair.conversation_id,
            },
          });

          // Update log with push status
          if (pushSent) {
            await supabase
              .from("scheduled_message_log")
              .update({ push_sent: true })
              .eq("user_id", pair.user_id)
              .eq("character_id", pair.character_id)
              .order("sent_at", { ascending: false })
              .limit(1);
          }
        }

        sent++;
      } catch (pairError) {
        console.error(
          `Error processing pair ${pair.user_id}/${pair.character_id}:`,
          pairError
        );
        errors++;
      }
    }

    // --- 8. Process due reminders ---
    const { data: dueReminders, error: reminderError } = await supabase
      .from("character_memories")
      .select(`
        id, content, character_id, user_id
      `)
      .lte("reminder_date", new Date().toISOString().split("T")[0])
      .eq("reminder_status", "pending");

    if (reminderError) {
      console.error("Failed to query reminders:", reminderError);
    }

    const reminders = (dueReminders ?? []) as Array<{
      id: string;
      content: string;
      character_id: string;
      user_id: string;
    }>;

    for (const reminder of reminders) {
      try {
        // Verify relationship is active
        const { data: rel } = await supabase
          .from("relationship_levels")
          .select("level, mode")
          .eq("user_id", reminder.user_id)
          .eq("character_id", reminder.character_id)
          .maybeSingle();

        if (!rel) {
          // Mark expired if no active relationship
          await supabase
            .from("character_memories")
            .update({ reminder_status: "expired" })
            .eq("id", reminder.id);
          continue;
        }

        // Find conversation
        const { data: conv } = await supabase
          .from("conversations")
          .select("id")
          .eq("user_id", reminder.user_id)
          .eq("character_id", reminder.character_id)
          .maybeSingle();

        if (!conv) {
          await supabase
            .from("character_memories")
            .update({ reminder_status: "expired" })
            .eq("id", reminder.id);
          continue;
        }

        // Load character info
        const { data: character } = await supabase
          .from("characters")
          .select("name, system_prompt")
          .eq("id", reminder.character_id)
          .single();

        if (!character) {
          await supabase
            .from("character_memories")
            .update({ reminder_status: "expired" })
            .eq("id", reminder.id);
          continue;
        }

        // Load user display name
        const { data: profile } = await supabase
          .from("profiles")
          .select("display_name")
          .eq("id", reminder.user_id)
          .single();

        const userName = profile?.display_name ?? "friend";
        const charContext = (character.system_prompt ?? "").slice(0, 500);

        // Ambient context for location-aware reminder messages
        const reminderAmbientCtx = await buildAmbientContext(reminder.character_id);

        // User world context (music, etc.)
        const reminderUserCtx = await buildUserContext(supabase, reminder.user_id);

        // Generate reminder message via Haiku
        const reminderPrompt = `You are ${character.name}. Here is your personality context:
${charContext}
${reminderAmbientCtx ? `\n${reminderAmbientCtx}\n` : ""}${reminderUserCtx ? `\n${reminderUserCtx}\n` : ""}
You remembered something about ${userName}: "${reminder.content}"

Write a short (1-2 sentences) message to ${userName} naturally referencing this remembered detail. As if you just thought of it and texted them. Keep it casual and warm, like a close friend. Max 1 emoji. Do NOT use quotation marks around your message.`;

        const anthropicResponse = await fetch(
          "https://api.anthropic.com/v1/messages",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": ANTHROPIC_API_KEY,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({
              model: "claude-haiku-4-5-20251001",
              max_tokens: 256,
              messages: [{ role: "user", content: reminderPrompt }],
            }),
          }
        );

        if (!anthropicResponse.ok) {
          console.error(`Haiku API error for reminder ${reminder.id}`);
          continue;
        }

        const result = await anthropicResponse.json();
        let reminderMessage = (result.content?.[0]?.text ?? "").trim();

        if (!reminderMessage) {
          console.error(`Empty Haiku response for reminder ${reminder.id}`);
          continue;
        }

        // Strip surrounding quotes if present
        if (
          (reminderMessage.startsWith('"') && reminderMessage.endsWith('"')) ||
          (reminderMessage.startsWith("'") && reminderMessage.endsWith("'"))
        ) {
          reminderMessage = reminderMessage.slice(1, -1);
        }

        // Insert message
        await supabase.from("messages").insert({
          conversation_id: conv.id,
          role: "assistant",
          content: reminderMessage,
          metadata: {
            type: "spontaneous",
            source: "reminder",
            reminder_id: reminder.id,
          },
        });

        // Update conversation
        const { data: convData } = await supabase
          .from("conversations")
          .select("message_count")
          .eq("id", conv.id)
          .single();

        await supabase
          .from("conversations")
          .update({
            last_message_preview: reminderMessage.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
            message_count: (convData?.message_count ?? 0) + 1,
          })
          .eq("id", conv.id);

        // Log to scheduled_message_log
        await supabase.from("scheduled_message_log").insert({
          user_id: reminder.user_id,
          character_id: reminder.character_id,
          message_type: "reminder",
          template_id: null,
          content: reminderMessage,
          photo_id: null,
          push_sent: false,
        });

        // Mark reminder as sent
        await supabase
          .from("character_memories")
          .update({ reminder_status: "sent" })
          .eq("id", reminder.id);

        remindersSent++;
      } catch (reminderErr) {
        console.error(`Error processing reminder ${reminder.id}:`, reminderErr);
      }
    }

    // --- 9. Return summary & log health ---
    const summary = {
      processed,
      sent,
      errors,
      reminders_sent: remindersSent,
      reminders_due: reminders.length,
    };

    console.log("Scheduled messages summary:", JSON.stringify(summary));

    // Log success to cron_job_log for monitoring
    await supabase.from("cron_job_log").insert({
      function_name: "scheduled-messages",
      status: "success",
      status_code: 200,
      result: summary,
      execution_time_ms: Math.round(performance.now()),
    });

    // Cleanup old logs (keep 7 days)
    try { await supabase.rpc("cleanup_cron_job_log"); } catch { /* ignore */ }

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Unhandled error:", err);
    console.error("Error stack:", err instanceof Error ? err.stack : String(err));

    // Log error to cron_job_log for monitoring
    try {
      const errSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      await errSupabase.from("cron_job_log").insert({
        function_name: "scheduled-messages",
        status: "error",
        status_code: 500,
        error_message: err instanceof Error ? err.message : String(err),
        execution_time_ms: Math.round(performance.now()),
      });
    } catch { /* don't fail on logging failure */ }

    return new Response(
      JSON.stringify({ error: "Internal server error", message: err instanceof Error ? err.message : String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
