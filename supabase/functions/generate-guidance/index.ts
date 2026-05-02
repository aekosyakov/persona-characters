// supabase/functions/generate-guidance/index.ts
// Generates AI-powered conversation hints for Persona AI.
//
// Modes:
//   "full"       → hints (detail page load)
//   "hints_only" → hints (chat open)
//   "refresh"    → new hints based on conversation direction (every 5th message)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface GuidanceRequest {
  characterId: string;
  relationshipType?: string;
  level?: number;
  mode: "full" | "hints_only" | "refresh" | "quest_only";
  currentHintTopics?: string[];
}

interface Hint {
  label: string;
  message: string;
  topic: string;
}

interface GuidanceResponse {
  hints?: Hint[];
}

/** Topic guidance by relationship level */
function topicGuidanceForLevel(level: number, characterName: string, occupation: string): string {
  if (level <= 10)
    return `Very casual get-to-know-you topics about ${characterName}'s daily life, their work as ${occupation}, simple questions about their day or routine. Keep it light and easy — like texting someone you just met.`;
  if (level <= 20)
    return `Moderate topics: ${characterName}'s experiences, opinions, what they enjoy about being ${occupation}, fun stories, personal preferences. Show genuine curiosity about their world.`;
  if (level <= 35)
    return `Deeper topics: ${characterName}'s personal values, meaningful memories, aspirations, what shaped them. Real conversations with mild vulnerability.`;
  return `Deep personal topics: ${characterName}'s fears, dreams, life philosophy, emotional experiences. Authentic vulnerability and trust.`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(error: string, status: number): Response {
  return jsonResponse({ error }, status);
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
    const body = (await req.json()) as GuidanceRequest;
    const { characterId, mode } = body;

    if (!characterId) {
      return errorResponse("characterId is required", 400);
    }

    // Accept legacy modes gracefully — quest_only returns empty, full/refresh treated as hints
    if (mode === "quest_only") {
      return jsonResponse({ hints: [] });
    }

    const currentLevel = body.level ?? 1;
    const relType = body.relationshipType ?? "friend";
    const currentHintTopics = body.currentHintTopics ?? [];

    // --- 3. Load character data ---
    const { data: character, error: charError } = await supabase
      .from("characters")
      .select(
        "id, name, occupation, voice_style, tags, knowledge, personality, system_prompt_fragments"
      )
      .eq("id", characterId)
      .single();

    if (charError || !character) {
      return errorResponse("Character not found", 404);
    }

    // --- 4. Load parallel data ---
    const [memoriesResult, conversationResult] = await Promise.all([
      supabase
        .from("character_memories")
        .select("memory_type, content")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .is("archived_at", null)
        .order("importance", { ascending: false })
        .limit(20),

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

    // Load recent messages if we have a conversation
    let recentMessages: { role: string; content: string }[] = [];
    if (conversationResult.data) {
      const { data: messages } = await supabase
        .from("messages")
        .select("role, content")
        .eq("conversation_id", conversationResult.data.id)
        .order("created_at", { ascending: false })
        .limit(10);

      if (messages && messages.length > 0) {
        recentMessages = messages
          .reverse()
          .map((m: { role: string; content: string }) => ({
            role: m.role,
            content: m.content.slice(0, 200),
          }));
      }
    }

    // --- 5. Extract character context ---
    const knowledge = (character.knowledge ?? []) as Array<{
      fact: string;
      category: string;
    }>;
    const personalityTraits = (character.personality as { core_traits?: string[] } | null)
      ?.core_traits ?? [];

    const knowledgeBullets = knowledge.map((k) => `- ${k.fact}`).join("\n");
    const memoryBullets =
      memories.length > 0
        ? memories
            .map(
              (m: { memory_type: string; content: string }) =>
                `- [${m.memory_type}] ${m.content}`
            )
            .join("\n")
        : "No memories yet — this is a new relationship.";

    const conversationContext =
      recentMessages.length > 0
        ? recentMessages
            .map(
              (m) =>
                `${m.role === "user" ? "User" : character.name}: ${m.content}`
            )
            .join("\n")
        : "No conversation yet.";

    // --- 5b. Detect language ---
    const clientLocale = (body as Record<string, unknown>).locale as string | undefined;
    const userMsgText = recentMessages
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join(" ")
      .slice(0, 300);
    const isRussianMessages = /[\u0400-\u04FF]/.test(userMsgText);
    const isRussianLocale = clientLocale === "ru";
    const languageHint = (isRussianMessages || isRussianLocale)
      ? "IMPORTANT: Write ALL hints and labels in Russian — the user communicates in Russian."
      : userMsgText
        ? "Write in the same language as the user's recent messages."
        : "Write in English.";

    // --- 6. Build system prompt ---
    const topicGuidance = topicGuidanceForLevel(currentLevel, character.name, character.occupation ?? "their profession");

    const isRefresh = mode === "refresh";

    const systemPrompt = `# You are a guidance engine for Persona AI.

Your job is to generate conversation suggestions (hints).
All output must be valid JSON. No markdown. No explanation. Just JSON.

## CHARACTER CONTEXT
Name: ${character.name}
Occupation: ${character.occupation ?? "unknown"}
Voice style: ${character.voice_style ?? "casual and warm"}
Core traits: ${personalityTraits.join(", ") || "friendly"}

Knowledge facts (things this character knows about themselves):
${knowledgeBullets || "No knowledge facts available."}

## USER CONTEXT
Relationship: ${relType}, Level ${currentLevel}
User memories (things this character remembers about the user):
${memoryBullets}

## RECENT CONVERSATION
${conversationContext}

## YOUR TASK

Generate 3 conversation hints.

HINT RULES:
- Each hint has a "label" (short 2-5 word display label), "message" (the EXACT text the user would type — first person, casual, like a real text message), "topic" (single keyword for dedup)
- The "message" must be written as if the USER is typing it. First person, casual, natural. NEVER write messages in third person or as instructions. The user IS the sender.
- BAD message examples: "Ask ${character.name} about her morning painting routine", "Inquire about their latest project", "Tell ${character.name} about your day"
- GOOD message examples: "Hey, did you paint anything cool this morning?", "How's that project going?", "My day was kinda wild, wanna hear about it?"
${isRefresh
  ? `- Base hints on what was JUST discussed — follow-up angles, unexplored tangents related to ${character.name}'s world`
  : `- Priority: conversation follow-ups > memory gaps > ${character.name}'s specific world (${character.occupation ?? "their life"}) > general small talk`}
- Topic guidance for level ${currentLevel}: ${topicGuidance}
- Every hint MUST reference a specific fact from the character knowledge above — not generic topics
- Messages should sound like a real person texting — casual, warm, natural
- Do NOT use emojis in messages
- Vary topics across hints
- ${languageHint}
${currentHintTopics.length > 0 ? `- Avoid these topics (already shown): ${currentHintTopics.join(", ")}` : ""}

Return JSON:
{ "hints": [{ "label": "...", "message": "...", "topic": "..." }, ...] }`;

    // --- 7. Call Anthropic API (Haiku) ---
    console.log(`[generate-guidance] mode=${mode} char=${characterId} level=${currentLevel} relType=${relType}`);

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
          messages: [
            {
              role: "user",
              content: `Generate 3 conversation hints now.`,
            },
          ],
          system: systemPrompt,
        }),
      }
    );

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      console.error("[generate-guidance] Anthropic API error:", errBody);
      return errorResponse("AI service error", 502);
    }

    const anthropicData = await anthropicResponse.json();
    const rawText = anthropicData.content?.[0]?.text ?? "{}";

    // --- 8. Parse AI response ---
    let parsed: GuidanceResponse;
    try {
      const cleaned = rawText
        .replace(/```json?\n?/g, "")
        .replace(/```\n?/g, "")
        .trim();
      parsed = JSON.parse(cleaned);
    } catch (parseError) {
      console.error(
        "[generate-guidance] JSON parse failed:",
        parseError,
        "Raw:",
        rawText
      );
      return errorResponse("Failed to parse AI response", 502);
    }

    // --- 9. Validate and sanitize ---
    const response: GuidanceResponse = {};

    if (parsed.hints && Array.isArray(parsed.hints)) {
      response.hints = parsed.hints
        .filter(
          (h: Partial<Hint>) =>
            h && typeof h.label === "string" && typeof h.message === "string"
        )
        .slice(0, 3)
        .map((h: Hint) => ({
          label: String(h.label).slice(0, 50),
          message: String(h.message).slice(0, 300),
          topic: String(h.topic ?? "general").slice(0, 30),
        }));
    }

    console.log(
      `[generate-guidance] Success: hints=${response.hints?.length ?? 0}`
    );

    return jsonResponse(response);
  } catch (err) {
    console.error("[generate-guidance] Unhandled error:", err);
    return errorResponse("Internal server error", 500);
  }
});
