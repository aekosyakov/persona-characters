// supabase/functions/_shared/chat_core.ts
// Core chat logic extracted from chat-stream/index.ts.
// Used by both chat-stream (SSE streaming) and messenger-webhook (non-streaming).

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext, buildUserTimeContext } from "./ambient_context.ts";
import { buildUserContext } from "./user_context.ts";
import { resolveTrackTags } from "./music_links.ts";
import { processPhotoTags } from "./photo_pipeline.ts";
import { stripHistoryWrapLeaks } from "./photo_intent.ts";
import {
  extractSuggestionsBlock,
  extractCityTag,
  collapseNewlinesForBubbles,
  fetchRecentChipTexts,
  dedupAgainstRecent,
  type TypedSuggestion,
} from "./chat_helpers.ts";
import { buildConversationMeta } from "./chat_exchange.ts";
import {
  callAnthropicNonStreaming as _callAnthropicNonStreaming,
  refundDailySlotIfPaid,
  AnthropicError,
} from "./anthropic_chat.ts";
import {
  resolvePhotoSubcategory,
  resolveOutfit,
} from "./photo_request_resolver.ts";
import {
  decideHistoryLimit,
  buildConversationHistory,
} from "./chat_history.ts";
import {
  detectMessageLanguage,
  genderSuffixFor,
  pickExamplesPool,
  sampleExamples,
} from "./style_examples.ts";
import { buildStyleRestyleData } from "./style_restyle_builder.ts";

/**
 * Poll the placeholder messages row created by processPhotoTags until
 * generate-photo fills in `metadata.image_url` (or marks it `failed`).
 * Used by callers that NEED the URL synchronously — e.g. messenger-webhook,
 * which has to push the photo to Telegram in the same response cycle.
 *
 * Returns { imageUrl, generationId } on success or null on timeout/failure.
 * Polls every 2s up to `timeoutMs` (default 90s — covers worst-case Atlas).
 */
export async function waitForPhotoRow(
  supabase: ReturnType<typeof createClient>,
  messageId: string,
  timeoutMs = 90_000,
): Promise<{ imageUrl: string; generationId: string | null } | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { data: row } = await supabase
      .from("messages")
      .select("metadata")
      .eq("id", messageId)
      .maybeSingle();

    // Postgrest infers `row` as `never | null` without generated DB types,
    // so we narrow at the row level (not the property level) — same shape,
    // type-checker friendly.
    const meta = (row as { metadata?: Record<string, unknown> } | null)
      ?.metadata ?? null;
    if (meta) {
      if (meta.failed === true) return null;
      const url = meta.image_url as string | undefined;
      if (url && url.length > 0) {
        return {
          imageUrl: url,
          generationId: (meta.generation_id as string | undefined) ?? null,
        };
      }
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
import { executeRestylePipeline, STYLE_PHOTO_VIBES } from "./restyle_pipeline.ts";
import {
  resolveInlineCard,
  buildDeferredInlineCard,
  buildDeferInstruction,
  extractDeferBlock,
  type InlineCard,
  type InlineCardDefer,
} from "./inline_cards.ts";
import { getDiscoverySuggestions, detectDiscoveryTap, type DiscoverySuggestion, type CtaCard } from "./discovery_suggestions.ts";
import { buildSystemPrompt } from "./system_prompt_builder.ts";
import { detectWatchConfirmation, transitionSpoilerState } from "./spoiler_state.ts";
import { handleBatching } from "./batch_combiner.ts";
import { safeInsertUserMessage } from "./message_insert.ts";
import {
  acquireConversationLock,
  releaseConversationLock,
  type AcquiredLock,
} from "./conversation_lock.ts";
import { resolveImageQuota, claimMessageSlot } from "./quota_service.ts";
import { normalizeTier } from "./normalize_tier.ts";
import { processXpAndProgression } from "./xp_engine.ts";
import {
  MESSAGE_LIMITS as _MSG_LIMITS,
  IMAGE_LIMITS as _IMG_LIMITS,
  LEVEL_CAP as _LEVEL_CAP,
  MODEL_FOR_TIER as _MODEL_FOR_TIER,
  MODEL_OVERRIDE_BY_USER_ID,
  MAX_TOKENS,
  PRICING as _PRICING,
  ACTIVE_RECALL_LIMIT,
} from "./config.ts";
import { selectForPrompt, type MemoryForRecall } from "./memory_recall.ts";
// All providers go through callLLMStructured now. Each provider has its
// own wire mechanics inside llm_provider.ts (Anthropic strict tool_use,
// DeepSeek json_object + schema-in-prompt, Gemini json_schema strict).
// Empirically verified 16/16 across all three on the full chip-type +
// stress-test input set (scripts/health_check.ts, 2026-04-27).
//
// callLLM (plain-text) is still exported for restyle_pipeline pass2 — the
// pass2 model rewrites the message text in a roleplay style, doesn't need
// structured output.
import { callLLM as _callLLM, callLLMStructured, StructuredOutputError } from "./llm_provider.ts";
void _callLLM;
import type { ChatReplyStructured } from "./chat_reply_schema.ts";

/** Tool_use / JSON envelopes add ~150-300 tokens of structural overhead.
 *  Cyrillic is 2-3× more expensive per character than Latin in BPE
 *  tokenizers, so a "fits in 1500" Latin reply may truncate at 1500 in
 *  Russian. Empirical history:
 *   - 300 → Haiku hit max_tokens, empty suggestions
 *   - 700/1000 → Gemini truncated mid-string ("Unterminated string at 181")
 *   - 1500 → Gemini Cyrillic still truncated mid-6th-suggestion (raw JSON
 *     leaked into the chat bubble via graceful degrade — 2026-04-28)
 *   - 2500 fits Cyrillic message (200 chars ≈ 600 tok) + photo + 6 sugs
 *     + envelope with safety margin.
 *  2026-04-29: lowered 2500 → 1000 → 500 to force short replies. AT 500
 *  the JSON envelope (~150-300 tok) leaves <250 tok for message + photo +
 *  6 chips. EXPECT truncation under stress — symptoms: empty/missing
 *  suggestions array, raw `{"message":"...` leaking into the chat bubble
 *  via parseStructuredOrDegrade, Haiku hitting max_tokens. Real length
 *  control belongs in RESPONSE_STYLE_RULES + per-tone overrides
 *  (system_prompt_builder.ts buildToneLengthOverride); this floor is just
 *  a safety belt, not the primary lever. If degrade rate spikes, bump to
 *  700-800 or split per-provider (Haiku is the most envelope-hungry). */
const STRUCTURED_MAX_TOKENS_FLOOR = 500;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// ANTHROPIC_API_KEY is now read inside llm_provider.ts — chat_core no
// longer makes the Anthropic call directly.
const _ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Re-export from config so consumers importing from chat_core still work
export const MESSAGE_LIMITS = _MSG_LIMITS;
export const IMAGE_LIMITS = _IMG_LIMITS;
const MODEL_FOR_TIER = _MODEL_FOR_TIER;
const LEVEL_CAP = _LEVEL_CAP;

/**
 * Adds cache_control breakpoint to conversation history for prompt caching.
 * Marks the second-to-last message so everything before it gets cached.
 * TTL: 5 minutes — covers rapid back-and-forth in a chat session.
 */
function addCacheBreakpoint(
  messages: Array<{ role: string; content: string | unknown[] }>,
): Array<{ role: string; content: unknown }> {
  if (messages.length < 4) return messages; // too short to benefit from caching

  const breakpointIdx = messages.length - 2; // second-to-last
  return messages.map((msg, i) => {
    if (i !== breakpointIdx) return msg;
    // Convert content to array format with cache_control on last block
    if (typeof msg.content === "string") {
      return {
        role: msg.role,
        content: [{ type: "text", text: msg.content, cache_control: { type: "ephemeral" } }],
      };
    }
    // Already array (e.g. image + text) — add cache_control to last block
    const blocks = msg.content as Array<Record<string, unknown>>;
    return {
      role: msg.role,
      content: blocks.map((b, j) =>
        j === blocks.length - 1 ? { ...b, cache_control: { type: "ephemeral" } } : b
      ),
    };
  });
}

// RESPONSE_STYLE_RULES + the structured-output reply-fields instruction live
// in system_prompt_builder.ts (legacy SUGGESTION_INSTRUCTION + the [PHOTO:type]
// markers were retired with the structured-output refactor).

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

export type Platform = "app" | "telegram" | "whatsapp";

export interface ChatCoreRequest {
  userId: string;
  characterId?: string;
  conversationId?: string;
  content: string;
  imageUrl?: string;
  trigger?: string;
  triggerContext?: Record<string, string>;
  platform: Platform;
  streaming: boolean;
  /** Required for streaming path -- the JWT auth header for fire-and-forget calls */
  authHeader?: string;
  /** When true, suppress the selfie system prompt (e.g. image generation already in progress) */
  suppressSelfie?: boolean;
  /** Hidden context from integration popups (e.g. music taste data for "suggest playlist" button) */
  integrationContext?: { type: string; data: string };
  /** Photo menu request — forces photo generation with scene_hint */
  photoRequest?: { category: string; subcategory: string; scene_hint: string; _resolvedSceneHint?: string; _resolvedOutfit?: string };
  /** Action-type hint when the user tapped a typed suggestion chip
   *  (e.g. "photo" / "music" / "tv"). Currently only "photo" is wired —
   *  it adds a one-line nudge to the system prompt asking the model to
   *  reliably fill photo.subject from the chip text. */
  chipType?: string;
  /** Pickup mode — messages already saved by client, skip insert & batch wait, just combine and respond */
  pickup?: boolean;
  /** Client-issued idempotency key — UUID minted once per user tap, sent
   *  by both the chat-stream request path and the direct saveUserMessage
   *  client insert. Both inserts collapse via UNIQUE
   *  (conversation_id, client_message_id) so duplicate dispatches surface
   *  as a single DB row regardless of which path runs second. */
  clientMessageId?: string | null;
  /** Wall-clock time the user tapped Send on the client (ISO 8601 UTC).
   *  When provided, the server uses this exact timestamp for the user-row
   *  `created_at` so chronological order survives DB-side `now()` jitter
   *  and reorder-after-reload (three rapid taps that all land in the same
   *  Postgres `now()` slot used to flip after a reload — closing that
   *  hole requires the client's tap-time, server can't recover it). */
  clientCreatedAt?: string | null;
  /**
   * Active app locale on the client side, normalised to "en" / "ru".
   *
   * When set, this overrides `detectMessageLanguage(content)` for every
   * downstream language decision in this turn:
   *   - which `suggestion_examples/{lang}.json` feeds chip generation,
   *   - which personality/style example pool is sampled (chat_core L587 + L635),
   *   - which `userLanguage` instruction is baked into the system prompt
   *     (chat_core L940 → system_prompt_builder).
   *
   * Without it, language drifts to whatever the user / model last typed —
   * so a user on an English app keeps getting Russian chips and Russian
   * replies once any Russian text has entered the history. Letting the
   * client be authoritative ends that drift.
   *
   * Optional: messenger-webhook and any non-app caller may omit it; in
   * that case we fall back to the message-content heuristic.
   */
  appLanguage?: "en" | "ru";
}

export interface ChatCoreResponse {
  conversationId: string;
  assistantMessage: string;
  suggestions: Array<{ text: string; type: string }>;
  processedText: string;
  xp: number;
  level: number;
  levelCap: number;
  newLevel: number | null;
  milestone: string | null;
  dailyCount: number;
  dailyLimit: number;
  tokensUsed: number;
  messageCount: number;
  memoryCount: number;
  memoryCap: number;
  memoryNudge: boolean;
  unlockedFeatures: string[];
  streakDays: number;
  bestStreakDays: number;
  /** Set when the response contains a selfie tag and generation is pending */
  imageGenerating: boolean;
  /** ID of the placeholder messages row that generate-photo will UPDATE
   *  with the image URL once ready. Client subscribes via Realtime. */
  pendingMessageId: string | null;
  /** Generation ID stamped on the placeholder, for analytics + dedup. */
  pendingGenerationId: string | null;
  /** Remaining daily image quota after this response */
  imageQuotaRemaining: number;
  /** Daily image limit for this tier */
  imageQuotaLimit: number;
  /**
   * Set when this turn produced a level-up that fired one or more
   * `grant_photo_credits` RPCs (drip / milestone). `null` otherwise.
   * `newBalance` is authoritative — `imageQuotaRemaining` is overridden
   * with it when this is set, so the client's quota counter and any
   * "+N photo credits" toast stay in sync without a follow-up roundtrip.
   */
  photoCreditsGranted: {
    delta: number;
    reason: "level_drip" | "milestone";
    newBalance: number;
  } | null;
  /** Integration discovery suggestions (branded bubbles for unconnected services) */
  discoverySuggestions: DiscoverySuggestion[];
  /** Inline CTA card for integration connection (after discovery bubble tap) */
  ctaCard: { service: string; title: string; subtitle: string; color: string; icon: string; action: string } | null;
  /** City extracted from conversation (one-time, for client confirmation UI) */
  cityExtracted: string | null;
  /** Spoiler check prompt (show name + state for client quick-reply buttons) */
  spoilerCheck: { show: string; state: string } | null;
  /** Structured card payload for integration replies (events/music/youtube/twitch/tv).
   *  When set, the client renders a rich bubble under the assistant's text. */
  inlineCard: InlineCard | null;
  /** ID of the assistant `messages` row persisted by this turn. `null` when
   *  the assistant message was empty (e.g. photo-only reply with no text).
   *  Pinned by `done` SSE so the client can dedup against an SSE-replayed
   *  bubble using a stable id instead of substring matching. */
  assistantMessageId: string | null;
  /** `created_at` of the assistant row, ISO 8601. Travels alongside
   *  `assistantMessageId` so the client doesn't need a follow-up SELECT
   *  to sort the bubble into chronological order. */
  assistantCreatedAt: string | null;
  /** Free-tier demo messages still available to this user before the hard
   *  paywall fires. `null` for paid tiers (no demo cap applies).
   *  Client uses this for a pre-flight gate: when `0`, the next send tap
   *  opens the paywall locally without round-tripping the server. */
  demoRemaining: number | null;
  /** Paid-tier daily messages still available before the daily limit fires.
   *  `null` for free tier (uses `demoRemaining` instead). Same pre-flight
   *  semantics: client can show a "daily limit reached" view locally
   *  instead of round-tripping for a 429. */
  dailyRemaining: number | null;
}

/** Error thrown for expected client errors (4xx). */
export class ChatCoreError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: Record<string, unknown>,
  ) {
    super(JSON.stringify(body));
    this.name = "ChatCoreError";
  }
}

/** Streaming result: raw Anthropic stream + promise that resolves with post-processing data. */
export interface ChatCoreStreamResult {
  /** The conversation ID (useful for sending as first SSE event for new conversations) */
  conversationId: string;
  /** Raw Anthropic SSE stream piped through a transform that collects the full text */
  anthropicStream: ReadableStream<Uint8Array>;
  /** Resolves after streaming completes with the full post-processing results */
  postProcess: Promise<ChatCoreResponse>;
}

// ---------------------------------------------------------------------------
// Helper: create service-role Supabase client
// ---------------------------------------------------------------------------

export function createServiceClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
}

// ---------------------------------------------------------------------------
// Core: prepare everything before the Claude API call
// ---------------------------------------------------------------------------

interface PreparedChat {
  supabase: SupabaseClient;
  userId: string;
  conversationId: string;
  characterId: string;
  isNewConversation: boolean;
  systemPrompt: string;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string | unknown[] }>;
  model: string;
  maxTokens: number;
  tier: string;
  dailyLimit: number;
  currentLevel: number;
  currentMode: string;
  levelCap: number;
  prevLastMessageAt: string | null;
  newMessageCount: number;
  relationship: { level: number; xp: number; mode: string; last_interaction_at: string | null } | null;
  milestones: Array<{ level: number; name: string; hint?: string; behavior?: string }>;
  preferredMusicService: string;
  content: string;
  imageUrl?: string;
  trigger?: string;
  triggerContext?: Record<string, string>;
  platform: Platform;
  authHeader?: string;
  clientMessageId?: string | null;
  clientCreatedAt?: string | null;
  /** client_message_id of the latest user-row in this turn's batch. Pinned
   *  onto the assistant row as `triggering_client_message_id` so a /pickup
   *  retry that re-processes the same user batch collides at the partial
   *  UNIQUE index (conversation_id, triggering_client_message_id) WHERE
   *  role='assistant' instead of writing a duplicate assistant row. */
  triggeringClientMessageId: string | null;
  imageQuotaRemaining: number;
  imageQuotaLimit: number;
  visualIdentity: Record<string, string> | null;
  /** Character's personality_type, for level-up reward filtering. */
  personalityType: string | null;
  connectedIntegrations: Set<string>;
  userCity: string | null;
  cityAsked: boolean;
  photoRequest?: { category: string; subcategory: string; scene_hint: string; _resolvedSceneHint?: string; _resolvedOutfit?: string };
  // Two-pass restyle — style examples + character's base voice examples for blending
  styleRestyle?: {
    styleName: string;
    styleDescription: string;
    examplePool: string[];       // style examples (vampire, pirate, etc.)
    characterVoice: string;      // text description of communication style
    baseVoiceExamples: string[]; // real examples from personality_type (provocative, chill, etc.)
    characterInterests: string;  // interests + favorites for metaphor coloring
    characterGender: string;     // "male" or "female"
    userGender: string | null;   // user's grammatical gender, null if unknown
  } | null;
  userMessageAlreadySaved: boolean; // true if user message was saved during batching
  /** Pre-built integration card from real user data (data path).
   *  Mutually exclusive with inlineCardDefer — only one is set per request. */
  inlineCard: InlineCard | null;
  /** Marker telling postProcess to parse a Claude-generated block out of the
   *  reply and turn it into an inline card (defer path, no real data). */
  inlineCardDefer: InlineCardDefer | null;
  /** Per-conversation lock acquired at the top of prepareChat. Released
   *  in postProcess's `finally` after the assistant row is saved. Holding
   *  it across prepareChat → Claude stream → postProcess ensures another
   *  chat-stream request for the same conversation WAITS until this turn
   *  finishes — preventing duplicate parallel Claude calls + duplicate
   *  photo generation that were visible in the 2026-05-15 Marcus burst. */
  lock: AcquiredLock | null;
}

async function prepareChat(req: ChatCoreRequest): Promise<PreparedChat> {
  const supabase = createServiceClient();

  // DB logging helper for prepareChat
  const _pLog = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "prepareChat", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };

  await _pLog("START", { userId: req.userId?.slice(0,8), charId: req.characterId, convId: req.conversationId?.slice(0,8), trigger: req.trigger ?? null, hasTriggerCtx: !!req.triggerContext });

  // --- Load user profile ---
  const { data: profile, error: profileErr } = await supabase
    .from("profiles")
    .select("subscription_tier, display_name, city, city_asked, user_gender, timezone")
    .eq("id", req.userId)
    .single();

  await _pLog("profile_loaded", { tier: profile?.subscription_tier, err: profileErr?.message });

  const tier = normalizeTier(profile?.subscription_tier);
  const displayName = profile?.display_name ?? null;
  const userCity = profile?.city as string | null;
  const cityAsked = (profile?.city_asked as boolean) ?? false;
  const userGender = (profile?.user_gender as string | null) ?? null;
  const dailyLimit = MESSAGE_LIMITS[tier] ?? 30;

  // Resolve the language for this turn ONCE.
  //   1. App-supplied locale wins — the client knows what language the
  //      UI is rendered in, so chips and the model's reply must match.
  //   2. Otherwise fall back to the content heuristic (Cyrillic-regex).
  // This single value drives: chip-language pool, personality/style
  // example pool, and the system-prompt `userLanguage` instruction.
  const effectiveUserLanguage: "en" | "ru" =
    req.appLanguage ?? detectMessageLanguage(req.content);

  // Load user's preferred music service
  const { data: musicIntegration } = await supabase
    .from("user_integrations")
    .select("integration_type")
    .eq("user_id", req.userId)
    .eq("enabled", true)
    .in("integration_type", ["apple_music", "youtube_music", "yandex_music"])
    .limit(1)
    .maybeSingle();
  const preferredMusicService = musicIntegration?.integration_type ?? "apple_music";

  // --- Load all connected integrations (for discovery suggestions) ---
  const { data: allIntegrations } = await supabase
    .from("user_integrations")
    .select("integration_type")
    .eq("user_id", req.userId)
    .eq("enabled", true);
  const connectedIntegrations = new Set(
    (allIntegrations ?? []).map((r: { integration_type: string }) => r.integration_type),
  );

  // --- Load image generation quota (monthly) ---
  const { imageQuotaRemaining, imageQuotaLimit: imageLimit } = await resolveImageQuota(supabase, req.userId, tier);

  // --- Resolve conversation + character ---
  let conversationId = req.conversationId;
  let characterId = req.characterId;
  let isNewConversation = false;
  let currentMessageCount = 0; // track for demo photo trigger

  if (conversationId) {
    const { data: conv, error: convError } = await supabase
      .from("conversations")
      .select("id, character_id, message_count")
      .eq("id", conversationId)
      .eq("user_id", req.userId)
      .single();

    if (convError || !conv) {
      throw new ChatCoreError(404, { error: "Conversation not found" });
    }
    characterId = conv.character_id;
    currentMessageCount = conv.message_count ?? 0;
  } else if (!characterId) {
    throw new ChatCoreError(400, { error: "Either conversation_id or character_id is required" });
  }

  // After both branches, characterId is guaranteed to be a real string —
  // either reassigned from conv.character_id (which Postgrest types as
  // `any`, so TS doesn't propagate the narrowing) or the !characterId
  // branch above already threw. This assertion makes TS see the same
  // truth downstream (otherwise L785 picks up `string | undefined`).
  if (!characterId) {
    throw new ChatCoreError(500, { error: "characterId resolution failed" });
  }

  // Acquire the per-conversation lock RIGHT HERE — after conversationId is
  // resolved and BEFORE any prepareChat work that reads conversation state.
  // The lock is released in postProcess's finally clause after the
  // assistant row is saved. Polls up to 25s; if still blocked, surfaces
  // 503 so the client can retry. New conversations (just created above)
  // also acquire — even though concurrent risk is near-zero, the same
  // lock token threading keeps the release path uniform.
  let lock: AcquiredLock | null = null;
  if (conversationId) {
    lock = await acquireConversationLock(supabase, conversationId);
    if (!lock) {
      throw new ChatCoreError(503, {
        error: "conversation_busy",
        message: "Another message for this conversation is being processed. Try again.",
      });
    }
  }

  // Free users can chat with ANY character from catalog.
  // UGC creation limits are enforced in generate-character endpoint, not here.

  // --- Claim message slot (free = lifetime total, paid = daily) ---
  await claimMessageSlot(supabase, req.userId, tier, dailyLimit, _pLog);

  // --- Find or create conversation ---
  if (!conversationId && characterId) {
    // Look for an existing conversation first (e.g. Telegram messages
    // arrive without conversationId but should reuse the same conversation).
    const { data: existingConv } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", req.userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingConv) {
      conversationId = existingConv.id;
    } else {
      const { data: newConv, error: newConvError } = await supabase
        .from("conversations")
        .insert({ user_id: req.userId, character_id: characterId })
        .select("id")
        .single();

      if (newConvError || !newConv) {
        throw new ChatCoreError(500, { error: "Failed to create conversation" });
      }
      conversationId = newConv.id;
      isNewConversation = true;
    }
  }

  // --- Load character data ---
  const { data: character, error: charError } = await supabase
    .from("characters")
    .select("*")
    .eq("id", characterId)
    .single();

  if (charError || !character) {
    throw new ChatCoreError(404, { error: "Character not found" });
  }

  // --- Load relationship level ---
  const { data: relationship } = await supabase
    .from("relationship_levels")
    .select("level, xp, mode, last_interaction_at")
    .eq("user_id", req.userId)
    .eq("character_id", characterId)
    .maybeSingle();

  const currentLevel = relationship?.level ?? 1;
  const currentMode = (relationship?.mode as string) ?? "friend";
  const levelCap = LEVEL_CAP[tier] ?? 25;

  const milestoneBranch = currentMode === "flirt" ? "romantic" : "friend";
  const allMilestones = (character.milestones ?? {}) as Record<
    string,
    Array<{ level: number; name: string; hint?: string; behavior?: string }>
  >;
  const milestones = allMilestones[milestoneBranch] ?? allMilestones["friend"] ?? [];
  const activeMilestones = milestones.filter(
    (m: { level: number }) => m.level <= currentLevel
  );

  // --- Load memories (active only, then score-rank) ---
  // Memory v1 § 5: fetch all active rows (cap is 50, see MEMORY_CAP), then
  // pick top-N for the prompt via selectForPrompt — pinned first, unpinned
  // ranked by importance × recency × usage. Eviction is a write-side
  // problem (Task E); reads never silently truncate.
  const memoryNow = new Date();
  const { data: rawMemories } = await supabase
    .from("character_memories")
    .select("id, memory_type, content, importance, created_at, pinned, used_count, last_used_at")
    .eq("user_id", req.userId)
    .eq("character_id", characterId)
    .is("archived_at", null)
    .limit(50);

  const memories = selectForPrompt(
    (rawMemories ?? []) as MemoryForRecall[],
    memoryNow,
    ACTIVE_RECALL_LIMIT,
  );

  // Bump usage stats for the rows we just selected. Fire-and-forget.
  // Service-role caller asserts ownership via p_user_id; chat_core
  // already proved this user owns these memories via the fetch above.
  if (memories.length > 0) {
    const ids = memories.map((m) => m.id);
    // Promise.resolve wrap: PostgrestBuilder is thenable but its declared
    // type does not expose `.catch()` in this codebase's @supabase/postgrest-js
    // version, so the bare `.rpc(...).catch(...)` form throws
    // `TypeError: catch is not a function` at runtime. Same workaround used in
    // xp_engine.ts and photo_gen_job.ts.
    void Promise.resolve(
      supabase.rpc("bump_memory_usage", {
        p_user_id: req.userId,
        p_ids: ids,
      }),
    ).catch((err: unknown) => {
      console.warn("[memory_v1] bump_memory_usage failed", err);
    });
  }

  // --- Build system prompt ---
  const fragments = character.system_prompt_fragments as {
    identity_block?: string;
    communication_block?: string;
    emotional_block?: string;
    relationship_blocks?: Record<string, string>;
  };

  // Load communication style override FIRST (needed for "How You Talk" section below)
  // Two axes: tone (delivery register, e.g. Flirty) + roleplay (aesthetic lens, e.g. Vampire)
  // Either/both/neither can be set. Legacy clients write style_id which is routed via DB trigger.
  let stylePromptText: string | null = null;
  /** Tone slug (axis='tone' style: flirty / sarcastic / chill), passed
   *  into buildSystemPrompt to select a per-tone length override block.
   *  Lifted out of the styles try-block so it survives the scope. */
  let activeToneSlug: string | null = null;
  let personalityPromptText: string | null = null;
  let styleRestyleData: PreparedChat["styleRestyle"] = null;

  // Load personality_type reasoning patterns — drives pass1 (what character notices/says)
  try {
    const pType = character.personality_type as string | null;
    if (pType) {
      const { data: pStyle } = await supabase
        .from("communication_styles")
        .select("name, description, examples")
        .eq("slug", pType)
        .maybeSingle();
      if (pStyle?.examples) {
        // Personality example pool — pinned by style_examples.test.ts.
        // Use the resolved app-locale-aware language so the user sees the
        // pool that matches the UI / current message, not whatever leaked
        // through earlier history.
        const lang = effectiveUserLanguage;
        const gender = genderSuffixFor(character.gender as string | null);
        const pool = pickExamplesPool(
          pStyle.examples as Record<string, string[]>,
          lang,
          gender,
        );
        // 2026-05-01: bumped 8 → 200 (== "all of them") to match the
        // tone/lens injection counts. Pool is 50 per language; 8 random
        // samples missed too many sub-categories (e.g. mysterious's
        // proactive vs reactive split) and made personalities feel
        // sometimes-shallow. Gemini 1M context handles a 700-token block
        // trivially. samplesFor caps at pool size.
        const sampled = sampleExamples(pool, 200);
        if (sampled.length > 0) {
          personalityPromptText = `Your personality type is ${pStyle.name}: ${pStyle.description}\n\nThis shapes WHAT you notice, what you ask back, what you validate vs challenge, what you pivot to. Examples of how this personality reasons:\n${sampled.map(e => `- "${e}"`).join("\n")}\n\nThis is about your THINKING, not your voice. Tone and lens (if active) handle HOW you phrase things. Here, focus on the REACTION shape — what your personality chooses to say.`;
        }
      }
    }
  } catch { /* non-critical */ }
  try {
    const { data: userStyle } = await supabase
      .from("user_character_styles")
      .select("tone_id, roleplay_id")
      .eq("user_id", req.userId)
      .eq("character_id", characterId)
      .maybeSingle();
    try { await supabase.from("debug_log").insert({ tag: "STYLE_LOAD", message: `user_style: ${JSON.stringify(userStyle)}`, data: { characterId, userId: req.userId?.slice(0,8) } }); } catch { /* ignore */ }

    const ids = [userStyle?.tone_id, userStyle?.roleplay_id].filter(Boolean) as string[];
    if (ids.length > 0) {
      const { data: styles } = await supabase
        .from("communication_styles")
        .select("id, slug, name, description, examples, prompt_text, axis")
        .in("id", ids)
        .eq("is_active", true);

      type StyleRow = {
        id: string; slug: string; name: string; description: string;
        examples: Record<string, string[]> | null; prompt_text: string | null; axis: string;
      };
      const toneStyle: StyleRow | null = (styles as StyleRow[] | null)?.find(s => s.id === userStyle?.tone_id) ?? null;
      const roleplayStyle: StyleRow | null = (styles as StyleRow[] | null)?.find(s => s.id === userStyle?.roleplay_id) ?? null;

      try { await supabase.from("debug_log").insert({ tag: "STYLE_LOAD", message: `tone=${toneStyle?.name ?? '-'} roleplay=${roleplayStyle?.name ?? '-'}` }); } catch { /* ignore */ }

      // Use the app-locale-aware language so tone/lens example pools
      // match the UI — same rationale as the personality block above.
      // Pinned by style_examples.test.ts.
      const lang = effectiveUserLanguage;
      const genderSuffix = genderSuffixFor(character.gender as string | null);
      // charGender is the lowercase gender string passed downstream into
      // styleRestyleData.characterGender (used by restyle prompt for
      // gendered conjugation hints). Removed inadvertently during the
      // Phase-4 refactor — its absence caused a ReferenceError that the
      // outer catch swallowed, so styleRestyleData stayed null and the
      // entire restyle pipeline silently skipped (long prose instead of
      // poetic restyle). Pinned by chat_core.style.test.ts now.
      const charGender = (character.gender as string || "female").toLowerCase();

      // Helper: pool + samples for a given style
      const samplesFor = (style: StyleRow | null, sysCount: number, restyleCount: number) => {
        if (!style?.examples) return { system: [] as string[], restyle: [] as string[] };
        const pool = pickExamplesPool(
          style.examples as Record<string, string[]>,
          lang,
          genderSuffix,
        );
        return {
          system: sampleExamples(pool, sysCount),
          restyle: sampleExamples(pool, restyleCount),
        };
      };

      // Load personality_type base voice examples (for restyle blending)
      let baseVoiceExamples: string[] = [];
      const pType = character.personality_type as string | null;
      if (pType) {
        try {
          const { data: baseStyle } = await supabase
            .from("communication_styles")
            .select("examples")
            .eq("slug", pType)
            .maybeSingle();
          if (baseStyle?.examples) {
            const basePool = pickExamplesPool(
              baseStyle.examples as Record<string, string[]>,
              lang,
              genderSuffix,
            );
            baseVoiceExamples = sampleExamples(basePool, 10);
          }
        } catch { /* non-critical */ }
      }

      // Build interests string for metaphor coloring in restyle
      const charInterests = (character.interests ?? []) as string[];
      const charFavs = character.favorites as Record<string, string | string[] | null> | null;
      const interestParts: string[] = [];
      if (charInterests.length > 0) interestParts.push(charInterests.join(", "));
      if (charFavs?.music) interestParts.push(Array.isArray(charFavs.music) ? charFavs.music.join(", ") : String(charFavs.music));
      if (charFavs?.comfort_food) interestParts.push(String(charFavs.comfort_food));
      if (charFavs?.comfort_drink) interestParts.push(String(charFavs.comfort_drink));

      // ─── Architecture (2026-04-27 refactor):
      //   TONE (Natural / Sarcastic / Flirty / Chill) → pass1 system prompt
      //     — sets the character's REGISTER for content generation. Affects
      //     vocabulary and vibe of WHAT the character says.
      //   LENS (Vampire / Poet / Pirate / Samurai) → pass2 restyle prompt
      //     — stylistic OVERLAY applied to pass1's draft. Affects HOW the
      //     final message is phrased (imagery/motifs/verse structure).
      //
      // Pre-refactor bug: stylePromptText was built from LENS and stuffed
      // into pass1. macstudiotester (Vampire) → DeepSeek pass1 wrote rus
      // poetry → response_format=json_object ignored → JSON parse 500.
      // AND the lens got DOUBLE-applied (pass1 stylized + pass2 restyled).
      //
      // Now: pass1 gets tone (predictable, JSON-friendly). Lens lives
      // only in pass2 where it's applied as a text rewrite — JSON output
      // is no longer affected by lens prose.

      // TONE → pass1 system prompt: shapes the character's register/vibe.
      if (toneStyle) {
        activeToneSlug = toneStyle.slug;
        // 2026-05-01: bumped 8 → 200 (== effectively "all of them" — pools
        // are 50-70 entries today). Gemini 2.5 Flash has a 1M context
        // window and the entire flirty/sarcastic/chill pool is ~700-1000
        // tokens — the cost is rounding error. Probe showed flirty was
        // weak on neutral prompts because 8 random samples often missed
        // the proactive-flirt category; injecting all examples gives the
        // model the full surface to imitate. samplesFor caps at pool size.
        const ts = samplesFor(toneStyle, 200, 0);
        if (ts.system.length > 0) {
          stylePromptText = `ACTIVE TONE: ${toneStyle.name} — ${toneStyle.description}

The user has picked this tone as your CONVERSATIONAL REGISTER. You remain YOU — same identity, personality, memories, biography, opinions. The tone shapes the vibe and vocabulary of WHAT you say — emotional pitch, formality, level of warmth/edge.

Examples of how this tone sounds:
${ts.system.map(e => `- "${e}"`).join("\n")}`;
        } else if (toneStyle.prompt_text) {
          stylePromptText = toneStyle.prompt_text;
        }
      }

      // LENS → pass2 restyle. Triggered ONLY when a lens is set; tone-only
      // turns skip restyle entirely (the tone is already in pass1).
      // 2026-05-01: bumped 12 → 200 (== "all of them") to match the tone
      // injection count above. Pool sizes are 30-54 today; the 12-sample
      // slice missed 60-75% of variety. Lens prompt goes to Opus pass2,
      // ~500-750 tokens added — negligible against context size, and Opus
      // handles long voice-reference blocks well. samplesFor caps at pool.
      if (roleplayStyle) {
        const rs = samplesFor(roleplayStyle, 0, 200);
        styleRestyleData = buildStyleRestyleData({
          toneStyle: null, // tone is now applied in pass1, not restyle
          // ...but the tone's LENGTH RULES still need to reach pass2,
          // otherwise Opus restyle expands a 124-char Sarcastic draft
          // into a 1500-char Nerd-flavoured monologue. Forward slug only.
          toneSlugForLength: toneStyle?.slug ?? null,
          roleplayStyle,
          restyleExamples: rs.restyle,
          characterVoice: fragments.communication_block || "",
          baseVoiceExamples,
          characterInterests: interestParts.join(", "),
          characterGender: charGender,
          userGender,
          characterName: (character.name as string) || (character.display_name as string) || characterId,
          personalityType: (character.personality_type as string) || undefined,
        });
      }
      try { await supabase.from("debug_log").insert({ tag: "STYLE_APPLIED", message: `char=${characterId} tone=${toneStyle?.name ?? '-'}(pass1) lens=${roleplayStyle?.name ?? '-'}(pass2) sys_len=${(stylePromptText ?? "").length}` }); } catch { /* */ }
    }
  } catch (e) {
    try { await supabase.from("debug_log").insert({ tag: "STYLE_ERROR", message: String(e) }); } catch { /* */ }
  }

  // --- Resolve async context for system prompt ---
  const canon = character.canon as {
    current_city: string;
    timezone: string;
    lat: number;
    lon: number;
    origin_city?: string;
    languages?: string[];
    profession?: string;
    local_holidays?: Array<{ month: number; day: number; name: string; endDay?: number }>;
  } | null;

  const ambientCtxRaw = await buildAmbientContext(characterId!, canon ?? undefined);
  // Append user's local time so Claude doesn't anchor on the character's
  // timezone (or default UTC when canon is missing) and tell the user it's
  // "almost 3am" while they're actually at 5am Amsterdam.
  const userTimeCtx = buildUserTimeContext(profile?.timezone as string | null | undefined);
  const ambientCtx = [ambientCtxRaw, userTimeCtx].filter((s) => s).join("\n\n");
  const userCtx = await buildUserContext(supabase, req.userId);

  // Resolve a structured inline-card payload when the user tapped an
  // integration action chip (events / music / youtube / etc). Two paths:
  //   - data path: real user data → fully built card now
  //   - defer path: no data → inject instruction so Claude generates items in
  //     his reply, then we parse + enrich into a card in postProcess
  // Failure is non-fatal — the chat reply still sends, just without a card.
  const cardResolution = await resolveInlineCard(
    supabase,
    req.userId,
    req.integrationContext,
    effectiveUserLanguage,
  );
  const inlineCard = cardResolution && "ready" in cardResolution ? cardResolution.ready : null;
  const inlineCardDefer = cardResolution && "defer" in cardResolution ? cardResolution.defer : null;

  // Record now_playing to listening history on every chat message (fire-and-forget)
  // Client updates now_playing via direct upsert but doesn't send track_changed trigger,
  // so we record from integration data instead.
  if (musicIntegration) {
    const { data: musicFull } = await supabase
      .from("user_integrations")
      .select("context_data")
      .eq("user_id", req.userId)
      .eq("integration_type", musicIntegration.integration_type)
      .maybeSingle();
    const musicCtx = musicFull?.context_data as { now_playing?: { title: string; artist: string; album?: string; artworkUrl?: string }; is_playing?: boolean; synced_at?: string } | undefined;
    if (musicCtx?.now_playing?.title && musicCtx?.now_playing?.artist && musicCtx?.is_playing) {
      const syncedAt = musicCtx.synced_at ? new Date(musicCtx.synced_at).getTime() : 0;
      if (Date.now() - syncedAt < 5 * 60 * 1000) {
        import("./music_patterns.ts").then(async ({ recordTrack, deriveTopArtists }) => {
          await recordTrack(supabase, req.userId, {
            title: musicCtx.now_playing!.title,
            artist: musicCtx.now_playing!.artist,
            album: musicCtx.now_playing!.album,
            artworkUrl: musicCtx.now_playing!.artworkUrl,
          });
          // Derive top artists after recording
          const { count } = await supabase
            .from("music_listening_history")
            .select("id", { count: "exact", head: true })
            .eq("user_id", req.userId);
          if ((count ?? 0) >= 5) {
            await deriveTopArtists(supabase, req.userId);
          }
        }).catch(() => { /* non-critical */ });
      }
    }
  }

  // Check last photo generation time for outfit continuity logic
  let lastPhotoMinutesAgo: number | null = null;
  if (req.platform === "app") {
    try {
      const { data: lastPhoto } = await supabase
        .from("photo_generation_log")
        .select("created_at")
        .eq("user_id", req.userId)
        .eq("character_id", characterId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastPhoto?.created_at) {
        lastPhotoMinutesAgo = Math.floor((Date.now() - new Date(lastPhoto.created_at).getTime()) / 60000);
      }
    } catch { /* non-critical */ }
  }

  let outfitHint: string;
  if (lastPhotoMinutesAgo !== null && lastPhotoMinutesAgo < 30) {
    outfitHint = "You JUST sent a photo recently — keep the same outfit/look you described last time.";
  } else {
    const { getDailySelfieScene } = await import("./selfie_scenes.ts");
    const todayScene = getDailySelfieScene(characterId!);
    outfitHint = `TODAY'S SCENE: "${todayScene}". Set your selfie HERE — NOT at your desk/computer. Adapt the scene to your personality but keep the location/activity.`;
  }

  // Resolve randomized scene_hint + outfit ONCE here. Both rules now live
  // in photo_request_resolver.ts (see photo_request_resolver.test.ts for
  // the pinned regressions: "selfie_default" → real id, scene_hint never
  // empty/undefined, outfit-once-flows-to-both-image-and-caption).
  if (req.photoRequest && !req.photoRequest._resolvedSceneHint) {
    try {
      const resolved = resolvePhotoSubcategory({
        category: req.photoRequest.category,
        subcategory: req.photoRequest.subcategory,
      });
      // Persist the (possibly remapped) subcategory so menuPhotoTag /
      // system prompt see the same one downstream.
      req.photoRequest.subcategory = resolved.subcategory;
      req.photoRequest._resolvedSceneHint = resolved.sceneHint;
    } catch { /* use original */ }
  }

  if (req.photoRequest && !req.photoRequest._resolvedOutfit) {
    try {
      const charGender = (character.gender as string || "female").toLowerCase();
      const outfit = resolveOutfit(
        req.photoRequest.subcategory,
        req.photoRequest.category,
        charGender,
      );
      if (outfit) req.photoRequest._resolvedOutfit = outfit;
    } catch { /* non-fatal — caption falls back to scene-only */ }
  }

  // Debug log for style override
  const howYouTalk = stylePromptText || fragments.communication_block || "";
  try { await supabase.from("debug_log").insert({ tag: "HOW_YOU_TALK", message: stylePromptText ? "OVERRIDE" : "DEFAULT", data: { text: howYouTalk.slice(0, 200) } }); } catch { /* */ }

  // --- Build system prompt (pure function) ---
  const systemPrompt = buildSystemPrompt({
    characterName: character.name,
    characterOccupation: character.occupation,
    fragments,
    canon,
    interests: (character.interests ?? []) as string[],
    favorites: character.favorites as Record<string, string | string[] | null> | null,
    knowledge: (character.knowledge ?? []) as Array<{ fact: string; category: string }>,
    domains: (character.domains_of_comfort ?? []) as Array<{ title: string; keywords: string[] }>,
    voiceStyle: character.voice_style as string | null,
    personality: character.personality as { core_traits?: string[]; communication_style?: string } | null,
    currentLevel,
    currentMode,
    activeMilestones,
    displayName,
    userGender,
    memories,
    memoriesNow: memoryNow,
    userCity,
    cityAsked,
    // Pass1 gets the TONE only (Sarcastic / Flirty / etc) — predictable
    // register that doesn't break JSON output. The LENS (Vampire / Poet /
    // etc) lives in styleRestyleData and is applied by pass2 as a text
    // rewrite, where its prose-heavy nature is harmless.
    stylePromptText,
    // Slug of the active tone — selects the per-tone length override
    // appended to RESPONSE_STYLE_RULES (flirty: 1 snappy bubble, sarcastic:
    // 1-2 punchy, chill: 1-2 relaxed).
    toneSlug: activeToneSlug,
    personalityPromptText,
    // Personality slug (supportive / mysterious / provocative /
    // intellectual). Drives the per-personality length override when the
    // user hasn't picked an explicit tone — without it every personality
    // produced the same default length and the "thinking shape" loaded
    // from communication_styles wasn't reflected in the message length.
    personalitySlug: (character.personality_type as string | null) ?? null,
    ambientContext: ambientCtx,
    userContext: userCtx,
    integrationContext: req.integrationContext ?? null,
    connectedIntegrations,
    platform: req.platform,
    tier,
    imageQuotaRemaining,
    suppressSelfie: req.suppressSelfie ?? false,
    photoRequest: req.photoRequest ?? null,
    currentMessageCount,
    outfitHint,
    trigger: req.trigger ?? null,
    triggerContext: req.triggerContext ?? null,
    // Drives which suggestion_examples/{lang}.json feeds chip generation
    // AND the "respond in {lang}" instruction baked into the system
    // prompt. Sourced from the app locale when the client provides one
    // (chat_core.ts ~L424); otherwise falls back to the message-content
    // heuristic. App-locale wins so the UI and the model agree even
    // when the conversation history has language drift.
    userLanguage: effectiveUserLanguage,
    // chipType "photo" → one-line system prompt hint that nudges the model
    // to fill photo.subject from the user's text. Other chip types are not
    // wired to system prompt yet (music/youtube/etc still flow through
    // integrationContext on a separate path).
    chipType: req.chipType ?? null,
  });

  // When the inline-card resolver couldn't build from real data, append a
  // structured-block instruction so Claude generates items himself; we parse
  // and enrich those items into a card during postProcess.
  const finalSystemPrompt = inlineCardDefer
    ? systemPrompt + buildDeferInstruction(inlineCardDefer)
    : systemPrompt;

  // --- Load conversation history ---
  // The decide-vs-fetch split lives in chat_history.ts; rules pinned by
  // chat_history.test.ts. Cutover: if user changed communication style
  // AFTER the last assistant message, load 0 rows so Claude doesn't echo
  // the old voice. Transform: photo/secret/spontaneous metadata wrap
  // self-describing prose so Claude reads its own action history.
  let historyLimit = 50;
  if (stylePromptText) {
    try {
      const { data: styleRow } = await supabase
        .from("user_character_styles")
        .select("updated_at")
        .eq("user_id", req.userId)
        .eq("character_id", characterId)
        .maybeSingle();
      const { data: lastMsg } = await supabase
        .from("messages")
        .select("created_at")
        .eq("conversation_id", conversationId)
        .eq("role", "assistant")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      historyLimit = decideHistoryLimit({
        hasActiveStyle: true,
        styleUpdatedAt: styleRow?.updated_at ?? null,
        lastAssistantMessageAt: lastMsg?.created_at ?? null,
      });
      if (historyLimit === 0) {
        console.log(`[STYLE] History cleared: style changed after last message`);
      }
    } catch { /* non-critical */ }
  }

  // --- Server-side rapid-fire batching (extracted to batch_combiner.ts) ---
  // Run FIRST, before reading conversation_history. The 3-second batch
  // wait lets follow-up rapid messages settle AND gives any in-flight
  // parallel chat-stream's assistant insert time to land. Reading
  // history AFTER this guarantees the snapshot we send to the model
  // includes the prior turn's reply — without it the model sees
  // unanswered questions in history and tries to answer the OLDEST one
  // instead of the current user message.
  const { finalContent, userMessageAlreadySaved, triggeringClientMessageId } = await handleBatching(
    supabase,
    conversationId!,
    {
      content: req.content,
      pickup: req.pickup,
      trigger: req.trigger,
      photoRequest: req.photoRequest,
      imageUrl: req.imageUrl,
      platform: req.platform,
      clientMessageId: req.clientMessageId,
      clientCreatedAt: req.clientCreatedAt,
    },
  );

  // Now load conversation history — FRESH, after the batch wait. Any
  // assistant row a parallel chat-stream just persisted is now visible,
  // so the model gets a coherent prompt instead of seeing the previous
  // user message as still-unanswered.
  const { data: recentMessages } = await supabase
    .from("messages")
    .select("role, content, metadata")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(historyLimit);

  const conversationHistory = buildConversationHistory(
    recentMessages as Parameters<typeof buildConversationHistory>[0],
  );

  // Pop trailing user messages — we'll re-push ONE message below carrying
  // `finalContent` (which is either the original req.content or the
  // pipe-joined combination from rapid-fire batching). Otherwise the
  // model would see both the individual user rows AND our combined
  // prompt, duplicating the question.
  while (
    conversationHistory.length > 0 &&
    conversationHistory[conversationHistory.length - 1].role === "user"
  ) {
    conversationHistory.pop();
  }

  // Add the new user message (with optional image for vision)
  let imageBase64: string | null = null;
  let mediaType = "image/jpeg";

  if (!req.trigger) {
    if (req.imageUrl) {
      try {
        const imgResponse = await fetch(req.imageUrl, {
          headers: { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` },
          signal: AbortSignal.timeout(10000),
        });
        if (imgResponse.ok) {
          const contentType = imgResponse.headers.get("content-type") ?? "";
          const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
          if (!ALLOWED_IMAGE_TYPES.some((t) => contentType.startsWith(t))) {
            throw new ChatCoreError(415, {
              error: "Unsupported file type. Send a JPEG, PNG, GIF, or WebP image.",
            });
          }
          const imgBuffer = await imgResponse.arrayBuffer();
          if (imgBuffer.byteLength > 5 * 1024 * 1024) {
            throw new ChatCoreError(413, { error: "Image too large (max 5MB)" });
          }
          const bytes = new Uint8Array(imgBuffer);
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          }
          imageBase64 = btoa(binary);
          mediaType = contentType;
        } else {
          console.error("Failed to fetch user image:", imgResponse.status);
        }
      } catch (imgErr) {
        if (imgErr instanceof ChatCoreError) throw imgErr;
        console.error("Error fetching user image:", imgErr);
      }
    }

    if (imageBase64) {
      const parts: Array<Record<string, unknown>> = [
        { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
      ];
      if (finalContent && finalContent.trim().length > 0) {
        parts.push({ type: "text", text: finalContent });
      }
      conversationHistory.push({ role: "user", content: parts as unknown as string });
    } else {
      conversationHistory.push({ role: "user", content: finalContent || "" });
    }
  } else if (req.trigger === "track_changed" && req.triggerContext) {
    const album = req.triggerContext.album ? ` (${req.triggerContext.album})` : "";
    conversationHistory.push({
      role: "user",
      content: `[Now playing: "${req.triggerContext.title}" by ${req.triggerContext.artist}${album}]`,
    });
  }

  const tierModel = MODEL_FOR_TIER[tier] ?? "claude-haiku-4-5-20251001";
  // Per-user A/B override for the model A/B test (DeepSeek V4 Pro / Gemini
  // 2.5 Flash). Routes through llm_provider.callLLM. Falls back to the
  // tier model when the user isn't in the override map.
  const model = MODEL_OVERRIDE_BY_USER_ID[req.userId] ?? tierModel;
  // Photo menu requests need more tokens for caption + suggestions; regular chat stays tight
  const baseMaxTokens = MAX_TOKENS[tier] ?? MAX_TOKENS.free;
  const maxTokens = req.photoRequest ? Math.max(baseMaxTokens, 300) : baseMaxTokens;
  console.log(`[CHAT] tier=${tier}, model=${model}, maxTokens=${maxTokens}, photo=${!!req.photoRequest}, override=${MODEL_OVERRIDE_BY_USER_ID[req.userId] ? "yes" : "no"}`);

  // Log tail of system prompt to verify style injection

  // Get current conversation message_count + last_message_at for XP calculations
  const { data: convData } = await supabase
    .from("conversations")
    .select("message_count, last_message_at")
    .eq("id", conversationId)
    .single();

  const prevLastMessageAt = convData?.last_message_at ?? null;

  // Final history is already updated in-place above (trailing user msgs
  // popped + current user msg with finalContent pushed).
  const finalConversationHistory = conversationHistory;

  // Count actual messages: user + assistant. For batched messages, count pending DB rows (not newlines in content)
  const newMessageCount = (convData?.message_count ?? 0) + (req.trigger ? 1 : 2);

  return {
    supabase,
    userId: req.userId,
    conversationId: conversationId!,
    characterId: characterId!,
    isNewConversation,
    systemPrompt: finalSystemPrompt,
    conversationHistory: finalConversationHistory as Array<{ role: "user" | "assistant"; content: string | unknown[] }>,
    model,
    maxTokens,
    tier,
    dailyLimit,
    currentLevel,
    currentMode,
    levelCap,
    prevLastMessageAt,
    newMessageCount,
    relationship,
    milestones,
    preferredMusicService,
    content: finalContent,
    imageUrl: req.imageUrl,
    trigger: req.trigger,
    triggerContext: req.triggerContext,
    platform: req.platform,
    authHeader: req.authHeader,
    clientMessageId: req.clientMessageId,
    clientCreatedAt: req.clientCreatedAt,
    triggeringClientMessageId,
    imageQuotaRemaining,
    imageQuotaLimit: imageLimit,
    visualIdentity: (character.visual_identity as Record<string, string>) ?? null,
    personalityType: (character.personality_type as string | null) ?? null,
    connectedIntegrations,
    userCity,
    cityAsked,
    photoRequest: req.photoRequest,
    styleRestyle: styleRestyleData,
    userMessageAlreadySaved,
    inlineCard,
    inlineCardDefer,
    lock,
  };
}

// ---------------------------------------------------------------------------
// Post-response processing: save messages, XP, level-up, fire-and-forget tasks
// ---------------------------------------------------------------------------

async function postProcess(
  prepared: PreparedChat,
  fullAssistantMessage: string,
  tokensUsed: number,
  earlyPhotoPromise?: Promise<Uint8Array | null> | null,
  menuPhotoPromise?: Promise<Uint8Array | null> | null,
  menuPhotoTag?: import("./selfie_tags.ts").PhotoTag | null,
  /** Structured reply from callLLMStructured. When present:
   *   - photo intent comes from structured.photo (no regex on prose)
   *   - suggestions come from structured.suggestions (no <<SUGGESTIONS>> parse)
   *   - fullAssistantMessage is the clean message text already (no markers)
   *  Absent for legacy/test paths that still pass plain text. */
  structured?: ChatReplyStructured | null,
): Promise<ChatCoreResponse> {
  const _dbLog = async (tag: string, msg: string, data?: Record<string, unknown>) => {
    try {
      await prepared.supabase.from("debug_log").insert({ tag, message: msg, data: data ?? null });
    } catch { /* never fail on logging */ }
  };

  await _dbLog("postProcess", "START", { char: prepared.characterId, user: prepared.userId.slice(0,8), tier: prepared.tier, msgLen: fullAssistantMessage.length });

  // Strip history-wrap echoes BEFORE any other text processing. The model
  // sometimes pattern-matches on the prior-turn wrap format we put in
  // history (`[You sent a photo with caption: "..."]`, `[Отправила...:
  // "..."]`, etc.) and copies it into its NEW reply. Real prod 2026-04-28
  // (Nadia/Vampire/macstudiotester): pass1 returned exactly
  // `[You sent a photo with caption: "[photo]"]` — pass2 restyled it into
  // `[photo]`, the [photo] strip below turned it into "" and the row was
  // skipped, leaving the user staring at a pending placeholder for 52s.
  // Strip wraps here so the echo never reaches restyle / photo pipeline.
  fullAssistantMessage = stripHistoryWrapLeaks(fullAssistantMessage);

  const {
    supabase,
    userId,
    conversationId,
    characterId,
    isNewConversation,
    tier,
    dailyLimit,
    currentLevel,
    currentMode,
    levelCap,
    prevLastMessageAt,
    newMessageCount,
    relationship,
    milestones,
    preferredMusicService,
    content,
    imageUrl,
    trigger,
    platform,
  } = prepared;

  // --- Resolve track tags ---
  await _dbLog("postProcess", "track_tags");
  const isAppPlatform = platform === "app";

  if (isAppPlatform) {
    fullAssistantMessage = await resolveTrackTags(fullAssistantMessage, preferredMusicService);
  } else {
    // For non-app platforms: resolve {{track:...}} to plain text
    fullAssistantMessage = fullAssistantMessage.replace(
      /\{\{track:\s*(.+?)\s*\}\}/g,
      "$1",
    );
  }

  // --- Save user message FIRST (before photo placeholder) ---
  // Why: processPhotoTags inserts an "[photo]" placeholder row whose created_at
  // would otherwise land BEFORE the user message that triggered it (we used to
  // save the user message at the bottom of postProcess), causing the photo
  // bubble to render above the user's request in the chat UI. Saving here
  // guarantees user_msg.created_at < placeholder.created_at.
  if (!trigger && !prepared.userMessageAlreadySaved) {
    // Routed through safeInsertUserMessage so the postProcess path also
    // deduplicates against any row the client may have inserted directly
    // during streaming. Source tag tells log readers which path fired.
    await safeInsertUserMessage(supabase, {
      conversationId,
      content: content || "[Photo]",
      metadata: imageUrl ? { type: "user_photo", image_url: imageUrl } : null,
      platform,
      clientMessageId: prepared.clientMessageId,
      clientCreatedAt: prepared.clientCreatedAt,
      source: "postProcess:earlySave",
    });
  }

  // --- Handle photo/selfie tags ---
  await _dbLog("postProcess", "photo_tags");
  const photoResult = await processPhotoTags(
    {
      supabase,
      userId,
      characterId,
      conversationId,
      tier,
      platform,
      content,
      imageQuotaRemaining: prepared.imageQuotaRemaining,
      imageQuotaLimit: prepared.imageQuotaLimit,
      visualIdentity: prepared.visualIdentity,
      photoRequest: prepared.photoRequest,
      trigger,
      authHeader: prepared.authHeader,
      earlyPhotoPromise,
      menuPhotoPromise,
      menuPhotoTag,
      claudePhotoIntent: structured?.photo ?? null,
    },
    fullAssistantMessage,
    async (msg, data) => { await _dbLog("PHOTO", msg, data as Record<string, unknown> | undefined); },
  );
  fullAssistantMessage = photoResult.cleanedMessage;
  const imageGenerating = photoResult.imageGenerating;
  const pendingMessageId = photoResult.pendingMessageId;
  const pendingGenerationId = photoResult.pendingGenerationId;
  const imageQuotaRemaining = photoResult.imageQuotaRemaining;
  const photoSuggestions = photoResult.suggestions;

  await _dbLog("postProcess", "after_photo_section");

  // --- Reply suggestions ---
  // Structured path (callLLMStructured): suggestions come back as a typed
  // array via the schema — no <<SUGGESTIONS>> marker on the wire.
  // Legacy path: parse the marker out of the message text. The marker
  // path is dead in production but kept until messenger-webhook + any
  // non-app caller is also converted (Phase 1.5).
  await _dbLog("postProcess", "suggestions");
  // Local type narrowed to TypedSuggestion[] so dedupAgainstRecent's strict
  // SuggestionType union accepts it. Values are schema-enforced upstream
  // (callLLMStructured rejects invalid `type` strings), so the narrowing is
  // safe at runtime.
  let suggestions: TypedSuggestion[] = [];
  if (structured) {
    suggestions = structured.suggestions.map((s) => ({ text: s.text, type: s.type }));
  } else {
    const sugResult = extractSuggestionsBlock(fullAssistantMessage);
    if (sugResult.hadBlock) {
      fullAssistantMessage = sugResult.cleanedMessage;
      suggestions = sugResult.suggestions.map((s) => ({ text: s.text, type: s.type }));
    }
  }

  // For non-app platforms, strip any stray suggestion markers
  if (!isAppPlatform) {
    suggestions = [];
  }

  // Cross-turn dedup: drop chips that match (case-insensitively, ignoring
  // trailing emoji/punctuation) anything in the last 3 assistant
  // suggestions arrays. The schema directive asks the model to vary, but
  // Gemini Flash converges on flirty/romantic threads — server enforces
  // freshness as a safety net so the user always sees new chip text.
  if (isAppPlatform && suggestions.length > 0) {
    const recentChips = await fetchRecentChipTexts(supabase, conversationId, 3);
    if (recentChips.size > 0) {
      const before = suggestions.length;
      suggestions = dedupAgainstRecent(suggestions, recentChips);
      if (suggestions.length < before) {
        await _dbLog(
          "SUGGESTIONS_DEDUP",
          `dropped ${before - suggestions.length}/${before} repeat chips`,
          { conversation: conversationId.slice(0, 8) },
        );
      }
    }
  }

  // Fallback: photo-reaction suggestions when photo is generating but suggestions are empty
  if (suggestions.length === 0 && photoSuggestions.length > 0 && isAppPlatform) {
    suggestions = photoSuggestions;
  }

  // --- Discovery suggestions (integration onboarding bubbles) ---
  await _dbLog("postProcess", "discovery");
  let discoverySuggestions: DiscoverySuggestion[] = [];
  let ctaCard: CtaCard | null = null;
  if (isAppPlatform && content && !trigger) {
    try {
      discoverySuggestions = await getDiscoverySuggestions(supabase, {
        userId,
        userMessage: content,
        connectedIntegrations: prepared.connectedIntegrations,
      });
    } catch {
      // Non-critical — don't break chat if discovery fails
    }

    // Detect if user tapped a discovery bubble → return CTA card for inline connection
    ctaCard = detectDiscoveryTap(content);
  }

  // --- City extraction from LLM response ---
  // Parsing lives in chat_helpers.ts:extractCityTag — pinned by the
  // "chat bubble never contains [CITY:" invariant test. The strip happens
  // unconditionally so geocode failure doesn't leak the tag to the user
  // (that was the original bug).
  await _dbLog("postProcess", "city_extraction");
  const cityResult = extractCityTag(fullAssistantMessage);
  const cityExtracted: string | null = cityResult.city;
  if (cityExtracted) {
    fullAssistantMessage = cityResult.cleanedMessage;

    // Fire-and-forget: geocode city → lat/lon, then update profile
    (async () => {
      try {
        const geoRes = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cityExtracted!)}&format=json&limit=1`,
          { headers: { "User-Agent": "PersonaAI/1.0 (persona-characters)" } },
        );
        const geoData = await geoRes.json();
        const lat = geoData?.[0]?.lat ? parseFloat(geoData[0].lat) : null;
        const lon = geoData?.[0]?.lon ? parseFloat(geoData[0].lon) : null;
        // Use Nominatim's display_name for cleaner city (e.g. "Utrecht" instead of "Utrect")
        const cleanCity = geoData?.[0]?.display_name?.split(",")?.[0]?.trim() || cityExtracted;
        await supabase
          .from("profiles")
          .update({ city: cleanCity, city_lat: lat, city_lon: lon, city_asked: true })
          .eq("id", userId);
      } catch {
        // Geocoding failed — store city name only
        await supabase
          .from("profiles")
          .update({ city: cityExtracted, city_asked: true })
          .eq("id", userId);
      }
    })();
  }

  // --- Spoiler state transitions (user confirms/denies watching) ---
  await _dbLog("postProcess", "spoiler_state");
  // Check if user's message confirms watching a show that's in likely_watched state
  if (content && !trigger) {
    try {
      const confirmation = detectWatchConfirmation(content);
      if (confirmation) {
        const { data: likelyShows } = await supabase
          .from("user_watchlist")
          .select("show_name, spoiler_state")
          .eq("user_id", userId)
          .eq("is_active", true)
          .eq("spoiler_state", "likely_watched");

        if (likelyShows && likelyShows.length > 0) {
          // Transition the first likely_watched show (most recent ask)
          const showName = likelyShows[0].show_name;
          const newState = confirmation === "confirmed" ? "confirmed" : "likely_watched";
          if (newState === "confirmed") {
            transitionSpoilerState(supabase, userId, showName, "confirmed").catch(() => {});
          }
        }
      }
    } catch {
      // Non-critical
    }
  }

  // --- Spoiler check (detect if character asked about a TV show) ---
  await _dbLog("postProcess", "spoiler_check");
  let spoilerCheck: { show: string; state: string } | null = null;
  if (isAppPlatform) {
    try {
      const { data: watchlist } = await supabase
        .from("user_watchlist")
        .select("show_name, spoiler_state")
        .eq("user_id", userId)
        .eq("is_active", true)
        .eq("spoiler_state", "likely_watched");

      if (watchlist) {
        for (const show of watchlist) {
          if (fullAssistantMessage.toLowerCase().includes(show.show_name.toLowerCase())) {
            spoilerCheck = {
              show: show.show_name,
              state: show.spoiler_state,
            };
            break;
          }
        }
      }
    } catch {
      // Non-critical
    }
  }

  // --- Final cleanup: strip any leaked [PHOTO]/[photo] tags before saving ---
  fullAssistantMessage = fullAssistantMessage.replace(/\s*\[photo\]\s*/gi, " ").trim();

  // Strip trailing unclosed markdown brackets — artifacts from pass2
  // (or any provider) truncating mid-link. Real prod 2026-04-28:
  // restyle pass2 hit max_tokens at "[Thinkin" leaving an orphan opening
  // bracket as the visible chat bubble suffix. Match: a final `[…` with
  // no closing `]` — drop everything from that bracket onward.
  fullAssistantMessage = fullAssistantMessage.replace(/\s*\[[^\]]*$/, "").trim();

  // --- Defer-path inline card: parse Claude's <<INLINE_CARD>>...<<END>> block,
  //     enrich items via free APIs (TVMaze posters, iTunes artwork), strip the
  //     block from the user-visible bubble.
  let deferredInlineCard: InlineCard | null = null;
  if (prepared.inlineCardDefer) {
    const { cleanText, rawJson } = extractDeferBlock(fullAssistantMessage);
    fullAssistantMessage = cleanText;
    if (rawJson) {
      try {
        deferredInlineCard = await buildDeferredInlineCard(prepared.inlineCardDefer, rawJson);
      } catch (err) {
        console.error("[inline_cards] defer enrich failed:", err);
      }
    }
  }
  const effectiveInlineCard: InlineCard | null = prepared.inlineCard ?? deferredInlineCard;

  // --- Save messages ---
  // (User message is already saved above, before processPhotoTags, so the
  // placeholder photo row's created_at is guaranteed to be later than the
  // user message it's responding to.)
  await _dbLog("postProcess", "save_messages");
  // Include platform column for analytics (defaults to 'app' in DB)
  const platformCol = platform !== "app" ? { platform } : {};

  // Bubble-splitting whitespace policy lives in chat_helpers.ts:
  // collapseNewlinesForBubbles — pinned by tests for both branches
  // (poetic preserves \n for verse breaks, non-poetic collapses to a single
  // bubble so casual replies don't fragment into 3 stuttery chunks).
  fullAssistantMessage = collapseNewlinesForBubbles(
    fullAssistantMessage,
    prepared.styleRestyle?.styleName,
  );

  // Don't save empty assistant message when photo tag was stripped
  // (photo placeholder is INSERTed inside processPhotoTags — generate-photo
  //  UPDATEs the same row when the image is ready)
  let assistantMessageId: string | null = null;
  let assistantCreatedAt: string | null = null;
  if (fullAssistantMessage.trim().length > 0) {
    // Pre-generate the row id server-side so we can embed it inside the
    // metadata.rendering bag the same INSERT writes. Without pre-gen we'd
    // have to follow the INSERT with an UPDATE to back-fill the id —
    // doubles the hot-path query count for no real benefit.
    const assistantId = crypto.randomUUID();
    // Compose metadata from the existing trigger flag plus any structured
    // inline-card the integration handler produced plus the suggestions
    // chips (so future turns can dedup against them). Persisting it on the
    // row means a chat reload still shows the rich bubble without
    // re-fetching, and cross-turn dedup has a stable source of truth.
    //
    // `rendering` carries the bubble-split contract: this row holds the
    // entire assistant turn as one text blob, and the client splits it
    // on `\n\n` for rendering. `canonical_message_id` is the row's own
    // id — letting the client tag every synthetic bubble it generates
    // from this row with a stable canonical key (replaces the current
    // substring-dedup band-aid). When P2 ships per-bubble rows, the
    // metadata shape evolves into parent_message_id + bubble_index and
    // `split_strategy` becomes "server".
    const baseMeta = trigger ? { type: "trigger", trigger } : null;
    const inlineMeta = effectiveInlineCard ? { inline_card: effectiveInlineCard } : null;
    const sugMeta = suggestions.length > 0 ? { suggestions } : null;
    const renderingMeta = {
      rendering: {
        split_strategy: "client" as const,
        canonical_message_id: assistantId,
      },
    };
    const parts = [baseMeta, inlineMeta, sugMeta, renderingMeta].filter(Boolean) as Array<Record<string, unknown>>;
    const finalMeta = Object.assign({}, ...parts);
    const triggeringId = prepared.triggeringClientMessageId;
    // .select("id, created_at").single() returns the canonical row id +
    // timestamp so the client can dedup an SSE-replayed bubble against
    // the persisted row by id instead of substring matching the content.
    // triggering_client_message_id (when present) hits the partial UNIQUE
    // index — a /pickup retry for the same user batch collides instead
    // of writing a second assistant row.
    const assistantRow: Record<string, unknown> = {
      id: assistantId,
      conversation_id: conversationId,
      role: "assistant",
      content: fullAssistantMessage,
      tokens_used: tokensUsed,
      metadata: finalMeta,
      ...platformCol,
    };
    if (triggeringId) assistantRow.triggering_client_message_id = triggeringId;
    const { data: inserted, error: assistantErr } = await supabase
      .from("messages")
      .insert(assistantRow)
      .select("id, created_at")
      .single();
    if (assistantErr) {
      // 23505 = unique_violation. When triggering_client_message_id is set
      // and we collide, a previous turn already wrote the assistant row —
      // re-SELECT it and surface those ids to the client as if we wrote.
      const isUniqueViolation = (assistantErr as { code?: string }).code === "23505"
        || /duplicate key/i.test((assistantErr as { message?: string }).message ?? "");
      if (isUniqueViolation && triggeringId) {
        const { data: existing } = await supabase
          .from("messages")
          .select("id, created_at")
          .eq("conversation_id", conversationId)
          .eq("role", "assistant")
          .eq("triggering_client_message_id", triggeringId)
          .maybeSingle();
        if (existing) {
          const typed = existing as { id: string; created_at: string };
          assistantMessageId = typed.id;
          assistantCreatedAt = typed.created_at;
          void supabase.from("debug_log").insert({
            tag: "ASSISTANT_DEDUP_HIT",
            message: `triggering_client_message_id=${triggeringId} existing=${typed.id}`,
            data: { conversation_id: conversationId, triggeringId, existingId: typed.id },
          });
        }
      } else {
        // Insert failure is non-fatal at this point — chat reply already
        // streamed to the client. Log and move on with null ids so the
        // client knows the bubble isn't persisted (it can keep its
        // optimistic local copy without trying to dedup against DB).
        console.warn("[chat_core] assistant insert failed", assistantErr);
      }
    } else if (inserted) {
      const typed = inserted as { id: string; created_at: string };
      assistantMessageId = typed.id;
      assistantCreatedAt = typed.created_at;
    }
  }

  // --- Update conversation metadata ---
  // Preview rule (assistant-text-wins, "[Photo]" when empty + image gen,
  // 100-char cap) is built by buildConversationMeta in chat_exchange.ts —
  // see chat_exchange.test.ts for the pinned cases.
  const conversationMeta = buildConversationMeta({
    assistantMessage: fullAssistantMessage,
    imageGenerating,
    newMessageCount,
    now: new Date(),
  });
  await supabase
    .from("conversations")
    .update(conversationMeta)
    .eq("id", conversationId);

  // --- XP, progression, memory, streaks (delegated to xp_engine) ---
  const xpResult = await processXpAndProgression({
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
    // Drives personality_tags filter inside getCatalogTransitions so the
    // user only fires rewards their personality_type qualifies for.
    personalityType: prepared.personalityType,
  }, _dbLog);

  const {
    xp: newXp,
    level: newLevel,
    newLevel: levelUpNewLevel,
    milestone: levelUpMilestone,
    streakDays,
    bestStreakDays,
    dailyCount,
    memoryCount: actualMemoryCount,
    memoryCap,
    memoryNudge,
    unlockedFeatures,
    photoCreditsGranted,
  } = xpResult;

  // The xp_engine awaits the photo-credit grants (level drip / milestone)
  // and reports how much was added. Bolt that delta onto the in-flight
  // `imageQuotaRemaining` so this same response carries the post-grant
  // counter — otherwise the client shows stale quota until the next message.
  //
  // We add `delta` instead of taking the RPC's returned `newBalance` because
  // the in-turn photo spend (-1) is itself fire-and-forget (photo_gen_job.ts);
  // the ledger may not have it yet when the grant RPC reads SUM. The local
  // `imageQuotaRemaining` already reflects the optimistic spend (see
  // photo_pipeline.ts:535), so addition lands at the eventual true value.
  let effectiveImageQuotaRemaining = imageQuotaRemaining;
  if (photoCreditsGranted) {
    effectiveImageQuotaRemaining = imageQuotaRemaining + photoCreditsGranted.delta;
  }

  await _dbLog("postProcess", "DONE", { char: characterId, imgGen: imageGenerating, level: newLevel, xp: newXp });

  // Release the per-conversation lock now that the assistant row is
  // saved. The next chat-stream request waiting on this conversation
  // sees a fresh history (including this turn's assistant reply) and
  // proceeds. Failure here is non-fatal — the 30-second lease will
  // auto-expire so a release-RPC hiccup never wedges a conversation.
  if (prepared.lock) {
    try {
      await releaseConversationLock(prepared.supabase, prepared.lock);
    } catch (err) {
      console.warn("[chat_core] lock release failed (lease will expire):", err);
    }
  }

  // Pre-flight budget signal:
  //   - free tier   → demoRemaining (lifetime cap, read from total_messages_sent)
  //   - paid tiers  → dailyRemaining (daily cap, derived from dailyCount)
  // Mutually exclusive: the inactive one is null. Client uses whichever is
  // non-null to pre-empt the next send when budget=0, avoiding a round-trip
  // that would only bounce off the server-side hard paywall.
  let demoRemaining: number | null = null;
  let dailyRemaining: number | null = null;
  if (tier === "free") {
    const { data: prof } = await supabase
      .from("profiles")
      .select("total_messages_sent")
      .eq("id", userId)
      .maybeSingle();
    const used = (prof?.total_messages_sent as number | null) ?? 0;
    demoRemaining = Math.max(0, MESSAGE_LIMITS.free - used);
  } else {
    dailyRemaining = Math.max(0, dailyLimit - dailyCount);
  }

  return {
    conversationId,
    assistantMessage: fullAssistantMessage,
    suggestions,
    processedText: fullAssistantMessage,
    xp: newXp,
    level: newLevel,
    levelCap,
    newLevel: levelUpNewLevel,
    milestone: levelUpMilestone,
    dailyCount,
    dailyLimit,
    tokensUsed,
    messageCount: newMessageCount,
    memoryCount: actualMemoryCount,
    memoryCap,
    memoryNudge,
    unlockedFeatures,
    streakDays,
    bestStreakDays,
    imageGenerating,
    pendingMessageId,
    pendingGenerationId,
    imageQuotaRemaining: effectiveImageQuotaRemaining,
    imageQuotaLimit: prepared.imageQuotaLimit,
    photoCreditsGranted,
    discoverySuggestions,
    ctaCard,
    cityExtracted,
    spoilerCheck,
    inlineCard: effectiveInlineCard,
    assistantMessageId,
    assistantCreatedAt,
    demoRemaining,
    dailyRemaining,
  };
}

// ---------------------------------------------------------------------------
// Public API: processChat (non-streaming)
// ---------------------------------------------------------------------------

/**
 * Process a chat message without streaming. Returns the complete response.
 * Used by messenger-webhook and any non-streaming caller.
 */
export async function processChat(req: ChatCoreRequest): Promise<ChatCoreResponse> {
  await deferToLlmForFreeTextPhoto(req);
  const prepared = await prepareChat(req);
  const structuredMaxTokens = Math.max(prepared.maxTokens, STRUCTURED_MAX_TOKENS_FLOOR);

  let parsed: ChatReplyStructured;
  let tokensUsed = 0;
  let stopReason: string | undefined;
  let rawJson: unknown = null;
  try {
    const r = await callLLMStructured({
      model: prepared.model,
      maxTokens: structuredMaxTokens,
      systemPrompt: prepared.systemPrompt,
      messages: addCacheBreakpoint(prepared.conversationHistory),
    });
    parsed = r.parsed;
    tokensUsed = r.tokensUsed;
    stopReason = r.stopReason;
    rawJson = r.raw;
  } catch (e) {
    if (e instanceof AnthropicError) {
      console.error(`LLM error (model=${prepared.model}):`, e.body);
      await refundDailySlotIfPaid(prepared.supabase, prepared.tier, req.userId);
      throw new ChatCoreError(502, { error: "AI service error", details: e.body });
    }
    if (e instanceof StructuredOutputError) {
      console.error(`LLM structured-output error (model=${prepared.model}):`, e.detail);
      await refundDailySlotIfPaid(prepared.supabase, prepared.tier, req.userId);
      throw new ChatCoreError(502, { error: "AI structured-output error", details: e.detail });
    }
    throw e;
  }

  try {
    await prepared.supabase.from("debug_log").insert({
      tag: "PASS1_DONE",
      message: `model=${prepared.model} stop=${stopReason ?? "?"} tokens=${tokensUsed} maxTokens=${structuredMaxTokens} structured=1`,
      data: {
        model: prepared.model, stop_reason: stopReason, output_tokens: tokensUsed,
        max_tokens: structuredMaxTokens, message_length: parsed.message.length,
        photo_type: parsed.photo.type, suggestion_count: parsed.suggestions.length,
        raw: rawJson, structured: true,
      },
    });
  } catch { /* logging never fails the handler */ }

  return postProcess(prepared, parsed.message, tokensUsed, null, null, null, parsed);
}

// ---------------------------------------------------------------------------
// Public API: processChatStreaming
// ---------------------------------------------------------------------------

/**
 * Drop `req.photoRequest` when the user typed a free-text message that
 * doesn't match the menu chip's `user_message`. Real prod 2026-05-07:
 * user wrote "покажи свою камеру" but the client sent
 * `photo_request: { category: "selfie", subcategory: "selfie_cafe", … }`,
 * forcing the MENU path and bypassing the structured LLM classifier
 * entirely — the model would have correctly tagged that as `type: object`,
 * but never got a chance because menuPhotoTag wins inside
 * processPhotoTags. The result was a Vampire-styled selfie shipped where
 * the user asked for a camera or a "different view".
 *
 * Match heuristic: photoRequest is treated as an explicit menu pick only
 * when `content` exactly matches the picked subcategory's `user_message`
 * (case- and whitespace-insensitive). Free-text content (chip-tap with a
 * typed `[photo]` suggestion, or just a real-typed phrase) → drop
 * photoRequest, let the LLM classifier handle it. Empty / whitespace-
 * only content keeps the legacy behavior since the explicit camera
 * picker often sends content="".
 *
 * Logs PHOTO_FREETEXT to debug_log when it drops photoRequest so the
 * rate is observable.
 */
async function deferToLlmForFreeTextPhoto(req: ChatCoreRequest): Promise<void> {
  const pr = req.photoRequest;
  const content = (req.content ?? "").trim();
  if (!pr || content.length === 0) return;
  try {
    const { findSubcategory, isExplicitMenuPick } = await import("./photo_menu.ts");
    const found = findSubcategory(pr.subcategory);
    const chipMsg = found?.sub.user_message ?? "";
    if (isExplicitMenuPick(content, chipMsg)) return;
    // Free-text mismatch → drop photoRequest so the LLM classifies.
    void Promise.resolve(
      createServiceClient().from("debug_log").insert({
        tag: "PHOTO_FREETEXT",
        message: `dropped photoRequest — content "${content.slice(0, 60)}" != chip "${chipMsg.slice(0, 60)}"`,
        data: {
          user: req.userId?.slice(0, 8),
          char: req.characterId ?? null,
          subcategory: pr.subcategory,
          category: pr.category,
          content: content.slice(0, 120),
          chipMessage: chipMsg,
          chipType: req.chipType ?? null,
        },
      }),
    ).catch(() => {});
    req.photoRequest = undefined;
  } catch { /* photo_menu import failure is non-fatal */ }
}

/**
 * Process a chat message with streaming. Returns the raw Anthropic SSE stream
 * and a promise that resolves with the post-processing results once streaming completes.
 * The caller (chat-stream) is responsible for wrapping the stream in SSE events.
 */
export async function processChatStreaming(
  req: ChatCoreRequest,
): Promise<ChatCoreStreamResult> {
  await deferToLlmForFreeTextPhoto(req);
  const prepared = await prepareChat(req);

  // For menu photo requests: build the photo tag (description + type) so the
  // photo pipeline knows what to ask generate-photo for. Image generation now
  // runs on its own edge function worker, so we no longer pre-start it on
  // this worker — eliminates the worker-pinning that caused 503s at scale.
  // Cost: photo arrives ~5-10s later than before (no Claude-stream parallelism).
  let menuPhotoTag: import("./selfie_tags.ts").PhotoTag | null = null;

  if (req.photoRequest && prepared.imageQuotaRemaining > 0) {
    const pr = req.photoRequest;

    // "Send more" → resolve to last photo's subcategory
    if (pr.subcategory === "more") {
      try {
        const sb = createServiceClient();
        const { data: lastPhoto } = await sb
          .from("messages")
          .select("metadata")
          .eq("conversation_id", prepared.conversationId)
          .eq("role", "assistant")
          .not("metadata->subcategory", "is", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const lastSub = lastPhoto?.metadata?.subcategory as string | null;
        if (lastSub && lastSub !== "more") {
          pr.subcategory = lastSub;
          pr.category = lastSub.startsWith("place_") ? "place" : lastSub.startsWith("mood_") ? "mood" : lastSub.startsWith("spicy_") ? "spicy" : lastSub.startsWith("outfit_") ? "outfit" : "selfie";
          console.log(`[SEND_MORE] Resolved "more" → ${pr.subcategory}`);
        }
      } catch { /* use "more" as-is */ }
    }

    const isScene = pr.category === "place";
    const supabase = createServiceClient();

    try {
      const { data: charData } = await supabase.from("characters").select("canon, gender").eq("id", prepared.characterId).maybeSingle();
      const charCity = (charData?.canon as Record<string, string> | null)?.current_city ?? "";
      const cityStr = charCity ? `, ${charCity}` : "";
      const charGender = charData?.gender ?? "female";

      // Use the same resolved scene_hint that was put into Claude's system prompt.
      // Hard-fail to a generic but valid string if resolution didn't run — a
      // missing sceneHint used to template-literal into the literal word
      // "undefined" and Gemini would just copy the reference image.
      const sceneHint = pr._resolvedSceneHint || pr.scene_hint || "casual setting, natural light";

      let outfitStr = "";
      if (!isScene) {
        // Prefer outfit resolved at scene-resolution time so caption + image
        // see the same outfit. Fall back to a fresh pick for `more` requests
        // whose subcategory was just resolved a few lines above.
        if (!pr._resolvedOutfit) {
          const { pickOutfit } = await import("./outfit_pools.ts");
          pr._resolvedOutfit = pickOutfit(pr.subcategory, charGender);
        }
        outfitStr = ", " + pr._resolvedOutfit;
      }

      // Add communication style atmosphere to photo prompt
      let styleAtmosphere = "";
      if (prepared.styleRestyle) {
        const styleName = (prepared.styleRestyle as { styleName: string }).styleName.toLowerCase();
        styleAtmosphere = STYLE_PHOTO_VIBES[styleName] ?? "";
      }

      const scenePrompt = `${sceneHint}${cityStr}${outfitStr}${styleAtmosphere}`;
      menuPhotoTag = { tag: "[menu_request]", type: isScene ? "pov" as const : "selfie" as const, description: scenePrompt };

      console.log(`[MENU_PHOTO] tag built: ${scenePrompt.slice(0, 100)}`);
    } catch (err) {
      console.error("[MENU_PHOTO] Failed to build tag:", err);
    }
  }

  // -----------------------------------------------------------------------
  // TWO-PASS PIPELINE: when style is active, buffer Pass 1 → stream Pass 2 (restyle)
  // When no style: single-pass streaming as before
  // -----------------------------------------------------------------------

  if (prepared.styleRestyle) {
    // `prepared` and `postProcess` cast through unknown: PreparedChat is a
    // structural superset of RestylePreparedChat (the latter declares a
    // subset of fields without an index signature). The if-guard above
    // proves prepared.styleRestyle is defined at runtime; the cast just
    // tells TS that fact. postProcess takes the full PreparedChat shape —
    // the pipeline invokes it with one, so the runtime type matches.
    return await executeRestylePipeline(
      prepared as unknown as Parameters<typeof executeRestylePipeline>[0],
      null, // menuPhotoPromise — removed (image gen now in its own worker)
      menuPhotoTag,
      postProcess as unknown as Parameters<typeof executeRestylePipeline>[3],
      addCacheBreakpoint,
    ) as ChatCoreStreamResult;
  }

  // === SINGLE-PASS: no style. All providers go through structured output.
  const structuredMaxTokensSp = Math.max(prepared.maxTokens, STRUCTURED_MAX_TOKENS_FLOOR);
  let parsed: ChatReplyStructured;
  let tokensUsed = 0;
  let stopReason: string | undefined;
  let rawJson: unknown = null;
  try {
    const r = await callLLMStructured({
      model: prepared.model,
      maxTokens: structuredMaxTokensSp,
      systemPrompt: prepared.systemPrompt,
      messages: addCacheBreakpoint(prepared.conversationHistory),
    });
    parsed = r.parsed;
    tokensUsed = r.tokensUsed;
    stopReason = r.stopReason;
    rawJson = r.raw;
  } catch (e) {
    if (e instanceof AnthropicError) {
      console.error(`LLM error (model=${prepared.model}):`, e.body);
      await refundDailySlotIfPaid(prepared.supabase, prepared.tier, req.userId);
      throw new ChatCoreError(502, { error: "AI service error", details: e.body });
    }
    if (e instanceof StructuredOutputError) {
      console.error(`LLM structured-output error (model=${prepared.model}):`, e.detail);
      await refundDailySlotIfPaid(prepared.supabase, prepared.tier, req.userId);
      throw new ChatCoreError(502, { error: "AI structured-output error", details: e.detail });
    }
    throw e;
  }

  try {
    await prepared.supabase.from("debug_log").insert({
      tag: "PASS1_DONE",
      message: `model=${prepared.model} stop=${stopReason ?? "?"} tokens=${tokensUsed} maxTokens=${structuredMaxTokensSp} structured=1`,
      data: {
        model: prepared.model, stop_reason: stopReason, output_tokens: tokensUsed,
        max_tokens: structuredMaxTokensSp, message_length: parsed.message.length,
        photo_type: parsed.photo.type, suggestion_count: parsed.suggestions.length,
        raw: rawJson, path: "streaming-photoRequest", structured: true,
      },
    });
  } catch { /* logging never fails the handler */ }

  const emptyStream = new ReadableStream({ start(c) { c.close(); } });
  const spPostProcess = postProcess(prepared, parsed.message, tokensUsed, null, null, menuPhotoTag, parsed);
  return { conversationId: prepared.conversationId, anthropicStream: emptyStream, postProcess: spPostProcess };
}
