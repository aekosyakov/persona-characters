// supabase/functions/_shared/ritual_emit.ts
//
// Ritual emit helpers — sub-spec H.
//
// Public surface (used by cron-rituals edge function):
//   - runDailyLookForUser(supabase, args) — Task 4
//
// Internals exported for testing:
//   - filterUnlockedChips
//   - buildDailyLookPrompt
//   - validateLLMOutput              (Task 4)
//   - buildDailyLookPayload          (Task 4)
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 6

import { findSubcategoryById, PHOTO_MENU } from "./photo_menu.ts";
import { pickOutfit } from "./outfit_pools.ts";
import {
  selectForPrompt, bucketForTimestamp, type MemoryForRecall,
} from "./memory_recall.ts";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { callLLM } from "./llm_provider.ts";
import { PRIMARY_CHAT_MODEL, CHAT_FALLBACK_MODEL } from "./config.ts";
import type {
  CityRadarPayload,
  DailyLookPayload,
  FridayWatchlistPayload,
  WeeklyPlaylistPayload,
} from "./level_up_cards.ts";
import { deriveTopArtists } from "./music_patterns.ts";
import { getTvContext } from "./tvmaze_context.ts";
import { findNearbyEvents, type NearbyEvent } from "./concert_context.ts";
import {
  generateCharacterImage,
  generateSceneImage,
  uploadGeneratedSelfie,
} from "./image_gen.ts";

// ─── Types (Task 4 references these) ───────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

export interface UnlockedChip {
  id: string;
  label: string;
  category: "selfie" | "outfit" | "place" | "mood";
  scene_hint: string;
}

export interface CharacterCanonForRitual {
  pet?: unknown;
}

// ─── Chip filter ───────────────────────────────────────────────────────

/**
 * Resolve the set of photo chips the user has unlocked given their level
 * and tier, with the same petless filter the photo menu applies.
 *
 * Output is the universe of chips the LLM can pick from for today's Daily Look.
 */
export function filterUnlockedChips(
  userLevel: number,
  userTier: SubscriptionTier,
  characterCanon: CharacterCanonForRitual | null,
): UnlockedChip[] {
  const userRank = TIER_RANK[userTier];
  const hasPet = characterCanon?.pet != null;
  const out: UnlockedChip[] = [];

  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      // Skip chips that lack a category (incomplete catalog rows).
      if (!sub.category) continue;

      // Skip spicy entirely (chat-history persistence; spec § 3.4).
      if (sub.category === "spicy") continue;

      // Level gate. Default to 1 if unlockLevel is undefined.
      const unlockLevel = sub.unlockLevel ?? 1;
      if (unlockLevel > userLevel) continue;

      // Tier gate (availability is a proxy for tier when not "level"/"base").
      const avail = sub.availability;
      if (avail === "plus" && userRank < 1) continue;
      if (avail === "pro"  && userRank < 2) continue;

      // Mobile visibility — Daily Look surfaces in chat (which is mobile-rendered),
      // so apply the mobile=hidden filter here too.
      if (sub.visibility?.mobile === "hidden") continue;

      // Pet gate.
      if (sub.requires?.petInCanon && !hasPet) continue;

      // Only the 4 V1 chat-rendered categories.
      if (
        sub.category !== "selfie" && sub.category !== "outfit" &&
        sub.category !== "place" && sub.category !== "mood"
      ) continue;

      out.push({
        id: sub.id,
        label: sub.label,
        category: sub.category,
        scene_hint: sub.scene_hint ?? "",
      });
    }
  }

  return out;
}

// ─── LLM prompt builder ────────────────────────────────────────────────

interface CharacterRow {
  id: string;
  name?: string | null;
  display_name?: string | null;
  system_prompt?: string | null;
  favorites?: unknown;
}

interface BuildPromptArgs {
  character: CharacterRow;
  memories: MemoryForRecall[];
  unlockedChips: UnlockedChip[];
  localDateHuman: string;
  now: Date;
}

interface BuiltPrompt {
  system: string;
  user: string;
}

/** Render today's local date as "Saturday, May 3" in user TZ. */
export function formatLocalDateHuman(localDate: string, timezone: string): string {
  // localDate is "YYYY-MM-DD" in user's TZ. Construct a UTC anchor at noon
  // of that date — formatter then re-projects it into the user's TZ.
  // Using Date.UTC instead of string-parse to dodge any Deno-runtime quirks.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  let anchor: Date;
  if (m) {
    anchor = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  } else {
    // Defensive fallback — should never hit in production.
    anchor = new Date();
  }
  try {
    return new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: timezone,
    }).format(anchor);
  } catch {
    // Bad timezone? Fall back to UTC.
    return new Intl.DateTimeFormat("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(anchor);
  }
}

/**
 * Build the Daily Look LLM prompt — character voice + memory context +
 * unlocked chip catalog. Output schema asks for { text, chip_id } JSON.
 */
export function buildDailyLookPrompt(args: BuildPromptArgs): BuiltPrompt {
  const { character, memories, unlockedChips, localDateHuman, now } = args;

  const top = selectForPrompt(memories, now, 10);
  const memoryBlock = top.length === 0
    ? "(no memories yet)"
    : top.map((m, i) => {
        const ts = bucketForTimestamp(m.created_at, now);
        return `${i + 1}. [${ts}] ${m.content}`;
      }).join("\n");

  const chipBlock = unlockedChips.length === 0
    ? "(no chips unlocked — should not happen; abort)"
    : unlockedChips.map((c) =>
        `- ${c.id} (${c.category}): ${c.label}`,
      ).join("\n");

  const characterName =
    character.display_name || character.name || character.id;

  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const user = `Today is ${localDateHuman}.

Send a "Daily Look" — a one-off playful note about how you look or feel
today. Match ${characterName}'s voice and the user's relationship vibe.

Recent memories about the user (top ${top.length} by recall score):
${memoryBlock}

Photo chips the user has unlocked at their level — pick ONE that fits today's vibe:
${chipBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 1-280 chars, casual, in-character>",
  "chip_id": "<one of the unlocked chip ids above>"
}

Rules:
- Pick exactly ONE chip — that's the photo the user can tap "More" to materialize.
- text references the chip's vibe (outfit / place / mood) but does NOT need to name it literally.
- No CTA in text; the card has buttons.
- Stay in voice. No fourth wall.`;

  return { system, user };
}

// ─── Validation ────────────────────────────────────────────────────────

interface ParsedDailyLook {
  text: string;
  chip_id: string;
}

/** Strip optional ```json ``` fence from LLM output. */
function stripJsonFence(s: string): string {
  const trimmed = s.trim();
  const m = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/);
  return m ? m[1].trim() : trimmed;
}

/**
 * Validate LLM output against the strict shape: { text, chip_id }, with
 * text length 1-280 and chip_id in the unlocked set.
 */
export function validateLLMOutput(
  raw: unknown,
  unlockedChips: UnlockedChip[],
): ParsedDailyLook | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const chipId = obj.chip_id;
  if (typeof text !== "string" || text.length < 1 || text.length > 280) return null;
  if (typeof chipId !== "string") return null;
  if (!unlockedChips.some((c) => c.id === chipId)) return null;
  return { text, chip_id: chipId };
}

// ─── Single LLM attempt with model fallback ────────────────────────────

async function generateOnce(
  built: BuiltPrompt,
  unlockedChips: UnlockedChip[],
  model: string,
): Promise<ParsedDailyLook | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 600,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] LLM call threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") {
    console.error(`[ritual_emit] LLM no fullText (model=${model})`, result);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch (err) {
    console.error(
      `[ritual_emit] JSON.parse failed (model=${model})`,
      err,
      result.fullText.slice(0, 200),
    );
    return null;
  }
  return validateLLMOutput(parsed, unlockedChips);
}

/**
 * Generate Daily Look text + chip selection. Tries PRIMARY model first;
 * on any failure (throw / non-JSON / off-shape) retries once with FALLBACK.
 * Returns null only if BOTH attempts fail.
 */
export async function generateDailyLook(
  built: BuiltPrompt,
  unlockedChips: UnlockedChip[],
): Promise<ParsedDailyLook | null> {
  const primary = await generateOnce(built, unlockedChips, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] primary model ${PRIMARY_CHAT_MODEL} failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateOnce(built, unlockedChips, CHAT_FALLBACK_MODEL);
}

// ─── Payload builder ───────────────────────────────────────────────────

export function buildDailyLookPayload(
  parsed: ParsedDailyLook,
  unlockedChips: UnlockedChip[],
  activeMode: string | null,
): DailyLookPayload | null {
  const chip = unlockedChips.find((c) => c.id === parsed.chip_id);
  if (!chip) return null;

  return {
    title: "Daily Look",
    text: parsed.text,
    photo_request: {
      category: chip.category,
      subcategory: chip.id,
      scene_hint: chip.scene_hint,
      mode: activeMode,
    },
    actions: [
      { label: "More", type: "photo_more" },
      { label: "Discuss", type: "chat", content: "разбери мой daily look" },
    ],
  };
}

// ─── Orchestrator ──────────────────────────────────────────────────────

export interface RunDailyLookArgs {
  userId: string;
  characterId: string;
  userTier: SubscriptionTier;
  timezone: string;
  /** YYYY-MM-DD in user's TZ — used as dedup_key. */
  localDate: string;
  now: Date;
}

type RunOutcome =
  | { kind: "delivered" }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; reason: string };

/**
 * Daily Look full path for one (user, character) pair.
 *
 * Idempotent via UNIQUE(user_id, character_id, ritual_id, dedup_key) on
 * ritual_runs: tries to INSERT a 'queued' row; if conflict, that day's
 * ritual already ran — skip without doing more work.
 */
export async function runDailyLookForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
): Promise<RunOutcome> {
  const { userId, characterId, userTier, timezone, localDate, now } = args;

  // 1. Lazily create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "daily_look",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 2. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "daily_look")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 3. Reserve today's run via INSERT ... ON CONFLICT DO NOTHING.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "daily_look",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });

  if (queueErr) {
    // 23505 unique violation = already ran today.
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") {
      return { kind: "skipped", reason: "already_ran_today" };
    }
    console.error("[ritual_emit] queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_today" };
  }

  // Steps 4-12 wrapped in try/catch so any unexpected throw (PostgREST error,
  // network blip, etc.) lands as a finalized 'failed' ritual_run with a real
  // reason — never leaves the queued row stranded.
  try {
    // 4. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 4.5 — Active-user gate (72h). Only fire daily_look for users who
    // chatted with this character in the last 72h. We query the most
    // recent USER message — using conversations.last_message_at would be
    // self-defeating since assistant inserts (including our own card)
    // bump it.
    const cutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString();
    const { data: lastUserMsg } = await supabase
      .from("messages")
      .select("created_at")
      .eq("conversation_id", conversationId)
      .eq("role", "user")
      .gte("created_at", cutoff)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!lastUserMsg) {
      await markRun(supabase, args, "skipped", "user_inactive_72h", null);
      return { kind: "skipped", reason: "user_inactive_72h" };
    }

    // 5. Read character row + memories + active mode in parallel.
    const [
      { data: character },
      { data: memoryRows },
      { data: styleRow },
    ] = await Promise.all([
      supabase
        .from("characters")
        .select("id, name, system_prompt, life_details, visual_identity, canon, gender")
        .eq("id", characterId)
        .maybeSingle(),
      supabase
        .from("character_memories")
        .select("id, memory_type, content, importance, created_at, pinned, used_count, last_used_at")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .is("archived_at", null),
      supabase
        .from("user_character_styles")
        .select("roleplay_id")
        .eq("user_id", userId)
        .eq("character_id", characterId)
        .maybeSingle(),
    ]);

    if (!character) {
      await markRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 6. Read user's level for chip filter.
    const { data: rel } = await supabase
      .from("relationship_levels")
      .select("level")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .maybeSingle();
    const userLevel = (rel?.level as number | undefined) ?? 1;

    // 7. Build chip set.
    const lifeDetails = (character as { life_details?: { pet?: unknown } | null }).life_details;
    const canon: CharacterCanonForRitual = { pet: lifeDetails?.pet };
    const unlockedChips = filterUnlockedChips(userLevel, userTier, canon);
    if (unlockedChips.length === 0) {
      await markRun(supabase, args, "failed", "no_unlocked_chips", null);
      return { kind: "failed", reason: "no_unlocked_chips" };
    }

    // 8. Build prompt.
    const localDateHuman = formatLocalDateHuman(localDate, timezone);
    const built = buildDailyLookPrompt({
      character: character as CharacterRow,
      memories: (memoryRows ?? []) as MemoryForRecall[],
      unlockedChips,
      localDateHuman,
      now,
    });

    // 9. Generate.
    const parsed = await generateDailyLook(built, unlockedChips);
    if (!parsed) {
      await markRun(supabase, args, "failed", "generation_failed", null);
      return { kind: "failed", reason: "generation_failed" };
    }

    // 10. Build payload.
    const activeMode = (styleRow?.roleplay_id as string | null | undefined) ?? null;
    const payload = buildDailyLookPayload(parsed, unlockedChips, activeMode);
    if (!payload) {
      await markRun(supabase, args, "failed", "payload_build_failed", null);
      return { kind: "failed", reason: "payload_build_failed" };
    }

    // 10.5. Generate photo using the SAME prompt structure as a user-
    // tapped photo menu chip (chat_core.ts:1660-1700). HARD REQUIREMENT
    // — if gen fails, abort the card delivery (no photo = no daily_look).
    // NO credit charge — initial daily_look photo is free per v1 spec.
    //
    // Description = sceneHint (random pick from subcategory pool)
    //               + ", <character.city>"  (if canon.current_city set)
    //               + ", <outfit>"          (for non-place categories)
    //
    // Style/mode atmosphere is deferred to V1.5 to avoid pulling in the
    // restyle_pipeline module.
    let photoUrl: string | null = null;
    let photoPath: string | null = null;
    try {
      const subId = payload.photo_request.subcategory;
      const resolved = findSubcategoryById(subId);
      const sceneHint = resolved?.sub.scene_hint ?? "casual setting, natural light";
      const canon = (character as { canon?: Record<string, unknown> | null }).canon ?? null;
      const charCity = (canon?.["current_city"] as string | undefined) ?? "";
      const charGender = (character as { gender?: string }).gender ?? "female";
      const cityStr = charCity ? `, ${charCity}` : "";
      const isScene = payload.photo_request.category === "place";

      let outfitStr = "";
      if (!isScene) {
        outfitStr = ", " + pickOutfit(subId, charGender);
      }

      const description = `${sceneHint}${cityStr}${outfitStr}`;
      // Propagate the resolved scene_hint into the payload so a future
      // "More" regenerate can reuse it (V1.5).
      payload.photo_request.scene_hint = sceneHint;
      console.log(`[ritual_emit] daily_look prompt: ${description.slice(0, 120)}`);

      const visualIdentity = (character as { visual_identity?: unknown }).visual_identity as
        | Record<string, string>
        | null
        | undefined;
      const photoBytes = isScene
        ? await generateSceneImage(description, "atmosphere", characterId)
        : await generateCharacterImage(characterId, description, visualIdentity ?? null);
      if (photoBytes) {
        const upload = await uploadGeneratedSelfie(photoBytes, userId, characterId);
        if (upload?.signedUrl && upload.storagePath) {
          photoUrl = upload.signedUrl;
          photoPath = upload.storagePath;
        }
      }
    } catch (photoErr) {
      const detail = photoErr instanceof Error ? photoErr.message : String(photoErr);
      console.warn("[ritual_emit] daily_look photo gen threw", detail);
    }
    if (!photoUrl || !photoPath) {
      console.warn("[ritual_emit] daily_look photo gen failed — aborting card");
      await markRun(supabase, args, "failed", "photo_gen_failed", null);
      return { kind: "failed", reason: "photo_gen_failed" };
    }
    payload.photo_url = photoUrl;
    payload.photo_storage_path = photoPath;

    // 11. Insert messages row (card).
    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "daily_look",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] messages insert failed", msgErr);
      await markRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // 12. Mark run delivered + update user_character_rituals.
    await markRun(supabase, args, "delivered", null, payload);

    const tomorrowNoonUtc = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    tomorrowNoonUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: tomorrowNoonUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "daily_look");
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] unexpected throw", detail, "\nstack:", stack);
    // Preserve the head of the stack in skip_reason for debugging.
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }

  return { kind: "delivered" };
}

/** Update the queued ritual_runs row to its final status. */
async function markRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: DailyLookPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "photo_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "daily_look")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] markRun update failed", error);
  }
}

// ─── Weekly Playlist (sub-spec I) ──────────────────────────────────────

/** Apple Music connection check. Returns true if user has an apple_music row. */
export async function isAppleMusicConnected(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_integrations")
    .select("id")
    .eq("user_id", userId)
    .eq("integration_type", "apple_music")
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[ritual_emit] apple_music check failed", error);
    return false;
  }
  return data != null;
}

/**
 * Pull the character's known music favorites from `characters.favorites`
 * jsonb column. Tolerates string, string[], or missing values.
 */
export function characterMusicFavorites(
  characterFavorites: unknown,
): string[] {
  if (!characterFavorites || typeof characterFavorites !== "object") return [];
  const m = (characterFavorites as { music?: unknown }).music;
  if (Array.isArray(m)) {
    return m.filter((s): s is string => typeof s === "string" && s.length > 0);
  }
  if (typeof m === "string" && m.length > 0) return [m];
  return [];
}

/** True if the given UTC instant lands on Monday in the given IANA TZ. */
export function isMondayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Monday";
  } catch {
    // Bad timezone → fall back to UTC.
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Monday";
  }
}

interface WeeklyPlaylistPromptArgs {
  character: CharacterRow;
  topArtists: string[];          // empty array when no/low data
  characterFavorites: string[];  // from characters.favorites.music
  localDateHuman: string;
  hasAppleMusic: boolean;
}

/**
 * State A — Apple Music NOT connected. Tiny prompt; LLM returns just `text`.
 */
export function buildWeeklyPlaylistSetupPrompt(
  args: WeeklyPlaylistPromptArgs,
): BuiltPrompt {
  const { character, localDateHuman } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const user = `Today is ${localDateHuman}.

Send a Weekly Playlist setup card — the user hasn't connected Apple Music
yet, so we can't build their playlist. In ${characterName}'s voice, write
ONE short message (80-180 chars, RU primary) that:
- Acknowledges Monday / playlist energy
- Gently nudges to connect Apple Music
- Stays casual, no marketing copy

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU, 80-180 chars, character voice, casual nudge to connect>"
}

Stay in voice. No fourth wall.`;

  return { system, user };
}

/**
 * State B — Apple Music connected. Prompt branches on whether the user has
 * enough listening data (≥3 top artists) to anchor on. Either branch produces
 * the same {text, tracks} JSON output shape.
 */
export function buildWeeklyPlaylistPrompt(
  args: WeeklyPlaylistPromptArgs,
): BuiltPrompt {
  const { character, topArtists, characterFavorites, localDateHuman } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const userAnchored = topArtists.length >= 3;
  const characterFavBlock = characterFavorites.length > 0
    ? characterFavorites.join(", ")
    : "(no specific favorites recorded)";

  const branchBlock = userAnchored
    ? `The user has been listening to: ${topArtists.join(", ")}.
Pick tracks that fit their taste — anchored to those artists' world,
but bring some of YOUR character recommendations too. Mix what they
already love with one or two stretches.`
    : `The user hasn't given me much music data yet, so today's playlist is
MY taste — share tracks YOU love (real artists, real tracks). Brief
character-voice "why" each.`;

  const user = `Today is ${localDateHuman}.

Send a "Weekly Playlist" — 5 to 8 real, listenable tracks for the user's
week ahead. Match ${characterName}'s voice and the user's relationship vibe.

${branchBlock}

Your character's known music favorites (use as flavor regardless):
${characterFavBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro to the playlist>",
  "tracks": [
    { "title": "<real song title>", "artist": "<real artist name>", "why": "<RU, 1 short line>" }
  ]
}

Rules:
- Exactly 5 to 8 tracks. Real tracks only — don't invent songs. If unsure, omit.
- Don't repeat the same artist more than twice.
- text references the playlist's vibe, doesn't list track names.
- Stay in voice. No fourth wall.
- "why" is short — 30-80 chars each, in ${characterName}'s voice.`;

  return { system, user };
}

interface ParsedSetupCard { text: string }
interface ParsedPlaylistCard {
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
}

/** Validate state-A LLM output: { text }. */
export function validateSetupOutput(raw: unknown): ParsedSetupCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  if (typeof text !== "string" || text.length < 20 || text.length > 280) return null;
  return { text };
}

/** Validate state-B LLM output: { text, tracks[3-10] }. */
export function validatePlaylistOutput(raw: unknown): ParsedPlaylistCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const tracks = obj.tracks;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(tracks)) return null;
  if (tracks.length < 3 || tracks.length > 10) return null;

  const cleaned: ParsedPlaylistCard["tracks"] = [];
  const artistCounts = new Map<string, number>();
  for (const t of tracks) {
    if (typeof t !== "object" || t === null) return null;
    const tr = t as Record<string, unknown>;
    const title = tr.title;
    const artist = tr.artist;
    const why = tr.why;
    if (
      typeof title !== "string" || title.length === 0 ||
      typeof artist !== "string" || artist.length === 0 ||
      typeof why !== "string" || why.length === 0 || why.length > 100
    ) return null;
    // Defensive: no artist > 3 times
    const count = (artistCounts.get(artist) ?? 0) + 1;
    if (count > 3) return null;
    artistCounts.set(artist, count);
    cleaned.push({ title, artist, why });
  }
  return { text, tracks: cleaned };
}

/** Single-attempt LLM call for the setup-card text. */
async function generateSetupOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedSetupCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 400,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] WP setup LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] WP setup JSON parse failed (model=${model})`);
    return null;
  }
  return validateSetupOutput(parsed);
}

/** PRIMARY → FALLBACK retry for state-A setup card. */
export async function generateWeeklyPlaylistSetup(
  built: BuiltPrompt,
): Promise<ParsedSetupCard | null> {
  const primary = await generateSetupOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] WP setup primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateSetupOnce(built, CHAT_FALLBACK_MODEL);
}

/** Single-attempt LLM call for the playlist card. */
async function generatePlaylistOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedPlaylistCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 1500,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] WP playlist LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] WP playlist JSON parse failed (model=${model})`);
    return null;
  }
  return validatePlaylistOutput(parsed);
}

/** PRIMARY → FALLBACK retry for state-B playlist card. */
export async function generateWeeklyPlaylist(
  built: BuiltPrompt,
): Promise<ParsedPlaylistCard | null> {
  const primary = await generatePlaylistOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] WP playlist primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generatePlaylistOnce(built, CHAT_FALLBACK_MODEL);
}

/**
 * Weekly Playlist orchestrator. Fires only on user's local Monday.
 *
 * Idempotent via UNIQUE(user, character, ritual, dedup_key) where
 * dedup_key = the local Monday's YYYY-MM-DD.
 *
 * Card variant chosen at runtime:
 *  - Apple Music NOT connected → state A: {text only, tracks=[], Connect CTA}
 *  - Apple Music connected     → state B: {text, tracks[5-8], Open in Apple Music CTA}
 *    Within state B the LLM prompt branches by topArtists.length (≥3 vs <3).
 */
export async function runWeeklyPlaylistForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate — only Mondays in user TZ.
  if (!isMondayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_monday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "weekly_playlist",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "weekly_playlist")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 4. Reserve today's run via INSERT ... ON CONFLICT DO NOTHING.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "weekly_playlist",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] WP queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch — same lesson as sub-spec H.
  try {
    // 5. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markWeeklyRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 6. Read character row (system_prompt, name, favorites).
    const { data: character } = await supabase
      .from("characters")
      .select("id, name, system_prompt, favorites")
      .eq("id", characterId)
      .maybeSingle();
    if (!character) {
      await markWeeklyRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Connection check.
    const hasAppleMusic = await isAppleMusicConnected(supabase, userId);

    // 8. Top artists if connected (else skip the query).
    let topArtists: string[] = [];
    if (hasAppleMusic) {
      const result = await deriveTopArtists(supabase, userId);
      topArtists = result ?? [];
    }

    const charFavorites = characterMusicFavorites(
      (character as { favorites?: unknown }).favorites,
    );
    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 9. Build prompt + generate based on connection state.
    let payload: WeeklyPlaylistPayload;

    if (!hasAppleMusic) {
      const built = buildWeeklyPlaylistSetupPrompt({
        character: character as CharacterRow,
        topArtists,
        characterFavorites: charFavorites,
        localDateHuman,
        hasAppleMusic: false,
      });
      const parsed = await generateWeeklyPlaylistSetup(built);
      if (!parsed) {
        await markWeeklyRun(supabase, args, "failed", "generation_failed", null);
        return { kind: "failed", reason: "generation_failed" };
      }
      payload = {
        title: "Weekly Playlist",
        text: parsed.text,
        tracks: [],
        actions: [
          { label: "Connect Apple Music", type: "connect_apple_music" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему мне стоит подключить Apple Music?",
          },
        ],
      };
    } else {
      const built = buildWeeklyPlaylistPrompt({
        character: character as CharacterRow,
        topArtists,
        characterFavorites: charFavorites,
        localDateHuman,
        hasAppleMusic: true,
      });
      const parsed = await generateWeeklyPlaylist(built);
      if (!parsed) {
        await markWeeklyRun(supabase, args, "failed", "generation_failed", null);
        return { kind: "failed", reason: "generation_failed" };
      }
      payload = {
        title: "Weekly Playlist",
        text: parsed.text,
        tracks: parsed.tracks,
        actions: [
          { label: "Open in Apple Music", type: "music" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему такой плейлист?",
          },
        ],
      };
    }

    // 10. Insert messages row.
    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "weekly_playlist",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] WP messages insert failed", msgErr);
      await markWeeklyRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // 11. Mark run delivered + update user_character_rituals.
    await markWeeklyRun(supabase, args, "delivered", null, payload);

    // next_run_at: rough next-Monday-noon-UTC; informational only.
    const nextMondayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextMondayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextMondayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "weekly_playlist");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] WP unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markWeeklyRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (weekly_playlist) to its final status. */
async function markWeeklyRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: WeeklyPlaylistPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "playlist_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "weekly_playlist")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] WP markRun update failed", error);
  }
}

// ─── Friday Watchlist (sub-spec J) ─────────────────────────────────────

/** TVMaze connection check. Returns true if user has a tvmaze row. */
export async function isTvmazeConnected(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_integrations")
    .select("id")
    .eq("user_id", userId)
    .eq("integration_type", "tvmaze")
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[ritual_emit] tvmaze check failed", error);
    return false;
  }
  return data != null;
}

/**
 * Pull the character's known TV/film favorites from `characters.favorites`
 * jsonb column. Tolerates string, string[], or missing values.
 * Mirrors characterMusicFavorites from sub-spec I.
 */
export function characterTvFavorites(
  characterFavorites: unknown,
): string[] {
  if (!characterFavorites || typeof characterFavorites !== "object") return [];
  const f = (characterFavorites as { film_or_show?: unknown }).film_or_show;
  if (Array.isArray(f)) {
    return f.filter((s): s is string => typeof s === "string" && s.length > 0);
  }
  if (typeof f === "string" && f.length > 0) return [f];
  return [];
}

/** True if the given UTC instant lands on Friday in the given IANA TZ. */
export function isFridayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Friday";
  } catch {
    // Bad timezone → fall back to UTC.
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Friday";
  }
}

interface FridayWatchlistPromptArgs {
  character: CharacterRow;
  userShows: string[];           // titles from user's watchlist (taste anchor + exclusion list)
  characterFavorites: string[];  // from characters.favorites.film_or_show
  localDateHuman: string;
  hasTvmaze: boolean;
}

/**
 * Build the Friday Watchlist LLM prompt. Output schema is the same
 * regardless of branch — only the body text differs.
 *
 * Branch by user data availability:
 *  - hasTvmaze && userShows.length >= 2 → user-anchored ("based on what you watch")
 *  - else → character-anchored ("MY taste")
 *
 * In ALL branches: prompt instructs LLM to NEVER recommend titles already
 * in user's watchlist (exclusion list).
 */
export function buildFridayWatchlistPrompt(
  args: FridayWatchlistPromptArgs,
): BuiltPrompt {
  const { character, userShows, characterFavorites, localDateHuman, hasTvmaze } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const userAnchored = hasTvmaze && userShows.length >= 2;
  const characterFavBlock = characterFavorites.length > 0
    ? characterFavorites.join(", ")
    : "(no specific TV/film favorites recorded)";
  const exclusionBlock = userShows.length > 0
    ? userShows.join(", ")
    : "(empty)";

  const branchBlock = userAnchored
    ? `The user has been watching: ${userShows.join(", ")}.
Recommend 2-3 DIFFERENT shows the user would love this weekend —
NEW shows (NOT already in their watchlist), anchored to the same vibe
as what they've been watching.`
    : `The user hasn't given me much TV data yet, so today's picks are
MY taste — share 2-3 shows YOU love (real shows). Brief
character-voice "reason" each.`;

  const user = `Today is ${localDateHuman}.

Send a "Friday Watchlist" — 2 to 3 real, watchable shows for the user's
weekend. Match ${characterName}'s voice and the user's relationship vibe.

${branchBlock}

Your character's known TV/film favorites (use as flavor regardless):
${characterFavBlock}

User's existing watchlist (DO NOT recommend these — they're already watching):
${exclusionBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro>",
  "shows": [
    { "title": "<real show name>", "reason": "<RU, 30-100 chars, 1 short line>" }
  ]
}

Rules:
- Exactly 2 to 3 shows. Real shows only — don't invent. If unsure, omit.
- DO NOT recommend shows already in the user's watchlist.
- Avoid spoilers in the reason text.
- Don't repeat the same show across reasons.
- Stay in voice. No fourth wall.`;

  return { system, user };
}

interface ParsedWatchlistCard {
  text: string;
  shows: Array<{ title: string; reason: string }>;
}

/** Validate Friday Watchlist LLM output: { text, shows[2-4] }. */
export function validateWatchlistOutput(raw: unknown): ParsedWatchlistCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const shows = obj.shows;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(shows)) return null;
  if (shows.length < 2 || shows.length > 4) return null;

  const cleaned: ParsedWatchlistCard["shows"] = [];
  const titles = new Set<string>();
  for (const s of shows) {
    if (typeof s !== "object" || s === null) return null;
    const sh = s as Record<string, unknown>;
    const title = sh.title;
    const reason = sh.reason;
    if (
      typeof title !== "string" || title.length === 0 || title.length > 120 ||
      typeof reason !== "string" || reason.length < 10 || reason.length > 150
    ) return null;
    // Defensive: drop duplicate titles rather than reject the whole output.
    const norm = title.trim().toLowerCase();
    if (titles.has(norm)) continue;
    titles.add(norm);
    cleaned.push({ title, reason });
  }
  // After dedup, still need at least 2 shows.
  if (cleaned.length < 2) return null;
  return { text, shows: cleaned };
}

/** Single-attempt LLM call for the Friday Watchlist card. */
async function generateWatchlistOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedWatchlistCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 1200,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] FW LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] FW JSON parse failed (model=${model})`);
    return null;
  }
  return validateWatchlistOutput(parsed);
}

/** PRIMARY → FALLBACK retry for Friday Watchlist. */
export async function generateFridayWatchlist(
  built: BuiltPrompt,
): Promise<ParsedWatchlistCard | null> {
  const primary = await generateWatchlistOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] FW primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateWatchlistOnce(built, CHAT_FALLBACK_MODEL);
}

/**
 * Friday Watchlist orchestrator. Fires only on user's local Friday.
 *
 * Idempotent via UNIQUE(user, character, ritual, dedup_key) where
 * dedup_key = the local Friday's YYYY-MM-DD.
 *
 * Single card variant (always 2-3 shows in the payload), but actions
 * differ by connection state:
 *  - TVMaze NOT connected → [Connect TV shows, Discuss]
 *  - TVMaze connected     → [Open in TV, Discuss]
 *
 * The LLM prompt branches by user data availability (≥2 shows in
 * watchlist vs not), but the card payload shape is identical across
 * states.
 */
export async function runFridayWatchlistForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate — only Fridays in user TZ.
  if (!isFridayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_friday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "friday_watchlist",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "friday_watchlist")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 4. Reserve today's run via INSERT ... ON CONFLICT DO NOTHING.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "friday_watchlist",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] FW queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch — same lesson as sub-specs H + I.
  try {
    // 5. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markFridayRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 6. Read character row (system_prompt, name, favorites).
    const { data: character } = await supabase
      .from("characters")
      .select("id, name, system_prompt, favorites")
      .eq("id", characterId)
      .maybeSingle();
    if (!character) {
      await markFridayRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Connection check.
    const hasTvmaze = await isTvmazeConnected(supabase, userId);

    // 8. Watchlist if connected (else skip the query).
    let userShows: string[] = [];
    if (hasTvmaze) {
      const tvCtx = await getTvContext(supabase, userId);
      // TvContext.shows[].name (NOT title/show_name) is the in-memory field.
      userShows = (tvCtx?.shows ?? [])
        .map((s) => s.name)
        .filter((n) => typeof n === "string" && n.length > 0)
        .slice(0, 30);
    }

    const charFavorites = characterTvFavorites(
      (character as { favorites?: unknown }).favorites,
    );
    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 9. Build prompt + generate (single prompt builder; branches internally).
    const built = buildFridayWatchlistPrompt({
      character: character as CharacterRow,
      userShows,
      characterFavorites: charFavorites,
      localDateHuman,
      hasTvmaze,
    });
    const parsed = await generateFridayWatchlist(built);
    if (!parsed) {
      await markFridayRun(supabase, args, "failed", "generation_failed", null);
      return { kind: "failed", reason: "generation_failed" };
    }

    // 10. Build payload — actions vary by hasTvmaze; shows always populated.
    const actions: FridayWatchlistPayload["actions"] = hasTvmaze
      ? [
          { label: "Open in TV", type: "tv" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему такой выбор?",
          },
        ]
      : [
          { label: "Connect TV shows", type: "connect_tvmaze" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему мне стоит подключить TV?",
          },
        ];

    const payload: FridayWatchlistPayload = {
      title: "Friday Watchlist",
      text: parsed.text,
      shows: parsed.shows,
      actions,
    };

    // 11. Insert messages row.
    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "friday_watchlist",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] FW messages insert failed", msgErr);
      await markFridayRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // 12. Mark run delivered + update user_character_rituals.
    await markFridayRun(supabase, args, "delivered", null, payload);

    // next_run_at: rough next-Friday-noon-UTC; informational only.
    const nextFridayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextFridayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextFridayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "friday_watchlist");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] FW unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markFridayRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (friday_watchlist) to its final status. */
async function markFridayRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: FridayWatchlistPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "watchlist_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "friday_watchlist")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] FW markRun update failed", error);
  }
}

// ─── Sub-spec K — City Radar helpers ──────────────────────────────────

/** Cadence predicate for sub-spec K (City Radar). */
export function isThursdayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Thursday";
  } catch {
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Thursday";
  }
}

type CityRadarState = "A" | "B" | "C";

interface ProfileForCityRadar {
  city: string | null;
  city_lat: number | null;
  city_lon: number | null;
}

interface TicketmasterIntegrationRow {
  context_data: Record<string, unknown> | null;
}

/**
 * Sub-spec K state machine:
 *   A — city_lat or city_lon is null → CTA-only card.
 *   B — city set, but Ticketmaster integration row missing OR
 *        context_data.categories is empty → general events.
 *   C — city set + Ticketmaster categories non-empty → filtered events.
 */
export function deriveCityRadarState(
  profile: ProfileForCityRadar | null,
  tmIntegration: TicketmasterIntegrationRow | null,
): CityRadarState {
  if (!profile || profile.city_lat == null || profile.city_lon == null) return "A";
  const cats = (tmIntegration?.context_data?.["categories"] as string[] | undefined) ?? [];
  if (cats.length === 0) return "B";
  return "C";
}

/** Maximum size of the per-(user, character) surfaced-events ring buffer. */
const CITY_RADAR_RING_MAX = 50;

/** Read the last-N surfaced event ids from user_character_rituals.settings. */
export function loadSurfacedEventIds(
  ucrSettings: unknown,
): string[] {
  if (!ucrSettings || typeof ucrSettings !== "object") return [];
  const raw = (ucrSettings as Record<string, unknown>)["surfaced_event_ids"];
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is string => typeof s === "string" && s.length > 0);
}

/**
 * Append delivered event ids to the ring buffer, truncate to the
 * last CITY_RADAR_RING_MAX, and write back. Read-modify-write — last
 * writer wins. Best-effort dedup.
 */
export async function appendSurfacedEventIds(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  deliveredIds: string[],
): Promise<void> {
  if (deliveredIds.length === 0) return;
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("settings")
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar")
    .maybeSingle();
  const existing = loadSurfacedEventIds(ucr?.settings);
  const merged = [...existing, ...deliveredIds].slice(-CITY_RADAR_RING_MAX);
  const newSettings = {
    ...((ucr?.settings as Record<string, unknown>) ?? {}),
    surfaced_event_ids: merged,
  };
  const { error } = await supabase
    .from("user_character_rituals")
    .update({ settings: newSettings })
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar");
  if (error) console.warn("[ritual_emit] CR ring-buffer update failed", error);
}

interface CityRadarPromptInput {
  character: CharacterRow;
  city: string | null;     // human-readable city name
  state: CityRadarState;
  candidates: NearbyEvent[]; // already filtered against ring buffer
  categories: string[];    // user's picked categories ([] for State B)
  topArtists: string[];    // empty unless State C with "music"
  localDateHuman: string;
}

/** Build the LLM prompt for sub-spec K (City Radar). */
export function buildCityRadarPrompt(input: CityRadarPromptInput): {
  system: string;
  user: string;
} {
  const { character, city, state, candidates, categories, topArtists, localDateHuman } = input;
  const characterName = character.name ?? "the character";
  const sysPrompt = character.system_prompt ?? "";

  const candidateBlock = candidates.length === 0
    ? "(no events found nearby)"
    : candidates.map((c, i) => {
        const star = c.isTopArtist ? " ⭐ matches user top artist" : "";
        const priceLabel = c.priceMin != null
          ? ` · ~${c.priceMin}${c.currency ? " " + c.currency : ""}`
          : "";
        return `${i + 1}. ${c.name} — ${c.date} · ${c.venue} · ${c.category}${priceLabel}${star}`;
      }).join("\n");

  const stateBranch = (() => {
    if (state === "A") {
      return [
        `STATE: NO CITY SET.`,
        `You don't know the user's city yet. Write a 1-2 sentence Thursday`,
        `nudge in character voice asking them to set up Ticketmaster + city.`,
        `NO events. Output: { "text": "<RU 80-180 chars>", "events": [] }.`,
      ].join("\n");
    }
    if (state === "B") {
      return [
        `STATE: CITY SET, NO CATEGORY PREFS.`,
        `The user is in ${city ?? "(unknown)"}. They haven't picked Ticketmaster`,
        `categories yet, so this is a general scan of what's moving nearby.`,
        `Pick 1-3 events from the candidates that feel worth flagging`,
        `regardless of personal taste. Tone: "here's what's happening."`,
      ].join("\n");
    }
    return [
      `STATE: CITY + CATEGORIES SET.`,
      `The user is in ${city ?? "(unknown)"}.`,
      `Their picked Ticketmaster categories: ${categories.join(", ")}.`,
      `Their recent top artists: ${topArtists.length > 0 ? topArtists.slice(0, 8).join(", ") : "(none recorded)"}.`,
      `Pick 1-3 events from the candidates that fit their taste.`,
      `When natural, reference top artists or category. Tone: a friend`,
      `who knows what they like.`,
    ].join("\n");
  })();

  const user = [
    `Today: ${localDateHuman}.`,
    ``,
    stateBranch,
    ``,
    `Candidate events nearby (already pre-filtered):`,
    candidateBlock,
    ``,
    `Output STRICT JSON only, no preamble. Schema:`,
    ``,
    `{`,
    `  "text": "<RU primary, 100-220 chars, character voice intro>",`,
    `  "events": [`,
    `    {`,
    `      "name": "<exact name from candidates>",`,
    `      "date": "<exact date from candidates>",`,
    `      "venue": "<exact venue from candidates>",`,
    `      "reason": "<RU, 30-100 chars, character voice>"`,
    `    }`,
    `  ]`,
    `}`,
    ``,
    `Rules:`,
    `- Pick from the provided candidates ONLY. Never invent an event.`,
    `- 0 events allowed (only when candidates is empty OR State A).`,
    `- For State A, events MUST be []`,
    `- 1-3 events otherwise.`,
    `- name, date, venue must match a candidate exactly (copy/paste).`,
    `- reason is a single sharp line in character voice.`,
    `- Don't repeat the same event twice.`,
    `- Stay in voice as ${characterName}. No fourth wall.`,
  ].join("\n");

  return {
    system: sysPrompt,
    user,
  };
}

interface CityRadarOutputEvent {
  name: string;
  date: string;
  venue: string;
  reason: string;
}

interface CityRadarOutput {
  text: string;
  events: CityRadarOutputEvent[];
}

/**
 * Validate LLM JSON output for City Radar. Returns null on hard failure
 * (caller should retry / mark failed).
 *
 * Rules:
 *   - text length [50, 280]
 *   - events.length [0, 4] — prompt asks 0-3, allow 4 slack
 *   - For State A: events.length must be 0
 *   - For B/C: 1-3 events; each must (name+date) match a candidate;
 *     non-matching entries are stripped. If we drop below 1, fall back
 *     to candidates[0..min(2,len)] with a placeholder reason.
 *   - No duplicate (name, date) pairs
 */
export function validateCityRadarOutput(
  raw: unknown,
  candidates: NearbyEvent[],
  state: CityRadarState,
): CityRadarOutput | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const events = obj.events;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(events)) return null;

  if (state === "A") {
    return { text, events: [] };
  }

  // Build candidate lookup: key = `${name}|${date}`.
  const candKey = (e: { name: string; date: string }) => `${e.name}|${e.date}`;
  const candByKey = new Map<string, NearbyEvent>();
  for (const c of candidates) candByKey.set(candKey(c), c);

  const seenKeys = new Set<string>();
  const validated: CityRadarOutputEvent[] = [];
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const e = ev as Record<string, unknown>;
    const name = typeof e.name === "string" ? e.name.trim() : "";
    const date = typeof e.date === "string" ? e.date.trim() : "";
    const venue = typeof e.venue === "string" ? e.venue.trim() : "";
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!name || !date || !venue || !reason) continue;
    if (name.length > 200 || date.length > 40 || venue.length > 150 || reason.length < 10 || reason.length > 150) continue;
    const k = `${name}|${date}`;
    if (seenKeys.has(k)) continue;
    if (!candByKey.has(k)) continue; // hallucination — drop
    seenKeys.add(k);
    validated.push({ name, date, venue, reason });
    if (validated.length >= 4) break;
  }

  // Fallback: if LLM produced 0 valid events but we DO have candidates, pick first 2.
  if (validated.length === 0 && candidates.length > 0) {
    for (const c of candidates.slice(0, Math.min(2, candidates.length))) {
      validated.push({
        name: c.name,
        date: c.date,
        venue: c.venue,
        reason: "что-то рядом, может зацепить",
      });
    }
  }

  return { text, events: validated };
}

/** Single-attempt LLM call for the City Radar card. */
async function generateCityRadarOnce(
  built: BuiltPrompt,
  candidates: NearbyEvent[],
  state: CityRadarState,
  model: string,
): Promise<CityRadarOutput | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 1200,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] CR LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] CR JSON parse failed (model=${model})`);
    return null;
  }
  return validateCityRadarOutput(parsed, candidates, state);
}

/** PRIMARY → FALLBACK retry for City Radar. */
export async function generateCityRadar(
  built: BuiltPrompt,
  candidates: NearbyEvent[],
  state: CityRadarState,
): Promise<CityRadarOutput | null> {
  const primary = await generateCityRadarOnce(built, candidates, state, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] CR primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateCityRadarOnce(built, candidates, state, CHAT_FALLBACK_MODEL);
}

/**
 * Sub-spec K — Thursday City Radar orchestrator.
 * Returns a RunOutcome usable by cron-rituals stats.
 */
export async function runCityRadarForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate.
  if (!isThursdayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_thursday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "city_radar",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state, settings")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "city_radar")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 4. Reserve today's run via INSERT ... ON CONFLICT semantics.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "city_radar",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] CR queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch (sub-specs H/I/J lesson).
  try {
    // 5. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markCityRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 6. Read character (system_prompt, name, favorites).
    const { data: character } = await supabase
      .from("characters")
      .select("id, name, system_prompt, favorites")
      .eq("id", characterId)
      .maybeSingle();
    if (!character) {
      await markCityRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Read profile + Ticketmaster integration → state.
    const { data: profile } = await supabase
      .from("profiles")
      .select("city, city_lat, city_lon")
      .eq("id", userId)
      .maybeSingle();
    const { data: tmInt } = await supabase
      .from("user_integrations")
      .select("context_data")
      .eq("user_id", userId)
      .eq("integration_type", "ticketmaster")
      .maybeSingle();
    const state = deriveCityRadarState(profile ?? null, tmInt ?? null);
    const categories = ((tmInt?.context_data as Record<string, unknown> | null)?.categories as string[] | undefined) ?? [];

    // 8. Fetch candidate events (skip API call entirely on State A).
    let candidates: NearbyEvent[] = [];
    if (state !== "A") {
      const cb = state === "B"
        ? [] // empty array → "all categories" via Task 3 override
        : categories;
      const events = await findNearbyEvents(supabase, userId, 100, cb);
      candidates = events ?? [];
    }

    // 9. Ring-buffer filter.
    const surfaced = loadSurfacedEventIds(ucr.settings);
    const surfacedSet = new Set(surfaced);
    const fresh = candidates.filter(c => !surfacedSet.has(c.id));
    // Cap to top 12 LLM input. findNearbyEvents already sorts top_artist
    // matches first then by date, so .slice(0, 12) preserves quality.
    const llmCandidates = fresh.slice(0, 12);

    // 10. topArtists for prompt context (only meaningful in State C with "music")
    let topArtists: string[] = [];
    if (state === "C" && categories.includes("music")) {
      const { data: musicInt } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_music")
        .maybeSingle();
      topArtists = (((musicInt?.context_data as Record<string, unknown> | null)?.top_artists as string[] | undefined) ?? []).slice(0, 12);
    }

    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 11. Build prompt + generate.
    const built = buildCityRadarPrompt({
      character: character as CharacterRow,
      city: profile?.city ?? null,
      state,
      candidates: llmCandidates,
      categories,
      topArtists,
      localDateHuman,
    });
    const parsed = await generateCityRadar(built, llmCandidates, state);
    if (!parsed) {
      await markCityRun(supabase, args, "failed", "generation_failed", null);
      return { kind: "failed", reason: "generation_failed" };
    }

    // 12. Build payload, insert messages row, mark delivered, update ring buffer.
    const stateAActions: CityRadarPayload["actions"] = [
      { label: "Connect Ticketmaster", type: "connect_ticketmaster" },
      { label: "Discuss", type: "chat", content: "почему мне стоит подключить Ticketmaster?" },
    ];
    const stateBCActions: CityRadarPayload["actions"] = [
      { label: "Open Ticketmaster", type: "ticketmaster" },
      { label: "Discuss", type: "chat", content: "почему такой выбор?" },
    ];

    // Re-attach url to the payload events from the matching candidates.
    const eventsWithUrl = parsed.events.map((e) => {
      const match = llmCandidates.find(c => c.name === e.name && c.date === e.date);
      return match?.ticketUrl ? { ...e, url: match.ticketUrl } : e;
    });

    const payload: CityRadarPayload = {
      title: "City Radar",
      text: parsed.text,
      events: eventsWithUrl,
      actions: state === "A" ? stateAActions : stateBCActions,
    };

    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "city_radar",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] CR messages insert failed", msgErr);
      await markCityRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // Mark delivered + update ring buffer with delivered event ids.
    await markCityRun(supabase, args, "delivered", null, payload);

    const deliveredIds = parsed.events
      .map((e) => llmCandidates.find(c => c.name === e.name && c.date === e.date)?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    await appendSurfacedEventIds(supabase, args, deliveredIds);

    // next_run_at: rough next-Thursday-noon-UTC; informational only.
    const nextThursdayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextThursdayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextThursdayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "city_radar");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] CR unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markCityRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (city_radar) to its final status. */
async function markCityRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: CityRadarPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "event_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "city_radar")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] CR markRun update failed", error);
  }
}
