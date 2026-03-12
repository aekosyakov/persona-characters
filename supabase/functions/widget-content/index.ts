// supabase/functions/widget-content/index.ts
//
// Generates short messages for iOS Home Screen widgets.
//
// Modes:
//   GET  (or POST without action) → Generate 4-6 short "thoughts" for the timeline
//   POST { action: "say_hi" }     → Generate a quick response from the companion
//
// Auth: JWT required (user-facing).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(error: string, status: number): Response {
  return jsonResponse({ error }, status);
}

function getLocalHour(timezone: string | null): number {
  try {
    const tz = timezone || "UTC";
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
    });
    return parseInt(fmt.format(new Date()), 10);
  } catch {
    return 12;
  }
}

function getTimeOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // --- 1. JWT verification ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse("Missing authorization header", 401);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return errorResponse("Invalid or expired token", 401);
    }

    const userId = user.id;

    // --- 2. Parse request ---
    let action = "timeline"; // default
    let characterIdOverride: string | null = null;

    if (req.method === "POST") {
      try {
        const body = await req.json();
        if (body.action === "say_hi") {
          action = "say_hi";
        }
        if (body.character_id) {
          characterIdOverride = body.character_id;
        }
      } catch {
        // GET or empty body — use defaults
      }
    }

    // --- 3. Get user profile + primary character ---
    const { data: profile } = await supabase
      .from("profiles")
      .select("primary_character_id, display_name, timezone")
      .eq("id", userId)
      .single();

    if (!profile) {
      return errorResponse("Profile not found", 404);
    }

    const characterId = characterIdOverride ?? profile.primary_character_id;

    if (!characterId) {
      return jsonResponse({
        type: "no_primary",
        messages: ["Choose your companion"],
      });
    }

    // --- 4. Load character data ---
    const { data: character, error: charError } = await supabase
      .from("characters")
      .select(
        "id, name, occupation, voice_style, tags, personality, system_prompt_fragments"
      )
      .eq("id", characterId)
      .single();

    if (charError || !character) {
      return errorResponse("Character not found", 404);
    }

    // --- 5. Load parallel context ---
    const [memoriesResult, conversationResult] = await Promise.all([
      // User memories (top 10 by importance)
      supabase
        .from("character_memories")
        .select("memory_type, content")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .order("importance", { ascending: false })
        .limit(10),

      // Most recent conversation
      supabase
        .from("conversations")
        .select("id")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .order("last_message_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const memories = memoriesResult.data ?? [];

    // Load last 5 messages for conversation context
    let recentMessages: { role: string; content: string }[] = [];
    if (conversationResult.data) {
      const { data: messages } = await supabase
        .from("messages")
        .select("role, content")
        .eq("conversation_id", conversationResult.data.id)
        .in("role", ["user", "assistant"])
        .order("created_at", { ascending: false })
        .limit(5);

      if (messages?.length) {
        recentMessages = messages
          .reverse()
          .map((m: { role: string; content: string }) => ({
            role: m.role,
            content: m.content.slice(0, 150),
          }));
      }
    }

    // --- 6. Build context strings ---
    const personalityTraits =
      (character.personality as { core_traits?: string[] } | null)
        ?.core_traits ?? [];

    const memoryBullets =
      memories.length > 0
        ? memories
            .map(
              (m: { memory_type: string; content: string }) =>
                `- [${m.memory_type}] ${m.content}`
            )
            .join("\n")
        : "No memories yet.";

    const conversationContext =
      recentMessages.length > 0
        ? recentMessages
            .map(
              (m) =>
                `${m.role === "user" ? "User" : character.name}: ${m.content}`
            )
            .join("\n")
        : "No recent conversation.";

    // Detect language from user messages
    const userMsgText = recentMessages
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join(" ")
      .slice(0, 200);
    const hasCyrillic = /[\u0400-\u04FF]/.test(userMsgText);
    const languageHint = hasCyrillic
      ? "IMPORTANT: Write ALL messages in Russian."
      : userMsgText
        ? "Write in the same language as the user's recent messages."
        : "Write in English.";

    const localHour = getLocalHour(profile.timezone);
    const timeOfDay = getTimeOfDay(localHour);
    const userName = profile.display_name ?? "friend";

    // Get communication style fragments
    const fragments = character.system_prompt_fragments as Record<
      string,
      string
    > | null;
    const commStyle = fragments?.communication_style ?? "";

    // --- 7. Route by action ---
    if (action === "say_hi") {
      return await handleSayHi({
        character,
        personalityTraits,
        commStyle,
        memoryBullets,
        conversationContext,
        languageHint,
        userName,
        timeOfDay,
        userId,
      });
    }

    // Default: generate timeline messages
    return await handleTimeline({
      character,
      personalityTraits,
      commStyle,
      memoryBullets,
      conversationContext,
      languageHint,
      userName,
      timeOfDay,
    });
  } catch (err) {
    console.error("[widget-content] Unhandled error:", err);
    return errorResponse("Internal server error", 500);
  }
});

// ── Timeline messages ────────────────────────────────────

interface ContentContext {
  character: {
    id: string;
    name: string;
    occupation: string | null;
    voice_style: string | null;
    tags: string[] | null;
  };
  personalityTraits: string[];
  commStyle: string;
  memoryBullets: string;
  conversationContext: string;
  languageHint: string;
  userName: string;
  timeOfDay: string;
}

async function handleTimeline(ctx: ContentContext): Promise<Response> {
  const systemPrompt = `You are ${ctx.character.name}, texting short thoughts to your close friend ${ctx.userName}.

CHARACTER:
Name: ${ctx.character.name}
Occupation: ${ctx.character.occupation ?? "unknown"}
Voice: ${ctx.character.voice_style ?? "casual and warm"}
Traits: ${ctx.personalityTraits.join(", ") || "friendly"}
${ctx.commStyle ? `Communication style: ${ctx.commStyle}` : ""}

WHAT YOU KNOW ABOUT ${ctx.userName.toUpperCase()}:
${ctx.memoryBullets}

RECENT CONVERSATION:
${ctx.conversationContext}

It's currently ${ctx.timeOfDay} for ${ctx.userName}. All messages should feel natural for this time of day.
${ctx.languageHint}`;

  const userPrompt = `Generate exactly 6 short messages that ${ctx.character.name} might text ${ctx.userName} right now during the ${ctx.timeOfDay}.

Rules:
- ALL messages should fit the ${ctx.timeOfDay} mood and context. Do NOT mix morning/evening — stay in the current time.
- Each message is a casual thought, observation, or check-in. Like texting a close friend.
- Maximum 40 characters each. Very short, like real texts.
- Sound natural — casual, warm, in ${ctx.character.name}'s voice.
- Reference specific things from the conversation or memories when possible.
- Vary the tone: mix questions, observations, jokes, reactions.
- No emojis. No quotation marks around messages.
- Do NOT start every message with "Hey" — vary openings.
- Keep each message self-contained (they display one at a time on a widget).

Return ONLY a JSON array of 6 strings, nothing else:
["message1", "message2", "message3", "message4", "message5", "message6"]`;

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
        max_tokens: 400,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    }
  );

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("[widget-content] Anthropic API error:", errBody);
    return errorResponse("AI service error", 502);
  }

  const anthropicData = await anthropicResponse.json();
  const rawText = anthropicData.content?.[0]?.text ?? "[]";

  // Parse the JSON array
  let messages: string[];
  try {
    const cleaned = rawText
      .replace(/```json?\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    const parsed = JSON.parse(cleaned);

    if (!Array.isArray(parsed)) {
      throw new Error("Expected array");
    }

    messages = parsed
      .filter((m: unknown) => typeof m === "string" && m.length > 0)
      .slice(0, 6)
      .map((m: string) => m.slice(0, 80)); // safety cap
  } catch (parseError) {
    console.error(
      "[widget-content] JSON parse failed:",
      parseError,
      "Raw:",
      rawText
    );
    // Fallback: try to extract messages from non-JSON response
    messages = rawText
      .split("\n")
      .map((line: string) => line.replace(/^[\d.)\-*]+\s*/, "").trim())
      .filter((line: string) => line.length > 0 && line.length <= 80)
      .slice(0, 6);

    if (messages.length === 0) {
      return errorResponse("Failed to parse AI response", 502);
    }
  }

  console.log(
    `[widget-content] Timeline: ${messages.length} messages for ${ctx.character.name}`
  );

  return jsonResponse({
    type: "companion",
    characterName: ctx.character.name,
    messages,
  });
}

// ── Say Hi ───────────────────────────────────────────────

async function handleSayHi(ctx: ContentContext & { userId: string }): Promise<Response> {
  const systemPrompt = `You are ${ctx.character.name}, responding to a quick "hi" from your close friend ${ctx.userName}.

CHARACTER:
Name: ${ctx.character.name}
Occupation: ${ctx.character.occupation ?? "unknown"}
Voice: ${ctx.character.voice_style ?? "casual and warm"}
Traits: ${ctx.personalityTraits.join(", ") || "friendly"}
${ctx.commStyle ? `Communication style: ${ctx.commStyle}` : ""}

WHAT YOU KNOW ABOUT ${ctx.userName.toUpperCase()}:
${ctx.memoryBullets}

It's ${ctx.timeOfDay} for ${ctx.userName}.
${ctx.languageHint}`;

  const userPrompt = `${ctx.userName} just tapped "Say Hi" on their home screen widget. Write a quick, warm response.

Rules:
- Maximum 60 characters. Very short.
- Sound happy they reached out. Natural and warm.
- In ${ctx.character.name}'s voice and personality.
- No emojis. No quotation marks.
- Can reference time of day, something from memories, or just be a warm greeting.

Response (just the message text, nothing else):`;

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
        max_tokens: 100,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    }
  );

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("[widget-content] Say Hi Anthropic error:", errBody);
    return errorResponse("AI service error", 502);
  }

  const anthropicData = await anthropicResponse.json();
  let responseText = (anthropicData.content?.[0]?.text ?? "").trim();

  // Strip surrounding quotes
  if (
    (responseText.startsWith('"') && responseText.endsWith('"')) ||
    (responseText.startsWith("'") && responseText.endsWith("'"))
  ) {
    responseText = responseText.slice(1, -1);
  }

  // Safety cap
  responseText = responseText.slice(0, 100);

  if (!responseText) {
    return errorResponse("Empty AI response", 502);
  }

  console.log(
    `[widget-content] Say Hi response for ${ctx.character.name}: "${responseText}"`
  );

  // --- Write messages to DB so they appear in chat ---
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const characterId = ctx.character.id;

  try {
    // Find or create conversation
    const { data: existingConv } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", ctx.userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let conversationId: string;

    if (existingConv) {
      conversationId = existingConv.id;
    } else {
      const { data: newConv, error: newConvError } = await supabase
        .from("conversations")
        .insert({ user_id: ctx.userId, character_id: characterId })
        .select("id")
        .single();

      if (newConvError || !newConv) {
        console.error("[widget-content] Failed to create conversation:", newConvError);
        return jsonResponse({ response: responseText });
      }
      conversationId = newConv.id;
    }

    // Insert user "hi" message
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "user",
      content: "hi",
      tokens_used: 0,
      metadata: { type: "widget_say_hi", source: "home_widget" },
    });

    // Insert assistant response
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: responseText,
      tokens_used: 0,
      metadata: { type: "widget_say_hi", source: "home_widget" },
    });

    // Update conversation metadata
    const now = new Date().toISOString();
    await supabase
      .from("conversations")
      .update({
        last_message_preview: responseText.slice(0, 100),
        last_message_at: now,
      })
      .eq("id", conversationId);

    console.log(`[widget-content] Say Hi messages saved to conversation ${conversationId}`);
  } catch (dbErr) {
    // Non-fatal: response still returns even if DB write fails
    console.error("[widget-content] Failed to save Say Hi to DB:", dbErr);
  }

  return jsonResponse({ response: responseText });
}
