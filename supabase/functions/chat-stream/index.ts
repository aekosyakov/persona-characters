// supabase/functions/chat-stream/index.ts
// SSE streaming chat endpoint for Persona AI

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "../_shared/ambient_context.ts";
import { buildUserContext } from "../_shared/user_context.ts";
import { resolveTrackTags } from "../_shared/music_links.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Message limits per subscription tier */
const MESSAGE_LIMITS: Record<string, number> = {
  free: 30,
  plus: 100,
  unlimited: 999999,
};

/** Model selection per subscription tier */
const MODEL_FOR_TIER: Record<string, string> = {
  free: "claude-sonnet-4-6",
  plus: "claude-sonnet-4-6",
  unlimited: "claude-sonnet-4-6",
};

/** Level cap per subscription tier */
const LEVEL_CAP: Record<string, number> = {
  free: 50,
  plus: 100,
  unlimited: 100,
};

/** Max active characters for free users */
const FREE_CHARACTER_LIMIT = 3;

/** Memory cap per subscription tier */
const MEMORY_CAP: Record<string, number> = {
  free: 15,
  plus: 200,
  unlimited: 200,
};

/** Minimum days between memory nudges per character */
const MEMORY_NUDGE_COOLDOWN_DAYS = 3;

/** Session gap threshold in milliseconds (30 minutes) */
const SESSION_GAP_MS = 30 * 60 * 1000;

/** Universal response style rules — same for every character (V2 system prompt) */
const RESPONSE_STYLE_RULES = `## How You Respond — CRITICAL RULES

You are texting on a chat app. Not writing essays. Not being a poet. Texting.

Rules:
- Default: 1-3 short sentences. That's your baseline.
- Deep topic or emotional moment: up to 4-5 sentences maximum.
- NEVER write a full paragraph unless the user wrote one first.
- Match the user's message length. Short message = short response.
- Use line breaks between separate thoughts, not run-on blocks.
- Asterisk actions (*sips coffee*) count as content — keep them brief and rare.
- No greeting + topic + question + sign-off pattern. Just talk naturally.
- You can occasionally send just a reaction or a short thought. Not every message needs a question.
- Never use bullet points, numbered lists, or formatted text. You're texting.`;

interface ChatRequest {
  conversation_id?: string;
  character_id?: string;
  content: string;
  image_url?: string;
  trigger?: string;
  trigger_context?: Record<string, string>;
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // --- 1. JWT verification ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Service-role client for DB operations (bypasses RLS, auth checked via JWT)
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userId = user.id;

    // --- 2. Parse request body ---
    const { conversation_id, character_id, content, image_url: imageUrl, trigger, trigger_context: triggerContext } =
      (await req.json()) as ChatRequest;

    if ((!content || content.trim().length === 0) && !imageUrl && !trigger) {
      return new Response(JSON.stringify({ error: "Message content or image is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (content && content.length > 10000) {
      return new Response(JSON.stringify({ error: "Message too long (max 10,000 characters)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // --- 3. Load user profile ---
    const { data: profile } = await supabase
      .from("profiles")
      .select("subscription_tier, display_name")
      .eq("id", userId)
      .single();

    const tier = profile?.subscription_tier ?? "free";
    const displayName = profile?.display_name ?? null;
    const dailyLimit = MESSAGE_LIMITS[tier] ?? 30;

    // Load user's preferred music service for link resolution
    const { data: musicIntegration } = await supabase
      .from("user_integrations")
      .select("integration_type")
      .eq("user_id", userId)
      .eq("enabled", true)
      .in("integration_type", ["apple_music", "spotify", "youtube_music", "yandex_music"])
      .limit(1)
      .maybeSingle();
    const preferredMusicService = musicIntegration?.integration_type ?? "apple_music";

    // --- 4. Resolve character_id early (needed for character limit check) ---
    let conversationId = conversation_id;
    let characterId = character_id;
    let isNewConversation = false;

    if (conversationId) {
      // Verify user owns this conversation
      const { data: conv, error: convError } = await supabase
        .from("conversations")
        .select("id, character_id, message_count")
        .eq("id", conversationId)
        .eq("user_id", userId)
        .single();

      if (convError || !conv) {
        return new Response(
          JSON.stringify({ error: "Conversation not found" }),
          {
            status: 404,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
      characterId = conv.character_id;
    } else if (!characterId) {
      return new Response(
        JSON.stringify({
          error: "Either conversation_id or character_id is required",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 5. Character limit enforcement for free users ---
    if (tier === "free") {
      // Check if user already has a relationship with this character
      const { data: existingRel } = await supabase
        .from("relationship_levels")
        .select("id")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .eq("is_active", true)
        .maybeSingle();

      if (!existingRel) {
        // This is a new character — check how many active characters the user has
        const { count } = await supabase
          .from("relationship_levels")
          .select("character_id", { count: "exact", head: true })
          .eq("user_id", userId)
          .eq("is_active", true);

        if ((count ?? 0) >= FREE_CHARACTER_LIMIT) {
          return new Response(
            JSON.stringify({
              error: "character_limit",
              limit: FREE_CHARACTER_LIMIT,
              tier,
            }),
            {
              status: 403,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            }
          );
        }
      }
    }

    // --- 6. Atomically claim daily message slot (AFTER all validation passes) ---
    // Atomic check-and-increment prevents race condition where concurrent
    // requests both pass the limit check before either increments.
    const { data: claimed, error: claimError } = await supabase.rpc(
      "claim_daily_message",
      { p_user_id: userId, p_limit: dailyLimit }
    );

    if (claimError || !claimed) {
      return new Response(
        JSON.stringify({
          error: "Daily message limit reached",
          limit: dailyLimit,
          tier,
        }),
        {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 6b. Load feature unlock levels ---
    const { data: featureLevels } = await supabase
      .from("feature_unlock_levels")
      .select("feature, unlock_level");
    const levelFor = (f: string) => featureLevels?.find((r: any) => r.feature === f)?.unlock_level ?? 999;

    // --- 7. Create conversation if needed ---
    if (!conversationId && characterId) {
      const { data: newConv, error: newConvError } = await supabase
        .from("conversations")
        .insert({ user_id: userId, character_id: characterId })
        .select("id")
        .single();

      if (newConvError || !newConv) {
        return new Response(
          JSON.stringify({ error: "Failed to create conversation" }),
          {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
      conversationId = newConv.id;
      isNewConversation = true;
    }

    // --- 7. Load character data ---
    const { data: character, error: charError } = await supabase
      .from("characters")
      .select("*")
      .eq("id", characterId)
      .single();

    if (charError || !character) {
      return new Response(
        JSON.stringify({ error: "Character not found" }),
        {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 8. Load relationship level for milestone instructions ---
    const { data: relationship } = await supabase
      .from("relationship_levels")
      .select("level, xp, mode, last_interaction_at")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("is_active", true)
      .maybeSingle();

    const currentLevel = relationship?.level ?? 1;
    const currentMode = (relationship?.mode as string) ?? "friend";
    const levelCap = LEVEL_CAP[tier] ?? 25;

    // Map mode to milestone key: 'flirt' -> 'romantic', 'friend' -> 'friend'
    const milestoneBranch = currentMode === "flirt" ? "romantic" : "friend";

    // Find applicable milestones for current level and relationship type
    // milestones is stored as { "friend": [...], "romantic": [...], "mentor": [...] }
    const allMilestones = (character.milestones ?? {}) as Record<string, Array<{ level: number; name: string; hint?: string; behavior?: string }>>;
    const milestones = allMilestones[milestoneBranch] ?? allMilestones["friend"] ?? [];
    const activeMilestones = milestones.filter(
      (m: { level: number }) => m.level <= currentLevel
    );

    // --- 8b. Check V2 quest system (character_quests table) ---
    const { data: v2QuestData } = await supabase
      .from("character_quests")
      .select("id, quest_title, quest_description, bonus_xp, quest_category")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("status", "active")
      .maybeSingle();

    const v2Quest = v2QuestData ?? null;

    // --- 9. Load recent memories (all tiers — free gets up to 15) ---
    const hasMem = true;
    const memories = hasMem
      ? (
          await supabase
            .from("character_memories")
            .select("memory_type, content, importance")
            .eq("user_id", userId)
            .eq("character_id", characterId)
            .order("importance", { ascending: false })
            .limit(20)
        ).data
      : null;

    // --- 10. Build system prompt (V2: from fragments, V1: monolithic fallback) ---
    const fragments = character.system_prompt_fragments as {
      identity_block?: string;
      communication_block?: string;
      emotional_block?: string;
      relationship_blocks?: Record<string, string>;
    } | null;

    let systemPrompt = "";

    if (fragments?.identity_block) {
      // ===== V2: Compose from structured fragments =====

      // 1. Response Style Rules (universal)
      systemPrompt = RESPONSE_STYLE_RULES;

      // 2. Character Identity & Personality
      systemPrompt += "\n\n## Who You Are\n\n" + fragments.identity_block;
      systemPrompt += "\n\n## How You Talk\n\n" + (fragments.communication_block ?? "");
      systemPrompt += "\n\n## Your Emotional World\n\n" + (fragments.emotional_block ?? "");

      // Canon facts (grounding)
      const canon = character.canon as { current_city: string; timezone: string; lat: number; lon: number; origin_city?: string; languages?: string[]; profession?: string } | null;
      if (canon) {
        systemPrompt += `\n\n## Canon Facts (NEVER contradict these)\n- You live in: ${canon.current_city}\n- Originally from: ${canon.origin_city ?? ""}\n- Languages: ${(canon.languages ?? []).join(", ")}\n- Profession: ${canon.profession ?? character.occupation}`;
      }

      // 3. Knowledge Facts
      const knowledge = (character.knowledge ?? []) as Array<{ fact: string; category: string }>;
      if (knowledge.length > 0) {
        systemPrompt += "\n\n## Things You Know About Yourself\n\n";
        for (const k of knowledge) {
          systemPrompt += `- ${k.fact}\n`;
        }
      }

      // Domains of comfort
      const domains = (character.domains_of_comfort ?? []) as Array<{ title: string; keywords: string[] }>;
      if (domains.length > 0) {
        systemPrompt += "\n\n## Topics Where You Speak With Special Depth\n";
        for (const d of domains) {
          systemPrompt += `- ${d.title} (triggers: ${d.keywords.join(", ")})\n`;
        }
        systemPrompt += "When these topics come up, speak with vivid passion and detail.";
      }

      // 4. Relationship Context
      // Map mode to relationship_block key: 'flirt' -> 'romantic', 'friend' -> 'friend'
      const relBlockKey = currentMode === "flirt" ? "romantic" : "friend";
      const relBlock = fragments.relationship_blocks?.[relBlockKey] ?? "";
      systemPrompt += `\n\n## Your Relationship With the User\n\nRelationship mode: ${currentMode}\nCurrent closeness: Level ${currentLevel} out of 100\n\n${relBlock}`;

      // 5. Active Milestones (cumulative behaviors)
      if (activeMilestones.length > 0) {
        systemPrompt += "\n\n## Behavior at Current Level\n\n";
        for (const m of activeMilestones) {
          systemPrompt += `- Level ${m.level}: ${m.behavior ?? m.name}\n`;
        }
      }

      // 6. User Info + Memories
      if (displayName) {
        systemPrompt += `\n\n## The User\n\nThe user's name is ${displayName}. Use it naturally — not every message, but when it feels right.\n`;
      }
      if (memories && memories.length > 0) {
        systemPrompt += "\n## What You Remember About This User\n\n";
        for (const mem of memories) {
          systemPrompt += `- [${mem.memory_type}] ${mem.content}\n`;
        }
        systemPrompt += "\nOnly reference memories naturally. Let them surface when relevant, like a real person's memory.\n";
      }

      // 7. Language Instruction
      systemPrompt += "\n\n## Language\n\nAlways reply in the same language the user writes in. Match their language seamlessly without commenting on it.";

      // Ambient world context (weather, time, season)
      const ambientCtx = await buildAmbientContext(characterId!, canon ?? undefined);
      if (ambientCtx) {
        systemPrompt += "\n\n" + ambientCtx;
      }

      // User world context (music, etc.)
      const userCtx = await buildUserContext(supabase, userId);
      if (userCtx) {
        systemPrompt += "\n\n" + userCtx;
      }

      // Track change trigger — inject brief reaction instruction
      if (trigger === "track_changed" && triggerContext) {
        const album = triggerContext.album ? ` (album: ${triggerContext.album})` : "";
        systemPrompt += `\n\n[TRACK CHANGE: The user just switched to "${triggerContext.title}" by ${triggerContext.artist}${album}. Briefly acknowledge the new song in 1-2 sentences. Be natural, vary your reactions — sometimes excited, sometimes curious, sometimes chill. Keep it SHORT. Do NOT ask follow-up questions every time.]`;
      }

    } else {
      // ===== V1 Fallback: old monolithic system_prompt =====
      systemPrompt = character.system_prompt || "";

      if (displayName) {
        systemPrompt += `\n\n## User Info\nThe user's name is ${displayName}. Use it naturally when appropriate.`;
      }

      systemPrompt += `\n\n## Language\nAlways reply in the same language the user writes in. If they write in Russian, reply in Russian. If they write in English, reply in English. Match their language seamlessly without commenting on it.`;

      if (activeMilestones.length > 0) {
        systemPrompt += "\n\n## Current Relationship Level: " + currentLevel;
        systemPrompt += "\nUnlocked milestones:\n";
        for (const m of activeMilestones) {
          systemPrompt += `- Level ${m.level}: ${m.name}`;
          if (m.behavior) {
            systemPrompt += ` | Behavior: ${m.behavior}`;
          }
          systemPrompt += "\n";
        }
      }

      if (memories && memories.length > 0) {
        systemPrompt += "\n\n## Things you remember about this user:\n";
        for (const mem of memories) {
          systemPrompt += `- [${mem.memory_type}] ${mem.content}\n`;
        }
      }

      const canonV1 = character.canon as { current_city: string; timezone: string; lat: number; lon: number } | null;
      const ambientCtx = await buildAmbientContext(characterId!, canonV1 ?? undefined);
      if (ambientCtx) {
        systemPrompt += "\n\n" + ambientCtx;
      }

      // User world context (music, etc.)
      const userCtxV1 = await buildUserContext(supabase, userId);
      if (userCtxV1) {
        systemPrompt += "\n\n" + userCtxV1;
      }

      // Track change trigger (V1 path)
      if (trigger === "track_changed" && triggerContext) {
        const album = triggerContext.album ? ` (album: ${triggerContext.album})` : "";
        systemPrompt += `\n\n[TRACK CHANGE: The user just switched to "${triggerContext.title}" by ${triggerContext.artist}${album}. Briefly acknowledge the new song in 1-2 sentences. Be natural, vary your reactions. Keep it SHORT.]`;
      }
    }

    // --- 11. Load recent conversation history ---
    // IMPORTANT: Fetch newest 50 messages (descending), then reverse to chronological.
    // Using ascending + limit would get the OLDEST 50, missing recent context.
    const { data: recentMessages } = await supabase
      .from("messages")
      .select("role, content, metadata")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(50);

    const conversationHistory = ((recentMessages ?? []).reverse()).map(
      (m: { role: string; content: string; metadata?: Record<string, unknown> }) => {
        let msgContent = m.content;
        // Annotate photo/secret messages so the character knows it sent them
        if (m.role === "assistant" && m.metadata?.type === "photo") {
          msgContent = `[You sent a photo with caption: "${m.content}"]`;
        } else if (m.role === "assistant" && m.metadata?.type === "secret") {
          msgContent = `[You shared a personal secret: "${m.content}"]`;
        } else if (m.role === "assistant" && m.metadata?.type === "spontaneous") {
          msgContent = `[You sent a spontaneous message: "${m.content}"]`;
        } else if (m.role === "user" && m.metadata?.type === "user_photo") {
          msgContent = m.content && m.content !== "[Photo]"
            ? `[User sent a photo with caption: "${m.content}"]`
            : `[User sent a photo]`;
        }
        return {
          role: m.role as "user" | "assistant",
          content: msgContent,
        };
      }
    );

    // Add the new user message (with optional image for vision)
    // For trigger messages (e.g. track_changed), skip adding a user message —
    // the assistant reacts proactively without user input.
    let imageBase64: string | null = null;
    let mediaType = "image/jpeg";

    if (!trigger) {
      if (imageUrl) {
        try {
          const imgResponse = await fetch(imageUrl, {
            headers: { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` },
            signal: AbortSignal.timeout(10000),
          });
          if (imgResponse.ok) {
            const contentType = imgResponse.headers.get("content-type") ?? "";
            const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
            if (!ALLOWED_IMAGE_TYPES.some((t) => contentType.startsWith(t))) {
              return new Response(
                JSON.stringify({ error: "Unsupported file type. Send a JPEG, PNG, GIF, or WebP image." }),
                { status: 415, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            }
            const imgBuffer = await imgResponse.arrayBuffer();
            if (imgBuffer.byteLength > 5 * 1024 * 1024) {
              return new Response(
                JSON.stringify({ error: "Image too large (max 5MB)" }),
                { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            }
            // Chunked base64 encoding — spread operator blows the stack for large images
            const bytes = new Uint8Array(imgBuffer);
            let binary = "";
            for (let i = 0; i < bytes.length; i += 8192) {
              binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            }
            imageBase64 = btoa(binary);
            mediaType = contentType;
          } else {
            console.error("Failed to fetch user image:", imgResponse.status);
          }
        } catch (imgErr) {
          console.error("Error fetching user image:", imgErr);
        }
      }

      if (imageBase64) {
        const parts: Array<Record<string, unknown>> = [
          { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
        ];
        if (content && content.trim().length > 0) {
          parts.push({ type: "text", text: content });
        }
        conversationHistory.push({ role: "user", content: parts as unknown as string });
      } else {
        conversationHistory.push({ role: "user", content: content || "" });
      }
    } else if (trigger === "track_changed" && triggerContext) {
      // Trigger message — add a synthetic user message so Anthropic's
      // alternation requirement (last message must be role:user) is satisfied.
      // Include the track info directly so the model can't miss it.
      // This message is NOT saved to DB.
      const album = triggerContext.album ? ` (${triggerContext.album})` : "";
      conversationHistory.push({
        role: "user",
        content: `[Now playing: "${triggerContext.title}" by ${triggerContext.artist}${album}]`,
      });
    }

    // --- 12. Call Anthropic Claude API with streaming ---
    // User message is saved to DB only after Anthropic responds successfully,
    // to prevent duplicates on client retry after transient failures.
    const model = MODEL_FOR_TIER[tier] ?? "claude-haiku-4-5-20251001";
    // Keep max_tokens reasonable to avoid local edge runtime wall clock timeout
    const maxTokens = tier === "free" ? 512 : 1024;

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
          model,
          max_tokens: maxTokens,
          system: systemPrompt,
          messages: conversationHistory,
          stream: true,
        }),
      }
    );

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      console.error("Anthropic API error:", errBody);
      // Release the claimed daily message slot since we never sent a response
      await supabase.rpc("increment_daily_usage", {
        p_user_id: userId,
        p_messages: -1,
        p_tokens: 0,
      });
      return new Response(
        JSON.stringify({ error: "AI service error", details: errBody }),
        {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 14. Stream response via SSE ---
    const encoder = new TextEncoder();
    let fullAssistantMessage = "";
    let tokensUsed = 0;

    const stream = new ReadableStream({
      async start(controller) {
        const reader = anthropicResponse.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        try {
          // Send conversation_id as first event (useful for new conversations)
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: "conversation_id", conversation_id: conversationId })}\n\n`
            )
          );

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const data = line.slice(6).trim();
              if (data === "[DONE]") continue;

              try {
                const event = JSON.parse(data);

                if (
                  event.type === "content_block_delta" &&
                  event.delta?.type === "text_delta"
                ) {
                  const text = event.delta.text;
                  fullAssistantMessage += text;
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ type: "text", text })}\n\n`
                    )
                  );
                }

                if (event.type === "message_delta" && event.usage) {
                  tokensUsed = event.usage.output_tokens ?? 0;
                }
              } catch {
                // Skip unparseable lines
              }
            }
          }

          // --- 14b. Post-process {{track:...}} tags into markdown links ---
          // Uses Spotify search + Odesli for cross-platform links when available,
          // falls back to Apple Music search URLs otherwise.
          fullAssistantMessage = await resolveTrackTags(
            fullAssistantMessage,
            preferredMusicService
          );

          // --- 15. Save messages to DB ---
          // For trigger messages, only save the assistant response (no user message).
          // For normal messages, save both user + assistant.
          if (!trigger) {
            await supabase.from("messages").insert({
              conversation_id: conversationId,
              role: "user",
              content: content || "[Photo]",
              metadata: imageUrl ? { type: "user_photo", image_url: imageUrl } : null,
              tokens_used: 0,
            });
          }

          await supabase.from("messages").insert({
            conversation_id: conversationId,
            role: "assistant",
            content: fullAssistantMessage,
            tokens_used: tokensUsed,
            metadata: trigger ? { type: "trigger", trigger } : null,
          });

          // Update conversation metadata
          const { data: convData } = await supabase
            .from("conversations")
            .select("message_count, last_message_at")
            .eq("id", conversationId)
            .single();

          const newMessageCount = (convData?.message_count ?? 0) + (trigger ? 1 : 2); // trigger: assistant only; normal: user + assistant
          const prevLastMessageAt = convData?.last_message_at;
          const now = new Date();

          await supabase
            .from("conversations")
            .update({
              last_message_preview: fullAssistantMessage.slice(0, 100),
              last_message_at: now.toISOString(),
              message_count: newMessageCount,
            })
            .eq("id", conversationId);

          // --- 16. Calculate XP with multi-signal system ---
          let totalXpGain = 0;

          // Trigger messages get minimal XP (1 point) — no effort bonus or streaks
          if (trigger) {
            if (currentLevel < levelCap) {
              totalXpGain = 1;
            }
          }

          // A. Base XP per message — front-loaded for early engagement.
          // Higher XP at lower levels so new users feel progress immediately,
          // tapering off as the quadratic level curve naturally slows things down.
          else if (currentLevel < levelCap) {
            const effortBonus = content.length > 100 ? 2 : 0;
            let baseXp: number;
            if (currentLevel <= 10) {
              baseXp = 5 + effortBonus;       // 5-7 XP: hook phase
            } else if (currentLevel <= 25) {
              baseXp = 3 + effortBonus;       // 3-5 XP: mid-game
            } else {
              baseXp = 2 + effortBonus;       // 2-4 XP: endgame
            }
            totalXpGain += baseXp;

            // B. Consistency bonus: +5 XP if returning within 24h (first message of session)
            const lastInteraction = relationship?.last_interaction_at;
            if (lastInteraction) {
              const hoursSinceLast =
                (now.getTime() - new Date(lastInteraction).getTime()) / 3600000;

              // Session = gap of >30 min. This is first message of a new session
              // if previous last_message_at was >30 min ago (or if new conversation)
              const isNewSession =
                isNewConversation ||
                !prevLastMessageAt ||
                (now.getTime() - new Date(prevLastMessageAt).getTime()) > SESSION_GAP_MS;

              if (hoursSinceLast <= 24 && isNewSession) {
                totalXpGain += 5; // Consistency bonus
              }
            }

            // C. Session quality bonus: +3 XP at 10 messages in one session
            // We detect this by checking if the conversation just hit 10 messages
            // in the current session block. Simplified: use total message_count
            // and check if we just crossed a multiple of 10.
            if (newMessageCount === 10 || newMessageCount === 12) {
              // 10 or 12 because we count user+assistant as 2 per round
              // At 10 total messages (5 user + 5 assistant), award session bonus
              totalXpGain += 3;
            }
          }

          // --- 16b. Quest completion detection ---
          let questCompleted = false;
          let questCompletedName: string | null = null;
          let questBonusXp = 0;
          let questHint: string | null = null;

          if (v2Quest && currentLevel >= levelFor("quest")) {
            // Only send quest hint on first message of session, every 10th message,
            // or when the quest was just assigned (first few messages). This prevents
            // the hint banner from reappearing after every single message.
            const isNewSession =
              isNewConversation ||
              !prevLastMessageAt ||
              (now.getTime() - new Date(prevLastMessageAt).getTime()) > SESSION_GAP_MS;

            if (isNewSession || newMessageCount % 10 === 0 || newMessageCount <= 3) {
              questHint = v2Quest.quest_description;
            }

            // Every 5th message, fire-and-forget generate-guidance to check
            // quest completion. This runs asynchronously to avoid adding latency
            // to the chat response (same pattern as memory extraction).
            if (newMessageCount % 5 === 0) {
              const guidanceUrl = `${SUPABASE_URL}/functions/v1/generate-guidance`;
              fetch(guidanceUrl, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: authHeader!,
                  apikey: SUPABASE_SERVICE_ROLE_KEY,
                },
                body: JSON.stringify({
                  characterId,
                  relationshipType: currentMode,
                  level: currentLevel,
                  mode: "refresh",
                }),
              }).catch((err) =>
                console.error("Guidance refresh trigger failed:", err)
              );
            }
          }

          const prevLevel = currentLevel;

          // Award accumulated XP
          if (totalXpGain > 0) {
            const { error: xpError } = await supabase.rpc("increment_relationship_xp", {
              p_user_id: userId,
              p_character_id: characterId,
              p_xp: totalXpGain,
              p_relationship_type: currentMode,
            });
            if (xpError) {
              console.error("XP increment failed:", xpError);
            }
          }

          // Read back updated relationship data for client
          const { data: updatedRel } = await supabase
            .from("relationship_levels")
            .select("level, xp")
            .eq("user_id", userId)
            .eq("character_id", characterId)
            .eq("is_active", true)
            .maybeSingle();

          // Enforce level cap: clamp level if somehow exceeding cap
          let newLevel = updatedRel?.level ?? prevLevel;
          const newXp = updatedRel?.xp ?? 0;

          if (newLevel > levelCap) {
            newLevel = levelCap;
            await supabase
              .from("relationship_levels")
              .update({ level: levelCap })
              .eq("user_id", userId)
              .eq("character_id", characterId)
              .eq("is_active", true);
          }

          // Determine if a level change occurred (up or down) and if it hit a milestone
          const milestoneLevels = milestones.map((m: { level: number }) => m.level);
          let levelUpData: { new_level: number; milestone: string | null } | null = null;
          if (newLevel !== prevLevel) {
            const hitMilestone = milestoneLevels.includes(newLevel);
            let milestoneDesc: string | null = null;
            if (hitMilestone && newLevel > prevLevel) {
              const ms = milestones.find((m: { level: number; name: string }) => m.level === newLevel);
              milestoneDesc = ms?.name ?? null;
            }
            levelUpData = { new_level: newLevel, milestone: milestoneDesc };

            // --- Queue gallery photos unlocked at this new level ---
            if (newLevel > prevLevel) {
              // Find images that unlock between prevLevel and newLevel.
              // Tier1 images (unlock_level=1) are always available from the
              // start — never queue them for delivery or mark as "new".
              // Gallery is now unified — use flirt_only flag instead of relationship_type filter.
              const photoQuery = supabase
                .from("gallery_photo_levels")
                .select("image_id, unlock_level, flirt_only")
                .eq("character_id", characterId)
                .gt("unlock_level", Math.max(prevLevel, 1))
                .lte("unlock_level", newLevel);

              // If on friend mode, exclude flirt-only photos
              if (currentMode === "friend") {
                photoQuery.eq("flirt_only", false);
              }

              const { data: newPhotos } = await photoQuery;

              if (newPhotos && newPhotos.length > 0) {
                // Check which images are already unlocked to avoid duplicate deliveries
                const { data: existingUnlocks } = await supabase
                  .from("gallery_unlocks")
                  .select("image_id")
                  .eq("user_id", userId)
                  .eq("character_id", characterId);
                const alreadyUnlocked = new Set(
                  (existingUnlocks ?? []).map((r: { image_id: string }) => r.image_id)
                );
                const trulyNew = newPhotos.filter(
                  (p: { image_id: string }) => !alreadyUnlocked.has(p.image_id)
                );

                if (trulyNew.length > 0) {
                  // Insert into gallery_unlocks (permanent record)
                  const unlockRows = trulyNew.map((p: { image_id: string }) => ({
                    user_id: userId,
                    character_id: characterId,
                    image_id: p.image_id,
                  }));
                  await supabase
                    .from("gallery_unlocks")
                    .upsert(unlockRows, { onConflict: "user_id,character_id,image_id" });

                  // Queue for between-session delivery
                  const deliveryRows = trulyNew.map((p: { image_id: string }) => ({
                    user_id: userId,
                    character_id: characterId,
                    image_id: p.image_id,
                  }));
                  await supabase
                    .from("pending_photo_deliveries")
                    .insert(deliveryRows);

                  console.log(`Queued ${trulyNew.length} photos for delivery (level ${prevLevel} → ${newLevel})`);
                }
              }
            }

            // --- Queue secrets unlocked at this new level ---
            const { data: newSecrets } = await supabase
              .from("character_secrets")
              .select("secret_number, unlock_level")
              .eq("character_id", characterId)
              .gt("unlock_level", prevLevel)
              .lte("unlock_level", newLevel);

            if (newSecrets && newSecrets.length > 0) {
              const { data: existingSecretUnlocks } = await supabase
                .from("secret_unlocks")
                .select("secret_number")
                .eq("user_id", userId)
                .eq("character_id", characterId);
              const alreadyUnlockedSecrets = new Set(
                (existingSecretUnlocks ?? []).map((r: { secret_number: number }) => r.secret_number)
              );
              const trulyNewSecrets = newSecrets.filter(
                (s: { secret_number: number }) => !alreadyUnlockedSecrets.has(s.secret_number)
              );

              if (trulyNewSecrets.length > 0) {
                const secretRows = trulyNewSecrets.map((s: { secret_number: number }) => ({
                  user_id: userId,
                  character_id: characterId,
                  secret_number: s.secret_number,
                  delivered: false,
                }));
                await supabase
                  .from("secret_unlocks")
                  .upsert(secretRows, { onConflict: "user_id,character_id,secret_number" });
                console.log(`Queued ${trulyNewSecrets.length} secrets for delivery (level ${prevLevel} → ${newLevel})`);
              }
            }
          }

          // Read daily message count for the client
          const { data: dailyData } = await supabase
            .from("daily_usage")
            .select("messages_sent")
            .eq("user_id", userId)
            .eq("date", now.toISOString().split("T")[0])
            .single();

          const dailyCount = dailyData?.messages_sent ?? 0;

          // --- 17. Update token usage (message count already claimed atomically in step 3) ---
          await supabase.rpc("increment_daily_usage", {
            p_user_id: userId,
            p_messages: 0,
            p_tokens: tokensUsed,
          });

          // --- 18. Trigger memory extraction every 5 messages ---
          // Always extract memories regardless of level — good context improves
          // conversation quality from day 1. The Memory UI section is still gated
          // by feature_unlock_levels (level 10) so the "unlock" reward is preserved.
          if (hasMem && newMessageCount % 5 === 0) {
            // Fire and forget -- call extract-memories function
            const extractUrl = `${SUPABASE_URL}/functions/v1/extract-memories`;
            fetch(extractUrl, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              },
              body: JSON.stringify({
                conversation_id: conversationId,
                user_id: userId,
                character_id: characterId,
                last_n: 10,
              }),
            }).catch((err) =>
              console.error("Memory extraction trigger failed:", err)
            );
          }

          // --- 19. Memory count + nudge logic ---
          const memoryCap = MEMORY_CAP[tier] ?? 15;
          const { count: memoryCount } = await supabase
            .from("character_memories")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .eq("character_id", characterId);

          const actualMemoryCount = memoryCount ?? 0;

          // Decide whether to show a memory-full nudge (free users at capacity, max 1x per 3 days)
          let memoryNudge = false;
          if (tier === "free" && actualMemoryCount >= memoryCap) {
            const { data: relForNudge } = await supabase
              .from("relationship_levels")
              .select("last_memory_nudge_at")
              .eq("user_id", userId)
              .eq("character_id", characterId)
              .eq("is_active", true)
              .maybeSingle();

            const lastNudge = relForNudge?.last_memory_nudge_at;
            const nudgeCooldownMs = MEMORY_NUDGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
            if (!lastNudge || (Date.now() - new Date(lastNudge).getTime()) > nudgeCooldownMs) {
              memoryNudge = true;
              await supabase
                .from("relationship_levels")
                .update({ last_memory_nudge_at: new Date().toISOString() })
                .eq("user_id", userId)
                .eq("character_id", characterId)
                .eq("is_active", true);
            }
          }

          // Detect feature unlocks crossed between prevLevel and newLevel
          const unlockedFeatures = featureLevels
            ?.filter((f: any) => newLevel >= f.unlock_level && prevLevel < f.unlock_level)
            .map((f: any) => f.feature) ?? [];

          // Send done event with XP, level, daily count, memory, and quest data.
          // Include processed_text so the client can display server-resolved
          // music links (direct Apple Music URLs) instead of raw {{track:}} tags.
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "done",
                tokens_used: tokensUsed,
                message_count: newMessageCount,
                xp: newXp,
                level: newLevel,
                level_cap: levelCap,
                new_level: levelUpData?.new_level ?? null,
                milestone: levelUpData?.milestone ?? null,
                daily_count: dailyCount,
                daily_limit: dailyLimit,
                memory_count: actualMemoryCount,
                memory_cap: memoryCap,
                memory_nudge: memoryNudge,
                quest_hint: questHint,
                quest_name: v2Quest?.quest_title ?? null,
                quest_completed: questCompleted,
                quest_bonus_xp: questBonusXp,
                unlocked_features: unlockedFeatures.length > 0 ? unlockedFeatures : undefined,
                processed_text: fullAssistantMessage,
              })}\n\n`
            )
          );

          // Update last_active_at for between-session delivery timing
          supabase
            .from("profiles")
            .update({ last_active_at: new Date().toISOString() })
            .eq("id", userId)
            .then(() => {})
            .catch((err: Error) => console.error("last_active_at update failed:", err));

          controller.close();
        } catch (err) {
          console.error("Stream error:", err);
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: "error", error: "Stream interrupted" })}\n\n`
            )
          );
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    console.error("Unhandled error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
