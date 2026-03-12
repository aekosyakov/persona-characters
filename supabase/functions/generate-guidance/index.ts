// supabase/functions/generate-guidance/index.ts
// Generates AI-powered conversation hints and quests for Persona AI.
// Replaces generate-starters with a superset: hints + quests + quest completion detection.
//
// Modes:
//   "full"       → hints + quest (detail page load)
//   "hints_only" → hints only (chat open with no quest needed)
//   "refresh"    → hints + quest completion check (every 5th message)
//   "quest_only" → new quest only (level-up, quest skip)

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
  relationshipType?: string; // Now receives mode value ('friend'|'flirt') from client
  level?: number;
  mode: "full" | "hints_only" | "refresh" | "quest_only";
  currentHintTopics?: string[];
}

interface Hint {
  label: string;
  message: string;
  topic: string;
}

interface Quest {
  id: string;
  title: string;
  description: string;
  xp_bonus: number;
  difficulty: "easy" | "medium" | "deep";
  category: "discover" | "share" | "explore" | "challenge" | "emotional";
  completion_signal: string;
}

interface QuestStatus {
  completed: boolean;
  evidence: string;
  new_quest?: Quest;
}

interface GuidanceResponse {
  hints?: Hint[];
  quest?: Quest | null;
  quest_status?: QuestStatus;
}

/** Quest categories available by level range */
function questCategoriesForLevel(level: number): string[] {
  if (level <= 10) return ["discover", "share"];
  if (level <= 20) return ["discover", "share", "explore"];
  return ["discover", "share", "explore", "challenge", "emotional"];
}

/** Topic guidance by relationship level — uses character context to avoid generic suggestions */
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

    // Load quest unlock level from feature_unlock_levels table
    const { data: featureLevels } = await supabase
      .from("feature_unlock_levels")
      .select("feature, unlock_level");
    const questUnlockLevel = featureLevels?.find((r: any) => r.feature === "quest")?.unlock_level ?? 15;

    // --- 2. Parse request ---
    const body = (await req.json()) as GuidanceRequest;
    const { characterId, mode } = body;

    if (!characterId) {
      return errorResponse("characterId is required", 400);
    }
    if (!mode || !["full", "hints_only", "refresh", "quest_only"].includes(mode)) {
      return errorResponse("mode must be one of: full, hints_only, refresh, quest_only", 400);
    }

    const currentLevel = body.level ?? 1;
    const relType = body.relationshipType ?? "friend";
    const currentHintTopics = body.currentHintTopics ?? [];

    // If level is below quest unlock threshold, downgrade quest-related modes to hints_only.
    // Hints are still generated at ALL levels; only quest generation/assignment is gated.
    const questLocked = currentLevel < questUnlockLevel;

    // quest_only with locked quests: nothing to do — return empty response immediately
    if (questLocked && mode === "quest_only") {
      console.log(`[generate-guidance] Quest locked (level ${currentLevel} < ${questUnlockLevel}), skipping quest_only`);
      return jsonResponse({ quest: null });
    }

    const effectiveMode = questLocked && (mode === "full" || mode === "refresh")
      ? "hints_only"
      : mode;

    // --- 3. Load character data (V2 fields) ---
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
    const needsMessages = effectiveMode === "refresh" || effectiveMode === "full" || effectiveMode === "hints_only";
    const needsQuest = effectiveMode === "full" || effectiveMode === "refresh" || effectiveMode === "quest_only";
    const needsHints = effectiveMode !== "quest_only";

    // Fire parallel queries
    const [
      memoriesResult,
      conversationResult,
      activeQuestResult,
      completedQuestsResult,
    ] = await Promise.all([
      // User memories (top 20 by importance)
      supabase
        .from("character_memories")
        .select("memory_type, content")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .order("importance", { ascending: false })
        .limit(20),

      // Most recent conversation ID
      needsMessages
        ? supabase
            .from("conversations")
            .select("id")
            .eq("user_id", userId)
            .eq("character_id", characterId)
            .order("last_message_at", { ascending: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),

      // Active quest from character_quests
      needsQuest
        ? supabase
            .from("character_quests")
            .select("id, quest_id, quest_title, quest_description, bonus_xp, quest_category, difficulty, completion_signal")
            .eq("user_id", userId)
            .eq("character_id", characterId)
            .eq("status", "active")
            .maybeSingle()
        : Promise.resolve({ data: null }),

      // Last 10 completed quest IDs (for dedup)
      needsQuest
        ? supabase
            .from("character_quests")
            .select("quest_id")
            .eq("user_id", userId)
            .eq("character_id", characterId)
            .eq("status", "completed")
            .order("completed_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: null }),
    ]);

    const memories = memoriesResult.data ?? [];
    const activeQuest = activeQuestResult.data ?? null;
    const completedQuestIds = (completedQuestsResult.data ?? []).map(
      (q: { quest_id: string }) => q.quest_id
    );

    // Load recent messages if we have a conversation
    let recentMessages: { role: string; content: string }[] = [];
    if (needsMessages && conversationResult.data) {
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

    // --- 5b. Detect language from user messages or client locale ---
    const clientLocale = (body as Record<string, unknown>).locale as string | undefined;
    const userMsgText = recentMessages
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join(" ")
      .slice(0, 300);
    const isRussianMessages = /[\u0400-\u04FF]/.test(userMsgText);
    const isRussianLocale = clientLocale === "ru";
    const languageHint = (isRussianMessages || isRussianLocale)
      ? "IMPORTANT: Write ALL hints, labels, and quest descriptions in Russian — the user communicates in Russian."
      : userMsgText
        ? "Write in the same language as the user's recent messages."
        : "Write in English.";

    // --- 6. Build system prompt ---
    let systemPrompt = `# You are a guidance engine for Persona AI.

Your job is to generate conversation suggestions (hints) and engagement quests.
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
${conversationContext}`;

    // --- 7. Mode-specific instructions ---
    const allowedCategories = questCategoriesForLevel(currentLevel);
    const topicGuidance = topicGuidanceForLevel(currentLevel, character.name, character.occupation ?? "their profession");

    if (effectiveMode === "full") {
      systemPrompt += `

## YOUR TASK

Generate 3 conversation hints AND 1 quest.

HINT RULES:
- Each hint has a "label" (short 2-5 word display label), "message" (the EXACT text the user would type — first person, casual, like a real text message), "topic" (single keyword for dedup)
- The "message" must be written as if the USER is typing it. First person, casual, natural. NEVER write messages in third person or as instructions. The user IS the sender.
- BAD message examples: "Ask ${character.name} about her morning painting routine", "Inquire about their latest project", "Tell ${character.name} about your day"
- GOOD message examples: "Hey, did you paint anything cool this morning?", "How's that project going?", "My day was kinda wild, wanna hear about it?"
- Priority: conversation follow-ups > memory gaps > ${character.name}'s specific world (${character.occupation ?? "their life"}) > general small talk
- Topic guidance for level ${currentLevel}: ${topicGuidance}
- Every hint MUST reference a specific fact from the character knowledge above — not generic topics
- Messages should sound like a real person texting — casual, warm, natural
- Do NOT use emojis in messages
- Vary topics across hints
- ${languageHint}
${currentHintTopics.length > 0 ? `- Avoid these topics (already shown): ${currentHintTopics.join(", ")}` : ""}

QUEST RULES:
- Quest has: "id" (q_snake_case), "title" (short), "description" (one short sentence, max 12 words), "xp_bonus" (easy=5, medium=10, deep=15), "difficulty" ("easy"/"medium"/"deep"), "category" (one of: ${allowedCategories.join(", ")}), "completion_signal" (concrete instruction for what "done" looks like)
- quest_description MUST be one short sentence, max 12 words, direct instruction like "Ask ${character.name} about X"
- Quest MUST be about ${character.name}'s specific world — use their knowledge facts above, NOT generic topics
- Every quest MUST reference a specific fact from the character knowledge above
- NEVER generic topics: favorite color, music taste, dream vacation, emotional state, favorite food, childhood memory, morning routine — unless that is THIS character's documented specialty (e.g. a musician CAN get music quests)
- BAD examples: "Ask about their favorite song", "Share your dream vacation", "Discuss your emotions"
- GOOD examples: "Ask ${character.name} about their latest [specific project from knowledge]", "Find out what ${character.name} thinks about [specific topic from their occupation]"
- The "description" must be a direct instruction to the USER: "Ask ${character.name} about X" or "Tell ${character.name} about Y" — NOT a meta-description of the quest itself
- Quest must be achievable in a single conversation session
${completedQuestIds.length > 0 ? `- Avoid topics similar to these completed quests: ${completedQuestIds.join(", ")}` : ""}
${!activeQuest ? "" : "- There is already an active quest — generate a DIFFERENT one as backup."}

Return JSON:
{
  "hints": [
    { "label": "...", "message": "...", "topic": "..." },
    { "label": "...", "message": "...", "topic": "..." },
    { "label": "...", "message": "...", "topic": "..." }
  ],
  "quest": {
    "id": "q_...",
    "title": "...",
    "description": "...",
    "xp_bonus": 5,
    "difficulty": "easy",
    "category": "discover",
    "completion_signal": "..."
  }
}`;
    } else if (effectiveMode === "hints_only") {
      systemPrompt += `

## YOUR TASK

Generate 3 conversation hints only. No quest.

HINT RULES:
- Each hint has a "label" (short 2-5 word display label), "message" (the EXACT text the user would type — first person, casual, like a real text message), "topic" (single keyword for dedup)
- The "message" must be written as if the USER is typing it. First person, casual, natural. NEVER write messages in third person or as instructions. The user IS the sender.
- BAD message examples: "Ask ${character.name} about her morning painting routine", "Inquire about their latest project", "Tell ${character.name} about your day"
- GOOD message examples: "Hey, did you paint anything cool this morning?", "How's that project going?", "My day was kinda wild, wanna hear about it?"
- Priority: conversation follow-ups > memory gaps > ${character.name}'s specific world (${character.occupation ?? "their life"}) > general small talk
- Topic guidance for level ${currentLevel}: ${topicGuidance}
- Every hint MUST reference a specific fact from the character knowledge above — not generic topics
- Messages should sound like a real person texting — casual, warm, natural
- Do NOT use emojis in messages
- Vary topics across hints
- ${languageHint}
${currentHintTopics.length > 0 ? `- Avoid these topics (already shown): ${currentHintTopics.join(", ")}` : ""}

Return JSON:
{ "hints": [{ "label": "...", "message": "...", "topic": "..." }, ...] }`;
    } else if (effectiveMode === "refresh") {
      systemPrompt += `

## YOUR TASK

Generate 3 NEW conversation hints based on the latest conversation direction.
${activeQuest ? "Also check if the active quest has been completed." : ""}

HINT RULES:
- Each hint has a "label" (short 2-5 word display label), "message" (the EXACT text the user would type — first person, casual, like a real text message), "topic" (single keyword for dedup)
- The "message" must be written as if the USER is typing it. First person, casual, natural. NEVER write messages in third person or as instructions. The user IS the sender.
- BAD message examples: "Ask ${character.name} about her morning painting routine", "Inquire about their latest project", "Tell ${character.name} about your day"
- GOOD message examples: "Hey, did you paint anything cool this morning?", "How's that project going?", "My day was kinda wild, wanna hear about it?"
- Base hints on what was JUST discussed — follow-up angles, unexplored tangents related to ${character.name}'s world
- Topic guidance for level ${currentLevel}: ${topicGuidance}
- Every hint MUST reference a specific fact from the character knowledge above — not generic topics
- Messages should sound like a real person texting — casual, warm, natural
- Do NOT use emojis in messages
- Vary topics across hints
- ${languageHint}
${currentHintTopics.length > 0 ? `- Avoid these topics (already shown): ${currentHintTopics.join(", ")}` : ""}`;

      if (activeQuest) {
        systemPrompt += `

QUEST COMPLETION CHECK:
Active quest: "${activeQuest.quest_title}" — ${activeQuest.quest_description}
Completion signal: ${activeQuest.completion_signal}

Based on the recent messages, has this quest been completed?
Be slightly generous — if the user made a genuine attempt, count it.

If completed, also generate a NEW quest (different topic, appropriate difficulty).
Allowed categories: ${allowedCategories.join(", ")}
${completedQuestIds.length > 0 ? `Avoid topics similar to: ${completedQuestIds.join(", ")}` : ""}

Return JSON:
{
  "hints": [...],
  "quest_status": {
    "completed": true/false,
    "evidence": "brief explanation"
  }
}

If quest_status.completed is true, also include new_quest:
{
  "hints": [...],
  "quest_status": {
    "completed": true,
    "evidence": "...",
    "new_quest": {
      "id": "q_...", "title": "...", "description": "...",
      "xp_bonus": 5, "difficulty": "easy", "category": "discover",
      "completion_signal": "..."
    }
  }
}`;
      } else {
        systemPrompt += `

Return JSON:
{ "hints": [{ "label": "...", "message": "...", "topic": "..." }, ...] }`;
      }
    } else if (effectiveMode === "quest_only") {
      systemPrompt += `

## YOUR TASK

Generate 1 new quest only. No hints needed.

QUEST RULES:
- Quest has: "id" (q_snake_case), "title" (short), "description" (one short sentence, max 12 words), "xp_bonus" (easy=5, medium=10, deep=15), "difficulty" ("easy"/"medium"/"deep"), "category" (one of: ${allowedCategories.join(", ")}), "completion_signal" (concrete instruction for what "done" looks like)
- quest_description MUST be one short sentence, max 12 words, direct instruction like "Ask ${character.name} about X"
- Quest MUST be about ${character.name}'s specific world — use their knowledge facts above, NOT generic topics
- Every quest MUST reference a specific fact from the character knowledge above
- NEVER generic topics: favorite color, music taste, dream vacation, emotional state, favorite food, childhood memory, morning routine — unless that is THIS character's documented specialty
- BAD examples: "Ask about their favorite song", "Share your dream vacation", "Discuss your emotions"
- GOOD examples: "Ask ${character.name} about their latest [specific project from knowledge]", "Find out what ${character.name} thinks about [specific topic from their occupation]"
- The "description" must be a direct instruction to the USER: "Ask ${character.name} about X" or "Tell ${character.name} about Y" — NOT a meta-description of the quest itself
- Quest must be achievable in a single conversation session
${completedQuestIds.length > 0 ? `- Avoid topics similar to these completed quests: ${completedQuestIds.join(", ")}` : ""}

Return JSON:
{ "quest": { "id": "q_...", "title": "...", "description": "...", "xp_bonus": 5, "difficulty": "easy", "category": "discover", "completion_signal": "..." } }`;
    }

    // --- 8. Call Anthropic API (Haiku) ---
    console.log(`[generate-guidance] mode=${mode} effectiveMode=${effectiveMode} char=${characterId} level=${currentLevel} relType=${relType}`);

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
          max_tokens: 800,
          messages: [
            {
              role: "user",
              content: `Generate guidance now. Mode: ${effectiveMode}.`,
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

    // --- 9. Parse AI response ---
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

    // --- 10. Validate and sanitize response ---
    const response: GuidanceResponse = {};

    // Validate hints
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

    // Validate quest
    if (parsed.quest && typeof parsed.quest === "object") {
      const q = parsed.quest;
      if (q.id && q.title && q.description) {
        response.quest = {
          id: String(q.id).slice(0, 50),
          title: String(q.title).slice(0, 100),
          description: String(q.description).slice(0, 300),
          xp_bonus: [5, 10, 15].includes(q.xp_bonus) ? q.xp_bonus : 5,
          difficulty: ["easy", "medium", "deep"].includes(q.difficulty)
            ? q.difficulty
            : "easy",
          category: [
            "discover",
            "share",
            "explore",
            "challenge",
            "emotional",
          ].includes(q.category)
            ? q.category
            : "discover",
          completion_signal: String(q.completion_signal ?? "").slice(0, 300),
        };
      }
    }

    // Validate quest_status
    if (
      parsed.quest_status &&
      typeof parsed.quest_status === "object" &&
      effectiveMode === "refresh"
    ) {
      const qs = parsed.quest_status;
      response.quest_status = {
        completed: Boolean(qs.completed),
        evidence: String(qs.evidence ?? "").slice(0, 300),
      };

      // Validate new_quest inside quest_status
      if (qs.completed && qs.new_quest && typeof qs.new_quest === "object") {
        const nq = qs.new_quest;
        if (nq.id && nq.title && nq.description) {
          response.quest_status.new_quest = {
            id: String(nq.id).slice(0, 50),
            title: String(nq.title).slice(0, 100),
            description: String(nq.description).slice(0, 300),
            xp_bonus: [5, 10, 15].includes(nq.xp_bonus) ? nq.xp_bonus : 5,
            difficulty: ["easy", "medium", "deep"].includes(nq.difficulty)
              ? nq.difficulty
              : "easy",
            category: [
              "discover",
              "share",
              "explore",
              "challenge",
              "emotional",
            ].includes(nq.category)
              ? nq.category
              : "discover",
            completion_signal: String(nq.completion_signal ?? "").slice(0, 300),
          };
        }
      }
    }

    // --- 11. Side effects: persist quest changes to DB ---

    // 11a. If "full" mode and no active quest exists, assign the generated quest
    if (effectiveMode === "full" && !activeQuest && response.quest) {
      const q = response.quest;
      const { error: insertErr } = await supabase
        .from("character_quests")
        .insert({
          user_id: userId,
          character_id: characterId,
          relationship_type: relType,
          quest_id: q.id,
          quest_title: q.title,
          quest_description: q.description,
          quest_category: q.category,
          completion_signal: q.completion_signal,
          bonus_xp: q.xp_bonus,
          difficulty: q.difficulty,
          status: "active",
        });

      if (insertErr) {
        console.error("[generate-guidance] Quest insert error:", insertErr.message);
        // Non-fatal — still return the response, quest just won't persist
      } else {
        console.log(`[generate-guidance] Assigned quest ${q.id} to ${characterId}`);
      }
    }

    // 11b. If "quest_only" mode, assign the generated quest (skip/level-up scenario)
    if (effectiveMode === "quest_only" && response.quest) {
      const q = response.quest;
      const { error: insertErr } = await supabase
        .from("character_quests")
        .insert({
          user_id: userId,
          character_id: characterId,
          relationship_type: relType,
          quest_id: q.id,
          quest_title: q.title,
          quest_description: q.description,
          quest_category: q.category,
          completion_signal: q.completion_signal,
          bonus_xp: q.xp_bonus,
          difficulty: q.difficulty,
          status: "active",
        });

      if (insertErr) {
        console.error("[generate-guidance] Quest insert error:", insertErr.message);
      } else {
        console.log(`[generate-guidance] Assigned quest ${q.id} to ${characterId}`);
      }
    }

    // 11c. If "refresh" mode and quest completed, handle completion + new quest
    if (
      effectiveMode === "refresh" &&
      activeQuest &&
      response.quest_status?.completed
    ) {
      // Mark current quest as completed
      const { error: completeErr } = await supabase
        .from("character_quests")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
        })
        .eq("id", activeQuest.id);

      if (completeErr) {
        console.error("[generate-guidance] Quest complete error:", completeErr.message);
      } else {
        console.log(
          `[generate-guidance] Completed quest ${activeQuest.quest_id} for ${characterId}`
        );
      }

      // Award bonus XP
      const bonusXp = activeQuest.bonus_xp ?? 5;
      const { error: xpErr } = await supabase.rpc(
        "increment_relationship_xp",
        {
          p_user_id: userId,
          p_character_id: characterId,
          p_xp: bonusXp,
          p_relationship_type: relType,
        }
      );

      if (xpErr) {
        console.error("[generate-guidance] XP award error:", xpErr.message);
      } else {
        console.log(
          `[generate-guidance] Awarded ${bonusXp} bonus XP for quest ${activeQuest.quest_id}`
        );
      }

      // Assign new quest if generated
      if (response.quest_status.new_quest) {
        const nq = response.quest_status.new_quest;
        const { error: newQuestErr } = await supabase
          .from("character_quests")
          .insert({
            user_id: userId,
            character_id: characterId,
            relationship_type: relType,
            quest_id: nq.id,
            quest_title: nq.title,
            quest_description: nq.description,
            quest_category: nq.category,
            completion_signal: nq.completion_signal,
            bonus_xp: nq.xp_bonus,
            difficulty: nq.difficulty,
            status: "active",
          });

        if (newQuestErr) {
          console.error(
            "[generate-guidance] New quest insert error:",
            newQuestErr.message
          );
        } else {
          console.log(
            `[generate-guidance] Assigned new quest ${nq.id} to ${characterId}`
          );
        }
      }

      // Include completion info in response for Flutter to show toast
      response.quest_status.completed = true;
    }

    // --- 12. Return response ---
    console.log(
      `[generate-guidance] Success: hints=${response.hints?.length ?? 0} quest=${response.quest ? "yes" : "no"} quest_completed=${response.quest_status?.completed ?? false}`
    );

    return jsonResponse(response);
  } catch (err) {
    console.error("[generate-guidance] Unhandled error:", err);
    return errorResponse("Internal server error", 500);
  }
});
