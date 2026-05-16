// supabase/functions/_shared/rituals.ts
//
// Ritual catalog — static config (mirrors SCENE_PACKS / MODE_METADATA pattern).
// Sub-spec H ships the daily_look emitter; the other 3 are stubbed here as
// "coming soon" placeholders so the GET endpoint can already return them
// without a schema change when sub-specs I/J/K go live.
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 5
//
// Level discipline: `unlock_level` for rituals that have a `ritual_unlock`
// reward (weekly_playlist, friday_watchlist, city_radar) is resolved from
// `_shared/progression/{personality}.json` at module init. Rituals without
// a JSON entry (`daily_look` — default-enabled at low level) keep an
// inline fallback here. The resolver enforces cross-personality
// consistency: if the same ritual carries different levels in different
// personality catalogs, module init throws and the edge function refuses
// to boot — loud failure beats silent UI/cron desync.

import {
  getProgressionCatalog,
  type Personality,
} from "./progression/index.ts";

export type RitualId =
  | "daily_look"
  | "weekly_playlist"
  | "friday_watchlist"
  | "city_radar";

/** Stored states (constrained by DB CHECK). */
export type StoredRitualState =
  | "active"
  | "suggested"
  | "needs_integration"
  | "needs_city"
  | "paused"
  | "locked_tier"
  | "not_enough_data";

/** Computed states returned by GET /rituals. Adds two computed-only markers:
 *   - "not_implemented_yet": ritual exists in catalog but cron-rituals
 *     doesn't fire it yet (shipped:false definitions).
 *   - "locked_level": user's relationship_level < ritual.unlock_level.
 *     Computed at read time; never stored. The cron dispatcher skips
 *     dispatching the ritual entirely until the user crosses unlock_level. */
export type RitualState =
  | StoredRitualState
  | "not_implemented_yet"
  | "locked_level";

export interface RitualDefinition {
  id: RitualId;
  title: string;
  title_ru: string;
  icon: string;
  category: "photo" | "music" | "tv" | "events";
  cadence:
    | { type: "daily" }
    | { type: "weekly"; day_of_week: number }       // 0=Sun … 6=Sat
    | { type: "event_based"; max_freq_days: number };
  required_integrations: Array<"music" | "tvmaze" | "ticketmaster">;
  requires_city: boolean;
  output_type: "photo_card" | "playlist_card" | "watchlist_card" | "event_card";
  default_enabled: boolean;
  primary_only: boolean;
  tier_required: "free" | "plus" | "pro";
  /** True if cron-rituals knows how to fire this ritual today. False = stub. */
  shipped: boolean;
  /** Minimum relationship_level required for the ritual to fire. Below this,
   *  cron skips dispatch and GET /rituals returns state="locked_level". The
   *  unlock is also surfaced in the Pulse "Что впереди" feed via the matching
   *  ritual_unlock row in rewards_catalog. */
  unlock_level: number;
}

/** Default `unlock_level` for rituals that have no `ritual_unlock` reward
 *  in the progression JSONs. `daily_look` is default-enabled at low level
 *  and never had a reward card. The other three rituals are temporarily
 *  unshipped (see RITUAL_DEFINITIONS.*.shipped) — their ritual_unlock rows
 *  were stripped from the personality catalogs so they no longer appear
 *  in Pulse "Что впереди". The fallbacks below keep the resolver from
 *  throwing at module init so the catalog still type-checks and the cron
 *  level-gate still has a number to compare against if we flip them back on. */
const RITUAL_LEVEL_FALLBACK: Partial<Record<RitualId, number>> = {
  daily_look: 3,
  weekly_playlist: 8,
  friday_watchlist: 15,
  city_radar: 21,
};

const ALL_PERSONALITIES: Personality[] = [
  "supportive",
  "mysterious",
  "intellectual",
  "provocative",
];

/** Resolve a ritual's unlock level from the progression JSONs at module
 *  init. Throws if (a) the ritual has no `ritual_unlock` reward in any
 *  personality AND no fallback, or (b) the ritual exists in multiple
 *  personalities at different levels — that's a content-drift bug the
 *  edge function should refuse to boot on. */
function resolveRitualUnlockLevel(ritualId: RitualId): number {
  const seen = new Map<Personality, number>();
  for (const p of ALL_PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    for (const r of catalog.rewards) {
      if (r.type !== "ritual_unlock") continue;
      if ((r.payload as { ritual_id?: string }).ritual_id !== ritualId) continue;
      seen.set(p, r.level);
    }
  }
  if (seen.size === 0) {
    const fallback = RITUAL_LEVEL_FALLBACK[ritualId];
    if (fallback === undefined) {
      throw new Error(
        `[rituals] no ritual_unlock reward or fallback for "${ritualId}"`,
      );
    }
    return fallback;
  }
  const distinct = new Set(seen.values());
  if (distinct.size !== 1) {
    throw new Error(
      `[rituals] ritual "${ritualId}" has different unlock_level across personalities: ${
        JSON.stringify([...seen])
      }`,
    );
  }
  return [...distinct][0];
}

export const RITUAL_DEFINITIONS: Record<RitualId, RitualDefinition> = {
  daily_look: {
    id: "daily_look",
    title: "Daily Look",
    title_ru: "Daily Look",
    icon: "📸",
    category: "photo",
    cadence: { type: "daily" },
    required_integrations: [],
    requires_city: false,
    output_type: "photo_card",
    default_enabled: true,
    primary_only: true,
    tier_required: "free",
    shipped: true,
    unlock_level: resolveRitualUnlockLevel("daily_look"),
  },
  weekly_playlist: {
    id: "weekly_playlist",
    title: "Weekly Playlist",
    title_ru: "Weekly Playlist",
    icon: "🎧",
    category: "music",
    cadence: { type: "weekly", day_of_week: 1 },
    required_integrations: ["music"],
    requires_city: false,
    output_type: "playlist_card",
    default_enabled: true,
    primary_only: true,
    tier_required: "free",
    shipped: false,
    unlock_level: resolveRitualUnlockLevel("weekly_playlist"),
  },
  friday_watchlist: {
    id: "friday_watchlist",
    title: "Friday Watchlist",
    title_ru: "Friday Watchlist",
    icon: "📺",
    category: "tv",
    cadence: { type: "weekly", day_of_week: 5 },
    required_integrations: ["tvmaze"],
    requires_city: false,
    output_type: "watchlist_card",
    default_enabled: true,
    primary_only: true,
    tier_required: "free",
    shipped: false,
    unlock_level: resolveRitualUnlockLevel("friday_watchlist"),
  },
  city_radar: {
    id: "city_radar",
    title: "City Radar",
    title_ru: "City Radar",
    icon: "🎟️",
    category: "events",
    cadence: { type: "weekly", day_of_week: 4 },
    required_integrations: ["ticketmaster"],
    requires_city: true,
    output_type: "event_card",
    default_enabled: true,
    primary_only: true,
    tier_required: "free",
    shipped: false,
    unlock_level: resolveRitualUnlockLevel("city_radar"),
  },
};

/** Render the cadence as a user-facing label per spec § 7.2. */
export function cadenceLabel(def: RitualDefinition): string {
  switch (def.cadence.type) {
    case "daily":
      return "Every day";
    case "weekly": {
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday",
                    "Thursday", "Friday", "Saturday"];
      return days[def.cadence.day_of_week] ?? "Weekly";
    }
    case "event_based":
      return "Event-based";
  }
}
