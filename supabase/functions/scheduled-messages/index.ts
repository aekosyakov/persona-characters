// supabase/functions/scheduled-messages/index.ts
//
// Cron-triggered (every 15 min). Sends slot-based proactive messages:
//   Morning  (8-10 local)  — Calendar > Music > Conversation
//   Evening  (17-19 local) — Follow up on day / Friday: TV watchlist
//   Night    (21-23 local) — Day reflection + tomorrow's calendar
//
// Weekly specials:
//   Monday morning  → calendar week overview or playlist
//   Friday evening  → TV show roundup
//   Weekend morning → YouTube recommendations
//
// Gate: user must have >= 1 enabled integration, otherwise skip entirely.
// Auth: service-role only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "../_shared/ambient_context.ts";
import { buildUserContext } from "../_shared/user_context.ts";
import { sendPush } from "../_shared/fcm.ts";
import { resolveProactive, logProactiveMessage } from "../_shared/proactive_resolver.ts";
import { getCalendarContext } from "../_shared/google_calendar.ts";
import { getTvContext } from "../_shared/tvmaze_context.ts";
import { getYouTubeContext } from "../_shared/youtube_context.ts";
import {
  getActiveSlot,
  resolveSlotContent,
  slotDataKey,
  type SlotContent,
  type SlotContext,
  type MusicData,
} from "../_shared/message_slots.ts";
import { buildPriorityQueue, type YouTubeDerivedInterest, type TopicIntercept } from "../_shared/integration_triggers.ts";
import { autoTransitionSpoilerStates } from "../_shared/spoiler_state.ts";
import { getUserWeather, buildWeatherModifier } from "../_shared/user_weather.ts";
import { detectMoodPattern, wasP2SentThisWeek } from "../_shared/music_patterns.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

function characterAvatarUrl(characterId: string): string {
  return `${SUPABASE_URL}/storage/v1/object/public/character-images/${characterId}/chat_avatar.jpg`;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Helpers ────────────────────────────────────────────

function getLocalHour(timezone: string | null): number {
  try {
    const tz = timezone || "UTC";
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false });
    return parseInt(fmt.format(new Date()), 10);
  } catch {
    return 12;
  }
}

function getLocalDayOfWeek(timezone: string | null): number {
  try {
    const tz = timezone || "UTC";
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" });
    const day = fmt.format(new Date());
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return map[day] ?? new Date().getDay();
  } catch {
    return new Date().getDay();
  }
}

function getLocalDateStr(timezone: string | null): string {
  try {
    const tz = timezone || "UTC";
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz }); // YYYY-MM-DD
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().split("T")[0];
  }
}

function getTimeOfDay(hour: number): string {
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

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

// ── Main handler ───────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!isServiceRole(req)) {
      return new Response(
        JSON.stringify({ error: "Forbidden: internal use only" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // ── 1. Get all users eligible for proactive messages ──
    // Include ALL users with a primary companion (not just those with integrations).
    // Users without integrations get ritual messages (emotional daily anchors).

    const { data: eligibleProfiles } = await supabase
      .from("profiles")
      .select("id")
      .not("primary_character_id", "is", null)
      .not("fcm_token", "is", null);

    // Also include users with integrations but no primary (exploration phase)
    const { data: integrationUsers } = await supabase
      .from("user_integrations")
      .select("user_id")
      .eq("enabled", true);

    const allUserIds = [
      ...new Set([
        ...(eligibleProfiles ?? []).map((r: { id: string }) => r.id),
        ...(integrationUsers ?? []).map((r: { user_id: string }) => r.user_id),
      ]),
    ];

    if (allUserIds.length === 0) {
      console.log("No eligible users — nothing to do");
      return respond(supabase, { processed: 0, sent: 0, errors: 0, skipped: 0, reminders_sent: 0 });
    }

    // ── 2. For each user: check slot, resolve primary, build content ──

    let processed = 0;
    let sent = 0;
    let errors = 0;
    let skipped = 0;
    let remindersSent = 0;

    for (const userId of allUserIds) {
      try {
        // Get profile for timezone + primary character
        const { data: profile } = await supabase
          .from("profiles")
          .select("primary_character_id, last_active_character_id, timezone, display_name, fcm_token, notification_preferences, subscription_tier")
          .eq("id", userId)
          .single();

        if (!profile) continue;

        const localHour = getLocalHour(profile.timezone);
        const dayOfWeek = getLocalDayOfWeek(profile.timezone);
        const dateStr = getLocalDateStr(profile.timezone);

        // Check if we're in an active slot
        const activeSlot = getActiveSlot(localHour);
        if (!activeSlot) {
          continue; // not in any slot window
        }

        // Resolve primary character through the proactive resolver
        const decision = await resolveProactive(supabase, userId, "spontaneous", null, { skipTypeLimit: true, skipGapCheck: true });
        if (!decision.allowed || !decision.characterId) {
          if (decision.reason !== "quiet_hours") {
            // quiet_hours is expected — don't log it
            console.log(`Proactive blocked for ${userId}: ${decision.reason}`);
          }
          skipped++;
          continue;
        }

        const characterId = decision.characterId;

        // Check slot dedup — was this slot already sent today?
        const baseKey = slotDataKey(activeSlot, dateStr);
        const { count: slotSentCount } = await supabase
          .from("proactive_message_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .like("data_key", `slot:%:${dateStr}`)
          .eq("data_key", baseKey);

        if ((slotSentCount ?? 0) > 0) {
          continue; // already sent this slot today
        }

        // Also check: did we already send ANY slot-based message in last 3 hours?
        // This prevents double-sends when cron overlaps slot boundaries.
        const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
        const { count: recentSlotCount } = await supabase
          .from("proactive_message_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .like("data_key", "slot:%")
          .gte("sent_at", threeHoursAgo);

        if ((recentSlotCount ?? 0) > 0) {
          continue; // too soon after last slot message
        }

        // Get conversation for this character
        const { data: conv } = await supabase
          .from("conversations")
          .select("id, message_count, last_message_at")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .maybeSingle();

        if (!conv || conv.message_count < 2) {
          continue; // need at least one exchange
        }

        // Don't interrupt active chats (< 2h since last message)
        if (conv.last_message_at) {
          const lastMsgAge = Date.now() - new Date(conv.last_message_at).getTime();
          if (lastMsgAge < 2 * 60 * 60 * 1000) continue;
        }

        // Skip if recent photo delivery
        const { count: recentPhotoCount } = await supabase
          .from("pending_photo_deliveries")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .or(`delivered_at.gte.${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()},delivered.eq.false`);

        if ((recentPhotoCount ?? 0) > 0) continue;

        processed++;

        // ── 3. Fetch integration contexts in parallel ──

        const { data: integrations } = await supabase
          .from("user_integrations")
          .select("integration_type, context_data, updated_at")
          .eq("user_id", userId)
          .eq("enabled", true);

        const intTypes = new Set((integrations ?? []).map((r: { integration_type: string }) => r.integration_type));
        const hasCal = intTypes.has("google_calendar");
        const hasTv = intTypes.has("tvmaze");
        const hasYt = intTypes.has("youtube");
        const musicRow = (integrations ?? []).find(
          (r: { integration_type: string }) => r.integration_type === "apple_music" || r.integration_type === "spotify",
        );

        const [calCtx, tvCtx, ytCtx] = await Promise.all([
          hasCal ? getCalendarContext(supabase, userId) : Promise.resolve(null),
          hasTv ? getTvContext(supabase, userId) : Promise.resolve(null),
          hasYt ? getYouTubeContext(supabase, userId) : Promise.resolve(null),
        ]);

        // Auto-transition TV spoiler states (released → likely_watched after 48h)
        if (hasTv) {
          autoTransitionSpoilerStates(supabase, userId).catch(() => {});
        }

        let musicData: MusicData | null = null;
        if (musicRow) {
          const cd = (musicRow as any).context_data as Record<string, unknown>;
          musicData = {
            now_playing: cd?.now_playing as MusicData["now_playing"],
            is_playing: cd?.is_playing as boolean | undefined,
            synced_at: cd?.synced_at as string | undefined,
          };
        }

        // Get recent conversation topics (last 5 messages, both roles, with context)
        const { data: recentMsgs } = await supabase
          .from("messages")
          .select("role, content, created_at")
          .eq("conversation_id", conv.id)
          .in("role", ["user", "assistant"])
          .order("created_at", { ascending: false })
          .limit(5);

        let recentTopics: string | null = null;
        if (recentMsgs?.length) {
          const snippets = recentMsgs
            .reverse()
            .filter((m: { content: string }) => !m.content.startsWith("http") && m.content.length > 5)
            .map((m: { role: string; content: string }) => {
              const who = m.role === "user" ? (profile.display_name ?? "User") : "You";
              return `${who}: ${m.content.slice(0, 80)}`;
            })
            .join(" | ");
          recentTopics = snippets
            ? `Earlier today's conversation (already happened, do NOT repeat or re-schedule these plans): ${snippets}`
            : null;
        }

        // Get today's scheduled messages to avoid repeating topics
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const { data: todayScheduled } = await supabase
          .from("scheduled_message_log")
          .select("content")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .gte("sent_at", todayStart.toISOString())
          .order("sent_at", { ascending: false })
          .limit(5);

        let alreadySentToday: string | null = null;
        if (todayScheduled?.length) {
          alreadySentToday = "Messages you ALREADY sent today (do NOT repeat these topics or phrases — say something COMPLETELY DIFFERENT):\n" +
            todayScheduled.map((m: { content: string }) => `- "${m.content.slice(0, 100)}"`).join("\n");
        }

        const slotCtx: SlotContext = {
          calendar: calCtx,
          tv: tvCtx,
          music: musicData,
          youtube: ytCtx,
          recentTopics,
          userName: profile.display_name ?? "friend",
        };

        // ── 4. Resolve slot content (priority queue → fallback to ritual slot) ──

        // Try priority queue first — integration signals sorted by importance
        const isPrimary = characterId === profile.primary_character_id;

        // Music pattern detection (P2) — 7-day mood trend
        let musicPattern = null;
        let musicPatternSentThisWeek = false;
        if (musicData) {
          try {
            [musicPattern, musicPatternSentThisWeek] = await Promise.all([
              detectMoodPattern(supabase, userId),
              wasP2SentThisWeek(supabase, userId),
            ]);
          } catch { /* non-critical */ }
        }

        // YouTube derived interests (P4)
        let youtubeInterests: YouTubeDerivedInterest[] = [];
        if (hasYt) {
          try {
            const { data: interests } = await supabase
              .from("youtube_derived_interests")
              .select("topic, confidence, cooldown_until, times_used")
              .eq("user_id", userId);
            youtubeInterests = (interests ?? []) as YouTubeDerivedInterest[];
          } catch { /* non-critical */ }
        }

        // Topic intercepts for secondary characters (24h-7d old topics from primary)
        let topicIntercepts: TopicIntercept[] = [];
        if (!isPrimary) {
          try {
            const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
            const { data: topics } = await supabase
              .from("shared_topic_context")
              .select("topic, source_character_id, integration_type")
              .eq("user_id", userId)
              .neq("source_character_id", characterId) // not from this character
              .gte("created_at", weekAgo)
              .lte("created_at", dayAgo)
              .order("created_at", { ascending: false })
              .limit(3);

            topicIntercepts = (topics ?? []).map((t: { topic: string; source_character_id: string; integration_type: string }) => ({
              topic: t.topic,
              sourceCharacterId: t.source_character_id,
              integrationType: t.integration_type,
            }));
          } catch { /* non-critical */ }
        }

        const priorityQueue = buildPriorityQueue({
          calendar: calCtx,
          tv: tvCtx,
          music: musicData,
          localHour,
          isPrimary,
          musicPattern,
          musicPatternSentThisWeek,
          youtubeInterests,
          topicIntercepts,
        });

        let content: SlotContent;
        let signalDataKey: string | null = null; // for dedup — signal-specific key overrides slot key
        if (priorityQueue.length > 0) {
          const topSignal = priorityQueue[0];
          signalDataKey = topSignal.dataKey;

          // Check dedup: was this exact signal already sent (any character, any slot)?
          const { count: alreadySent } = await supabase
            .from("proactive_message_log")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq("data_key", topSignal.dataKey)
            .gte("sent_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

          if ((alreadySent ?? 0) > 0) {
            // This signal was already sent in last 24h (by any character, any slot) — skip to ritual
            signalDataKey = null;
            // Fall through to ritual slot below
          }

          if (signalDataKey) {
            // Attach weather modifier to top signal (P5: never standalone)
            let weatherHint = "";
            try {
              const userWeather = await getUserWeather(supabase, userId);
              if (userWeather) {
                const modifier = buildWeatherModifier(userWeather, topSignal.type);
                if (modifier) weatherHint = " " + modifier;
              }
            } catch { /* weather is non-critical */ }

            content = {
              slotId: activeSlot,
              integrationType: topSignal.integrationType,
              maxWords: 25,
              hint: topSignal.hint + weatherHint,
            };
            console.log(`Priority P${topSignal.priority} (${topSignal.type}) for ${userId}/${characterId}`);
          } else {
            // Signal already sent in last 24h — fallback to ritual
            content = resolveSlotContent(activeSlot, dayOfWeek, slotCtx);
            console.log(`Signal dedup (${topSignal.dataKey}), ritual ${content.slotId} for ${userId}/${characterId}`);
          }
        } else {
          // No priority signals — ritual slot
          content = resolveSlotContent(activeSlot, dayOfWeek, slotCtx);
          console.log(`Ritual slot ${content.slotId} for ${userId}/${characterId}: ${content.integrationType}`);
        }

        // ── 5. Generate message via Claude Haiku ──

        const { data: character } = await supabase
          .from("characters")
          .select("name, system_prompt, canon")
          .eq("id", characterId)
          .single();

        if (!character) {
          errors++;
          continue;
        }

        // Detect language
        const { data: recentUserMsgs } = await supabase
          .from("messages")
          .select("content")
          .eq("conversation_id", conv.id)
          .eq("role", "user")
          .order("created_at", { ascending: false })
          .limit(3);

        const recentUserText = (recentUserMsgs ?? [])
          .map((m: { content: string }) => m.content)
          .join(" ")
          .slice(0, 200);
        const hasCyrillic = /[\u0400-\u04FF]/.test(recentUserText);
        const languageHint = hasCyrillic
          ? "IMPORTANT: Write in Russian. The user communicates in Russian."
          : recentUserText
            ? "Write in the same language as the user's recent messages."
            : "";

        const charContext = (character.system_prompt ?? "").slice(0, 500);
        const canon = (character as any).canon as { current_city: string; timezone: string } | null;
        const ambientCtx = await buildAmbientContext(characterId, canon ?? undefined);
        const userCtx = await buildUserContext(supabase, userId);

        const memories = await supabase
          .from("character_memories")
          .select("content")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .order("importance", { ascending: false })
          .limit(5);

        const memorySummary = (memories.data ?? []).length > 0
          ? "Things you know about them:\n" + memories.data!.map((m: { content: string }) => `- ${m.content}`).join("\n")
          : "";

        const timeOfDay = getTimeOfDay(localHour);
        const prompt = `You are ${character.name}. Personality:
${charContext}

It's ${timeOfDay} for ${slotCtx.userName}.
${ambientCtx ? ambientCtx + "\n" : ""}${userCtx ? userCtx + "\n" : ""}${memorySummary ? memorySummary + "\n" : ""}${alreadySentToday ? alreadySentToday + "\n\n" : ""}CONTEXT FOR THIS MESSAGE:
${content.hint}

Write ONE text message to ${slotCtx.userName}. Like you just thought of them and texted.
Rules:
- Maximum ${content.maxWords} words. Be brief like a real text message.
- Sound natural, casual, warm. Like texting a close friend.
- NEVER make summaries or briefings. NEVER start with "I see..." or "I noticed..."
- You NOTICE things. You don't REPORT things.
- NEVER invent events, people, or stories. ONLY reference things from the context above.
- NEVER fabricate memories about the user or yourself.
- Reference specific details from the context naturally.
- Max 1 emoji (optional). No quotation marks.
- Do NOT start with "Hey" or greetings every time — vary your openings.
${languageHint}

Message:`;

        const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 200,
            messages: [{ role: "user", content: prompt }],
          }),
        });

        if (!anthropicResponse.ok) {
          const errText = await anthropicResponse.text();
          console.error(`Haiku API error for ${userId}/${characterId}:`, errText);
          errors++;
          continue;
        }

        const result = await anthropicResponse.json();
        let messageContent = (result.content?.[0]?.text ?? "").trim();

        if (!messageContent) {
          errors++;
          continue;
        }

        // Strip surrounding quotes
        if (
          (messageContent.startsWith('"') && messageContent.endsWith('"')) ||
          (messageContent.startsWith("'") && messageContent.endsWith("'"))
        ) {
          messageContent = messageContent.slice(1, -1);
        }

        // ── 6. Insert message + update conversation ──

        const { error: msgErr } = await supabase.from("messages").insert({
          conversation_id: conv.id,
          role: "assistant",
          content: messageContent,
          metadata: {
            type: "spontaneous",
            source: "haiku",
            slot: content.slotId,
            integration: content.integrationType,
          },
        });

        if (msgErr) {
          console.error(`Message insert error:`, msgErr);
          errors++;
          continue;
        }

        await supabase
          .from("conversations")
          .update({
            last_message_preview: messageContent.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
            message_count: conv.message_count + 1,
          })
          .eq("id", conv.id);

        // ── 7. Log for rate limiting ──

        await supabase.from("scheduled_message_log").insert({
          user_id: userId,
          character_id: characterId,
          message_type: "haiku",
          template_id: null,
          content: messageContent,
          photo_id: null,
          push_sent: false,
        });

        await logProactiveMessage(
          supabase,
          userId,
          characterId,
          content.integrationType,
          signalDataKey ?? slotDataKey(content.slotId, dateStr),
        );

        // Log topic for multi-character intercept (fire-and-forget)
        if (content.integrationType !== "spontaneous") {
          supabase.from("shared_topic_context").insert({
            user_id: userId,
            topic: messageContent.slice(0, 100),
            source_character_id: characterId,
            integration_type: content.integrationType,
          }).then(() => {}).catch(() => {});
        }

        // ── 8. Push notification ──

        const notifPrefs = (profile.notification_preferences ?? {}) as Record<string, unknown>;
        const scheduledNotifEnabled = notifPrefs.scheduled_messages !== false;

        if (profile.fcm_token && scheduledNotifEnabled) {
          const pushSent = await sendPush({
            token: profile.fcm_token,
            title: character.name,
            body: messageContent.slice(0, 100),
            imageUrl: characterAvatarUrl(characterId),
            data: {
              type: "spontaneous_message",
              character_id: characterId,
              conversation_id: conv.id,
            },
          });

          if (pushSent) {
            await supabase
              .from("scheduled_message_log")
              .update({ push_sent: true })
              .eq("user_id", userId)
              .eq("character_id", characterId)
              .order("sent_at", { ascending: false })
              .limit(1);
          }
        }

        sent++;
      } catch (userError) {
        console.error(`Error processing user ${userId}:`, userError);
        errors++;
      }
    }

    // ── 9. Process due reminders ──

    remindersSent = await processReminders(supabase);

    // ── 10. Return summary ──

    const summary = { processed, sent, errors, skipped, reminders_sent: remindersSent };
    return respond(supabase, summary);
  } catch (err) {
    console.error("Unhandled error:", err);
    try {
      const errSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      await errSupabase.from("cron_job_log").insert({
        function_name: "scheduled-messages",
        status: "error",
        status_code: 500,
        error_message: err instanceof Error ? err.message : String(err),
        execution_time_ms: Math.round(performance.now()),
      });
    } catch { /* ignore */ }

    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});

// ── Reminders ──────────────────────────────────────────

async function processReminders(supabase: ReturnType<typeof createClient>): Promise<number> {
  const { data: dueReminders } = await supabase
    .from("character_memories")
    .select("id, content, character_id, user_id")
    .lte("reminder_date", new Date().toISOString().split("T")[0])
    .eq("reminder_status", "pending");

  const allReminders = dueReminders ?? [];
  if (allReminders.length === 0) return 0;

  // Dedup: 1 reminder per user+character, expire the rest
  const byPair = new Map<string, typeof allReminders>();
  for (const r of allReminders) {
    const key = `${r.user_id}:${r.character_id}`;
    const existing = byPair.get(key) ?? [];
    existing.push(r);
    byPair.set(key, existing);
  }

  const reminders: typeof allReminders = [];
  const expireIds: string[] = [];
  for (const [, group] of byPair) {
    group.sort((a, b) => b.content.length - a.content.length);
    reminders.push(group[0]);
    for (let i = 1; i < group.length; i++) expireIds.push(group[i].id);
  }

  // Expire duplicates AND atomically claim the selected reminders
  // This prevents race conditions when two cron invocations overlap
  const allClaimIds = [...reminders.map((r) => r.id), ...expireIds];
  if (allClaimIds.length > 0) {
    // Atomically set all to "processing" — only rows still "pending" will update
    const { data: claimed } = await supabase
      .from("character_memories")
      .update({ reminder_status: "processing" })
      .in("id", allClaimIds)
      .eq("reminder_status", "pending")
      .select("id");

    const claimedIds = new Set((claimed ?? []).map((r: { id: string }) => r.id));

    // If we didn't claim a reminder, another invocation got it first — skip
    const claimedReminders = reminders.filter((r) => claimedIds.has(r.id));
    reminders.length = 0;
    reminders.push(...claimedReminders);

    // Expire the duplicates we claimed
    if (expireIds.length > 0) {
      await supabase
        .from("character_memories")
        .update({ reminder_status: "expired" })
        .in("id", expireIds)
        .eq("reminder_status", "processing");
    }
  }

  let sent = 0;

  for (const reminder of reminders) {
    try {
      const decision = await resolveProactive(supabase, reminder.user_id, "reminder");
      if (!decision.allowed) {
        if (["quiet_hours", "daily_limit", "weekly_limit"].includes(decision.reason)) {
          console.log(`Deferring reminder ${reminder.id}: ${decision.reason}`);
        }
        continue;
      }

      if (decision.characterId && reminder.character_id !== decision.characterId) {
        await supabase
          .from("character_memories")
          .update({ reminder_status: "expired" })
          .eq("id", reminder.id);
        continue;
      }

      const { data: conv } = await supabase
        .from("conversations")
        .select("id, message_count")
        .eq("user_id", reminder.user_id)
        .eq("character_id", reminder.character_id)
        .maybeSingle();

      if (!conv) {
        await supabase.from("character_memories").update({ reminder_status: "expired" }).eq("id", reminder.id);
        continue;
      }

      const { data: character } = await supabase
        .from("characters")
        .select("name, system_prompt")
        .eq("id", reminder.character_id)
        .single();

      if (!character) {
        await supabase.from("character_memories").update({ reminder_status: "expired" }).eq("id", reminder.id);
        continue;
      }

      const { data: profileData } = await supabase
        .from("profiles")
        .select("display_name")
        .eq("id", reminder.user_id)
        .single();

      const userName = profileData?.display_name ?? "friend";

      // Detect language
      const { data: userMsgs } = await supabase
        .from("messages")
        .select("content")
        .eq("conversation_id", conv.id)
        .eq("role", "user")
        .order("created_at", { ascending: false })
        .limit(3);

      const userText = (userMsgs ?? []).map((m: { content: string }) => m.content).join(" ").slice(0, 200);
      const langHint = /[\u0400-\u04FF]/.test(userText)
        ? "IMPORTANT: Write in Russian."
        : userText ? "Write in the same language as the user." : "";

      const prompt = `You are ${character.name}. Personality:
${(character.system_prompt ?? "").slice(0, 500)}

You remembered something about ${userName}: "${reminder.content}"

Write ONE short text message to ${userName} naturally referencing this.
Rules:
- Maximum 15 words. Brief like a real text.
- Casual, warm, like a close friend who just remembered something.
- Max 1 emoji (optional). No quotation marks.
${langHint}

Message:`;

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 100,
          messages: [{ role: "user", content: prompt }],
        }),
      });

      if (!res.ok) continue;

      const result = await res.json();
      let msg = (result.content?.[0]?.text ?? "").trim();
      if (!msg) continue;

      if ((msg.startsWith('"') && msg.endsWith('"')) || (msg.startsWith("'") && msg.endsWith("'"))) {
        msg = msg.slice(1, -1);
      }

      await supabase.from("messages").insert({
        conversation_id: conv.id,
        role: "assistant",
        content: msg,
        metadata: { type: "spontaneous", source: "reminder", reminder_id: reminder.id },
      });

      await supabase.from("conversations").update({
        last_message_preview: msg.slice(0, 100),
        last_message_at: new Date().toISOString(),
        last_spontaneous_at: new Date().toISOString(),
        message_count: (conv.message_count ?? 0) + 1,
      }).eq("id", conv.id);

      await supabase.from("scheduled_message_log").insert({
        user_id: reminder.user_id,
        character_id: reminder.character_id,
        message_type: "reminder",
        content: msg,
        push_sent: false,
      });

      await supabase.from("character_memories").update({ reminder_status: "sent" }).eq("id", reminder.id);
      await logProactiveMessage(supabase, reminder.user_id, reminder.character_id, "reminder");

      sent++;
    } catch (err) {
      console.error(`Reminder error ${reminder.id}:`, err);
      // Revert to pending so next invocation can retry
      await supabase.from("character_memories")
        .update({ reminder_status: "pending" })
        .eq("id", reminder.id)
        .eq("reminder_status", "processing");
    }
  }

  return sent;
}

// ── Response helper ────────────────────────────────────

async function respond(
  supabase: ReturnType<typeof createClient>,
  summary: Record<string, number>,
) {
  console.log("Scheduled messages summary:", JSON.stringify(summary));

  await supabase.from("cron_job_log").insert({
    function_name: "scheduled-messages",
    status: "success",
    status_code: 200,
    result: summary,
    execution_time_ms: Math.round(performance.now()),
  });

  try { await supabase.rpc("cleanup_cron_job_log"); } catch { /* ignore */ }

  return new Response(JSON.stringify(summary), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
