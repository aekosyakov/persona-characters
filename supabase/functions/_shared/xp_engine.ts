// supabase/functions/_shared/xp_engine.ts
// Extracted from chat_core.ts — XP calculation, streak, level-up, gallery/secret unlocks,
// daily usage tracking, memory extraction trigger, memory nudge, and feature unlock detection.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MEMORY_CAP, CHAT } from "./config.ts";
import { dripAmountForLevel } from "./credits_drip.ts";
import {
  type CatalogReward,
  getCatalogTransitionsFromJson,
  getProgressionCatalog,
} from "./progression/index.ts";
import { tierTransitionToLevel } from "./rewards_catalog.ts";
import {
  emitLevelUpCardsForLevel,
  type SubscriptionTier,
} from "./level_up_cards.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const SESSION_GAP_MS = CHAT.SESSION_GAP_MS;
const MEMORY_NUDGE_COOLDOWN_DAYS = CHAT.MEMORY_NUDGE_COOLDOWN_DAYS;
const MEMORY_EXTRACT_EVERY_N = CHAT.MEMORY_EXTRACT_EVERY_N;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface XpContext {
  supabase: SupabaseClient;
  userId: string;
  characterId: string;
  conversationId: string;
  tier: string;
  currentLevel: number;
  currentMode: string;
  levelCap: number;
  prevLastMessageAt: string | null;
  isNewConversation: boolean;
  newMessageCount: number;
  content: string;
  tokensUsed: number;
  trigger?: string;
  relationship: { level: number; xp: number; mode: string; last_interaction_at: string | null } | null;
  milestones: Array<{ level: number; name: string; hint?: string; behavior?: string }>;
  /**
   * Character's personality_type. Drives the personality_tags filter in
   * getCatalogTransitions so a supportive character only receives rewards
   * tagged for supportive (or untagged universal rewards). `null` for UGC
   * characters that never set the field — they only see universal rewards.
   */
  /** Character's personality_type. Optional so older call sites that
   *  haven't been migrated to pass it still compile — when omitted /
   *  null, getProgressionCatalog falls back to the `supportive` bundle. */
  personalityType?: string | null;
}

export interface PhotoCreditsGranted {
  /** Total credits granted across the level transition (sum across all levels in the range). */
  delta: number;
  /** "milestone" if any of the granted levels was a milestone payout, else "level_drip". */
  reason: "level_drip" | "milestone";
  /** Authoritative balance after the grants — read from the last grant_photo_credits RPC return. */
  newBalance: number;
}

export interface XpResult {
  xp: number;
  level: number;
  newLevel: number | null;
  milestone: string | null;
  streakDays: number;
  bestStreakDays: number;
  dailyCount: number;
  memoryCount: number;
  memoryCap: number;
  memoryNudge: boolean;
  unlockedFeatures: string[];
  /**
   * Photo credits granted as part of this level-up, with the post-grant
   * balance straight from the RPC. `null` when no level-up happened or
   * when the level-up landed on rewards that don't grant credits
   * (e.g. mode_unlock / feature_unlock — see xp_engine § 5).
   *
   * Surfaced so chat_core.ts can override `imageQuotaRemaining` (which is
   * snapshot-at-start-of-request) with the post-grant value, and so the
   * client can show a "+N photo credits" toast tied to the level-up.
   */
  photoCreditsGranted: PhotoCreditsGranted | null;
}

/** Optional structured logger matching postProcess's _dbLog signature. */
type DbLog = (tag: string, msg: string, data?: Record<string, unknown>) => Promise<void>;

const noopLog: DbLog = async () => {};

// ---------------------------------------------------------------------------
// processXpAndProgression
// ---------------------------------------------------------------------------

/**
 * Handles the full post-response XP and progression pipeline:
 * 1. Calculate XP gain (base + effort bonus + session bonus + engagement bonus)
 * 2. Award XP via DB RPC
 * 3. Update streak (timezone-aware)
 * 4. Detect level-up
 * 5. Unlock gallery photos on level-up
 * 6. Queue character secrets on level-up
 * 7. Read daily message count & increment token usage
 * 8. Trigger memory extraction (every Nth message, fire-and-forget)
 * 9. Calculate memory count & nudge
 * 10. Detect feature unlocks
 * 11. Update last_active_at on profile
 */
export async function processXpAndProgression(
  ctx: XpContext,
  log: DbLog = noopLog,
): Promise<XpResult> {
  const {
    supabase,
    userId,
    characterId,
    conversationId,
    tier,
    currentLevel,
    currentMode,
    levelCap,
    prevLastMessageAt,
    isNewConversation,
    newMessageCount,
    content,
    tokensUsed,
    trigger,
    relationship,
    milestones,
    personalityType,
  } = ctx;

  const now = new Date();

  // ─── 1. Calculate XP ───────────────────────────────────────────────────────
  let totalXpGain = 0;

  if (trigger) {
    if (currentLevel < levelCap) {
      totalXpGain = 1;
    }
  } else if (currentLevel < levelCap) {
    const effortBonus = content.length > 100 ? 2 : 0;
    let baseXp: number;
    if (currentLevel <= 10) {
      baseXp = 5 + effortBonus;
    } else if (currentLevel <= 25) {
      baseXp = 3 + effortBonus;
    } else {
      baseXp = 2 + effortBonus;
    }
    totalXpGain += baseXp;

    const lastInteraction = relationship?.last_interaction_at;
    if (lastInteraction) {
      const hoursSinceLast = (now.getTime() - new Date(lastInteraction).getTime()) / 3600000;
      const isNewSession =
        isNewConversation ||
        !prevLastMessageAt ||
        now.getTime() - new Date(prevLastMessageAt).getTime() > SESSION_GAP_MS;

      if (hoursSinceLast <= 24 && isNewSession) {
        totalXpGain += 5;
      }
    }

    if (newMessageCount === 10 || newMessageCount === 12) {
      totalXpGain += 3;
    }
  }

  const prevLevel = currentLevel;

  // ─── 2. Award accumulated XP ──────────────────────────────────────────────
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

  // ─── 3. Update streak (timezone-aware) ────────────────────────────────────
  const { data: streakResult } = await supabase.rpc("update_streak", {
    p_user_id: userId,
    p_character_id: characterId,
  });
  const streakDays = streakResult?.[0]?.streak_days ?? 0;
  const bestStreakDays = streakResult?.[0]?.best_streak_days ?? 0;

  // ─── 4. Read back updated level/xp ────────────────────────────────────────
  const { data: updatedRel } = await supabase
    .from("relationship_levels")
    .select("level, xp")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();

  let newLevel = updatedRel?.level ?? prevLevel;
  const newXp = updatedRel?.xp ?? 0;

  if (newLevel > levelCap) {
    newLevel = levelCap;
    await supabase
      .from("relationship_levels")
      .update({ level: levelCap })
      .eq("user_id", userId)
      .eq("character_id", characterId);
  }

  // ─── 5. Level-up handling ─────────────────────────────────────────────────
  const milestoneLevels = milestones.map((m: { level: number }) => m.level);
  let levelUpData: { new_level: number; milestone: string | null } | null = null;
  let photoCreditsGranted: PhotoCreditsGranted | null = null;
  if (newLevel !== prevLevel) {
    const hitMilestone = milestoneLevels.includes(newLevel);
    let milestoneDesc: string | null = null;
    if (hitMilestone && newLevel > prevLevel) {
      const ms = milestones.find((m: { level: number; name: string }) => m.level === newLevel);
      milestoneDesc = ms?.name ?? null;
    }

    // Catalog-aware level-up: prefer per-character flavor when catalog rewards fire.
    if (newLevel > prevLevel) {
      // Bundle is JSON-driven, already personality-filtered. Edit
      // _shared/progression/{personality}.json + redeploy to change rewards.
      const bundle = getProgressionCatalog(personalityType);
      const fired = getCatalogTransitionsFromJson(personalityType, prevLevel, newLevel, tier);

      if (fired.length > 0) {
        // Highest-priority fired row drives the milestone string.
        // (already sorted by level, display_order, id by getCatalogTransitions)
        const top = fired[0];
        const { data: flavor } = await supabase
          .from("character_rewards_flavor")
          .select("flavor")
          .eq("character_id", characterId)
          .eq("flavor_key", top.flavor_key)
          .maybeSingle();
        const intro = (flavor?.flavor as { character_voice_intro?: string } | null)
          ?.character_voice_intro;
        if (intro && intro.length > 0) {
          milestoneDesc = intro;
        }

        // Fire-and-forget event log write + card emit. Card emit is chained
        // after the RPC so the event row exists before we look it up.
        const rewardIds = fired.map((r) => r.id);
        const tierForCard: SubscriptionTier =
          tier === "plus" || tier === "pro" ? tier : "free";
        void (async () => {
          try {
            await supabase.rpc("record_level_up_event", {
              p_user_id: userId,
              p_character_id: characterId,
              p_level: newLevel,
              p_reward_ids: rewardIds,
            });
            await emitLevelUpCardsForLevel(supabase, {
              userId,
              characterId,
              level: newLevel,
              rewardIds,
              conversationId,
              userTier: tierForCard,
            });
          } catch (err) {
            console.warn(
              "[rewards] record_level_up_event or card emit failed",
              err,
            );
          }
        })();
      }

      // Photo credits: drip on empty levels, milestone on milestone_credits levels.
      //
      // We `await` each grant (instead of fire-and-forget) so that:
      //   1. The RPC's returned new balance is the authoritative source for
      //      the post-grant quota — chat_core uses it to override
      //      `imageQuotaRemaining` (otherwise the snapshot-at-start-of-request
      //      reads stale and the client shows the old number until the next
      //      message round-trip).
      //   2. We can report the actual delta + reason to the client so it can
      //      surface a "+N photo credits" toast on level-up rather than
      //      silently bumping the counter.
      // Cost: one extra DB roundtrip per level in the transition — only on
      // level-up turns, which are rare. Acceptable.
      let creditsDelta = 0;
      let creditsLastBalance: number | null = null;
      let anyMilestone = false;

      for (let lvl = prevLevel + 1; lvl <= newLevel; lvl++) {
        const rewardsAtLevel = bundle.rewards.filter((r) => r.level === lvl);
        const milestone = rewardsAtLevel.find((r) => r.type === "milestone_credits");

        if (milestone) {
          const amount = (milestone.payload as { amount: number }).amount;
          try {
            const { data: newBalance, error } = await supabase.rpc(
              "grant_photo_credits",
              {
                p_user_id: userId,
                p_delta: amount,
                p_reason: "milestone",
                p_reference_id: milestone.id,
              },
            );
            if (error) {
              console.warn("[credits] milestone grant failed", error);
            } else {
              creditsDelta += amount;
              anyMilestone = true;
              if (typeof newBalance === "number") creditsLastBalance = newBalance;
            }
          } catch (err) {
            console.warn("[credits] milestone grant threw", err);
          }
        } else if (rewardsAtLevel.length === 0) {
          const dripAmount = dripAmountForLevel(lvl);
          try {
            const { data: newBalance, error } = await supabase.rpc(
              "grant_photo_credits",
              {
                p_user_id: userId,
                p_delta: dripAmount,
                p_reason: "level_drip",
                p_reference_id: `lvl_${lvl}`,
              },
            );
            if (error) {
              console.warn("[credits] drip grant failed", error);
            } else {
              creditsDelta += dripAmount;
              if (typeof newBalance === "number") creditsLastBalance = newBalance;
            }
          } catch (err) {
            console.warn("[credits] drip grant threw", err);
          }
        }
        // Else: this level has a non-milestone catalog reward (mode_unlock /
        // photo_pack / feature_unlock). No drip — the catalog reward is the
        // celebration for this level.
      }

      if (creditsDelta > 0 && creditsLastBalance !== null) {
        photoCreditsGranted = {
          delta: creditsDelta,
          reason: anyMilestone ? "milestone" : "level_drip",
          newBalance: creditsLastBalance,
        };
      }
    }

    levelUpData = { new_level: newLevel, milestone: milestoneDesc };

    // ─── 5a. Queue gallery photos ─────────────────────────────────────────
    if (newLevel > prevLevel) {
      const photoQuery = supabase
        .from("gallery_photo_levels")
        .select("image_id, unlock_level, flirt_only")
        .eq("character_id", characterId)
        .gt("unlock_level", Math.max(prevLevel, 1))
        .lte("unlock_level", newLevel);

      if (currentMode === "friend") {
        photoQuery.eq("flirt_only", false);
      }

      const { data: newPhotos } = await photoQuery;

      if (newPhotos && newPhotos.length > 0) {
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
          const unlockRows = trulyNew.map((p: { image_id: string }) => ({
            user_id: userId,
            character_id: characterId,
            image_id: p.image_id,
          }));
          await supabase
            .from("gallery_unlocks")
            .upsert(unlockRows, { onConflict: "user_id,character_id,image_id" });

          console.log(
            `Unlocked ${trulyNew.length} gallery photos (level ${prevLevel} -> ${newLevel})`
          );
        }
      }
    }

    // ─── 5b. Queue secrets ────────────────────────────────────────────────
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
        console.log(
          `Queued ${trulyNewSecrets.length} secrets for delivery (level ${prevLevel} -> ${newLevel})`
        );
      }
    }
  }

  // ─── 6. Read daily message count ──────────────────────────────────────────
  const { data: dailyData } = await supabase
    .from("daily_usage")
    .select("messages_sent")
    .eq("user_id", userId)
    .eq("date", now.toISOString().split("T")[0])
    .single();

  const dailyCount = dailyData?.messages_sent ?? 0;

  // ─── 7. Update token usage ────────────────────────────────────────────────
  await supabase.rpc("increment_daily_usage", {
    p_user_id: userId,
    p_messages: 0,
    p_tokens: tokensUsed,
  });

  // ─── 8. Memory extraction (fire-and-forget, every Nth message) ────────────
  if (newMessageCount % MEMORY_EXTRACT_EVERY_N === 0) {
    const extractUrl = `${SUPABASE_URL}/functions/v1/extract-memories`;
    const extractFetch = fetch(extractUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        conversation_id: conversationId,
        user_id: userId,
        character_id: characterId,
        last_n: CHAT.MEMORY_EXTRACT_LAST_N,
      }),
    }).catch((err) => console.error("Memory extraction trigger failed:", err));
    // @ts-ignore: keep worker alive long enough for the fetch to leave
    if (typeof EdgeRuntime !== "undefined") {
      // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
      EdgeRuntime.waitUntil(extractFetch);
    }
  }

  // ─── 9. Memory count + nudge logic ────────────────────────────────────────
  const memoryCap = MEMORY_CAP[tier] ?? MEMORY_CAP.free;
  const { count: memoryCount } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .is("archived_at", null)
    .is("reminder_date", null)
    .in("memory_type", ["fact", "preference", "event"]);

  const actualMemoryCount = memoryCount ?? 0;

  let memoryNudge = false;
  if (tier === "free" && actualMemoryCount >= memoryCap) {
    const { data: relForNudge } = await supabase
      .from("relationship_levels")
      .select("last_memory_nudge_at")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .maybeSingle();

    const lastNudge = relForNudge?.last_memory_nudge_at;
    const nudgeCooldownMs = MEMORY_NUDGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    if (!lastNudge || Date.now() - new Date(lastNudge).getTime() > nudgeCooldownMs) {
      memoryNudge = true;
      await supabase
        .from("relationship_levels")
        .update({ last_memory_nudge_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("character_id", characterId);
    }
  }

  // ─── 10. Legacy feature-unlock SSE field ──────────────────────────────────
  // The catalog → user_level_up_events stream (see step 9 above) is the new
  // source for client-side unlock celebrations. The legacy SSE field
  // `unlocked_features` is kept on XpResult for client-schema compatibility
  // but is always empty after sub-spec C dropped feature_unlock_levels.
  const unlockedFeatures: string[] = [];

  // ─── 11. Update last_active_at (fire-and-forget) ──────────────────────────
  Promise.resolve(
    supabase
      .from("profiles")
      .update({
        last_active_at: new Date().toISOString(),
        last_active_character_id: characterId,
      })
      .eq("id", userId)
  ).catch((err: Error) => console.error("last_active_at update failed:", err));

  await log("xp_engine", "DONE", { level: newLevel, xp: newXp, streak: streakDays });

  return {
    xp: newXp,
    level: newLevel,
    newLevel: levelUpData?.new_level ?? null,
    milestone: levelUpData?.milestone ?? null,
    streakDays,
    bestStreakDays,
    dailyCount,
    memoryCount: actualMemoryCount,
    memoryCap,
    memoryNudge,
    unlockedFeatures,
    photoCreditsGranted,
  };
}

// ---------------------------------------------------------------------------
// recordTierUpgradeEvents
// ---------------------------------------------------------------------------

/** Records tier-upgrade level-up events for every (user, character)
 *  the user has a relationship with. Called by the IAP webhook handler
 *  when subscription_tier changes. Currently no live caller — the IAP
 *  integration is a separate sub-spec.
 *
 *  Idempotent via record_level_up_event's ON CONFLICT DO NOTHING:
 *  re-running the same upgrade is a no-op.
 */
export async function recordTierUpgradeEvents(
  supabase: SupabaseClient,
  userId: string,
  prevTier: string,
  newTier: string,
): Promise<void> {
  const tierLevel = tierTransitionToLevel(prevTier, newTier);
  if (tierLevel === 0) return; // no upgrade

  const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };
  const prevRank = TIER_RANK[prevTier] ?? 0;
  const newRank = TIER_RANK[newTier] ?? 0;

  // Tier upgrade is global; we celebrate per (user, character) the user
  // has a relationship with. Use the user's per-character level so we
  // don't celebrate a tier-locked reward they're still below the level for.
  // Each character has its own personality_type → look up the matching
  // JSON bundle so the user only sees rewards their character qualifies for.
  const { data: relationships } = await supabase
    .from("relationship_levels")
    .select("character_id, level, characters!inner(personality_type)")
    .eq("user_id", userId);

  for (const rel of relationships ?? []) {
    const userLevel = (rel as { level: number }).level ?? 1;
    const characterId = (rel as { character_id: string }).character_id;
    // PostgREST `!inner` join with single-row child returns the row as an
    // array of length 1, not as an object. Pull the first (only) entry.
    const charsField = (rel as { characters: unknown }).characters;
    const charRow = Array.isArray(charsField) ? charsField[0] : charsField;
    const personality =
      (charRow as { personality_type?: string | null } | null)?.personality_type ?? null;

    const bundle = getProgressionCatalog(personality);
    const upgradeRewards: CatalogReward[] = bundle.rewards.filter((r) => {
      const reqRank = TIER_RANK[r.tier_required] ?? 99;
      return reqRank > prevRank && reqRank <= newRank && userLevel >= r.level;
    });
    if (upgradeRewards.length === 0) continue;

    const upgradeRewardIds = upgradeRewards.map((r) => r.id);
    const tierForCard: SubscriptionTier =
      newTier === "plus" || newTier === "pro" ? newTier : "free";

    // For tier-upgrade events we have no chat conversation in scope. Look up
    // the user's most recent conversation for this character, or skip card
    // emit entirely if none exists. Tier-upgrade card emit is best-effort.
    void (async () => {
      try {
        await supabase.rpc("record_level_up_event", {
          p_user_id: userId,
          p_character_id: characterId,
          p_level: tierLevel,
          p_reward_ids: upgradeRewardIds,
        });

        const { data: convo } = await supabase
          .from("conversations")
          .select("id")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .order("last_message_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (convo?.id) {
          await emitLevelUpCardsForLevel(supabase, {
            userId,
            characterId,
            level: tierLevel,
            rewardIds: upgradeRewardIds,
            conversationId: convo.id as string,
            userTier: tierForCard,
          });
        }
      } catch (err) {
        console.warn(
          "[rewards] tier-upgrade event or card emit failed",
          err,
        );
      }
    })();
  }
}
