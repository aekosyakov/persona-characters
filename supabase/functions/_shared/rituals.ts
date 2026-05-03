// supabase/functions/_shared/rituals.ts
//
// Ritual catalog — static config (mirrors SCENE_PACKS / MODE_METADATA pattern).
// Sub-spec H ships the daily_look emitter; the other 3 are stubbed here as
// "coming soon" placeholders so the GET endpoint can already return them
// without a schema change when sub-specs I/J/K go live.
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 5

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

/** Computed states returned by GET /rituals. Adds the V1 stub marker. */
export type RitualState = StoredRitualState | "not_implemented_yet";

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
    shipped: true,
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
    shipped: true,
  },
  city_radar: {
    id: "city_radar",
    title: "City Radar",
    title_ru: "City Radar",
    icon: "🎟️",
    category: "events",
    cadence: { type: "weekly", day_of_week: 4 },   // ← was event_based
    required_integrations: ["ticketmaster"],
    requires_city: true,
    output_type: "event_card",
    default_enabled: true,                          // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: true,                                  // ← was false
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
