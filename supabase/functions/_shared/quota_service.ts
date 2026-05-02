// supabase/functions/_shared/quota_service.ts
// Extracted from chat_core.ts — image quota resolution and message slot claiming.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ChatCoreError } from "./chat_core.ts";
import { IMAGE_LIMITS, MESSAGE_LIMITS, PRICING } from "./config.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ImageQuotaResult {
  imageQuotaRemaining: number;
  imageQuotaLimit: number;
}

/** Optional structured logger matching prepareChat's _pLog signature. */
type PLog = (msg: string, data?: Record<string, unknown>) => Promise<void>;

const noopLog: PLog = async () => {};

// ---------------------------------------------------------------------------
// resolveImageQuota
// ---------------------------------------------------------------------------

/**
 * Resolves the user's remaining image generation quota by reading the
 * photo credits ledger. The ledger is the single source of truth — monthly
 * grants, booster packs, and spends all roll up into one balance via
 * `get_photo_credits_balance`. `imageQuotaLimit` is still surfaced for
 * tier-display purposes (e.g. "12 / 100 this month").
 */
export async function resolveImageQuota(
  supabase: SupabaseClient,
  userId: string,
  tier: string,
): Promise<ImageQuotaResult> {
  const imageLimit = IMAGE_LIMITS[tier] ?? IMAGE_LIMITS.free;

  // Photo credits ledger is the single source of truth (sub-spec B).
  // Replaces the prior monthly_image_usage + image_boosters resolution.
  const { data: balance } = await supabase.rpc("get_photo_credits_balance", {
    p_user_id: userId,
  });

  return {
    imageQuotaRemaining: (balance as number | null) ?? 0,
    imageQuotaLimit: imageLimit,
  };
}

// ---------------------------------------------------------------------------
// claimMessageSlot
// ---------------------------------------------------------------------------

/**
 * Claims a message slot for the user. Free tier checks lifetime total;
 * paid tiers claim a daily slot. Throws ChatCoreError on limit reached.
 */
export async function claimMessageSlot(
  supabase: SupabaseClient,
  userId: string,
  tier: string,
  dailyLimit: number,
  log: PLog = noopLog,
): Promise<void> {
  if (tier === "free") {
    // Demo mode: 30 messages TOTAL, not per day
    const { data: canSend, error: freeErr } = await supabase.rpc("check_free_message_limit", {
      p_user_id: userId,
      p_limit: MESSAGE_LIMITS.free,
    });

    await log("free_check", { canSend, err: freeErr?.message, limit: MESSAGE_LIMITS.free });

    if (freeErr) {
      console.error("[prepareChat] check_free_message_limit RPC failed:", freeErr);
    }

    if (canSend === false) {
      throw new ChatCoreError(403, {
        error: "demo_limit",
        type: "messages",
        total_sent: MESSAGE_LIMITS.free,
        paywall: {
          plus_price: PRICING.plus.monthly,
          pro_price: PRICING.pro.monthly,
          plus_features: PRICING.plus.features,
          pro_features: PRICING.pro.features,
        },
      });
    }
  } else {
    // Plus/Pro: daily message limit
    await log("paid_claim", { tier, dailyLimit });
    const { data: claimed, error: claimError } = await supabase.rpc(
      "claim_daily_message",
      { p_user_id: userId, p_limit: dailyLimit }
    );

    await log("paid_claim_result", { claimed, err: claimError?.message });

    if (claimError || !claimed) {
      throw new ChatCoreError(429, {
        error: "Daily message limit reached",
        limit: dailyLimit,
        tier,
      });
    }
  }
}
