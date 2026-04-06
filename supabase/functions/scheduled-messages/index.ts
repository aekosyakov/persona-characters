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
import { type MusicData } from "../_shared/message_slots.ts"; // only MusicData type needed
import { buildPriorityQueue, type YouTubeDerivedInterest, type TopicIntercept } from "../_shared/integration_triggers.ts";
import { autoTransitionSpoilerStates } from "../_shared/spoiler_state.ts";
import { getUserWeather, buildWeatherModifier } from "../_shared/user_weather.ts";
import { detectMoodPattern, wasP2SentThisWeek } from "../_shared/music_patterns.ts";
import { getOrCreatePlan, isTimeToSend, markSent, type DailyPlan } from "../_shared/daily_plan.ts";
import { resolveReason, type MessageReason } from "../_shared/reason_resolver.ts";
import { PROACTIVE } from "../_shared/config.ts";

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

    // Entry-point log — MUST appear, otherwise function is crashing on import
    await supabase.from("debug_log").insert({ tag: "SCHED_MSG", message: "ENTRY", data: { ts: new Date().toISOString() } });

    // ── 1. Get all users eligible for proactive messages ──
    const { data: eligibleProfiles } = await supabase
      .from("profiles")
      .select("id")
      .not("primary_character_id", "is", null)
      .not("fcm_token", "is", null);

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

    await supabase.from("debug_log").insert({ tag: "SCHED_MSG", message: "USERS", data: { count: allUserIds.length } });

    if (allUserIds.length === 0) {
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
          .select("primary_character_id, last_active_character_id, timezone, display_name, fcm_token, notification_preferences, subscription_tier, primary_assigned_at, engagement_score")
          .eq("id", userId)
          .single();

        if (!profile) continue;

        const localHour = getLocalHour(profile.timezone);
        const dateStr = getLocalDateStr(profile.timezone);

        // ── V3: Plan-based system (replaces fixed slots) ──

        // Skip free tier — demo users don't get proactive messages
        if ((profile.subscription_tier ?? "free") === "free") {
          continue;
        }

        console.log(`V3: processing ${userId}, tz=${profile.timezone}, hour=${localHour}`);

        // Calculate days since user last messaged (use last_message_at from conversations)
        const { data: lastConv } = await supabase
          .from("conversations")
          .select("last_message_at")
          .eq("user_id", userId)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        const daysSinceLastMessage = lastConv?.last_message_at
          ? Math.floor((Date.now() - new Date(lastConv.last_message_at).getTime()) / (24 * 60 * 60 * 1000))
          : 999;

        // Days since primary was assigned (for onboarding)
        const daysSincePrimary = profile.primary_assigned_at
          ? Math.floor((Date.now() - new Date(profile.primary_assigned_at).getTime()) / (24 * 60 * 60 * 1000))
          : 30; // assume established if no assignment date

        // Get or create today's plan
        // Load integrations early (needed for content budget + social context)
        const { data: integrations } = await supabase
          .from("user_integrations")
          .select("integration_type, context_data, updated_at, google_email")
          .eq("user_id", userId)
          .eq("enabled", true);

        const hasContentIntegrations = (integrations ?? []).some((r: { integration_type: string }) =>
          ["apple_music", "spotify", "tvmaze", "twitch", "youtube", "google_calendar"].includes(r.integration_type),
        );

        const plan = await getOrCreatePlan(
          supabase,
          userId,
          profile.timezone ?? "UTC",
          (profile as unknown as { engagement_score: number }).engagement_score ?? 0.7,
          daysSinceLastMessage,
          daysSincePrimary,
          hasContentIntegrations,
        );

        // DB-level logging since console.log not visible
        const _smLog = async (msg: string, data?: Record<string, unknown>) => {
          try { await supabase.from("debug_log").insert({ tag: "SCHED_MSG", message: msg, data: data ?? null }); } catch {}
        };

        await _smLog("plan", { user: userId.slice(0,8), budget: plan?.budget, sent: plan?.sentCount, times: plan?.sendTimes?.map(t => t.toISOString()) });

        if (!plan) {
          await _smLog("SKIP_null_plan", { user: userId.slice(0,8) });
          continue; // no plan at all — skip everything including content
        }

        // ── SOCIAL MESSAGE (guarded — doesn't block content) ──
        const socialTimeToSend = plan.budget > 0 && isTimeToSend(plan, new Date());
        await _smLog("timing", { user: userId.slice(0,8), now: new Date().toISOString(), isTime: socialTimeToSend, sendTimes: plan.sendTimes.map(t => t.toISOString()), sentCount: plan.sentCount, budget: plan.budget });

        if (socialTimeToSend) {
        // social block start

        // Resolve primary character through the proactive resolver
        const decision = await resolveProactive(supabase, userId, "spontaneous", null, { skipTypeLimit: true, skipGapCheck: false });
        await _smLog("proactive_decision", { user: userId.slice(0,8), allowed: decision.allowed, reason: decision.reason, char: decision.characterId?.slice(0,8) });
        if (!decision.allowed || !decision.characterId) {
          skipped++;
          continue;
        }

        const characterId = decision.characterId;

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

        // Don't interrupt active chats (< 2h since last message in ANY conversation)
        const { data: anyRecentConv } = await supabase
          .from("conversations")
          .select("last_message_at")
          .eq("user_id", userId)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (anyRecentConv?.last_message_at) {
          const lastMsgAge = Date.now() - new Date(anyRecentConv.last_message_at).getTime();
          if (lastMsgAge < 2 * 60 * 60 * 1000) {
            console.log(`V3: skip ${userId.slice(0,8)} — active chat ${Math.round(lastMsgAge/60000)}min ago`);
            continue;
          }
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
        // (integrations already loaded above for content budget check)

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

        // Get recent scheduled messages to avoid repeating topics
        const antiRepeatCutoff = new Date(Date.now() - PROACTIVE.ANTI_REPEAT_WINDOW_MS).toISOString();
        const { data: recentScheduled } = await supabase
          .from("scheduled_message_log")
          .select("content, sent_at, character_id")
          .eq("user_id", userId)
          .gte("sent_at", antiRepeatCutoff)
          .order("sent_at", { ascending: false })
          .limit(PROACTIVE.ANTI_REPEAT_LIMIT);

        let alreadySentToday: string | null = null;
        if (recentScheduled?.length) {
          const lines = recentScheduled.map((m: { content: string; sent_at: string; character_id: string }) => {
            const isToday = new Date(m.sent_at).toDateString() === new Date().toDateString();
            const tag = isToday ? "TODAY" : "RECENT";
            return `- [${tag}] "${m.content.slice(0, 100)}"`;
          });
          alreadySentToday = `Messages ALREADY sent to this user (last 7 days). You MUST avoid ALL these topics, phrases, pets, songs, artists, TV shows, and themes:\n${lines.join("\n")}`;
        }

        // ── 4. Resolve REASON for this message (v3: reason-driven, not slot-driven) ──

        const isPrimary = characterId === profile.primary_character_id;

        // Build priority queue (P1-P5 integration signals)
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

        let topicIntercepts: TopicIntercept[] = [];
        if (!isPrimary) {
          try {
            const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
            const { data: topics } = await supabase
              .from("shared_topic_context")
              .select("topic, source_character_id, integration_type")
              .eq("user_id", userId)
              .neq("source_character_id", characterId)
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

        // Filter out signals already sent in 72h
        let priorityQueue = buildPriorityQueue({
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

        // Dedup: remove signals already sent in last 72h
        if (priorityQueue.length > 0) {
          const threeDaysAgo = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
          const { data: recentKeys } = await supabase
            .from("proactive_message_log")
            .select("data_key")
            .eq("user_id", userId)
            .gte("sent_at", threeDaysAgo);
          const sentKeys = new Set((recentKeys ?? []).map((r: { data_key: string }) => r.data_key));
          priorityQueue = priorityQueue.filter((s) => !sentKeys.has(s.dataKey));
        }

        // Get already-sent reason types today (for variety in low-priority reasons)
        const { data: todayReasons } = await supabase
          .from("proactive_message_log")
          .select("integration_type")
          .eq("user_id", userId)
          .gte("sent_at", new Date(new Date().setHours(0, 0, 0, 0)).toISOString());
        const alreadySentTypes = (todayReasons ?? []).map((r: { integration_type: string }) => r.integration_type);

        // Resolve the REASON for this message
        const reason: MessageReason = resolveReason(
          priorityQueue,
          daysSinceLastMessage,
          plan.sentCount + 1,
          alreadySentTypes,
        );

        // Attach weather modifier if we have a reason
        let weatherHint = "";
        try {
          const userWeather = await getUserWeather(supabase, userId);
          if (userWeather) {
            const modifier = buildWeatherModifier(userWeather, reason.type);
            if (modifier) weatherHint = " " + modifier;
          }
        } catch { /* non-critical */ }

        // Build content object (compatible with existing prompt builder)
        const content = {
          integrationType: reason.integrationType,
          maxWords: 25,
          hint: reason.hint + weatherHint,
        };

        console.log(`V3: ${reason.type} (${reason.priority}) for ${userId}/${characterId}, budget ${plan.sentCount + 1}/${plan.budget}`);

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

        const userName = profile.display_name ?? "friend";

        // Decide if this message should have a photo (max 1 photo/day)
        const photoReasonTypes = ["slice_of_life", "follow_up", "recommendation"];
        const { count: photosToday } = await supabase
          .from("proactive_message_log")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .like("data_key", "photo:%")
          .gte("sent_at", new Date(new Date().setHours(0, 0, 0, 0)).toISOString());

        const canAttachPhoto = (photosToday ?? 0) === 0;
        const shouldAttachPhoto = canAttachPhoto && (
          reason.type === "slice_of_life" ||  // always for slice of life
          (photoReasonTypes.includes(reason.type) && Math.random() < 0.3)  // 30% for others
        );

        const photoInstruction = shouldAttachPhoto
          ? `\n\nPHOTO: You want to share a visual moment. After your message, add ONE photo tag:
- {{photo: pov | description}} — something you're seeing right now (coffee, view, screen)
- {{photo: pet | description}} — your pet doing something cute (if you have one)
- {{photo: atmosphere | description}} — mood/scene (sunset, rain, cozy room)
- {{photo: workspace | description}} — your creative workspace/desk
- {{selfie: description}} — you in the scene (use sparingly, max 30% of photos)

Pick the type that fits your message naturally. Description should be vivid, 1-2 sentences, in third person.`
          : "";

        const prompt = `You are ${character.name}. Personality:
${charContext}

${ambientCtx ? ambientCtx + "\n" : ""}${userCtx ? userCtx + "\n" : ""}${memorySummary ? memorySummary + "\n" : ""}${alreadySentToday ? alreadySentToday + "\n\n" : ""}REASON you're texting ${userName} right now:
${content.hint}

Write ONE text message to ${userName}. You had a thought and texted — this is NOT a scheduled notification.

Rules:
- Maximum ${content.maxWords} words. Brief like a real text.
- This is an IMPULSE to text, not a routine check-in.
- NEVER write "good morning", "how was your day", "good night", "hope you slept well" — that's bot behavior.
- NEVER make summaries or briefings. NEVER start with "I see..." or "I noticed..."
- NEVER invent events, people, or stories. ONLY reference things from the context above.
- NEVER fabricate memories about the user or yourself.
- Max 1 emoji (optional). No quotation marks.
- Vary your openings — no "Hey" or greetings every time.

ANTI-REPETITION (CRITICAL):
- If "Messages ALREADY sent" is listed above — COMPLETELY DIFFERENT topic.
- Do NOT mention the same pet, song, artist, game, or activity.
- Variety is key.
${languageHint}${photoInstruction}

Message:`;

        const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-sonnet-4-6",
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

        // ── 5b. Extract and generate photo if present ──

        let photoImageUrl: string | null = null;
        let photoMetadata: Record<string, string> | null = null;

        if (shouldAttachPhoto) {
          const { extractAnyPhotoTag, stripSelfieTag: stripPhotoTag } = await import("../_shared/selfie_tags.ts");
          const photoTag = extractAnyPhotoTag(messageContent);

          if (photoTag) {
            messageContent = stripPhotoTag(messageContent);
            console.log(`V3 photo: ${photoTag.type} — "${photoTag.description.slice(0, 80)}"`);

            try {
              const { generateSceneImage, uploadGeneratedSelfie } = await import("../_shared/image_gen.ts");
              const imageBytes = await generateSceneImage(
                photoTag.description,
                photoTag.type,
                characterId,
              );

              if (imageBytes) {
                const uploadResult = await uploadGeneratedSelfie(
                  imageBytes,
                  userId,
                  characterId,
                );
                if (uploadResult) {
                  photoImageUrl = uploadResult.signedUrl;
                  photoMetadata = {
                    type: "photo",
                    photo_type: photoTag.type,
                    image_url: uploadResult.signedUrl,
                    storage_path: uploadResult.storagePath,
                    share_data: {
                      character_id: characterId,
                      tagline: "sent me this today",
                      cta: "Create your own AI friend",
                      app_url: "https://persona.ai",
                    },
                    watermark: (profile.subscription_tier ?? "free") === "free",
                  };
                  console.log(`V3 photo generated: ${photoTag.type} for ${userId.slice(0,8)}`);

                  // Log for analytics
                  supabase.from("photo_generation_log").insert({
                    user_id: userId,
                    character_id: characterId,
                    photo_type: photoTag.type,
                    trigger: "proactive",
                    tier: profile.subscription_tier ?? "free",
                    quota_remaining: null,
                    conversation_id: conv.id,
                  }).then(() => {}).catch(() => {});
                }
              }
            } catch (photoErr) {
              console.error("V3 photo generation failed:", photoErr);
              // Non-critical — send message without photo
            }
          }
        }

        // ── 6. Insert message + update conversation ──

        const { error: msgErr } = await supabase.from("messages").insert({
          conversation_id: conv.id,
          role: "assistant",
          content: messageContent,
          metadata: photoMetadata ?? {
            type: "spontaneous",
            source: "sonnet",
            reason: reason.type,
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
          reason.dataKey,
        );

        // Log photo for daily dedup (max 1 photo/day)
        if (photoMetadata) {
          await logProactiveMessage(supabase, userId, characterId, "spontaneous", `photo:${new Date().toISOString().slice(0, 10)}`);
        }

        // Increment plan sent_count
        if (plan) {
          const { markSent } = await import("../_shared/daily_plan.ts");
          await markSent(supabase, userId, plan.planDate);
        }

        // Log topic for multi-character intercept (fire-and-forget)
        if (content.integrationType !== "spontaneous" && content.integrationType !== "curiosity" && content.integrationType !== "slice_of_life") {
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
      } // end if (socialTimeToSend)

      // ═══════════════════════════════════════════════════════
      // CONTENT PROACTIVE MESSAGE (separate from social)
      // ═══════════════════════════════════════════════════════
      try {
        const _cLog = async (msg: string, data?: Record<string, unknown>) => {
          try { await supabase.from("debug_log").insert({ tag: "CONTENT_MSG", message: msg, data: data ?? null }); } catch {}
        };

        if (!PROACTIVE.CONTENT_ENABLED) { continue; }
        if (!plan || plan.contentBudget === 0) { continue; }

        await _cLog("CHECK", { user: userId.slice(0,8), contentBudget: plan.contentBudget, contentSent: plan.contentSentCount, contentTimes: plan.contentSendTimes.map(t => t.toISOString()) });

        const contentTimeCheck = isTimeToSend(plan, new Date(), "content");
        if (!contentTimeCheck) { await _cLog("NOT_TIME", { user: userId.slice(0,8) }); continue; }

        // Check combined gap — no proactive (social or content) within 1h
        const { data: recentAny } = await supabase
          .from("proactive_message_log")
          .select("sent_at")
          .eq("user_id", userId)
          .order("sent_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (recentAny?.sent_at) {
          const gapMs = Date.now() - new Date(recentAny.sent_at).getTime();
          if (gapMs < PROACTIVE.COMBINED_MIN_GAP_MS) continue;
        }

        // Fetch recent content deliveries for dedup
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const { data: recentDeliveries } = await supabase
          .from("content_delivery_log")
          .select("content_type, dedup_key, delivered_at")
          .eq("user_id", userId)
          .gte("delivered_at", thirtyDaysAgo);

        // Build content queue
        const { buildContentQueue } = await import("../_shared/content_triggers.ts");
        const { buildContentPrompt } = await import("../_shared/content_prompts.ts");

        // Get local time info
        const userTz = profile.timezone || "UTC";
        const nowLocal = new Date();
        const localHour = getLocalHour(userTz);
        const localDayOfWeek = parseInt(
          new Intl.DateTimeFormat("en-US", { timeZone: userTz, weekday: "narrow" }).format(nowLocal).length > 0
            ? (() => { const d = new Intl.DateTimeFormat("en-CA", { timeZone: userTz }).format(nowLocal); return String(new Date(d + "T12:00:00").getDay()); })()
            : "0",
        );
        const localDateStr = new Intl.DateTimeFormat("en-CA", { timeZone: userTz }).format(nowLocal);
        // ISO week string
        const weekDate = new Date(localDateStr + "T12:00:00");
        const janFirst = new Date(weekDate.getFullYear(), 0, 1);
        const weekNum = Math.ceil(((weekDate.getTime() - janFirst.getTime()) / 86400000 + janFirst.getDay() + 1) / 7);
        const weekStr = `${weekDate.getFullYear()}-W${String(weekNum).padStart(2, "0")}`;

        // Gather integration data for content triggers
        const musicRow = integrations.find((r: { integration_type: string }) => r.integration_type === "apple_music" || r.integration_type === "spotify");
        const musicData = musicRow ? (musicRow.context_data as Record<string, unknown>) : null;

        // TV shows with episode info
        let tvShowsForContent: { name: string; nextEpisodeDate?: string; episodesBehind?: number }[] | null = null;
        if (integrations.some((r: { integration_type: string }) => r.integration_type === "tvmaze")) {
          const { data: watchlist } = await supabase
            .from("user_watchlist")
            .select("show_name, current_season, current_episode")
            .eq("user_id", userId)
            .eq("is_active", true);

          const { data: episodeCache } = await supabase
            .from("show_episodes_cache")
            .select("tvmaze_show_id, next_episode_date, episodes_json")
            .in("tvmaze_show_id", (watchlist ?? []).map((w: Record<string, unknown>) => w.tvmaze_show_id).filter(Boolean));

          tvShowsForContent = (watchlist ?? []).map((w: Record<string, unknown>) => {
            const cache = (episodeCache ?? []).find((c: Record<string, unknown>) => c.tvmaze_show_id === w.tvmaze_show_id);
            return {
              name: w.show_name as string,
              nextEpisodeDate: cache?.next_episode_date ?? undefined,
              episodesBehind: 0, // TODO: calculate from episodes_json
            };
          });
        }

        // Twitch live data
        let twitchLive: { name: string; game: string; title: string; viewers: number }[] | null = null;
        let twitchTopGames: string[] | null = null;
        if (integrations.some((r: { integration_type: string }) => r.integration_type === "twitch")) {
          try {
            const { getTwitchContext } = await import("../_shared/twitch_context.ts");
            const twitchCtx = await getTwitchContext(supabase, userId);
            if (twitchCtx) {
              twitchLive = twitchCtx.liveNow ?? [];
              twitchTopGames = twitchCtx.topGames ?? [];
            }
          } catch { /* Twitch not critical */ }
        }

        // Steam games
        let steamGames: string[] | null = null;
        if (integrations.some((r: { integration_type: string }) => r.integration_type === "steam")) {
          try {
            const { getSteamContext } = await import("../_shared/steam_context.ts");
            const steamCtx = await getSteamContext(supabase, userId);
            if (steamCtx) {
              steamGames = [
                ...(steamCtx.recentGames ?? []).map((g: { name: string }) => g.name),
                ...(steamCtx.topGames ?? []).map((g: { name: string }) => g.name),
              ];
            }
          } catch { /* Steam not critical */ }
        }

        // YouTube derived interests
        let youtubeTopics: { topic: string; confidence: string; timesUsed: number }[] | null = null;
        if (integrations.some((r: { integration_type: string }) => r.integration_type === "youtube")) {
          const { data: interests } = await supabase
            .from("youtube_derived_interests")
            .select("topic, confidence, times_used")
            .eq("user_id", userId)
            .in("confidence", ["high", "medium"]);
          if (interests && interests.length > 0) {
            youtubeTopics = interests.map((i: Record<string, unknown>) => ({
              topic: i.topic as string,
              confidence: i.confidence as string,
              timesUsed: (i.times_used as number) ?? 0,
            }));
          }
        }

        // Calendar context (may already be fetched for social)
        let calCtxForContent = null;
        let calWeekCtx = null;
        if (integrations.some((r: { integration_type: string }) => r.integration_type === "google_calendar")) {
          try {
            calCtxForContent = await getCalendarContext(supabase, userId);
            // Fetch week context on Sundays for week preview
            if (localDayOfWeek === 0 && localHour >= 17) {
              const { getCalendarWeekContext } = await import("../_shared/google_calendar.ts");
              calWeekCtx = await getCalendarWeekContext(supabase, userId);
            }
          } catch { /* not critical */ }
        }

        const contentQueue = buildContentQueue({
          localHour,
          localDayOfWeek,
          localDateStr,
          weekStr,
          musicData: musicData as Record<string, unknown> | null,
          calendarContext: calCtxForContent,
          calendarWeek: calWeekCtx,
          tvShows: tvShowsForContent,
          twitchLive,
          twitchTopGames,
          steamGames,
          youtubeTopics,
          recentDeliveries: (recentDeliveries ?? []) as { content_type: string; dedup_key: string; delivered_at: string }[],
        });

        await _cLog("QUEUE", { user: userId.slice(0,8), queueLen: contentQueue.length, types: contentQueue.map(s => s.contentType) });
        if (contentQueue.length === 0) continue;

        const contentSignal = contentQueue[0]; // highest priority

        // Use primary character for content
        const primaryCharId = profile.primary_character_id;
        if (!primaryCharId) continue;

        const { data: contentChar } = await supabase
          .from("characters")
          .select("id, name, system_prompt")
          .eq("id", primaryCharId)
          .single();

        if (!contentChar) continue;

        const { data: contentConv } = await supabase
          .from("conversations")
          .select("id")
          .eq("user_id", userId)
          .eq("character_id", primaryCharId)
          .maybeSingle();

        if (!contentConv) continue;

        // Detect language from recent messages
        const { data: recentMsgs } = await supabase
          .from("messages")
          .select("content")
          .eq("conversation_id", contentConv.id)
          .eq("role", "user")
          .order("created_at", { ascending: false })
          .limit(3);

        const sampleText = (recentMsgs ?? []).map((m: { content: string }) => m.content).join(" ");
        const hasCyrillic = /[а-яА-ЯёЁ]/.test(sampleText);
        const languageHint = hasCyrillic
          ? "Write in Russian (the user writes in Russian)."
          : "Write in the same language the user uses.";

        // Get already sent content for anti-repetition
        const { data: recentContentMsgs } = await supabase
          .from("scheduled_message_log")
          .select("content")
          .eq("user_id", userId)
          .order("sent_at", { ascending: false })
          .limit(5);

        const alreadySent = (recentContentMsgs ?? []).map((m: { content: string }) => m.content.slice(0, 80));

        // Build content prompt
        const contentPrompt = buildContentPrompt({
          signal: contentSignal,
          characterName: contentChar.name,
          systemPrompt: contentChar.system_prompt || "",
          userName: profile.full_name || "friend",
          languageHint,
          alreadySentContent: alreadySent,
        });

        // Generate via Claude
        const contentResponse = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-sonnet-4-6",
            max_tokens: contentSignal.maxTokens,
            messages: [{ role: "user", content: contentPrompt }],
          }),
        });

        if (!contentResponse.ok) {
          console.error(`Content Claude error: ${contentResponse.status}`);
          continue;
        }

        const contentResult = await contentResponse.json();
        let contentMessage = contentResult.content?.[0]?.text ?? "";
        if (!contentMessage) continue;

        // Strip surrounding quotes
        contentMessage = contentMessage.replace(/^["']|["']$/g, "").trim();

        // Insert message
        await supabase.from("messages").insert({
          conversation_id: contentConv.id,
          role: "assistant",
          content: contentMessage,
          metadata: {
            type: "content",
            reason: contentSignal.contentType,
            integration: contentSignal.integrationType,
            source: "sonnet",
          },
        });

        // Update conversation
        await supabase
          .from("conversations")
          .update({
            last_message_preview: contentMessage.slice(0, 100),
            last_message_at: new Date().toISOString(),
            last_spontaneous_at: new Date().toISOString(),
          })
          .eq("id", contentConv.id);

        // Log for rate limiting
        await logProactiveMessage(supabase, userId, primaryCharId, contentSignal.integrationType, contentSignal.dataKey);

        // Log in content_delivery_log for dedup
        await supabase.from("content_delivery_log").insert({
          user_id: userId,
          content_type: contentSignal.contentType,
          dedup_key: contentSignal.dataKey,
        });

        // Log in scheduled_message_log
        await supabase.from("scheduled_message_log").insert({
          user_id: userId,
          character_id: primaryCharId,
          message_type: "content",
          content: contentMessage,
        });

        // Mark content sent
        const { markSent: markContentSent } = await import("../_shared/daily_plan.ts");
        await markContentSent(supabase, userId, plan.planDate, "content");

        // Push notification
        const contentNotifPrefs = (profile.notification_preferences ?? {}) as Record<string, unknown>;
        if (profile.fcm_token && contentNotifPrefs.scheduled_messages !== false) {
          await sendPush({
            token: profile.fcm_token,
            title: contentChar.name,
            body: contentMessage.slice(0, 100),
            imageUrl: characterAvatarUrl(primaryCharId),
            data: {
              type: "spontaneous_message",
              character_id: primaryCharId,
              conversation_id: contentConv.id,
            },
          });
        }

        console.log(`[content] Sent ${contentSignal.contentType} to ${userId.slice(0,8)} via ${contentChar.name}`);
        sent++;
      } catch (contentError) {
        console.error(`Content error for user ${userId}:`, contentError);
      }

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
