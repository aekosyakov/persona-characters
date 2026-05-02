// supabase/functions/generate-diary-entry/index.ts
// Generates AI diary entries from a character's POV about their relationship with a user.
// Two modes:
//   1. Batch mode (service-role auth): finds all eligible user+character pairs and generates entries
//   2. Single mode (JWT auth): generates one entry for the requesting user + specified character
// Auth: JWT for single mode, service-role for batch mode.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "../_shared/ambient_context.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface DiaryResult {
  id: string;
  entry_text: string;
  entry_date: string;
  day_number: number | null;
}

/**
 * Check if the request is authenticated with a service-role key.
 * Supports direct key comparison AND JWT role claim check (for gateway-proxied calls).
 */
function isServiceRole(authHeaderValue: string): boolean {
  if (authHeaderValue === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) return true;
  const t = authHeaderValue.replace("Bearer ", "");
  if (t) {
    try {
      const parts = t.split(".");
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
    const authHeader = req.headers.get("Authorization") ?? "";
    const _token = authHeader.replace("Bearer ", "");
    const isBatchMode = isServiceRole(authHeader);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Load diary unlock level from feature_unlock_levels table
    const { data: featureLevels } = await supabase
      .from("feature_unlock_levels")
      .select("feature, unlock_level");
    const diaryUnlockLevel = featureLevels?.find((r: { feature: string; unlock_level: number }) => r.feature === "diary")?.unlock_level ?? 25;

    // --- Batch mode: service-role triggers for all eligible pairs ---
    if (isBatchMode) {
      return await handleBatchMode(supabase, diaryUnlockLevel);
    }

    // --- Single mode: JWT user requests diary entry for a character ---
    const userClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check premium status
    const { data: profile } = await supabase
      .from("profiles")
      .select("subscription_tier, display_name")
      .eq("id", user.id)
      .single();

    if (!profile) {
      return new Response(
        JSON.stringify({ error: "Profile not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const isPremium = profile.subscription_tier === "plus" || profile.subscription_tier === "unlimited";
    if (!isPremium) {
      return new Response(
        JSON.stringify({ error: "Premium subscription required" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const characterId = body.characterId;
    if (!characterId) {
      return new Response(
        JSON.stringify({ error: "characterId is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check user's level meets diary unlock threshold
    const { data: relLevel } = await supabase
      .from("relationship_levels")
      .select("level")
      .eq("user_id", user.id)
      .eq("character_id", characterId)
      .maybeSingle();

    if ((relLevel?.level ?? 1) < diaryUnlockLevel) {
      return new Response(
        JSON.stringify({ error: "Diary unlocks at level " + diaryUnlockLevel }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const entry = await generateDiaryEntry(
      supabase,
      user.id,
      characterId,
      profile.display_name ?? "friend",
    );

    if (!entry) {
      return new Response(
        JSON.stringify({ error: "Could not generate diary entry" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ entry }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Unhandled error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// =============================================================================
// Batch mode: find eligible pairs and generate diary entries
// =============================================================================

async function handleBatchMode(supabase: ReturnType<typeof createClient>, diaryUnlockLevel: number) {
  // Find eligible pairs:
  // - Premium users
  // - last_diary_at IS NULL OR last_diary_at < now() - 3 days
  // - Relationship level >= diaryUnlockLevel
  // - Conversation has >= 10 messages
  //
  // NOTE: relationship_levels has no FK to profiles or conversations,
  // so we query them separately instead of using PostgREST joins.
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

  // Step 1: Get premium user IDs
  const { data: premiumProfiles, error: profileError } = await supabase
    .from("profiles")
    .select("id, display_name, subscription_tier")
    .in("subscription_tier", ["plus", "unlimited"]);

  if (profileError || !premiumProfiles || premiumProfiles.length === 0) {
    console.log("No premium users found:", profileError);
    return new Response(
      JSON.stringify({ processed: 0, generated: 0, errors: 0 }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const premiumUserIds = premiumProfiles.map((p: { id: string }) => p.id);
  const profileMap = new Map(
    premiumProfiles.map((p: { id: string; display_name: string | null }) => [p.id, p.display_name ?? "friend"])
  );

  // Step 2: Get eligible relationship_levels for premium users
  const { data: relationships, error: relError } = await supabase
    .from("relationship_levels")
    .select("user_id, character_id, level")
    .in("user_id", premiumUserIds)
    .gte("level", diaryUnlockLevel)
    .or(`last_diary_at.is.null,last_diary_at.lt.${threeDaysAgo}`);

  if (relError || !relationships || relationships.length === 0) {
    console.log("No eligible relationships:", relError);
    return new Response(
      JSON.stringify({ processed: 0, generated: 0, errors: 0 }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  let processed = 0;
  let generated = 0;
  let errors = 0;

  for (const row of relationships) {
    // Step 3: Check conversation exists with enough messages
    const { data: conv } = await supabase
      .from("conversations")
      .select("id, message_count")
      .eq("user_id", row.user_id)
      .eq("character_id", row.character_id)
      .maybeSingle();

    if (!conv || (conv.message_count ?? 0) < 10) continue;

    processed++;

    try {
      const entry = await generateDiaryEntry(
        supabase,
        row.user_id,
        row.character_id,
        profileMap.get(row.user_id) ?? "friend",
      );

      if (entry) {
        generated++;
      } else {
        errors++;
      }
    } catch (err) {
      console.error(`Error generating diary for ${row.user_id}/${row.character_id}:`, err);
      errors++;
    }
  }

  const summary = { processed, generated, errors };
  console.log("Diary generation summary:", JSON.stringify(summary));

  return new Response(
    JSON.stringify(summary),
    { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// =============================================================================
// Core: generate a single diary entry for a user+character pair
// =============================================================================

async function generateDiaryEntry(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  characterId: string,
  userName: string,
): Promise<DiaryResult | null> {
  // 1. Load character info
  const { data: character } = await supabase
    .from("characters")
    .select("name, system_prompt, canon")
    .eq("id", characterId)
    .single();

  if (!character) {
    console.error(`Character not found: ${characterId}`);
    return null;
  }

  // 2. Load conversation
  const { data: conv } = await supabase
    .from("conversations")
    .select("id, created_at, message_count")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();

  if (!conv) {
    console.error(`No conversation found for ${userId}/${characterId}`);
    return null;
  }

  // 3. Calculate day_number (days since first message)
  const firstMessageDate = new Date(conv.created_at);
  const now = new Date();
  const dayNumber = Math.max(1, Math.floor((now.getTime() - firstMessageDate.getTime()) / (1000 * 60 * 60 * 24)));

  // 4. Load recent messages (last 25)
  const { data: messages } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conv.id)
    .order("created_at", { ascending: false })
    .limit(25);

  const recentMessages = (messages ?? []).reverse();

  // 5. Load memories
  const { data: memories } = await supabase
    .from("character_memories")
    .select("id, memory_type, content, importance")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .is("archived_at", null)
    .order("importance", { ascending: false })
    .limit(15);

  const memoryList = memories ?? [];
  const memoryIds = memoryList.map((m: { id: string }) => m.id);

  // 6. Load previous diary entries (last 3, to avoid repetition)
  const { data: prevEntries } = await supabase
    .from("character_diary_entries")
    .select("entry_text, entry_date")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .order("entry_date", { ascending: false })
    .limit(3);

  // 7. Get ambient context
  const canon = (character as { canon?: { current_city: string; timezone: string } | null }).canon ?? null;
  const ambientCtx = await buildAmbientContext(characterId, canon ?? undefined);

  // 8. Build prompt
  const charContext = (character.system_prompt ?? "").slice(0, 800);
  const memorySummary = memoryList.length > 0
    ? memoryList.map((m: { content: string }) => `- ${m.content}`).join("\n")
    : "No memories stored yet.";

  const messageLog = recentMessages.length > 0
    ? recentMessages.map((m: { role: string; content: string }) => {
        const speaker = m.role === "user" ? userName : character.name;
        return `${speaker}: ${m.content.slice(0, 200)}`;
      }).join("\n")
    : "No recent messages.";

  const prevDiaryText = (prevEntries ?? []).length > 0
    ? (prevEntries ?? []).map((e: { entry_text: string; entry_date: string }) =>
        `[${e.entry_date}] ${e.entry_text}`
      ).join("\n\n")
    : "";

  const prompt = `You are writing a personal diary entry as ${character.name}.
You are NOT writing TO ${userName} — this is YOUR private diary about your life and relationship with ${userName}.

Your personality:
${charContext}

${ambientCtx ? `${ambientCtx}\n` : ""}Day ${dayNumber} of knowing ${userName}.

Things you know about ${userName}:
${memorySummary}

Recent conversation highlights:
${messageLog}
${prevDiaryText ? `\nYour previous diary entries (for continuity — don't repeat these):\n${prevDiaryText}` : ""}

Write a diary entry (3-5 sentences) reflecting on your recent interactions with ${userName}.
Include:
- Your genuine feelings and thoughts about the relationship
- Specific details from recent conversations (reference actual things discussed)
- Your character's unique voice, quirks, and perspective
- A mix of emotional reflection and specific observations
- Optionally reference your surroundings (weather, what you're doing in your city)

Write naturally, in first person. Use casual language as if writing in a personal journal.
You may use 1-2 emojis maximum. Do NOT start with "Dear diary" — just write naturally.
Do NOT use quotation marks around the entry.
${(() => {
    const userText = recentMessages
      .filter((m: { role: string }) => m.role === "user")
      .map((m: { content: string }) => m.content)
      .join(" ")
      .slice(0, 300);
    return /[\u0400-\u04FF]/.test(userText)
      ? "IMPORTANT: Write the diary entry in Russian — the user communicates in Russian."
      : userText ? "Write in the same language as the user's messages above." : "";
  })()}`;

  // 9. Call Claude Haiku
  const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 512,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!anthropicResponse.ok) {
    const errText = await anthropicResponse.text();
    console.error(`Haiku API error for diary ${userId}/${characterId}:`, errText);
    return null;
  }

  const result = await anthropicResponse.json();
  let entryText = (result.content?.[0]?.text ?? "").trim();

  if (!entryText) {
    console.error(`Empty Haiku response for diary ${userId}/${characterId}`);
    return null;
  }

  // Strip surrounding quotes if Claude added them
  if (
    (entryText.startsWith('"') && entryText.endsWith('"')) ||
    (entryText.startsWith("'") && entryText.endsWith("'"))
  ) {
    entryText = entryText.slice(1, -1);
  }

  // 10. Insert into character_diary_entries
  const today = new Date().toISOString().split("T")[0];

  const { data: inserted, error: insertError } = await supabase
    .from("character_diary_entries")
    .insert({
      user_id: userId,
      character_id: characterId,
      entry_text: entryText,
      entry_date: today,
      day_number: dayNumber,
      generated_from: {
        memory_ids: memoryIds,
        message_count: conv.message_count ?? recentMessages.length,
      },
    })
    .select("id, entry_text, entry_date, day_number")
    .single();

  if (insertError || !inserted) {
    console.error(`Diary insert error for ${userId}/${characterId}:`, insertError);
    return null;
  }

  // 11. Update last_diary_at on relationship_levels
  await supabase
    .from("relationship_levels")
    .update({ last_diary_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("character_id", characterId);

  console.log(`Generated diary entry for ${userId}/${characterId}: day ${dayNumber}`);

  return inserted as DiaryResult;
}
