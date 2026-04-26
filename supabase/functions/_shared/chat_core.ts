// supabase/functions/_shared/chat_core.ts
// Core chat logic extracted from chat-stream/index.ts.
// Used by both chat-stream (SSE streaming) and messenger-webhook (non-streaming).

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "./ambient_context.ts";
import { buildUserContext } from "./user_context.ts";
import { resolveTrackTags } from "./music_links.ts";
import { processPhotoTags } from "./photo_pipeline.ts";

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

    const meta = row?.metadata as Record<string, unknown> | null;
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
import { getDiscoverySuggestions, detectDiscoveryTap, type DiscoverySuggestion, type CtaCard } from "./discovery_suggestions.ts";
import { buildSystemPrompt } from "./system_prompt_builder.ts";
import { detectWatchConfirmation, transitionSpoilerState } from "./spoiler_state.ts";
import { handleBatching } from "./batch_combiner.ts";
import { resolveImageQuota, claimMessageSlot } from "./quota_service.ts";
import { processXpAndProgression } from "./xp_engine.ts";
import {
  MESSAGE_LIMITS as _MSG_LIMITS,
  IMAGE_LIMITS as _IMG_LIMITS,
  LEVEL_CAP as _LEVEL_CAP,
  MODEL_FOR_TIER as _MODEL_FOR_TIER,
  MAX_TOKENS,
  PRICING as _PRICING,
} from "./config.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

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

// RESPONSE_STYLE_RULES and SUGGESTION_INSTRUCTION moved to system_prompt_builder.ts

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
  /** Pickup mode — messages already saved by client, skip insert & batch wait, just combine and respond */
  pickup?: boolean;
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
  /** Integration discovery suggestions (branded bubbles for unconnected services) */
  discoverySuggestions: DiscoverySuggestion[];
  /** Inline CTA card for integration connection (after discovery bubble tap) */
  ctaCard: { service: string; title: string; subtitle: string; color: string; icon: string; action: string } | null;
  /** City extracted from conversation (one-time, for client confirmation UI) */
  cityExtracted: string | null;
  /** Spoiler check prompt (show name + state for client quick-reply buttons) */
  spoilerCheck: { show: string; state: string } | null;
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
  featureLevels: Array<{ feature: string; unlock_level: number }>;
  preferredMusicService: string;
  content: string;
  imageUrl?: string;
  trigger?: string;
  triggerContext?: Record<string, string>;
  platform: Platform;
  authHeader?: string;
  imageQuotaRemaining: number;
  imageQuotaLimit: number;
  visualIdentity: Record<string, string> | null;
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
    .select("subscription_tier, display_name, city, city_asked, user_gender")
    .eq("id", req.userId)
    .single();

  await _pLog("profile_loaded", { tier: profile?.subscription_tier, err: profileErr?.message });

  const tier = profile?.subscription_tier ?? "free";
  const displayName = profile?.display_name ?? null;
  const userCity = profile?.city as string | null;
  const cityAsked = (profile?.city_asked as boolean) ?? false;
  const userGender = (profile?.user_gender as string | null) ?? null;
  const dailyLimit = MESSAGE_LIMITS[tier] ?? 30;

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

  // Free users can chat with ANY character from catalog.
  // UGC creation limits are enforced in generate-character endpoint, not here.

  // --- Claim message slot (free = lifetime total, paid = daily) ---
  await claimMessageSlot(supabase, req.userId, tier, dailyLimit, _pLog);

  // --- Load feature unlock levels ---
  const { data: featureLevels } = await supabase
    .from("feature_unlock_levels")
    .select("feature, unlock_level");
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

  // --- Load memories ---
  const { data: memories } = await supabase
    .from("character_memories")
    .select("memory_type, content, importance")
    .eq("user_id", req.userId)
    .eq("character_id", characterId)
    .order("importance", { ascending: false })
    .limit(20);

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
        const isCyrillic = /[а-яА-ЯёЁ]/.test(req.content ?? "");
        const lang = isCyrillic ? "ru" : "en";
        const charGender = (character.gender as string || "female").toLowerCase();
        const genderSuffix = charGender === "male" ? "m" : "f";
        const examples = pStyle.examples as Record<string, string[]>;
        const langKey = examples[`${lang}_${genderSuffix}`] ? `${lang}_${genderSuffix}` : lang;
        const pool = examples[langKey] ?? examples["en"] ?? [];
        const sampled = [...pool].sort(() => Math.random() - 0.5).slice(0, 8);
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

      // Detect language + gender once for both style lookups
      const isCyrillic = /[а-яА-ЯёЁ]/.test(req.content ?? "");
      const lang = isCyrillic ? "ru" : "en";
      const charGender = (character.gender as string || "female").toLowerCase();
      const genderSuffix = charGender === "male" ? "m" : "f";

      // Helper: pool + samples for a given style
      const samplesFor = (style: StyleRow | null, sysCount: number, restyleCount: number) => {
        if (!style?.examples) return { system: [] as string[], restyle: [] as string[] };
        const examples = style.examples as Record<string, string[]>;
        const langKey = examples[`${lang}_${genderSuffix}`] ? `${lang}_${genderSuffix}` : lang;
        const pool = examples[langKey] ?? examples["en"] ?? [];
        return {
          system: [...pool].sort(() => Math.random() - 0.5).slice(0, sysCount),
          restyle: [...pool].sort(() => Math.random() - 0.5).slice(0, restyleCount),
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
            const baseExamples = baseStyle.examples as Record<string, string[]>;
            const langKey = baseExamples[`${lang}_${genderSuffix}`] ? `${lang}_${genderSuffix}` : lang;
            const basePool = baseExamples[langKey] ?? baseExamples["en"] ?? [];
            baseVoiceExamples = [...basePool].sort(() => Math.random() - 0.5).slice(0, 10);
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

      // ROLEPLAY (lens) → system prompt: character pre-bakes lens voice in pass1
      if (roleplayStyle) {
        const rs = samplesFor(roleplayStyle, 8, 12);
        if (rs.system.length > 0) {
          // Verse-shaped lenses (poet/haiku/samurai) need an extra line-break
          // instruction — examples are short single-line phrases so without
          // this Claude defaults to one-paragraph prose with em-dash pauses.
          const isVerseStyle = /haiku|poet|samurai/i.test(roleplayStyle.slug || roleplayStyle.name);
          const verseInstruction = isVerseStyle
            ? `\n\nFORMAT AS VERSE: break lines with REAL line breaks (\\n character). 2-5 short lines per reply, each line stands on its own. NEVER write one prose sentence stitched with em-dashes — use actual line breaks for the rhythm. Example shape:\n  "первая строка\\nвторая короче\\nтретья — и точка"`
            : "";
          stylePromptText = `ACTIVE ROLEPLAY LENS: ${roleplayStyle.name} — ${roleplayStyle.description}

The user has picked this style as an EXPRESSIVE LENS. You remain YOU — same identity, personality, memories, biography, opinions. The lens only flavors HOW you phrase things — vocabulary, imagery, attitude. Do NOT adopt the lens as a new identity (you are not literally a vampire/pirate/samurai — you SPEAK THROUGH that aesthetic). Use lens motifs SPARINGLY — 0-2 per message, as metaphor and flavor. Never invent biographical facts from the lens.${verseInstruction}

Examples of how this lens sounds (use as texture, NOT as facts about yourself):
${rs.system.map(e => `- "${e}"`).join("\n")}`;
        } else if (roleplayStyle.prompt_text) {
          stylePromptText = roleplayStyle.prompt_text;
        }
      }

      // TONE → restyle pass2: applied as register transformation on draft
      // If only roleplay is set (no tone), still run restyle with roleplay examples — keeps legacy behavior
      // If tone is set, restyle uses tone examples; roleplay info flows in via lensName for blend-rule prompt
      const restyleSource: StyleRow | null = toneStyle || roleplayStyle;
      if (restyleSource) {
        const rs = samplesFor(restyleSource, 8, 12);
        styleRestyleData = {
          styleName: restyleSource.name,
          styleDescription: restyleSource.description,
          examplePool: rs.restyle,
          characterVoice: fragments.communication_block || "",
          baseVoiceExamples,
          characterInterests: interestParts.join(", "),
          characterGender: charGender,
          userGender,
          characterName: (character.name as string) || (character.display_name as string) || characterId,
          personalityType: (character.personality_type as string) || undefined,
          toneName: toneStyle?.name,
          toneDescription: toneStyle?.description,
          lensName: roleplayStyle?.name,
          lensDescription: roleplayStyle?.description,
        };
      }
      try { await supabase.from("debug_log").insert({ tag: "STYLE_APPLIED", message: `char=${characterId} tone=${toneStyle?.name ?? '-'} lens=${roleplayStyle?.name ?? '-'} sys_len=${(stylePromptText ?? "").length}` }); } catch { /* */ }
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

  const ambientCtx = await buildAmbientContext(characterId!, canon ?? undefined);
  const userCtx = await buildUserContext(supabase, req.userId);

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

  // Resolve randomized scene_hint once (side effect: saves to photoRequest for processChatStreaming).
  // Suggestion-bar chips send `subcategory: "selfie_default"` which is NOT a real id in
  // PHOTO_MENU — falling through here used to leave _resolvedSceneHint undefined, and the
  // template literal downstream produced literal "undefined" in the Gemini prompt, which
  // caused the model to copy the reference outfit on every photo. Fall back to a random
  // real selfie subcategory so the scene pool actually fires.
  if (req.photoRequest && !req.photoRequest._resolvedSceneHint) {
    try {
      const { findSubcategory: findSub, PHOTO_MENU } = await import("./photo_menu.ts");
      let found = findSub(req.photoRequest.subcategory);
      if (!found?.sub.scene_hint) {
        const cat = PHOTO_MENU.find((c) => c.id === (req.photoRequest!.category || "selfie"))
          ?? PHOTO_MENU.find((c) => c.id === "selfie");
        const subs = cat?.subcategories ?? [];
        if (subs.length > 0) {
          const pickedId = subs[Math.floor(Math.random() * subs.length)].id;
          found = findSub(pickedId);
          // Persist the resolved subcategory so menuPhotoTag/system prompt see the same one
          req.photoRequest.subcategory = pickedId;
        }
      }
      if (found?.sub.scene_hint) req.photoRequest._resolvedSceneHint = found.sub.scene_hint;
    } catch { /* use original */ }
  }

  // Resolve outfit ONCE here so the image generator and the caption see the
  // same outfit. Without this, the image gets a random outfit (e.g. green
  // blazer + orange dress) while Claude is told only the scene_hint and ends
  // up making up a different outfit in the caption (e.g. "black jeans, white
  // shirt"). Skip for `place` (no person) and `more` (subcategory not yet
  // resolved at this point — handled later in the request block).
  if (
    req.photoRequest
    && !req.photoRequest._resolvedOutfit
    && req.photoRequest.category !== "place"
    && req.photoRequest.subcategory !== "more"
  ) {
    try {
      const { pickOutfit } = await import("./outfit_pools.ts");
      const charGender = (character.gender as string || "female").toLowerCase();
      req.photoRequest._resolvedOutfit = pickOutfit(req.photoRequest.subcategory, charGender);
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
    userCity,
    cityAsked,
    stylePromptText,
    personalityPromptText,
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
  });

  // --- Load conversation history ---
  // If style was changed recently, skip old history so Claude doesn't copy old patterns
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
      if (styleRow?.updated_at && lastMsg?.created_at) {
        const styleChanged = new Date(styleRow.updated_at).getTime();
        const lastMsgTime = new Date(lastMsg.created_at).getTime();
        if (styleChanged > lastMsgTime) {
          historyLimit = 0; // Style changed after last message — fresh start
          console.log(`[STYLE] History cleared: style changed after last message`);
        }
      }
    } catch { /* non-critical */ }
  }

  const { data: recentMessages } = await supabase
    .from("messages")
    .select("role, content, metadata")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(historyLimit);

  const conversationHistory = ((recentMessages ?? []).reverse()).map(
    (m: { role: string; content: string; metadata?: Record<string, unknown> }) => {
      let msgContent = m.content;
      if (m.role === "assistant" && m.metadata?.type === "photo") {
        msgContent = `[You sent a photo with caption: "${m.content}"]`;
      } else if (m.role === "assistant" && m.metadata?.type === "secret") {
        msgContent = `[You shared a personal secret: "${m.content}"]`;
      } else if (m.role === "assistant" && m.metadata?.type === "spontaneous") {
        msgContent = `[You sent a spontaneous message: "${m.content}"]`;
      } else if (m.role === "user" && m.metadata?.type === "user_photo") {
        msgContent =
          m.content && m.content !== "[Photo]"
            ? `[User sent a photo with caption: "${m.content}"]`
            : `[User sent a photo]`;
      }
      return {
        role: m.role as "user" | "assistant",
        content: msgContent,
      };
    }
  );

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
      if (req.content && req.content.trim().length > 0) {
        parts.push({ type: "text", text: req.content });
      }
      conversationHistory.push({ role: "user", content: parts as unknown as string });
    } else {
      conversationHistory.push({ role: "user", content: req.content || "" });
    }
  } else if (req.trigger === "track_changed" && req.triggerContext) {
    const album = req.triggerContext.album ? ` (${req.triggerContext.album})` : "";
    conversationHistory.push({
      role: "user",
      content: `[Now playing: "${req.triggerContext.title}" by ${req.triggerContext.artist}${album}]`,
    });
  }

  const model = MODEL_FOR_TIER[tier] ?? "claude-haiku-4-5-20251001";
  // Photo menu requests need more tokens for caption + suggestions; regular chat stays tight
  const baseMaxTokens = MAX_TOKENS[tier] ?? MAX_TOKENS.free;
  const maxTokens = req.photoRequest ? Math.max(baseMaxTokens, 300) : baseMaxTokens;
  console.log(`[CHAT] tier=${tier}, model=${model}, maxTokens=${maxTokens}, photo=${!!req.photoRequest}`);

  // Log tail of system prompt to verify style injection

  // Get current conversation message_count + last_message_at for XP calculations
  const { data: convData } = await supabase
    .from("conversations")
    .select("message_count, last_message_at")
    .eq("id", conversationId)
    .single();

  const prevLastMessageAt = convData?.last_message_at ?? null;

  // --- Server-side rapid-fire batching (extracted to batch_combiner.ts) ---
  const { finalContent, userMessageAlreadySaved, conversationHistory: batchedHistory } = await handleBatching(
    supabase,
    conversationId!,
    conversationHistory,
    {
      content: req.content,
      pickup: req.pickup,
      trigger: req.trigger,
      photoRequest: req.photoRequest,
      imageUrl: req.imageUrl,
      platform: req.platform,
    },
  );
  // Use the potentially-updated history from batching
  const finalConversationHistory = batchedHistory;

  // Count actual messages: user + assistant. For batched messages, count pending DB rows (not newlines in content)
  const newMessageCount = (convData?.message_count ?? 0) + (req.trigger ? 1 : 2);

  return {
    supabase,
    userId: req.userId,
    conversationId: conversationId!,
    characterId: characterId!,
    isNewConversation,
    systemPrompt,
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
    featureLevels: featureLevels ?? [],
    preferredMusicService,
    content: finalContent,
    imageUrl: req.imageUrl,
    trigger: req.trigger,
    triggerContext: req.triggerContext,
    platform: req.platform,
    authHeader: req.authHeader,
    imageQuotaRemaining,
    imageQuotaLimit: imageLimit,
    visualIdentity: (character.visual_identity as Record<string, string>) ?? null,
    connectedIntegrations,
    userCity,
    cityAsked,
    photoRequest: req.photoRequest,
    styleRestyle: styleRestyleData,
    userMessageAlreadySaved,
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
): Promise<ChatCoreResponse> {
  const _dbLog = async (tag: string, msg: string, data?: Record<string, unknown>) => {
    try {
      await prepared.supabase.from("debug_log").insert({ tag, message: msg, data: data ?? null });
    } catch { /* never fail on logging */ }
  };

  await _dbLog("postProcess", "START", { char: prepared.characterId, user: prepared.userId.slice(0,8), tier: prepared.tier, msgLen: fullAssistantMessage.length });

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
    featureLevels,
    preferredMusicService,
    content,
    imageUrl,
    trigger,
    platform,
  } = prepared;

  const _levelFor = (f: string) =>
    featureLevels?.find((r) => r.feature === f)?.unlock_level ?? 999;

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
  const _platformColEarly = platform !== "app" ? { platform } : {};
  if (!trigger && !prepared.userMessageAlreadySaved) {
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "user",
      content: content || "[Photo]",
      metadata: imageUrl ? { type: "user_photo", image_url: imageUrl } : null,
      tokens_used: 0,
      ..._platformColEarly,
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

  // --- Extract reply suggestions ---
  await _dbLog("postProcess", "suggestions");
  let suggestions: Array<{ text: string; type: string }> = [];
  const sugIdx = fullAssistantMessage.indexOf("<<SUGGESTIONS>>");
  if (sugIdx !== -1) {
    const sugBlock = fullAssistantMessage.slice(sugIdx + "<<SUGGESTIONS>>".length).trim();
    const rawSuggestions = sugBlock
      .split("\n")
      .map((s: string) => s.replace(/^\d+[\.\)]\s*/, "").replace(/^\[(text|photo|music)\]\s*/i, "").trim())
      // Drop fragments shorter than 4 chars — when pass-1 hits max_tokens
      // it cuts off mid-suggestion, leaving stubs like "я т" that surface
      // as standalone client chips. ≥4 keeps legit terse replies (e.g. "да",
      // "не-а", "ого!") while filtering truncation artifacts.
      .filter((s: string) => s.length >= 4 && s.length <= 80)
      .slice(0, 6);

    // Dedup: remove Claude suggestions that overlap with our action types
    const { deduplicateSuggestions, buildActionSuggestions } = await import("./action_suggestions.ts");
    const cleanSuggestions = deduplicateSuggestions(rawSuggestions);

    // Slice off suggestions block BEFORE building action suggestions (so it doesn't match keywords in suggestions)
    fullAssistantMessage = fullAssistantMessage.slice(0, sugIdx).trim();

    // Build action suggestions based on integrations (using clean text without suggestions block)
    const hasCity = !!prepared.userCity;
    const actionSugs = buildActionSuggestions(fullAssistantMessage, prepared.connectedIntegrations, hasCity);

    // Combine: take 4-5 text + 1-2 action
    const textSugs = cleanSuggestions.slice(0, 6 - actionSugs.length).map(t => ({ text: t, type: "text" }));
    suggestions = [...textSugs, ...actionSugs.map(a => ({ text: a.text, type: a.type }))];
  }

  // For non-app platforms, strip any stray suggestion markers
  if (!isAppPlatform) {
    suggestions = [];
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
  await _dbLog("postProcess", "city_extraction");
  let cityExtracted: string | null = null;
  const cityMatch = fullAssistantMessage.match(/\[CITY:([^\]]+)\]/);
  if (cityMatch) {
    cityExtracted = cityMatch[1].trim();
    fullAssistantMessage = fullAssistantMessage.replace(/\s*\[CITY:[^\]]+\]/, "").trim();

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

  // --- Save messages ---
  // (User message is already saved above, before processPhotoTags, so the
  // placeholder photo row's created_at is guaranteed to be later than the
  // user message it's responding to.)
  await _dbLog("postProcess", "save_messages");
  // Include platform column for analytics (defaults to 'app' in DB)
  const platformCol = platform !== "app" ? { platform } : {};

  // Collapse newlines — client splits on \n into separate bubbles
  // For poetic styles (haiku, poet, samurai): keep single \n for verse line breaks
  // For all other styles: replace ALL \n with spaces to force single bubble
  const isPoetic = prepared.styleRestyle &&
    /haiku|poet|samurai/i.test(prepared.styleRestyle.styleName);
  if (isPoetic) {
    fullAssistantMessage = fullAssistantMessage.replace(/\n{2,}/g, "\n");
  } else {
    fullAssistantMessage = fullAssistantMessage.replace(/\n+/g, " ").replace(/\s{2,}/g, " ").trim();
  }

  // Don't save empty assistant message when photo tag was stripped
  // (photo placeholder is INSERTed inside processPhotoTags — generate-photo
  //  UPDATEs the same row when the image is ready)
  if (fullAssistantMessage.trim().length > 0) {
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: fullAssistantMessage,
      tokens_used: tokensUsed,
      metadata: trigger ? { type: "trigger", trigger } : null,
      ...platformCol,
    });
  }

  // --- Update conversation metadata ---
  const now = new Date();
  await supabase
    .from("conversations")
    .update({
      last_message_preview: fullAssistantMessage.trim().length > 0
        ? fullAssistantMessage.slice(0, 100)
        : imageGenerating ? "[Photo]" : fullAssistantMessage.slice(0, 100),
      last_message_at: now.toISOString(),
      message_count: newMessageCount,
    })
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
    featureLevels,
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
  } = xpResult;

  await _dbLog("postProcess", "DONE", { char: characterId, imgGen: imageGenerating, level: newLevel, xp: newXp });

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
    imageQuotaRemaining,
    imageQuotaLimit: prepared.imageQuotaLimit,
    discoverySuggestions,
    ctaCard,
    cityExtracted,
    spoilerCheck,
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
  const prepared = await prepareChat(req);

  const anthropicResponse = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "prompt-caching-2024-07-31",
    },
    body: JSON.stringify({
      model: prepared.model,
      max_tokens: prepared.maxTokens,
      system: [{ type: "text", text: prepared.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: addCacheBreakpoint(prepared.conversationHistory),
      stream: false,
    }),
  });

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("Anthropic API error:", errBody);
    // Release the claimed daily message slot
    await prepared.supabase.rpc("increment_daily_usage", {
      p_user_id: req.userId,
      p_messages: -1,
      p_tokens: 0,
    });
    throw new ChatCoreError(502, { error: "AI service error", details: errBody });
  }

  const responseBody = await anthropicResponse.json();
  const fullText = responseBody.content
    ?.filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("") ?? "";
  const tokensUsed = responseBody.usage?.output_tokens ?? 0;
  const stopReason = responseBody.stop_reason as string | undefined;

  // Log truncation explicitly so we never have to guess again whether a
  // dangling "я т" suggestion was Anthropic hitting max_tokens or a
  // server-side string slice. `stop_reason: "max_tokens"` is the only
  // truth source.
  try {
    await prepared.supabase.from("debug_log").insert({
      tag: "PASS1_DONE",
      message: `stop=${stopReason ?? "?"} tokens=${tokensUsed} maxTokens=${prepared.maxTokens}`,
      data: {
        stop_reason: stopReason,
        output_tokens: tokensUsed,
        max_tokens: prepared.maxTokens,
        full_text_length: fullText.length,
        // FULL text — no slice — so future bugs can be re-traced from this row.
        full_text: fullText,
      },
    });
  } catch { /* logging never fails the handler */ }

  return postProcess(prepared, fullText, tokensUsed);
}

// ---------------------------------------------------------------------------
// Public API: processChatStreaming
// ---------------------------------------------------------------------------

/**
 * Process a chat message with streaming. Returns the raw Anthropic SSE stream
 * and a promise that resolves with the post-processing results once streaming completes.
 * The caller (chat-stream) is responsible for wrapping the stream in SSE events.
 */
export async function processChatStreaming(
  req: ChatCoreRequest,
): Promise<ChatCoreStreamResult> {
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
    return await executeRestylePipeline(
      prepared as Parameters<typeof executeRestylePipeline>[0],
      null, // menuPhotoPromise — removed (image gen now in its own worker)
      menuPhotoTag,
      postProcess,
      addCacheBreakpoint,
    ) as ChatCoreStreamResult;
  }

  // === SINGLE-PASS: no style — buffer response, strip tags, then deliver clean text ===
  const spResponse = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "prompt-caching-2024-07-31",
    },
    body: JSON.stringify({
      model: prepared.model,
      max_tokens: prepared.maxTokens,
      system: [{ type: "text", text: prepared.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: addCacheBreakpoint(prepared.conversationHistory),
      stream: false,
    }),
  });

  if (!spResponse.ok) {
    const errBody = await spResponse.text();
    console.error("Anthropic API error:", errBody);
    if (prepared.tier !== "free") {
      await prepared.supabase.rpc("increment_daily_usage", { p_user_id: req.userId, p_messages: -1, p_tokens: 0 });
    }
    throw new ChatCoreError(502, { error: "AI service error", details: errBody });
  }

  const spBody = await spResponse.json();
  const spText = spBody.content
    ?.filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("") ?? "";
  const spTokens = spBody.usage?.output_tokens ?? 0;
  const spStopReason = spBody.stop_reason as string | undefined;

  // Same truncation log as processChat — see comment there.
  try {
    await prepared.supabase.from("debug_log").insert({
      tag: "PASS1_DONE",
      message: `stop=${spStopReason ?? "?"} tokens=${spTokens} maxTokens=${prepared.maxTokens}`,
      data: {
        stop_reason: spStopReason,
        output_tokens: spTokens,
        max_tokens: prepared.maxTokens,
        full_text_length: spText.length,
        full_text: spText,
        path: "streaming-photoRequest",
      },
    });
  } catch { /* logging never fails the handler */ }

  // (Pre-start photo gen optimization removed — image gen now runs on its
  //  own edge-function worker via processPhotoTags, which fires generate-photo
  //  via fetch. We intentionally don't kick off any image gen here.)

  // Pass full text (with tags) to postProcess — it strips tags and fires
  // generate-photo if a photo tag is present.
  const emptyStream = new ReadableStream({ start(c) { c.close(); } });
  const spPostProcess = postProcess(prepared, spText, spTokens, null, null, menuPhotoTag);

  return {
    conversationId: prepared.conversationId,
    anthropicStream: emptyStream,
    postProcess: spPostProcess,
  };
}
