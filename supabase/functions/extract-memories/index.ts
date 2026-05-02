// supabase/functions/extract-memories/index.ts
// Background memory extraction from recent conversation messages

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MEMORY_CAP } from "../_shared/config.ts";
import { normalizeTier } from "../_shared/normalize_tier.ts";
import { pickIdsToArchive, toEvictionCandidate } from "../_shared/memory_eviction.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface ExtractRequest {
  conversation_id: string;
  user_id: string;
  character_id: string;
  last_n?: number;
}

interface ExtractedMemory {
  memory_type: "fact" | "preference" | "event" | "emotion";
  content: string;
  importance: number;
}

interface InteractionSignals {
  emotional_depth: number;
  curiosity_about_character: number;
  effort_level: number;
}

interface ExtractedReminder {
  reminder_content: string;
  reminder_date: string;
}

/**
 * Check if the request is authenticated with a service-role key.
 * Supports direct key comparison AND JWT role claim check (for gateway-proxied calls).
 */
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

    // Use service role client for background processing
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // --- 1. Parse request ---
    const { conversation_id, user_id, character_id, last_n = 10 } =
      (await req.json()) as ExtractRequest;

    if (!conversation_id || !user_id || !character_id) {
      return new Response(
        JSON.stringify({
          error: "conversation_id, user_id, and character_id are required",
        }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // --- 2. Load last N messages ---
    const { data: messages, error: msgError } = await supabase
      .from("messages")
      .select("role, content, created_at")
      .eq("conversation_id", conversation_id)
      .order("created_at", { ascending: false })
      .limit(last_n);

    if (msgError || !messages || messages.length === 0) {
      return new Response(
        JSON.stringify({ extracted: 0, message: "No messages to process" }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // Reverse so they are in chronological order
    const chronologicalMessages = messages.reverse();

    // --- 3. Load user profile for tier-aware memory cap ---
    const { data: profile } = await supabase
      .from("profiles")
      .select("subscription_tier")
      .eq("id", user_id)
      .single();

    const tier = normalizeTier(profile?.subscription_tier);
    // After Memory v1 Task A, MEMORY_CAP is uniform 50 across tiers — but read
    // from the constant so future per-tier overrides flow through automatically.
    const maxMemories = MEMORY_CAP[tier] ?? MEMORY_CAP.free;

    // --- 4. Load existing ACTIVE memories (archived rows don't count toward
    // the cap and aren't candidates for dedup or eviction).
    // Pull the score-relevant columns up front so the eviction branch below
    // doesn't need a second round-trip.
    const { data: existingMemories } = await supabase
      .from("character_memories")
      .select("id, content, importance, created_at, used_count, last_used_at, pinned")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .is("archived_at", null)
      .is("reminder_date", null);

    const existingContents = new Set(
      (existingMemories ?? []).map((m: { content: string }) =>
        m.content.toLowerCase().trim()
      )
    );

    // --- 5. Load active relationship mode for signal XP ---
    const { data: relationship } = await supabase
      .from("relationship_levels")
      .select("mode")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .maybeSingle();

    const relationshipMode = (relationship?.mode as string) ?? "friend";

    // --- 6. Build transcript for Claude ---
    const transcript = chronologicalMessages
      .map(
        (m: { role: string; content: string }) =>
          `${m.role === "user" ? "User" : "Character"}: ${m.content}`
      )
      .join("\n");

    // --- 7. Call Claude Haiku to extract memories + interaction signals ---
    // Format existing memories for deduplication context
    const existingList = (existingMemories ?? [])
      .map((m: { content: string }) => `- ${m.content}`)
      .join("\n");

    const todayISO = new Date().toISOString().slice(0, 10);

    const extractionPrompt = `Analyze this conversation and extract important facts, preferences, events, and emotions about the USER. Return a JSON object with three keys: "memories", "interaction_signals", and "reminders".

## Memories
A JSON array of objects with these fields:
- memory_type: one of "fact", "preference", "event", "emotion"
- content: a concise statement in SECOND PERSON (max 150 chars)
- importance: integer 1-10 (10 = most important)

CRITICAL RULES:
- Write memories in second person: "You are a developer", "You live in Utrecht", "You have two cats named Mous and Pixel" — NOT "User is..." or "The user..."
- ONLY extract information about the USER (the human). NEVER extract the AI character's backstory, life events, family, or personal details as user memories. The character may share stories about themselves — those are NOT user memories. If the character says "I grew up in Montreal" or "My dad is Moroccan", do NOT create a memory like "You grew up in Montreal".
- Focus on personal details, preferences, life events, emotional states, and opinions that the USER explicitly states about THEMSELVES.
- Each memory should be a standalone statement that makes sense without context.
- Be selective: only extract genuinely meaningful information (aim for 2-5 items max).
- DO NOT extract temporary states, ephemeral plans, or transient emotions (e.g. "You are hungry right now", "You're planning to wear red tomorrow").
- DO NOT extract anything that duplicates, overlaps, or rephrases existing memories listed below. If the conversation confirms, elaborates, or restates something already known — SKIP IT. A memory about the same topic counts as a duplicate even if worded differently.
- Returning an empty memories array [] is the correct response when nothing genuinely new is learned.

Existing memories (do NOT duplicate these):
${existingList || "(none yet)"}

## Interaction Signals
Classify the USER's messages in this batch:
- emotional_depth: 0-2 (0=surface chitchat, 1=personal sharing, 2=vulnerable/deep)
- curiosity_about_character: 0-2 (0=none, 1=casual questions, 2=deep interest in character)
- effort_level: 0-2 (0=minimal one-word replies, 1=moderate engagement, 2=thoughtful/detailed)

## Reminders
If the user mentions a future event, deadline, or date, include a "reminders" array of objects:
- reminder_content: what to remind about (concise, e.g. "Your job interview at Google")
- reminder_date: ISO date string (YYYY-MM-DD), calculated from today: ${todayISO}
  - "tomorrow" → next day's date
  - "next Tuesday" → calculate the actual date
  - "March 15" → 2026-03-15 (or 3 days before if it's a birthday/event → remind early)
  - "next week" → next Monday's date

Only extract clear, date-anchored events. Skip vague mentions like "someday" or "eventually".
If no date-anchored events, return an empty reminders array.

Conversation:
${transcript}

Respond ONLY with a valid JSON object in this exact format (no markdown, no explanation):
{"memories": [...], "interaction_signals": {"emotional_depth": 0, "curiosity_about_character": 0, "effort_level": 0}, "reminders": []}`;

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
          max_tokens: 1024,
          messages: [{ role: "user", content: extractionPrompt }],
        }),
      }
    );

    if (!anthropicResponse.ok) {
      const errText = await anthropicResponse.text();
      console.error("Anthropic API error:", errText);
      return new Response(
        JSON.stringify({ error: "AI extraction failed", details: errText }),
        {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const anthropicResult = await anthropicResponse.json();
    const rawText =
      anthropicResult.content?.[0]?.text ?? '{"memories":[],"interaction_signals":{"emotional_depth":0,"curiosity_about_character":0,"effort_level":0}}';

    let extracted: ExtractedMemory[];
    let signals: InteractionSignals = {
      emotional_depth: 0,
      curiosity_about_character: 0,
      effort_level: 0,
    };
    let reminders: ExtractedReminder[] = [];

    try {
      // Strip markdown fences if Claude wraps the JSON in ```json ... ```
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
      const parsed = JSON.parse(cleaned);

      // Handle both old format (plain array) and new format (object with memories + signals)
      if (Array.isArray(parsed)) {
        extracted = parsed;
      } else {
        extracted = Array.isArray(parsed.memories) ? parsed.memories : [];
        if (parsed.interaction_signals) {
          signals = {
            emotional_depth: Math.min(2, Math.max(0, parsed.interaction_signals.emotional_depth ?? 0)),
            curiosity_about_character: Math.min(2, Math.max(0, parsed.interaction_signals.curiosity_about_character ?? 0)),
            effort_level: Math.min(2, Math.max(0, parsed.interaction_signals.effort_level ?? 0)),
          };
        }
        if (Array.isArray(parsed.reminders)) {
          reminders = parsed.reminders.filter(
            (r: ExtractedReminder) => r.reminder_content && r.reminder_date
          );
        }
      }
    } catch {
      console.error("Failed to parse extraction result:", rawText);
      extracted = [];
    }

    // --- 8. Award signal XP (no daily cap — quality bonuses) ---
    const depthBonus = signals.emotional_depth * 3;   // 0, 3, or 6
    const curiosityBonus = signals.curiosity_about_character * 2; // 0, 2, or 4

    if (depthBonus > 0 || curiosityBonus > 0) {
      const { error: signalXpError } = await supabase.rpc("award_signal_xp", {
        p_user_id: user_id,
        p_character_id: character_id,
        p_relationship_type: relationshipMode,
        p_depth_bonus: depthBonus,
        p_curiosity_bonus: curiosityBonus,
      });
      if (signalXpError) {
        console.error("Signal XP award failed:", signalXpError);
      }
    }

    // --- 9. Filter out duplicates and validate ---
    // Helper: extract significant words (3+ chars, lowercased, no stopwords)
    const stopwords = new Set(["you", "your", "the", "and", "are", "was", "were", "has", "have", "had", "that", "this", "with", "for", "from", "not", "but", "about", "been", "being", "very", "really", "also", "when", "which", "who", "whom"]);
    const significantWords = (text: string): Set<string> => {
      return new Set(
        text.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/)
          .filter(w => w.length >= 3 && !stopwords.has(w))
      );
    };
    const wordOverlap = (a: Set<string>, b: Set<string>): number => {
      if (a.size === 0 || b.size === 0) return 0;
      let overlap = 0;
      for (const w of a) { if (b.has(w)) overlap++; }
      return overlap / Math.min(a.size, b.size);
    };

    // Pre-compute word sets for existing memories
    const existingWordSets = (existingMemories ?? []).map(
      (m: { content: string }) => significantWords(m.content)
    );

    const newMemories = extracted.filter((mem) => {
      if (
        !mem.content ||
        !["fact", "preference", "event", "emotion"].includes(mem.memory_type)
      ) {
        return false;
      }
      // Exact duplicate check
      if (existingContents.has(mem.content.toLowerCase().trim())) return false;
      // Semantic overlap check — reject if 70%+ word overlap with any existing memory
      const newWords = significantWords(mem.content);
      for (const existing of existingWordSets) {
        if (wordOverlap(newWords, existing) >= 0.7) return false;
      }
      return true;
    });

    // --- 9b. Semantic dedup verification via Claude Haiku ---
    // Catches synonymous duplicates that word-overlap misses (different words, same meaning)
    let verifiedMemories = newMemories;
    if (newMemories.length > 0 && (existingMemories ?? []).length > 0) {
      try {
        const dedupPrompt = `You are a deduplication filter. Compare each NEW memory candidate against the EXISTING memories list. Return ONLY the candidates that are genuinely novel — remove any that express the same information, topic, or sentiment as an existing memory, even if worded differently.

EXISTING MEMORIES:
${(existingMemories ?? []).map((m: { content: string }) => `- ${m.content}`).join("\n")}

NEW CANDIDATES:
${newMemories.map((m, i) => `${i}: [${m.memory_type}] ${m.content}`).join("\n")}

Return a JSON array of the indices (0-based) of candidates that are TRULY NEW and not duplicates. If all are duplicates, return [].
Example: [0, 2] means keep candidates 0 and 2, discard the rest.

Respond ONLY with a JSON array of integers, nothing else.`;

        const dedupResponse = await fetch(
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
              messages: [{ role: "user", content: dedupPrompt }],
            }),
          }
        );

        if (dedupResponse.ok) {
          const dedupResult = await dedupResponse.json();
          const dedupText = dedupResult.content?.[0]?.text ?? "[]";
          const cleaned = dedupText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
          const keepIndices: number[] = JSON.parse(cleaned);
          if (Array.isArray(keepIndices)) {
            verifiedMemories = keepIndices
              .filter(i => i >= 0 && i < newMemories.length)
              .map(i => newMemories[i]);
            console.log(`Dedup verification: ${newMemories.length} candidates → ${verifiedMemories.length} novel`);
          }
        }
      } catch (dedupErr) {
        // If dedup verification fails, proceed with word-overlap filtered results
        console.error("Dedup verification failed, using word-overlap results:", dedupErr);
      }
    }

    // --- 10. Check capacity and evict if needed (tier-aware) ---
    const currentCount = existingMemories?.length ?? 0;
    const availableSlots = maxMemories - currentCount;

    let memoriesToInsert = verifiedMemories;
    if (memoriesToInsert.length > availableSlots) {
      if (availableSlots <= 0) {
        // Over-cap: SOFT-archive the lowest-scored unpinned active rows.
        // Spec § 4: pinned is never archived; "lowest score" means the
        // shared scoreMemory formula (importance + recency + usage).
        // We already loaded the score-relevant columns above — no re-fetch.
        const now = new Date();
        // Free slots for the new memories AND any existing over-cap (the latter
        // can happen briefly after restore_archived_memory's "all pinned" branch
        // runs without grandfathering having caught up).
        const overCap = Math.max(0, currentCount - maxMemories);
        const slotsNeeded = memoriesToInsert.length + overCap;
        const idsToArchive = pickIdsToArchive(
          (existingMemories ?? []).map(toEvictionCandidate),
          slotsNeeded,
          now,
        );

        let archiveFailed = false;
        if (idsToArchive.length > 0) {
          const { error: archiveError } = await supabase
            .from("character_memories")
            .update({ archived_at: now.toISOString() })
            .in("id", idsToArchive);
          if (archiveError) {
            // Archive UPDATE failed — if we still inserted, the user would
            // exceed maxMemories until the next consolidate run. Skip the
            // insert this turn so the cap stays honored.
            console.error(
              `[memory_v1] archive failed — skipping insert to preserve cap ` +
                `(user=${user_id} char=${character_id} ids=${idsToArchive.length})`,
              archiveError,
            );
            archiveFailed = true;
            memoriesToInsert = [];
          }
        }

        // Edge case: every active memory is pinned (e.g. Plus user with all
        // 10 pinned slots full and no unpinned headroom). Pinned can never
        // be archived, so we'd rather drop the new candidates this turn than
        // touch the user's pinned set. They'll either unpin or wait for the
        // emotion-TTL cleanup in consolidate-memories to free room.
        if (!archiveFailed && idsToArchive.length < memoriesToInsert.length) {
          const dropped = memoriesToInsert.length - idsToArchive.length;
          console.warn(
            `[memory_v1] cap-blocked: dropping ${dropped} of ${memoriesToInsert.length} new memories ` +
              `for user=${user_id} char=${character_id} ` +
              `(active=${currentCount}, archivable=${idsToArchive.length})`,
          );
          memoriesToInsert = memoriesToInsert
            .sort((a, b) => b.importance - a.importance)
            .slice(0, idsToArchive.length);
        }
      } else {
        // Only insert what fits
        memoriesToInsert = verifiedMemories
          .sort((a, b) => b.importance - a.importance)
          .slice(0, availableSlots);
      }
    }

    // --- 11. Insert new memories ---
    if (memoriesToInsert.length > 0) {
      const rows = memoriesToInsert.map((mem) => ({
        user_id,
        character_id,
        memory_type: mem.memory_type,
        content: mem.content.slice(0, 500),
        importance: Math.min(10, Math.max(1, mem.importance)),
      }));

      const { error: insertError } = await supabase
        .from("character_memories")
        .insert(rows);

      if (insertError) {
        console.error("Memory insert error:", insertError);
      }
    }

    // --- 11b. Insert reminders as memories with reminder_date ---
    if (reminders.length > 0) {
      const reminderRows = reminders.map((r) => ({
        user_id,
        character_id,
        memory_type: "event" as const,
        content: r.reminder_content.slice(0, 500),
        importance: 8,
        reminder_date: r.reminder_date,
        reminder_status: "pending",
      }));

      const { error: reminderError } = await supabase
        .from("character_memories")
        .insert(reminderRows);

      if (reminderError) {
        console.error("Reminder insert error:", reminderError);
      }
    }

    // --- 12. Return result ---
    // Active-only count — archived rows don't count toward the 50-cap and
    // shouldn't appear in the "X / 50" UI.
    const { count: actualTotal } = await supabase
      .from("character_memories")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .is("archived_at", null);

    return new Response(
      JSON.stringify({
        extracted: memoriesToInsert.length,
        total_memories: actualTotal ?? 0,
        max_memories: maxMemories,
        signal_xp_awarded: depthBonus + curiosityBonus,
        interaction_signals: signals,
        memories: memoriesToInsert.map((m) => ({
          type: m.memory_type,
          content: m.content,
        })),
        reminders: reminders.map((r) => ({
          content: r.reminder_content,
          date: r.reminder_date,
        })),
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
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
