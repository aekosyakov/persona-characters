// supabase/functions/consolidate-memories/index.ts
//
// Daily cron (04:00 UTC). Consolidates character_memories per user+character:
//   1. Merge near-duplicate memories (same meaning, different wording) via Haiku [DELETE]
//   2. Remove stale ephemeral emotions (> 7 days old, importance <= 3) [DELETE]
//   3. Enforce 50-row active cap by archiving lowest-scored unpinned [UPDATE archived_at]
// Archived rows stay in the table — restorable via restore_archived_memory RPC.
// Pinned rows are never archived (spec § 4).
//
// Auth: service-role only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MEMORY_CAP, CHAT } from "../_shared/config.ts";
import { pickIdsToArchive } from "../_shared/memory_eviction.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Memories older than this are candidates for ephemeral cleanup
const EPHEMERAL_AGE_DAYS = CHAT.EPHEMERAL_MEMORY_AGE_DAYS;

interface MemoryRow {
  id: string;
  user_id: string;
  character_id: string;
  memory_type: string;
  content: string;
  importance: number;
  created_at: string;
  pinned: boolean | null;
  used_count: number | null;
  last_used_at: string | null;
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const startTime = performance.now();

  try {
    if (!isServiceRole(req)) {
      return new Response(
        JSON.stringify({ error: "Forbidden: internal use only" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // --- 1. Find all distinct user+character pairs with memories ---
    const { data: pairs, error: pairsError } = await supabase
      .from("character_memories")
      .select("user_id, character_id")
      .is("reminder_date", null) // skip actual reminders (they have a date)
      .is("archived_at", null); // skip pairs whose only rows are archived

    if (pairsError) {
      throw new Error(`Failed to fetch memory pairs: ${pairsError.message}`);
    }

    // Deduplicate pairs
    const uniquePairs = new Map<string, { user_id: string; character_id: string }>();
    for (const p of (pairs ?? [])) {
      const key = `${p.user_id}:${p.character_id}`;
      if (!uniquePairs.has(key)) {
        uniquePairs.set(key, { user_id: p.user_id, character_id: p.character_id });
      }
    }

    let totalMerged = 0;
    let totalEphemeralRemoved = 0;
    let totalCapacityTrimmed = 0;
    let pairsProcessed = 0;
    let errors = 0;

    for (const [, pair] of uniquePairs) {
      try {
        // Load all memories for this pair
        const { data: memories, error: memError } = await supabase
          .from("character_memories")
          .select("id, user_id, character_id, memory_type, content, importance, created_at, pinned, used_count, last_used_at")
          .eq("user_id", pair.user_id)
          .eq("character_id", pair.character_id)
          .is("reminder_date", null)
          .is("archived_at", null)
          .order("importance", { ascending: false });

        if (memError || !memories || memories.length < 2) continue;

        pairsProcessed++;

        // --- 2. Remove stale ephemeral emotions ---
        const cutoffDate = new Date(Date.now() - EPHEMERAL_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const ephemeralIds = memories
          .filter(
            (m) =>
              m.memory_type === "emotion" &&
              m.importance <= 3 &&
              m.created_at < cutoffDate,
          )
          .map((m) => m.id);

        if (ephemeralIds.length > 0) {
          await supabase
            .from("character_memories")
            .delete()
            .in("id", ephemeralIds);
          totalEphemeralRemoved += ephemeralIds.length;
        }

        // Work with remaining memories (exclude deleted ephemeral ones)
        const ephemeralSet = new Set(ephemeralIds);
        const remaining = memories.filter((m) => !ephemeralSet.has(m.id));

        if (remaining.length < 2) continue;

        // --- 3. Merge near-duplicates via Claude Haiku ---
        const merged = await mergeNearDuplicates(supabase, remaining);
        totalMerged += merged;

        // --- 4. Enforce tier capacity ---
        const { data: profile } = await supabase
          .from("profiles")
          .select("subscription_tier")
          .eq("id", pair.user_id)
          .single();

        const tier = profile?.subscription_tier ?? "free";
        const maxMemories = MEMORY_CAP[tier] ?? MEMORY_CAP.free;

        // Re-count after merges and ephemeral cleanup
        const { count: currentCount } = await supabase
          .from("character_memories")
          .select("id", { count: "exact", head: true })
          .eq("user_id", pair.user_id)
          .eq("character_id", pair.character_id)
          .is("reminder_date", null)
          .is("archived_at", null);

        const excess = (currentCount ?? 0) - maxMemories;
        if (excess > 0) {
          // Archive lowest-scored unpinned active memories. We need score-relevant
          // columns; do NOT reuse the per-pair `memories` from earlier in the loop —
          // it predates the dedup-merge DELETE, so its row set is stale. Re-fetch.
          const { data: candidatesRaw, error: candErr } = await supabase
            .from("character_memories")
            .select("id, importance, created_at, used_count, last_used_at, pinned")
            .eq("user_id", pair.user_id)
            .eq("character_id", pair.character_id)
            .is("reminder_date", null)
            .is("archived_at", null);

          if (candErr) {
            console.error("[memory_v1] consolidate: candidate fetch failed:", candErr);
          } else if (candidatesRaw && candidatesRaw.length > 0) {
            const candidates = (candidatesRaw as Array<{
              id: string;
              importance: number;
              created_at: string;
              used_count: number | null;
              last_used_at: string | null;
              pinned: boolean | null;
            }>).map((c) => ({
              id: c.id,
              importance: c.importance,
              created_at: c.created_at,
              used_count: c.used_count ?? 0,
              last_used_at: c.last_used_at,
              pinned: c.pinned ?? false,
            }));

            const idsToArchive = pickIdsToArchive(candidates, excess, new Date());

            if (idsToArchive.length > 0) {
              const { error: archiveErr } = await supabase
                .from("character_memories")
                .update({ archived_at: new Date().toISOString() })
                .in("id", idsToArchive);

              if (archiveErr) {
                console.error("[memory_v1] consolidate: archive failed:", archiveErr);
              } else {
                totalCapacityTrimmed += idsToArchive.length;
              }
            } else if (excess > 0) {
              // Defensive log: every active memory is pinned. Cap is intentionally
              // exceeded until user unpins — pinned never gets archived.
              console.warn(
                `[memory_v1] consolidate: pair ${pair.user_id}/${pair.character_id} ` +
                `is over cap (${currentCount}/${maxMemories}) but all active rows are pinned`,
              );
            }
          }
        }
      } catch (pairError) {
        console.error(`Error processing ${pair.user_id}/${pair.character_id}:`, pairError);
        errors++;
      }
    }

    // --- 5. Log and return ---
    const summary = {
      pairs_processed: pairsProcessed,
      duplicates_merged: totalMerged,
      ephemeral_removed: totalEphemeralRemoved,
      capacity_trimmed: totalCapacityTrimmed,
      errors,
    };

    console.log("Consolidate memories summary:", JSON.stringify(summary));

    const executionMs = Math.round(performance.now() - startTime);
    await supabase.from("cron_job_log").insert({
      function_name: "consolidate-memories",
      status: "success",
      status_code: 200,
      result: summary,
      execution_time_ms: executionMs,
    });

    try { await supabase.rpc("cleanup_cron_job_log"); } catch { /* ignore */ }

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Unhandled error:", err);

    try {
      const errSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      await errSupabase.from("cron_job_log").insert({
        function_name: "consolidate-memories",
        status: "error",
        status_code: 500,
        error_message: err instanceof Error ? err.message : String(err),
        execution_time_ms: Math.round(performance.now() - startTime),
      });
    } catch { /* ignore */ }

    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});

// ── Merge near-duplicates via Claude Haiku ─────────────────────

async function mergeNearDuplicates(
  supabase: ReturnType<typeof createClient>,
  memories: MemoryRow[],
): Promise<number> {
  // Skip if too few memories to have duplicates
  if (memories.length < 3) return 0;

  // Format memories for the prompt
  const memoryList = memories
    .map((m, i) => `${i}: [${m.memory_type}] (importance:${m.importance}) "${m.content}"`)
    .join("\n");

  const prompt = `You are a memory deduplication engine. Analyze these user memories and identify groups that express the SAME information, just worded differently.

MEMORIES:
${memoryList}

Find groups of duplicates. For each group, pick the BEST version (most specific, clearest, highest importance) and mark the rest for deletion.

Rules:
- Only group memories that truly say the same thing. Similar topics are NOT duplicates.
- "You have a cat named Pixel" and "You own a cat called Pixel" ARE duplicates.
- "You like coffee" and "You prefer dark roast coffee" are NOT duplicates (second is more specific).
- "You felt anxious about the interview" and "You were nervous about your job interview" ARE duplicates.
- If no duplicates exist, return an empty array.

Return a JSON array of objects:
[{"keep": <index>, "delete": [<index>, ...]}]

If no duplicates found, return: []

Respond ONLY with a valid JSON array, no explanation.`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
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

    if (!response.ok) {
      console.error("Haiku API error during dedup:", await response.text());
      return 0;
    }

    const result = await response.json();
    const rawText = result.content?.[0]?.text ?? "[]";
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
    const groups: Array<{ keep: number; delete: number[] }> = JSON.parse(cleaned);

    if (!Array.isArray(groups) || groups.length === 0) return 0;

    // Collect IDs to delete
    const idsToDelete: string[] = [];
    for (const group of groups) {
      if (
        typeof group.keep !== "number" ||
        !Array.isArray(group.delete) ||
        group.keep < 0 ||
        group.keep >= memories.length
      ) {
        continue;
      }

      for (const delIdx of group.delete) {
        if (delIdx >= 0 && delIdx < memories.length && delIdx !== group.keep) {
          idsToDelete.push(memories[delIdx].id);
        }
      }

      // Upgrade the kept memory's importance to the max of the group
      const keptMemory = memories[group.keep];
      const maxImportance = Math.max(
        keptMemory.importance,
        ...group.delete
          .filter((i) => i >= 0 && i < memories.length)
          .map((i) => memories[i].importance),
      );

      if (maxImportance > keptMemory.importance) {
        await supabase
          .from("character_memories")
          .update({ importance: maxImportance })
          .eq("id", keptMemory.id);
      }
    }

    // Delete duplicates
    if (idsToDelete.length > 0) {
      await supabase
        .from("character_memories")
        .delete()
        .in("id", idsToDelete);

      console.log(`Merged ${idsToDelete.length} duplicate memories for ${memories[0].user_id}/${memories[0].character_id}`);
    }

    return idsToDelete.length;
  } catch (err) {
    console.error("Dedup merge failed:", err);
    return 0;
  }
}
