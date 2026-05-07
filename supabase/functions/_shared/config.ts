// supabase/functions/_shared/config.ts
//
// Centralized configuration for all edge functions.
// EVERY tunable constant lives here. No more hunting through 15 files.
//
// Usage:  import { LIMITS, PRICING, PROACTIVE, ... } from "../_shared/config.ts";

// ═══════════════════════════════════════════════════════════════════════════
// SUBSCRIPTION TIER LIMITS
// ═══════════════════════════════════════════════════════════════════════════

/** Message limits per subscription tier.
 *  Free = TOTAL lifetime (demo mode), not per day.
 *  Plus/Pro = per day.
 */
export const MESSAGE_LIMITS: Record<string, number> = {
  free: 30,    // TOTAL lifetime (demo) — across all characters
  plus: 100,   // per day (decoy tier)
  pro: 500, // per day (Pro — target tier)
};

/** Image generation limits per subscription tier (MONTHLY).
 *  All tiers = per calendar month.
 *  Model: Qwen Image 2.0 @ $0.028/photo.
 */
export const IMAGE_LIMITS: Record<string, number> = {
  free: 10,       // per month
  plus: 100,      // per month
  pro: 250, // per month (Pro)
};

/** Character level cap per subscription tier */
export const LEVEL_CAP: Record<string, number> = {
  free: 50,
  plus: 100,
  pro: 100,
};

/** Memory cap per subscription tier (Memory V1).
 *  Unified to 50 across all tiers — overflow handling kicks in at the same
 *  point regardless of subscription. Differentiation moved to PINNED_SLOTS. */
export const MEMORY_CAP: Record<string, number> = {
  free: 50,
  plus: 50,
  pro: 50,
};

/** Number of pin slots per subscription tier (Memory V1).
 *  Pinned memories are protected from archival/overflow eviction. */
export const PINNED_SLOTS: Record<string, number> = {
  free: 3,
  plus: 10,
  pro: 30,
};

/** Max active memories surfaced to recall on any single chat turn (Memory V1). */
export const ACTIVE_RECALL_LIMIT = 20;

/** Max UGC characters a user can CREATE per tier */
export const UGC_LIMITS: Record<string, number> = {
  free: 3,
  plus: 10,
  pro: 100,
};

/** Primary chat model for ALL tiers. Switch this string to swap providers
 *  globally (no per-user mapping, no hardcoded literals in llm_provider.ts).
 *  Recognised values are routed via llm_provider.ts:
 *    "claude-haiku-4-5-20251001" → Anthropic (no fallback needed)
 *    "gemini-2.5-flash"          → Google OpenAI-compat (Haiku fallback)
 *    "deepseek-v3.2"             → AtlasCloud OpenAI (no fallback — see below)
 *  2026-05-01: switched primary to gemini-2.5-flash. Cheaper + faster, with
 *  CHAT_FALLBACK_MODEL catching truncation/JSON failures. */
export const PRIMARY_CHAT_MODEL = "gemini-2.5-flash";

/** Fallback model used when PRIMARY_CHAT_MODEL fails (truncated JSON,
 *  schema violation, 5xx). Anthropic Haiku 4.5 — known-good structured
 *  output, strict tool_use mode. Set to the empty string to disable
 *  fallback entirely (callers will surface the primary's error). */
export const CHAT_FALLBACK_MODEL = "claude-haiku-4-5-20251001";

/** Model selection per subscription tier. Currently uniform — all tiers
 *  go to PRIMARY_CHAT_MODEL. Per-tier differentiation can be re-introduced
 *  here if a higher-tier model is desired later. */
export const MODEL_FOR_TIER: Record<string, string> = {
  free: PRIMARY_CHAT_MODEL,
  plus: PRIMARY_CHAT_MODEL,
  pro: PRIMARY_CHAT_MODEL,
};

/** Per-user model override. Wins over MODEL_FOR_TIER. Use sparingly —
 *  only for active A/B experiments where one specific user needs a
 *  non-default provider (e.g. testing a new model's refusal-rate without
 *  changing the global default). The fallback gate in llm_provider.ts
 *  applies to PRIMARY_CHAT_MODEL only — overridden users see the primary
 *  failure as-is, that's the point of the experiment.
 *
 *  Why V3.2 not V4 Pro: V4 Pro is a reasoning model — it spends maxTokens
 *  on internal reasoning_content (like o1) and our 300-token budget left
 *  message.content empty. V3.2 is plain chat, same low-refusal property. */
export const MODEL_OVERRIDE_BY_USER_ID: Record<string, string> = {
  // (macstudiotester removed 2026-05-07 — pin to deepseek-v3.2 was harming
  //  the user: V3.2 has no json_schema mode, ignored response_format on
  //  heavy stylistic prompts (Vampire/Poet → 57 % of restyle turns
  //  degraded to prose with empty suggestions in last 24h), can't see
  //  uploaded photos (text-only path drops image blocks), and the Haiku-
  //  fallback gate excluded DeepSeek explicitly. Result: empty bubbles,
  //  stale chips, character "ignoring" user photos. Verified in
  //  debug_log PASS1_DONE on 2026-05-04..07. The A/B is not worth
  //  shipping a broken UX to a real user.)
  // (aekosyakov removed 2026-05-01 — gemini-2.5-flash is now the default
  //  for everyone; no per-user override needed.)
};

/** Max tokens per response, by tier.
 *  Pass-1 must fit BOTH the chat reply (typically 100–300 chars) AND the
 *  trailing `<<SUGGESTIONS>>` block (6 lines × ~50 chars). On Russian
 *  Cyrillic — ~2 tokens/char — that's ≈ 400–600 tokens. The previous 150
 *  was hitting the ceiling mid-suggestion and producing fragments like
 *  "я т" as standalone chips.
 *
 *  Lowered from 500 → 350 → 300 (27 Apr 2026) because Claude was using
 *  the full budget on info-dump replies (Nikki+alexdepijp, Diego: 3-bubble
 *  walls of text on "tell me about yourself" / multi-message turns despite
 *  the prompt's "1-2 sentences" rule). Math: ~80 tokens for suggestions
 *  block, ~150 tokens for inline-card defer JSON when present, leaves
 *  ~70-100 for the actual reply — 1 short sentence in EN, ~1 in RU. */
export const MAX_TOKENS: Record<string, number> = {
  free: 300,
  plus: 300,
  pro: 300,
};

// ═══════════════════════════════════════════════════════════════════════════
// PRICING (shown in paywall errors)
// ═══════════════════════════════════════════════════════════════════════════

export const PRICING = {
  plus: {
    monthly: "$14.99/mo",
    yearly: "$99.99/yr",
    features: [
      "50 messages/day",
      "3 photos/day",
      "Create up to 5 characters",
      "Publish your characters",
      "All integrations",
    ],
  },
  pro: {
    monthly: "$29.99/mo",
    yearly: "$199.99/yr",
    features: [
      "Unlimited messages",
      "10 photos/day",
      "No watermark",
      "Voice & calls",
      "Create up to 20 characters",
      "Exclusive scenes",
    ],
  },
};

// ═══════════════════════════════════════════════════════════════════════════
// PROACTIVE MESSAGE SYSTEM
// ═══════════════════════════════════════════════════════════════════════════

export const PROACTIVE = {
  /** Max proactive messages per day (social + content combined). Safety cap. */
  DAILY_LIMIT: 8,
  /** Max proactive messages per week. Safety cap. */
  WEEKLY_LIMIT: 56,
  /** Minimum gap between social proactive messages for same user (ms) */
  MIN_GAP_MS: 4 * 60 * 60 * 1000, // 4 hours
  /** Probability of selecting secondary character instead of primary */
  SECONDARY_CHANCE: 0.30,
  /** Max words in a proactive message */
  MAX_WORDS: 25,
  /** Lookback for anti-repetition context (ms) */
  ANTI_REPEAT_WINDOW_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  /** Max recent scheduled messages for anti-repetition */
  ANTI_REPEAT_LIMIT: 50,
  /** Recent conversation messages for context */
  RECENT_CONVERSATION_LIMIT: 5,
  /** Intercept cooldown for secondary characters (ms) */
  SECONDARY_INTERCEPT_COOLDOWN_MS: 3 * 24 * 60 * 60 * 1000, // 3 days
  /** Topic intercept: minimum age (ms) */
  TOPIC_INTERCEPT_MIN_AGE_MS: 24 * 60 * 60 * 1000, // 1 day
  /** Topic intercept: maximum age (ms) */
  TOPIC_INTERCEPT_MAX_AGE_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  /** Max topic intercepts per secondary character */
  TOPIC_INTERCEPT_LIMIT: 3,
  /** Dedup window for same data_key (ms) */
  DEDUP_WINDOW_MS: 72 * 60 * 60 * 1000, // 72 hours

  // ── Content proactive messages ──────────────────────
  /** Kill switch for content messages */
  CONTENT_ENABLED: true,
  /** Max content messages per day (separate from social budget).
   * Bumped to 3 so playlists, TV digests, and city events can all
   * arrive on the same day — each has its own 7+ day dedup, so this
   * is mostly bounded by which triggers are eligible at the moment. */
  CONTENT_DAILY_LIMIT: 3,
  /** Minimum gap between content messages (ms) */
  CONTENT_MIN_GAP_MS: 2 * 60 * 60 * 1000, // 2 hours
  /** Minimum gap between ANY proactive (social or content) (ms) */
  COMBINED_MIN_GAP_MS: 1 * 60 * 60 * 1000, // 1 hour
  /** Max tokens for Claude content generation */
  CONTENT_MAX_TOKENS: 400,
};

// ═══════════════════════════════════════════════════════════════════════════
// DAILY PLAN (budget + timing)
// ═══════════════════════════════════════════════════════════════════════════

export const DAILY_PLAN = {
  /** Minimum gap between send times (ms) */
  MIN_GAP_MS: 4 * 60 * 60 * 1000, // 4 hours
  /** Window to check if it's time to send (ms) */
  SEND_WINDOW_MS: 15 * 60 * 1000, // 15 minutes
  /** Late cron tolerance (ms) */
  LATE_CRON_TOLERANCE_MS: 30 * 60 * 1000, // 30 minutes
  /** Engagement score lookback period (ms) */
  ENGAGEMENT_LOOKBACK_MS: 14 * 24 * 60 * 60 * 1000, // 14 days
  /** Proactive response detection window (ms) */
  RESPONSE_WINDOW_MS: 6 * 60 * 60 * 1000, // 6 hours
  /** Waking hours range (local time) */
  WAKING_HOURS: { start: 8, end: 22 },
  /** Onboarding period (days) — always send 2 messages */
  ONBOARDING_DAYS: 7,

  /** Silence thresholds (days since last user message) */
  SILENCE: {
    /** Full silence: 4-7 days → 0 messages */
    FULL_SILENCE_START: 4,
    FULL_SILENCE_END: 7,
    /** Check-in: exactly 3 days → 1 message */
    CHECK_IN_DAY: 3,
    /** Disengaged: 8-14 days → 1 every 3-5 days (1/4 chance) */
    DISENGAGED_START: 8,
    DISENGAGED_END: 14,
    DISENGAGED_CHANCE: 1 / 4,
    /** Dormant: 14+ days → 1 per week (1/7 chance) */
    DORMANT_START: 14,
    DORMANT_CHANCE: 1 / 7,
  },

  /** Engagement score tiers — [silent%, one%, two%] */
  ENGAGEMENT_TIERS: {
    engaged:    { threshold: 0.7, silent: 0.10, one: 0.40, two: 0.50 },
    standard:   { threshold: 0.4, silent: 0.20, one: 0.45, two: 0.35 },
    disengaged: { threshold: 0.1, silent: 0.40, one: 0.45, two: 0.15 },
    dormant:    { threshold: 0.0, silent: 0.70, one: 0.25, two: 0.05 },
  },

  /** Content message engagement tiers — more generous since content = value */
  CONTENT_ENGAGEMENT_TIERS: {
    engaged:    { threshold: 0.7, silent: 0.05, one: 0.95 },
    standard:   { threshold: 0.4, silent: 0.15, one: 0.85 },
    disengaged: { threshold: 0.1, silent: 0.50, one: 0.50 },
    dormant:    { threshold: 0.0, silent: 0.90, one: 0.10 },
  },
};

// ═══════════════════════════════════════════════════════════════════════════
// CHAT CORE
// ═══════════════════════════════════════════════════════════════════════════

export const CHAT = {
  /** Session gap threshold (ms) — gap before counting as new session */
  SESSION_GAP_MS: 30 * 60 * 1000, // 30 minutes
  /** Days between memory nudges per character */
  MEMORY_NUDGE_COOLDOWN_DAYS: 3,
  /** Number of suggestions to generate */
  SUGGESTION_COUNT: 6,
  /** Max suggestion length (chars) */
  MAX_SUGGESTION_LENGTH: 60,
  /** Memory extraction frequency (every N messages) */
  MEMORY_EXTRACT_EVERY_N: 5,
  /** Guidance refresh frequency (every N messages) */
  GUIDANCE_REFRESH_EVERY_N: 5,
  /** Max input message length */
  MAX_MESSAGE_LENGTH: 10_000,
  /** Conversation history to include in memory extraction */
  MEMORY_EXTRACT_LAST_N: 10,
  /** Ephemeral memory retention (days) */
  EPHEMERAL_MEMORY_AGE_DAYS: 7,
};

// ═══════════════════════════════════════════════════════════════════════════
// PHOTO DELIVERY (deliver-photos cron)
// ═══════════════════════════════════════════════════════════════════════════

export const PHOTO_DELIVERY = {
  /** User must be inactive this long before we deliver (ms) */
  INACTIVITY_THRESHOLD_MS: 45 * 60 * 1000, // 45 minutes
  /** Minimum delay after level-up before delivering (ms) */
  MIN_DELIVERY_DELAY_MS: 60 * 60 * 1000, // 1 hour
  /** Minimum spacing between deliveries (ms) */
  DELIVERY_SPACING_MS: 4 * 60 * 60 * 1000, // 4 hours
  /** Quiet hours (local time) — no deliveries */
  QUIET_HOUR_START: 23,
  QUIET_HOUR_END: 8,
  /** Safety limit for deliveries per cron run */
  MAX_DELIVERIES_PER_RUN: 50,
  /** Probability of random message with delivery */
  RANDOM_MESSAGE_PROBABILITY: 0.30,
};

// ═══════════════════════════════════════════════════════════════════════════
// IMAGE GENERATION
// ═══════════════════════════════════════════════════════════════════════════

export const IMAGE_GEN = {
  /** Primary provider: "qwen" | "gemini" */
  PROVIDER: "qwen" as "qwen" | "gemini",
  /**
   * Atlas Cloud model for character selfies. Options:
   *   - "google/nano-banana/edit"            ← default. Fast (~5-15s), edit/img2img → face consistent.
   *   - "openai/gpt-image-2-developer/edit"  $0.012, but slow (~50-70s).
   *   - "qwen/qwen-image-2.0/edit"           $0.028, ~15-30s, face plывёт.
   * Body shape adapter in image_gen.ts handles all three formats (size vs aspect_ratio etc).
   */
  QWEN_MODEL: "qwen/qwen-image-2.0/edit",
  /** Pixel-size hint, only sent for Qwen. nano-banana / gpt-image-2 use
   * aspect-ratio (handled in image_gen.ts body adapter). */
  QWEN_SIZE: "768*1024", // 3:4 portrait
  /** Atlas Cloud model for scene/place images (no character) */
  SCENE_MODEL: "google/nano-banana/edit",
  /** Gemini model (fallback) */
  GEMINI_MODEL: "gemini-3-pro-image-preview",
  /** Model for UGC avatar generation */
  UGC_GEMINI_MODEL: "gemini-3.1-flash-image-preview",
  /** Timeout for image generation (ms) */
  GENERATION_TIMEOUT_MS: 45_000,
  /** Timeout for UGC image generation (ms) */
  UGC_GENERATION_TIMEOUT_MS: 30_000,
  /** Max retries for image generation */
  MAX_RETRIES: 1,
  /** Minimum valid image size (bytes) */
  MIN_IMAGE_BYTES: 10_000,
  /** Portrait aspect ratio */
  ASPECT_RATIO: "3:4",
  /** Signed URL expiry for selfies (seconds) */
  SIGNED_URL_EXPIRY_SEC: 3600, // 1 hour
};

// ═══════════════════════════════════════════════════════════════════════════
// DISCOVERY SUGGESTIONS
// ═══════════════════════════════════════════════════════════════════════════

export const DISCOVERY = {
  /** Max backoff exponent for ignore cooldown */
  MAX_BACKOFF_EXPONENT: 3,
  /** Base cooldown unit (ms) — doubles each ignore: 1d, 2d, 4d, 8d */
  COOLDOWN_BASE_MS: 24 * 60 * 60 * 1000, // 1 day
  /** Default bubble color */
  DEFAULT_BUBBLE_COLOR: "#E8668A",
};

// ═══════════════════════════════════════════════════════════════════════════
// INTEGRATION CONTEXT
// ═══════════════════════════════════════════════════════════════════════════

export const INTEGRATIONS = {
  /** Calendar context cache TTL (ms) */
  CALENDAR_CACHE_TTL_MS: 15 * 60 * 1000, // 15 minutes
  /** YouTube context cache TTL (ms) */
  YOUTUBE_CACHE_TTL_MS: 24 * 60 * 60 * 1000, // 24 hours
  /** User context staleness threshold (ms) */
  CONTEXT_STALE_THRESHOLD_MS: 2 * 60 * 60 * 1000, // 2 hours
  /** Music freshness window (ms) */
  MUSIC_FRESHNESS_MS: 6 * 60 * 60 * 1000, // 6 hours
};

// ═══════════════════════════════════════════════════════════════════════════
// SPOILER STATE MACHINE
// ═══════════════════════════════════════════════════════════════════════════

export const SPOILER = {
  /** Time after episode airs before auto-transition to likely_watched (ms) */
  AUTO_TRANSITION_CUTOFF_MS: 48 * 60 * 60 * 1000, // 48 hours
};

// ═══════════════════════════════════════════════════════════════════════════
// MUSIC PATTERNS
// ═══════════════════════════════════════════════════════════════════════════

export const MUSIC = {
  /** Lookback window for mood pattern detection (ms) */
  PATTERN_LOOKBACK_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  /** Max tracks to analyze */
  MAX_TRACKS: 50,
  /** Minimum classifiable tracks required */
  MIN_CLASSIFIABLE_TRACKS: 5,
  /** Minimum tracks for mood pattern */
  MIN_PATTERN_TRACKS: 4,
  /** Reuse cooldown for pattern (ms) */
  PATTERN_REUSE_COOLDOWN_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
};

// ═══════════════════════════════════════════════════════════════════════════
// MESSENGER / TELEGRAM
// ═══════════════════════════════════════════════════════════════════════════

export const MESSENGER = {
  /** Rate limit window (ms) */
  RATE_LIMIT_WINDOW_MS: 60_000, // 1 minute
  /** Max messages per rate limit window */
  RATE_LIMIT_MAX: 10,
  /** Standalone session timeout (ms) */
  STANDALONE_SESSION_TIMEOUT_MS: 30 * 60 * 1000, // 30 minutes
  /** Standalone daily message limit */
  STANDALONE_DAILY_LIMIT: 20,
  /** Chat timeout (ms) */
  CHAT_TIMEOUT_MS: 25_000,
};

// ═══════════════════════════════════════════════════════════════════════════
// HEALTH CHECK
// ═══════════════════════════════════════════════════════════════════════════

export const HEALTH = {
  /** Admin email for alerts */
  ADMIN_EMAILS: ["macstudiotester@gmail.com"],
  /** Number of failures before alert */
  FAILURE_THRESHOLD: 3,
  /** Cooldown between FCM alerts (hours) */
  FCM_ALERT_COOLDOWN_HOURS: 4,
  /** Hours to send detailed reports (MSK) */
  DETAILED_REPORT_HOURS: [8, 20],
};

// ═══════════════════════════════════════════════════════════════════════════
// XP & PROGRESSION
// ═══════════════════════════════════════════════════════════════════════════

export const XP = {
  /** Base XP by level range */
  BASE: { early: 5, mid: 3, late: 2 },
  /** Level thresholds for base XP */
  THRESHOLDS: { early: 10, mid: 25 },
  /** Effort bonus for messages > 100 chars */
  EFFORT_BONUS: 2,
  /** Effort threshold (chars) */
  EFFORT_THRESHOLD: 100,
  /** Daily streak bonus */
  STREAK_BONUS: 5,
  /** Engagement milestone bonus (at message 10 and 12) */
  ENGAGEMENT_BONUS: 3,
  /** Engagement milestone messages */
  ENGAGEMENT_MILESTONES: [10, 12],
  /** XP for trigger-based interactions */
  TRIGGER_XP: 1,
  /** Default quest bonus XP */
  DEFAULT_QUEST_BONUS: 5,
};

// ═══════════════════════════════════════════════════════════════════════════
// COMMUNITY FEED
// ═══════════════════════════════════════════════════════════════════════════

export const FEED = {
  /** Default page size */
  DEFAULT_PAGE_SIZE: 20,
  /** Maximum page size */
  MAX_PAGE_SIZE: 50,
};

// ═══════════════════════════════════════════════════════════════════════════
// TIME OF DAY (widget, slots)
// ═══════════════════════════════════════════════════════════════════════════

export const TIME_OF_DAY = {
  MORNING: { start: 5, end: 12 },
  AFTERNOON: { start: 12, end: 17 },
  EVENING: { start: 17, end: 21 },
  // Night = everything else
};

// ═══════════════════════════════════════════════════════════════════════════
// SLOT RANGES (legacy, used by message_slots.ts)
// ═══════════════════════════════════════════════════════════════════════════

export const SLOT_RANGES = {
  morning: { start: 8, end: 10 },
  evening: { start: 17, end: 19 },
  night: { start: 21, end: 23 },
};

// ═══════════════════════════════════════════════════════════════════════════
// HOME FEED
// ═══════════════════════════════════════════════════════════════════════════

export const HOME_FEED = {
  /** Character status cache TTL range (ms) — random between min and max */
  STATUS_CACHE_TTL_MIN_MS: 30 * 60 * 1000,  // 30 minutes
  STATUS_CACHE_TTL_MAX_MS: 90 * 60 * 1000,  // 90 minutes
};

// ═══════════════════════════════════════════════════════════════════════════
// DEFAULTS
// ═══════════════════════════════════════════════════════════════════════════

export const DEFAULTS = {
  /** Default accent color for UGC characters */
  UGC_ACCENT_COLOR: "#7f77dd",
};

// ─── Daily Take (Lena's take, sub-spec E) ───────────────────────────────
export const DAILY_TAKE = {
  // Stable memory count required to surface a daily take
  MIN_STABLE_MEMORIES: 10,

  // Top-N memories to feed the prompt (uses memory_recall.selectForPrompt)
  MEMORY_RECALL_LIMIT: 20,

  // LLM output validation
  PREVIEW_MAX_CHARS: 200,
  FULL_TEXT_MAX_CHARS: 600,

  // The four narrative types V1 supports (matches CHECK constraint in 00152)
  TYPES: ["callback", "check_in", "discussion", "tease"] as const,

  // Prompt budget — Gemini Flash is the primary; Haiku is fallback.
  // Output is small (≤ ~300 tokens), but allow some headroom.
  MAX_TOKENS: 600,
} as const;

export type DailyTakeType = typeof DAILY_TAKE.TYPES[number];

// ─── Pulse ("Что впереди" + "Эта неделя", sub-spec F) ────────────────────
export const PULSE = {
  // Max number of feed items returned per call. Bound by the longest
  // possible progression: ~50 levels × (catalog + drip) ≈ 50 items max.
  FEED_LIMIT: 50,

  // Highest level surfaced in the feed. Drip items are synthesized up to
  // this level; mirrors the catalog's max reward level.
  MAX_LEVEL: 50,

  // Rolling window for "Эта неделя" metrics, in days.
  WEEK_DAYS: 7,
} as const;
