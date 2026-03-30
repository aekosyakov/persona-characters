// supabase/functions/_shared/spoiler_state.ts
//
// TV Spoiler State Machine (spec C1).
//
// States:
//   released        → Episode aired, but we don't know if user watched it yet.
//                     Character says NOTHING about this episode.
//   likely_watched  → 48h+ since air date. Character can ONLY ask "Did you watch it?"
//                     No details, no excitement, no tone hints.
//   confirmed       → User explicitly said they watched. General impressions OK.
//   discussed       → User engaged in discussion. Full details OK.
//
// Transitions:
//   released → likely_watched     (auto: 48h after air date)
//   likely_watched → confirmed    (user says "да"/"посмотрел"/"watched")
//   likely_watched → released     (user says "нет"/"ещё нет" → retry in 2 days)
//   confirmed → discussed         (character discussed, user engaged)

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── Types ──────────────────────────────────────────────

export type SpoilerState = "released" | "likely_watched" | "confirmed" | "discussed";

export interface SpoilerActions {
  canAsk: boolean;           // "Did you watch it?" — only in likely_watched
  canDiscussGeneral: boolean; // "How did you like the finale?" — confirmed+
  canDiscussDetails: boolean; // Specific scenes, theories — discussed only
}

// ── Allowed Actions ────────────────────────────────────

export function getAllowedSpoilerActions(state: SpoilerState): SpoilerActions {
  switch (state) {
    case "released":
      return { canAsk: false, canDiscussGeneral: false, canDiscussDetails: false };
    case "likely_watched":
      return { canAsk: true, canDiscussGeneral: false, canDiscussDetails: false };
    case "confirmed":
      return { canAsk: false, canDiscussGeneral: true, canDiscussDetails: false };
    case "discussed":
      return { canAsk: false, canDiscussGeneral: true, canDiscussDetails: true };
  }
}

// ── Auto-Transition: released → likely_watched ─────────

/**
 * Check all active watchlist entries and auto-transition to likely_watched
 * if the latest episode aired 48h+ ago.
 *
 * Called by the scheduled-messages cron.
 */
export async function autoTransitionSpoilerStates(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  // Find shows in 'released' state with episodes that aired 48h+ ago
  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const { data: shows } = await supabase
    .from("user_watchlist")
    .select("id, tvmaze_show_id, show_name, spoiler_state")
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("spoiler_state", "released");

  if (!shows || shows.length === 0) return 0;

  let transitioned = 0;

  for (const show of shows) {
    // Check show_episodes_cache for latest aired episode
    const { data: cache } = await supabase
      .from("show_episodes_cache")
      .select("last_episode_date")
      .eq("tvmaze_show_id", show.tvmaze_show_id)
      .maybeSingle();

    if (cache?.last_episode_date && cache.last_episode_date <= cutoff) {
      await supabase
        .from("user_watchlist")
        .update({
          spoiler_state: "likely_watched",
          spoiler_state_at: new Date().toISOString(),
        })
        .eq("id", show.id);
      transitioned++;
    }
  }

  return transitioned;
}

// ── User Confirmation Detection ────────────────────────

/** Patterns that confirm the user has watched. */
const WATCHED_PATTERNS =
  /\b(да|yes|посмотрел|видел|смотрел|глянул|watched|saw|seen|конечно|ага|угу|yep|yeah)\b/i;

/** Patterns that deny watching. */
const NOT_WATCHED_PATTERNS =
  /\b(нет|no|не смотрел|ещё нет|еще нет|not yet|haven.t|не видел|не глянул)\b/i;

/**
 * Detect if the user's message confirms or denies watching a show.
 * Returns 'confirmed', 'denied', or null (no signal).
 */
export function detectWatchConfirmation(
  userMessage: string,
): "confirmed" | "denied" | null {
  const msg = userMessage.toLowerCase().trim();

  // Check denial first (more specific)
  if (NOT_WATCHED_PATTERNS.test(msg)) return "denied";
  if (WATCHED_PATTERNS.test(msg)) return "confirmed";

  return null;
}

/**
 * Transition a show's spoiler state based on user response.
 * Call this when the character asked "Did you watch?" and the user replied.
 */
export async function transitionSpoilerState(
  supabase: SupabaseClient,
  userId: string,
  showName: string,
  newState: SpoilerState,
): Promise<void> {
  // Match by show_name (case-insensitive)
  const { data: matches } = await supabase
    .from("user_watchlist")
    .select("id, spoiler_state")
    .eq("user_id", userId)
    .eq("is_active", true)
    .ilike("show_name", `%${showName}%`)
    .limit(1);

  if (matches && matches.length > 0) {
    await supabase
      .from("user_watchlist")
      .update({
        spoiler_state: newState,
        spoiler_state_at: new Date().toISOString(),
      })
      .eq("id", matches[0].id);
  }
}

/**
 * Format spoiler state info for the system prompt.
 */
export function formatSpoilerForPrompt(
  showName: string,
  state: SpoilerState,
): string {
  const actions = getAllowedSpoilerActions(state);

  if (state === "released") {
    return `"${showName}": DO NOT mention any recent episodes. Wait until you know they watched.`;
  }
  if (state === "likely_watched") {
    return (
      `"${showName}": You can ONLY ask "Ты уже посмотрел ${showName}?" — ` +
      `nothing else. No details, no excitement, no hints. Completely neutral tone.`
    );
  }
  if (state === "confirmed") {
    return (
      `"${showName}": User confirmed they watched. You can discuss general impressions ` +
      `("Как тебе?", "Финал, да?"). NO specific scenes, deaths, or twists yet.`
    );
  }
  // discussed
  return `"${showName}": Free to discuss everything — scenes, theories, details.`;
}
