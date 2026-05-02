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

    let batchCharacterIds: string[] | null = null;
    let integrationDataType: string | null = null;

    if (req.method === "POST") {
      try {
        const body = await req.json();
        if (body.action === "say_hi") {
          action = "say_hi";
        } else if (body.action === "dashboard") {
          action = "dashboard";
        } else if (body.action === "batch_thoughts") {
          action = "batch_thoughts";
          batchCharacterIds = body.character_ids ?? [];
        } else if (body.action === "integration_data") {
          action = "integration_data";
          integrationDataType = body.type ?? "calendar";
        }
        if (body.character_id) {
          characterIdOverride = body.character_id;
        }
      } catch {
        // GET or empty body — use defaults
      }
    }

    // --- Batch thoughts: generate one thought per character in a single Claude call ---
    if (action === "batch_thoughts" && batchCharacterIds?.length) {
      return await handleBatchThoughts(supabase, userId, batchCharacterIds);
    }

    // --- Integration data: return fresh data for integration popups ---
    if (action === "integration_data" && integrationDataType) {
      return await handleIntegrationData(supabase, userId, integrationDataType);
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
        .is("archived_at", null)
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

    if (action === "dashboard") {
      return await handleDashboard({
        character,
        personalityTraits,
        commStyle,
        memoryBullets,
        conversationContext,
        languageHint,
        userName,
        timeOfDay,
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

// ── Dashboard content ─────────────────────────────────────

async function handleDashboard(ctx: ContentContext): Promise<Response> {
  const systemPrompt = `You are ${ctx.character.name}, a close companion to ${ctx.userName}.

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

It's currently ${ctx.timeOfDay} for ${ctx.userName}.
${ctx.languageHint}`;

  const userPrompt = `Generate dashboard content for ${ctx.character.name}'s home screen card. Return a JSON object with these fields:

1. "mood" — one of: curious, warm, playful, dreamy, melancholic, thoughtful. Pick the mood that fits ${ctx.character.name}'s current vibe given the time of day and recent conversation.

2. "today_activity" — a short phrase (max 40 chars) describing what ${ctx.character.name} is doing right now. Be specific and vivid, tied to their occupation/interests. Examples: "Editing photos from Lisbon", "Reading about deep sea creatures", "Sketching at a cafe in Shibuya". Stay in character.

3. "thought" — a short casual thought (max 50 chars) that ${ctx.character.name} has about ${ctx.userName} right now. Like a text you'd send a close friend. No emojis.

Return ONLY valid JSON, nothing else:
{"mood": "...", "today_activity": "...", "thought": "..."}`;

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
        max_tokens: 200,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    }
  );

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("[widget-content] Dashboard Anthropic error:", errBody);
    return errorResponse("AI service error", 502);
  }

  const anthropicData = await anthropicResponse.json();
  const rawText = anthropicData.content?.[0]?.text ?? "{}";

  try {
    const cleaned = rawText
      .replace(/```json?\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    const parsed = JSON.parse(cleaned);

    const VALID_MOODS = ["curious", "warm", "playful", "dreamy", "melancholic", "thoughtful"];
    const mood = VALID_MOODS.includes(parsed.mood) ? parsed.mood : "warm";
    const todayActivity = (parsed.today_activity ?? "").slice(0, 60);
    const thought = (parsed.thought ?? "").slice(0, 80);

    console.log(
      `[widget-content] Dashboard: ${ctx.character.name} mood=${mood} activity="${todayActivity}"`
    );

    return jsonResponse({
      type: "dashboard",
      characterName: ctx.character.name,
      mood,
      today_activity: todayActivity,
      thought,
    });
  } catch (parseError) {
    console.error("[widget-content] Dashboard parse failed:", parseError, "Raw:", rawText);
    return jsonResponse({
      type: "dashboard",
      characterName: ctx.character.name,
      mood: "warm",
      today_activity: "",
      thought: "",
    });
  }
}

// ── Batch thoughts ────────────────────────────────────────

async function handleBatchThoughts(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  characterIds: string[],
): Promise<Response> {
  // Cap at 10 characters to keep the request reasonable
  const ids = characterIds.slice(0, 10);

  // Load profile for timezone and display name
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, timezone")
    .eq("id", userId)
    .single();

  const userName = profile?.display_name ?? "friend";
  const localHour = getLocalHour(profile?.timezone ?? null);
  const timeOfDay = getTimeOfDay(localHour);

  // Load all characters in one query
  const { data: characters } = await supabase
    .from("characters")
    .select("id, name, occupation, voice_style, tags, personality, system_prompt_fragments")
    .in("id", ids);

  if (!characters?.length) {
    return jsonResponse({ thoughts: {} });
  }

  // Load memories and last messages for all characters in parallel
  const [memoriesResult, conversationsResult] = await Promise.all([
    supabase
      .from("character_memories")
      .select("character_id, memory_type, content")
      .eq("user_id", userId)
      .in("character_id", ids)
      .is("archived_at", null)
      .order("importance", { ascending: false })
      .limit(50),
    supabase
      .from("conversations")
      .select("id, character_id, last_message_at")
      .eq("user_id", userId)
      .in("character_id", ids)
      .order("last_message_at", { ascending: false }),
  ]);

  // Group memories per character (max 5 each)
  const memoryMap: Record<string, string[]> = {};
  for (const m of (memoriesResult.data ?? []) as { character_id: string; memory_type: string; content: string }[]) {
    if (!memoryMap[m.character_id]) memoryMap[m.character_id] = [];
    if (memoryMap[m.character_id].length < 5) {
      memoryMap[m.character_id].push(`[${m.memory_type}] ${m.content}`);
    }
  }

  // Find one conversation per character for last messages
  const convMap: Record<string, string> = {};
  for (const c of (conversationsResult.data ?? []) as { id: string; character_id: string }[]) {
    if (!convMap[c.character_id]) convMap[c.character_id] = c.id;
  }

  // Load last 3 messages per conversation
  const convIds = Object.values(convMap);
  const messageMap: Record<string, { role: string; content: string }[]> = {};
  if (convIds.length > 0) {
    const { data: allMessages } = await supabase
      .from("messages")
      .select("conversation_id, role, content")
      .in("conversation_id", convIds)
      .in("role", ["user", "assistant"])
      .order("created_at", { ascending: false })
      .limit(convIds.length * 3);

    // Group by conversation_id, keep max 3
    const tempMap: Record<string, { role: string; content: string }[]> = {};
    for (const m of (allMessages ?? []) as { conversation_id: string; role: string; content: string }[]) {
      if (!tempMap[m.conversation_id]) tempMap[m.conversation_id] = [];
      if (tempMap[m.conversation_id].length < 3) {
        tempMap[m.conversation_id].push({ role: m.role, content: m.content.slice(0, 100) });
      }
    }
    // Map back to character_id
    for (const [charId, convId] of Object.entries(convMap)) {
      if (tempMap[convId]) {
        messageMap[charId] = tempMap[convId].reverse();
      }
    }
  }

  // Detect language from user messages
  const allUserText = Object.values(messageMap)
    .flat()
    .filter(m => m.role === "user")
    .map(m => m.content)
    .join(" ")
    .slice(0, 300);
  const hasCyrillic = /[\u0400-\u04FF]/.test(allUserText);
  const languageHint = hasCyrillic
    ? "Write ALL thoughts in Russian."
    : "Write in English.";

  // Build character descriptions for prompt
  // deno-lint-ignore no-explicit-any
  const charDescriptions = characters.map((c: any) => {
    const traits = (c.personality as { core_traits?: string[] } | null)?.core_traits ?? [];
    const memories = memoryMap[c.id]?.join("; ") ?? "none";
    const lastMsgs = messageMap[c.id]
      ?.map(m => `${m.role === "user" ? userName : c.name}: ${m.content}`)
      .join(" | ") ?? "none";

    return `- ${c.id}: "${c.name}" (${c.occupation ?? "creative"}, ${traits.join("/") || "friendly"}). ` +
      `Memories: ${memories}. Last msgs: ${lastMsgs}`;
  }).join("\n");

  const systemPrompt = `Generate a short thought for each AI character below, as if they're texting their close friend ${userName} during the ${timeOfDay}.
Each thought should be in the character's unique voice, casual, max 50 chars. Reference memories or conversation when possible. No emojis. No quotes.
${languageHint}`;

  const userPrompt = `Characters:\n${charDescriptions}\n\nReturn ONLY a JSON object mapping character_id to thought string:\n{"id1": "thought1", "id2": "thought2", ...}`;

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
        max_tokens: 600,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    }
  );

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("[widget-content] Batch thoughts Anthropic error:", errBody);
    return jsonResponse({ thoughts: {} });
  }

  const anthropicData = await anthropicResponse.json();
  const rawText = anthropicData.content?.[0]?.text ?? "{}";

  try {
    const cleaned = rawText
      .replace(/```json?\n?/g, "")
      .replace(/```\n?/g, "")
      .trim();
    const parsed = JSON.parse(cleaned);

    // Validate and cap
    const thoughts: Record<string, string> = {};
    for (const [id, thought] of Object.entries(parsed)) {
      if (typeof thought === "string" && thought.length > 0 && ids.includes(id)) {
        thoughts[id] = (thought as string).slice(0, 80);
      }
    }

    console.log(`[widget-content] Batch: ${Object.keys(thoughts).length} thoughts for ${ids.length} characters`);
    return jsonResponse({ thoughts });
  } catch (parseError) {
    console.error("[widget-content] Batch parse failed:", parseError, "Raw:", rawText);
    return jsonResponse({ thoughts: {} });
  }
}

// ── Integration Data Handler ──────────────────────────

async function handleIntegrationData(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  type: string,
): Promise<Response> {
  try {
    if (type === "calendar") {
      const { getCalendarContext } = await import("../_shared/google_calendar.ts");
      const ctx = await getCalendarContext(supabase, userId);
      if (!ctx) return jsonResponse({ error: "Calendar not available" }, 404);
      return jsonResponse(ctx);
    }

    if (type === "youtube") {
      const { getYouTubeContext } = await import("../_shared/youtube_context.ts");
      const ctx = await getYouTubeContext(supabase, userId);
      if (!ctx) return jsonResponse({ error: "YouTube not available" }, 404);
      return jsonResponse(ctx);
    }

    if (type === "twitch") {
      const { getTwitchContext } = await import("../_shared/twitch_context.ts");
      const ctx = await getTwitchContext(supabase, userId);
      if (!ctx) return jsonResponse({ error: "Twitch not available" }, 404);
      return jsonResponse(ctx);
    }

    if (type === "events") {
      const { findNearbyEvents } = await import("../_shared/concert_context.ts");
      const events = await findNearbyEvents(supabase, userId);
      if (!events) return jsonResponse({ error: "No events found" }, 404);
      return jsonResponse({ events });
    }

    return jsonResponse({ error: `Unknown type: ${type}` }, 400);
  } catch (err) {
    console.error(`[widget-content] integration_data error (${type}):`, err);
    return jsonResponse({ error: "Internal error" }, 500);
  }
}
