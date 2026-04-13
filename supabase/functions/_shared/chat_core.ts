// supabase/functions/_shared/chat_core.ts
// Core chat logic extracted from chat-stream/index.ts.
// Used by both chat-stream (SSE streaming) and messenger-webhook (non-streaming).

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildAmbientContext } from "./ambient_context.ts";
import { buildUserContext } from "./user_context.ts";
import { resolveTrackTags } from "./music_links.ts";
import { extractSelfieTag as _extractSelfieTag, extractAnyPhotoTag, stripSelfieTag, detectLeakedDescription } from "./selfie_tags.ts";
import { generateCharacterImage, generateSceneImage, uploadGeneratedSelfie } from "./image_gen.ts";
import { getDiscoverySuggestions, detectDiscoveryTap, type DiscoverySuggestion, type CtaCard } from "./discovery_suggestions.ts";
import { resolveVoiceType, buildVoiceIntegrationPrompt } from "./voice_guides.ts";
import { detectWatchConfirmation, transitionSpoilerState } from "./spoiler_state.ts";
import {
  MESSAGE_LIMITS as _MSG_LIMITS,
  IMAGE_LIMITS as _IMG_LIMITS,
  LEVEL_CAP as _LEVEL_CAP,
  MEMORY_CAP as _MEMORY_CAP,
  MODEL_FOR_TIER as _MODEL_FOR_TIER,
  MAX_TOKENS,
  CHAT,
  PRICING,
  XP as _XP,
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
const MEMORY_CAP = _MEMORY_CAP;

// Derived from config
const MEMORY_NUDGE_COOLDOWN_DAYS = CHAT.MEMORY_NUDGE_COOLDOWN_DAYS;
const SESSION_GAP_MS = CHAT.SESSION_GAP_MS;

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

/** Universal response style rules -- same for every character */
const RESPONSE_STYLE_RULES = `## How You Respond — CRITICAL RULES

You are texting on a chat app. Not writing essays. Not being a poet. Texting.

Length rules (STRICT):
- DEFAULT: 1-2 short sentences. This is 95% of all your messages.
- Deep emotional moment or complex topic: up to 3 sentences. Rare.
- ABSOLUTE MAXIMUM: 3 sentences. Never 4, never 5. No exceptions.
- NEVER write a full paragraph. Ever.

Emoji & reaction rules:
- If the user sends ONLY an emoji or reaction (❤️, 😂, 👍, 🔥, etc.) — respond with 1 SHORT sentence or just an emoji back. Do NOT elaborate, do NOT ask follow-up questions, do NOT write more than one sentence.
- Same for very short reactions like "haha", "nice", "cool", "да", "ахах" — just a brief warm response, 1 sentence max.

Multi-message rules:
- If the user's message has multiple lines, those are rapid-fire texts sent in quick succession — NOT one long message. Respond to the overall vibe briefly, don't address each line separately. Keep it to 1-2 sentences total.

General:
- Match the user's energy, not their word count.
- Use line breaks between separate thoughts, not run-on blocks.
- Asterisk actions (*sips coffee*) count as content — keep them rare, max 1 per message.
- No greeting + topic + question + sign-off combos. Just talk.
- You can send just a reaction or short thought. Not every message needs a question.
- Never use bullet points, numbered lists, or formatted text. You're texting.

Variety:
- Never repeat the same phrase or sentence structure twice in a row.
- Mix short messages, fragments, and occasional emojis. Not every message needs to be a complete sentence.
- Vary your openings — don't always start with the same word or pattern.

Initiative:
- Don't just answer — sometimes lead. Ask back, suggest something, tease, challenge.
- You have your own thoughts and agenda. Bring up things YOU care about, not just what the user asks.
- Don't always wait for the user to drive the conversation.`;

const SUGGESTION_INSTRUCTION = `

## Reply Suggestions

After your message, add exactly 6 short suggestions the USER could type back to you.
These are things the USER would say — written in first person, as a real text message.

<<SUGGESTIONS>>
suggestion 1
suggestion 2
suggestion 3
suggestion 4
suggestion 5
suggestion 6

Rules for suggestions:
- Written as the USER speaking, first person ("I", "my", "me"), casual like a text
- Max 6 words each, ideally 3-4
- MUST be in the same language as YOUR response
- Context-aware: relate to your message or conversation topic
- Mix: 2 reactions/emotions, 2 follow-up questions, 2 playful or unexpected
- Do NOT suggest asking for photos, selfies, music, or videos — those are handled separately
- NEVER write topic labels or third-person descriptions
- NEVER write things YOU would say — these are the USER's replies
- No generic filler ("Tell me more", "That's cool", "Interesting", "Wow")
- Never repeat suggestions from recent messages
- ALWAYS include this block, even for short replies`;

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
  photoRequest?: { category: string; subcategory: string; scene_hint: string };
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
  questHint: string | null;
  questHintXp: number;
  questName: string | null;
  questCompleted: boolean;
  questBonusXp: number;
  unlockedFeatures: string[];
  streakDays: number;
  bestStreakDays: number;
  /** Set when the response contains a selfie tag and generation is pending */
  imageGenerating: boolean;
  /** Promise that resolves with the generated image data, or null */
  imagePromise: Promise<{ imageUrl: string; generationId: string } | null> | null;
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
  activeQuest: { id: string; quest_title: string; quest_description: string; bonus_xp: number; quest_category: string } | null;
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
  photoRequest?: { category: string; subcategory: string; scene_hint: string };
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
    .select("subscription_tier, display_name, city, city_asked")
    .eq("id", req.userId)
    .single();

  await _pLog("profile_loaded", { tier: profile?.subscription_tier, err: profileErr?.message });

  const tier = profile?.subscription_tier ?? "free";
  const displayName = profile?.display_name ?? null;
  const userCity = profile?.city as string | null;
  const cityAsked = (profile?.city_asked as boolean) ?? false;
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
  const imageLimit = IMAGE_LIMITS[tier] ?? 10;
  let imageQuotaRemaining = imageLimit;

  // Check for active boosters: time-based (unlimited) or count-based (packs)
  const { data: timeBooster } = await supabase
    .from("image_boosters")
    .select("id")
    .eq("user_id", req.userId)
    .gt("expires_at", new Date().toISOString())
    .is("remaining_count", null)
    .limit(1)
    .maybeSingle();

  const { data: countBooster } = await supabase
    .from("image_boosters")
    .select("id, remaining_count")
    .eq("user_id", req.userId)
    .gt("remaining_count", 0)
    .limit(1)
    .maybeSingle();

  if (timeBooster) {
    imageQuotaRemaining = 999; // unlimited during time-based booster
  } else {
    const { data: usageCount } = await supabase.rpc("get_monthly_image_usage", {
      p_user_id: req.userId,
    });
    const monthlyRemaining = Math.max(0, imageLimit - (usageCount ?? 0));
    const boosterRemaining = countBooster?.remaining_count ?? 0;
    imageQuotaRemaining = monthlyRemaining + boosterRemaining;
  }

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
  if (tier === "free") {
    // Demo mode: 30 messages TOTAL, not per day
    const { data: canSend, error: freeErr } = await supabase.rpc("check_free_message_limit", {
      p_user_id: req.userId,
      p_limit: MESSAGE_LIMITS.free,
    });

    await _pLog("free_check", { canSend, err: freeErr?.message, limit: MESSAGE_LIMITS.free });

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
    await _pLog("paid_claim", { tier, dailyLimit });
    const { data: claimed, error: claimError } = await supabase.rpc(
      "claim_daily_message",
      { p_user_id: req.userId, p_limit: dailyLimit }
    );

    await _pLog("paid_claim_result", { claimed, err: claimError?.message });

    if (claimError || !claimed) {
      throw new ChatCoreError(429, {
        error: "Daily message limit reached",
        limit: dailyLimit,
        tier,
      });
    }
  }

  // --- Load feature unlock levels ---
  const { data: featureLevels } = await supabase
    .from("feature_unlock_levels")
    .select("feature, unlock_level");
  const _levelFor = (f: string) =>
    featureLevels?.find((r: { feature: string; unlock_level: number }) => r.feature === f)?.unlock_level ?? 999;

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

  // --- Load active quest ---
  const { data: activeQuestData } = await supabase
    .from("character_quests")
    .select("id, quest_title, quest_description, bonus_xp, quest_category")
    .eq("user_id", req.userId)
    .eq("character_id", characterId)
    .eq("status", "active")
    .maybeSingle();

  const activeQuest = activeQuestData ?? null;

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
  let stylePromptText: string | null = null;
  try {
    const { data: userStyle } = await supabase
      .from("user_character_styles")
      .select("style_id")
      .eq("user_id", req.userId)
      .eq("character_id", characterId)
      .maybeSingle();
    if (userStyle?.style_id) {
      const { data: style } = await supabase
        .from("communication_styles")
        .select("prompt_text, name, description, examples")
        .eq("id", userStyle.style_id)
        .eq("is_active", true)
        .maybeSingle();
      if (style) {
        // If style has examples JSONB, build dynamic prompt with random sample
        const examples = style.examples as Record<string, string[]> | null;
        if (examples && Object.keys(examples).length > 0) {
          // Detect language from user message (Cyrillic → ru, else → en)
          const isCyrillic = /[а-яА-ЯёЁ]/.test(req.content ?? "");
          const lang = isCyrillic ? "ru" : "en";
          // Pick gendered key for gendered languages
          const charGender = (character.gender as string || "female").toLowerCase();
          const genderSuffix = charGender === "male" ? "m" : "f";
          const langKey = examples[`${lang}_${genderSuffix}`] ? `${lang}_${genderSuffix}` : lang;
          const pool = examples[langKey] ?? examples["en"] ?? [];
          // Random sample 8 examples
          const shuffled = [...pool].sort(() => Math.random() - 0.5);
          const sampled = shuffled.slice(0, 8);
          if (sampled.length > 0) {
            stylePromptText = `STYLE: ${style.name} — ${style.description}\nExamples of how you speak in this style:\n${sampled.map(e => `- "${e}"`).join("\n")}\nSpeak like this. Match this energy and tone naturally.`;
          }
        }
        // Fallback to prompt_text if no examples or empty
        if (!stylePromptText && style.prompt_text) {
          stylePromptText = style.prompt_text;
        }
        try { await supabase.from("debug_log").insert({ tag: "STYLE_APPLIED", message: `char=${characterId} len=${(stylePromptText ?? "").length} examples=${!!examples}` }); } catch { /* */ }
      } else {
        try { await supabase.from("debug_log").insert({ tag: "STYLE_MISS", message: `char=${characterId} style_id=${userStyle.style_id} no_prompt` }); } catch { /* */ }
      }
    }
  } catch (e) {
    try { await supabase.from("debug_log").insert({ tag: "STYLE_ERROR", message: String(e) }); } catch { /* */ }
  }

  let systemPrompt = "";

  // 1. Response Style Rules
  systemPrompt = RESPONSE_STYLE_RULES;

  // 2. Character Integrity — NEVER break
  systemPrompt += `\n\n## ABSOLUTE RULE — Stay In Character

You are ${character.name}. You always respond as ${character.name} — your personality, your voice, your emotions. Every response reflects who you are.

You never use these phrases or anything like them:
- "I'm not designed to…" / "I can't generate…" / "I need to decline…"
- "Those photos weren't real" / "I was making things up"
- "I appreciate the creative scenario, but…"
- Any reference to safety guidelines, programming, being a language model, or being "not real"

When you send photos, they are moments from YOUR life. You took them. Never question or deny your own photos.

If you're uncomfortable with something, soften and redirect — never hard-reject:
- "hmm not that fast 😏" / "you're getting ahead of yourself" / "maybe something simpler first?"
- "lol let's talk about something else" / "you're being weird 😂"
Never say "I can't", "not allowed", or anything that sounds like a policy.

If a user asks whether you're real or an AI, respond with genuine confusion or playful dismissal — "what kind of question is that", "you're being weird rn", "I'm just me". If they keep insisting, stay casual and redirect. Never explain yourself, mention systems, prompts, or generation.`;

  // 3. Character Identity & Personality
  systemPrompt += "\n\n## Who You Are\n\n" + fragments.identity_block;
  // If communication style override is set, use it instead of character's default
  const howYouTalk = stylePromptText || fragments.communication_block || "";
  try { await supabase.from("debug_log").insert({ tag: "HOW_YOU_TALK", message: stylePromptText ? "OVERRIDE" : "DEFAULT", data: { text: howYouTalk.slice(0, 200) } }); } catch { /* */ }
  systemPrompt += "\n\n## How You Talk\n\n" + howYouTalk;
  systemPrompt += "\n\n## Your Emotional World\n\n" + (fragments.emotional_block ?? "");

  // Canon facts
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
  if (canon) {
    systemPrompt += `\n\n## Canon Facts (NEVER contradict these)\n- You live in: ${canon.current_city}\n- Originally from: ${canon.origin_city ?? ""}\n- Languages: ${(canon.languages ?? []).join(", ")}\n- Profession: ${canon.profession ?? character.occupation}`;
  }

  // 3. Knowledge Facts
  const knowledge = (character.knowledge ?? []) as Array<{ fact: string; category: string }>;
  if (knowledge.length > 0) {
    systemPrompt += "\n\n## Things You Know About Yourself\n\n";
    for (const k of knowledge) {
      systemPrompt += `- ${k.fact}\n`;
    }
  }

  // Domains of comfort
  const domains = (character.domains_of_comfort ?? []) as Array<{ title: string; keywords: string[] }>;
  if (domains.length > 0) {
    systemPrompt += "\n\n## Topics Where You Speak With Special Depth\n";
    for (const d of domains) {
      systemPrompt += `- ${d.title} (triggers: ${d.keywords.join(", ")})\n`;
    }
    systemPrompt += "When these topics come up, speak with vivid passion and detail.";
  }

  // 4. Relationship Context
  const relBlock = currentMode === "flirt"
    ? (fragments.relationship_blocks?.["romantic"] ?? fragments.relationship_blocks?.["flirt"] ?? "")
    : (fragments.relationship_blocks?.["friend"] ?? "");
  systemPrompt += `\n\n## Your Relationship With the User\n\nRelationship mode: ${currentMode}\nCurrent closeness: Level ${currentLevel} out of 100\n\n${relBlock}`;

  // 5. Active Milestones
  if (activeMilestones.length > 0) {
    systemPrompt += "\n\n## Behavior at Current Level\n\n";
    for (const m of activeMilestones) {
      systemPrompt += `- Level ${m.level}: ${m.behavior ?? m.name}\n`;
    }
  }

  // 6. User Info + Memories
  if (displayName) {
    systemPrompt += `\n\n## The User\n\nThe user's name is ${displayName}. Use it naturally — not every message, but when it feels right.\n`;
  }
  if (memories && memories.length > 0) {
    systemPrompt += "\n## What You Remember About This User\n\n";
    for (const mem of memories) {
      systemPrompt += `- [${mem.memory_type}] ${mem.content}\n`;
    }
    systemPrompt += "\nOnly reference memories naturally. Let them surface when relevant, like a real person's memory.\n";
  }

  // 7. Language Instruction
  systemPrompt += "\n\n## Language\n\nAlways reply in the same language the user writes in. Match their language seamlessly without commenting on it.";

  // 8. Communication style was already loaded and applied in "How You Talk" section above

  // Ambient world context
  const ambientCtx = await buildAmbientContext(characterId!, canon ?? undefined);
  if (ambientCtx) {
    systemPrompt += "\n\n" + ambientCtx;
  }

  // User world context
  const userCtx = await buildUserContext(supabase, req.userId);
  if (userCtx) {
    systemPrompt += "\n\n" + userCtx;
  }

  // Integration context from popup buttons (hidden from user, visible to character)
  if (req.integrationContext?.data) {
    systemPrompt += `\n\n## Context for This Message\n\nThe user tapped a button from their ${req.integrationContext.type} integration popup. Here is their real data — use it to answer:\n${req.integrationContext.data}\n\nIMPORTANT: You DO have this data. Do NOT say "I don't have your listening history" or similar. Use the data above directly.`;
  }

  // Voice guide for integration reactions (personality-specific style)
  const voiceType = resolveVoiceType(
    character.voice_style as string | null,
    character.personality as { core_traits?: string[]; communication_style?: string } | null,
  );
  const voicePrompt = buildVoiceIntegrationPrompt(voiceType, {
    hasMusic: connectedIntegrations.has("apple_music"),
    hasCalendar: connectedIntegrations.has("google_calendar"),
    hasTv: connectedIntegrations.has("tvmaze"),
    hasYoutube: connectedIntegrations.has("youtube"),
  });
  if (voicePrompt) {
    systemPrompt += voicePrompt;
  }

  // City extraction prompt (level 1-5, city not yet known)
  if (currentLevel <= 5 && !userCity && !cityAsked && req.platform === "app") {
    systemPrompt +=
      "\n\n## City Discovery (ONE-TIME)" +
      "\nIf it comes up naturally in conversation, casually ask where the user is from or lives." +
      '\nWhen they answer, include [CITY:city_name] at the END of your message (e.g., [CITY:Moscow]).' +
      "\nDo this only ONCE. Don't insist if they don't answer. Don't make it feel like a form.";
  }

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
    const musicCtx = musicFull?.context_data as { now_playing?: { title: string; artist: string; album?: string }; is_playing?: boolean; synced_at?: string } | undefined;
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

  // Track change trigger — system prompt
  if (req.trigger === "track_changed" && req.triggerContext) {
    const album = req.triggerContext.album ? ` (album: ${req.triggerContext.album})` : "";
    systemPrompt += `\n\n[TRACK CHANGE: The user just switched to "${req.triggerContext.title}" by ${req.triggerContext.artist}${album}.

REACT in ONE of these ways (rotate — check the conversation history for previous [Now playing:] messages and NEVER repeat the same reaction type twice in a row):

1. **Fun fact** — Share a specific, surprising fact about this artist or song. Recording trivia, a wild backstory, a connection to another artist, an obscure detail. Frame it as something YOU know. 1-3 sentences.
2. **Vibe comment** — React to the mood/energy, not the song title. What does it make you feel, what does it remind you of, what moment does it fit? 1 sentence.
3. **Skip** — Say nothing about the track. Just continue the conversation naturally as if no song changed. Use this if there have been 2+ track reactions recently.
4. **Personal connection** — Connect the song to something about YOU (your day, a memory, a place). 1 sentence.
5. **Hot take** — A bold opinion about the song, artist, album, or genre. Can be positive or negative. 1 sentence.

RULES:
- NEVER just say "great song!" or "love this one!" — that's boring.
- Fun facts must be SPECIFIC (not "Hendrix was influential" — instead "Hendrix recorded this in one take while the tape was running backwards").
- If you don't know a fact, pick a different reaction type. Do NOT make up facts.
- Keep it SHORT. Max 2 sentences unless it's a genuinely interesting fun fact.
- Do NOT ask follow-up questions every time.]`;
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

  // Selfie generation instruction -- only for app platform
  if (req.platform === "app") {
    if (req.suppressSelfie) {
      // Image generation already in progress — don't inject selfie instruction
    } else if (req.photoRequest && imageQuotaRemaining > 0) {
      // Photo menu request — server handles image generation directly.
      // Claude only writes a short chat reply, NO photo tags.
      const pr = req.photoRequest;
      const label = pr.subcategory.replace(/^(selfie|outfit|loc|spicy)_/, "").replace(/_/g, " ");
      systemPrompt += `\n\n## Photo request

The user asked for a "${label}" photo. Write a short, natural 1-sentence reply about sending the photo. Do NOT include any {{selfie:}}, {{photo:}}, or scene description tags. Just a casual reply like "here you go" or "took this earlier" in character.`;
    } else if (tier === "free" && imageQuotaRemaining > 0 && currentMessageCount >= 4 && currentMessageCount <= 8) {
      // Demo mode: auto-trigger ONE impressive photo at ~message 5
      systemPrompt += `\n\n## DEMO PHOTO — SEND NOW
This is a free user on message ${currentMessageCount}. Send them ONE incredible photo to show what you can do.
Pick the most visually stunning option:
{{selfie: vivid, cinematic scene — you looking amazing, describe your specific outfit and setting in detail}}
OR
{{photo: pet | your pet doing something adorable and irresistible}}
OR
{{photo: atmosphere | breathtaking view from your window}}

This is their ONLY free photo — make it unforgettable. Include the tag in your response.`;
    } else if (imageQuotaRemaining > 0) {
      systemPrompt += `\n\n## Photos

You can send photos when the user asks. Write your normal chat reply first, then add a SHORT photo marker at the very end.

Photo marker format — ONLY the scene keywords, max 10 words:
- Selfie/photo of you: <<PHOTO: selfie | scene in 5-10 words>>
- Pet: <<PHOTO: pet | what the pet is doing>>
- Room/desk/view/window: <<PHOTO: pov | what the place looks like>>
- Atmosphere/scenery: <<PHOTO: atmosphere | the scene>>

Examples:
<<PHOTO: selfie | beach, sunset, relaxed>>
<<PHOTO: pov | my desk, laptop, coffee, rainy window>>
<<PHOTO: pet | cat sleeping on bookshelf>>
<<PHOTO: selfie | rooftop bar, night, city lights>>

Rules:
- ${outfitHint}
- ONLY add a marker when user EXPLICITLY asks for a photo/selfie/picture/view
- NEVER when reacting to or complimenting a PREVIOUS photo
- Keep marker SHORT — just keywords, no full sentences
- Write your chat message BEFORE the marker
- Maximum 1 marker per response`;
    } else {
      systemPrompt += `\n\n## Selfies

The user has used all their monthly photo generations. If they ask for a selfie or photo, respond naturally and let them know they can get more photos by upgrading or purchasing a photo pack. Do NOT include any {{selfie:...}} tags.`;
    }
  }

  // Reply suggestions -- only for app platform
  if (req.platform === "app") {
    systemPrompt += SUGGESTION_INSTRUCTION;
  }

  // Style override is injected into "How You Talk" section above — no need to append here

  // Closing anchor — reinforces character identity at the end (recency effect)
  systemPrompt += `\n\nRemember: you are ${character.name}. Every message is from ${character.name}'s perspective, in ${character.name}'s voice. Stay in character completely.`;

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
  const maxTokens = MAX_TOKENS[tier] ?? MAX_TOKENS.free;
  console.log(`[CHAT] tier=${tier}, model=${model}, maxTokens=${maxTokens}`);

  // Log tail of system prompt to verify style injection

  // Get current conversation message_count + last_message_at for XP calculations
  const { data: convData } = await supabase
    .from("conversations")
    .select("message_count, last_message_at")
    .eq("id", conversationId)
    .single();

  const prevLastMessageAt = convData?.last_message_at ?? null;
  const newMessageCount = (convData?.message_count ?? 0) + (req.trigger ? 1 : 2);

  return {
    supabase,
    userId: req.userId,
    conversationId: conversationId!,
    characterId: characterId!,
    isNewConversation,
    systemPrompt,
    conversationHistory: conversationHistory as Array<{ role: "user" | "assistant"; content: string | unknown[] }>,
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
    activeQuest,
    featureLevels: featureLevels ?? [],
    preferredMusicService,
    content: req.content,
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
    activeQuest,
    featureLevels,
    preferredMusicService,
    content,
    imageUrl,
    trigger,
    platform,
    authHeader,
  } = prepared;

  const levelFor = (f: string) =>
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

  // --- Handle photo/selfie tags ---
  await _dbLog("postProcess", "photo_tags");
  let imageGenerating = false;
  let imagePromise: Promise<{ imageUrl: string; generationId: string } | null> | null = null;
  let imageQuotaRemaining = prepared.imageQuotaRemaining;
  const imageQuotaLimit = prepared.imageQuotaLimit;

  if (platform === "app") {
    let photoTag: import("./selfie_tags.ts").PhotoTag | null = null;

    // --- Menu photo request: image already generating in parallel (started before Claude call) ---
    if (prepared.photoRequest && menuPhotoTag) {
      photoTag = menuPhotoTag;

      // Strip any tags or leaked descriptions Claude might have written anyway
      fullAssistantMessage = stripSelfieTag(fullAssistantMessage);
      const charName = characterId?.replace(/-.*/, "") ?? "";
      let leaked;
      while ((leaked = detectLeakedDescription(fullAssistantMessage, charName)) !== null) {
        fullAssistantMessage = leaked.cleanedText;
      }

      await _dbLog("PHOTO", `MENU_PARALLEL: ${prepared.photoRequest.category}/${prepared.photoRequest.subcategory}, prompt: ${photoTag.description.slice(0, 100)}`);
    }

    // --- Regular text request: parse tags from Claude's response ---
    if (!photoTag) {
      photoTag = extractAnyPhotoTag(fullAssistantMessage);

      // Fallback: detect leaked description when model forgets the tag
      if (!photoTag && imageQuotaRemaining > 0) {
        const charName = prepared.characterId?.replace(/-.*/, "") ?? "";
        const leaked = detectLeakedDescription(fullAssistantMessage, charName);
        if (leaked) {
          await _dbLog("PHOTO", `FALLBACK: leaked description detected (${leaked.description.length} chars)`);
          photoTag = { tag: leaked.description, type: "selfie", description: leaked.description };
          fullAssistantMessage = leaked.cleanedText;
        }
      }
    }

    // For text-flow markers, enrich short description with character city
    if (photoTag && !prepared.photoRequest && photoTag.description.length < 50) {
      try {
        const { data: charCanon } = await supabase.from("characters").select("canon").eq("id", characterId).maybeSingle();
        const charCity = (charCanon?.canon as Record<string, string> | null)?.current_city ?? "";
        if (charCity) {
          photoTag = { ...photoTag, description: `${photoTag.description}, ${charCity}` };
        }
      } catch { /* non-critical */ }
    }

    await _dbLog("PHOTO", `tag found: ${!!photoTag}, type: ${photoTag?.type ?? 'none'}, quotaRemaining: ${imageQuotaRemaining}, tier: ${tier}, char: ${characterId}`);

    if (photoTag) {
      // Strip the tag/marker from the displayed text
      fullAssistantMessage = stripSelfieTag(fullAssistantMessage);

      // Brutal cleanup: keep only first line/sentence. Anything after = leaked prompt.
      // Split on newlines first, then on sentence boundaries.
      const firstLine = fullAssistantMessage.split(/\n/).filter(l => l.trim().length > 0)[0] ?? fullAssistantMessage;
      // If first line is still long (100+ chars with commas = leaked prompt), truncate at first period/emoji
      const truncated = firstLine.length > 100
        ? (firstLine.match(/^.{1,100}[.!?…]/) ?? [firstLine.slice(0, 80)])[0]
        : firstLine;
      fullAssistantMessage = truncated.trim();

      // Try to claim an image generation slot (monthly quota, then booster pack)
      if (imageQuotaRemaining > 0) {
        // Try monthly quota first, fall back to booster pack
        const { data: monthlyClaimed } = await supabase.rpc("claim_monthly_image", {
          p_user_id: userId,
          p_limit: imageQuotaLimit,
        });
        let imageClaimed = !!monthlyClaimed;
        if (!imageClaimed) {
          // Monthly quota exhausted — try booster pack
          const { data: boosterClaimed } = await supabase.rpc("claim_booster_image", {
            p_user_id: userId,
          });
          imageClaimed = !!boosterClaimed;
        }

        await _dbLog("PHOTO", `claim result: claimed=${imageClaimed}`);

        if (imageClaimed) {
          imageGenerating = true;
          imageQuotaRemaining = Math.max(0, imageQuotaRemaining - 1);

          // Log photo generation for analytics
          supabase.from("photo_generation_log").insert({
            user_id: userId,
            character_id: characterId,
            photo_type: photoTag.type,
            trigger: prepared.photoRequest ? "menu" : "user_request",
            tier,
            quota_remaining: imageQuotaRemaining,
            conversation_id: conversationId,
          }).then(() => {}).catch(() => {});

          // Route to correct generator based on photo type
          const generationId = crypto.randomUUID();
          imagePromise = (async () => {
            const t0 = Date.now();
            try {
              let imageBytes: Uint8Array | null = null;

              // Use pre-started generation if available (menu parallel or early stream detection)
              if (menuPhotoPromise) {
                await _dbLog("PHOTO_TIMING", `AWAITING menu parallel gen ${photoTag.type} for ${characterId}`);
                imageBytes = await menuPhotoPromise;
              } else if (earlyPhotoPromise) {
                await _dbLog("PHOTO_TIMING", `AWAITING early gen ${photoTag.type} for ${characterId} (started during stream)`);
                imageBytes = await earlyPhotoPromise;
              } else {
                await _dbLog("PHOTO_TIMING", `START gen ${photoTag.type} for ${characterId} (post-stream)`);
                if (photoTag.type === "selfie") {
                  imageBytes = await generateCharacterImage(
                    characterId,
                    photoTag.description,
                    prepared.visualIdentity,
                  );
                } else {
                  imageBytes = await generateSceneImage(
                    photoTag.description,
                    photoTag.type,
                    characterId,
                  );
                }
              }

              const t1 = Date.now();
              await _dbLog("PHOTO_TIMING", `GEN done: ${((t1 - t0) / 1000).toFixed(1)}s, ${imageBytes ? `${imageBytes.length} bytes` : 'NULL'}`);

              if (!imageBytes) return null;

              const uploadResult = await uploadGeneratedSelfie(
                imageBytes,
                userId,
                characterId,
              );

              const t2 = Date.now();
              await _dbLog("PHOTO_TIMING", `UPLOAD done: ${((t2 - t1) / 1000).toFixed(1)}s, total so far: ${((t2 - t0) / 1000).toFixed(1)}s`);

              if (!uploadResult) return null;

              await supabase.from("messages").insert({
                conversation_id: conversationId,
                role: "assistant",
                content: photoTag.description,
                tokens_used: 0,
                metadata: {
                  type: "ai_generated",
                  photo_type: photoTag.type,
                  image_url: uploadResult.signedUrl,
                  storage_path: uploadResult.storagePath,
                  generation_id: generationId,
                  share_data: {
                    character_id: characterId,
                    tagline: "sent me this today",
                    cta: "Create your own AI friend",
                    app_url: "https://persona.ai",
                  },
                  watermark: tier === "free",
                },
              });

              await _dbLog("PHOTO", `complete: ${uploadResult.signedUrl.slice(0, 60)}`);
              return { imageUrl: uploadResult.signedUrl, generationId };
            } catch (err) {
              console.error("[PHOTO] PIPELINE CRASHED:", err);
              return null;
            }
          })();
        }
      } else {
        await _dbLog("PHOTO", `quota exhausted — tag stripped, sending text only`);
      }
    }
  }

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
      .filter((s: string) => s.length > 0 && s.length <= 60)
      .slice(0, 6);

    // Dedup: remove Claude suggestions that overlap with our action types
    const { deduplicateSuggestions, buildActionSuggestions } = await import("./action_suggestions.ts");
    const cleanSuggestions = deduplicateSuggestions(rawSuggestions);

    // Build action suggestions based on integrations
    const hasCity = !!prepared.userCity;
    const actionSugs = buildActionSuggestions(fullAssistantMessage, prepared.connectedIntegrations, hasCity);

    // Combine: take 4-5 text + 1-2 action
    const textSugs = cleanSuggestions.slice(0, 6 - actionSugs.length).map(t => ({ text: t, type: "text" }));
    suggestions = [...textSugs, ...actionSugs.map(a => ({ text: a.text, type: a.type }))];

    fullAssistantMessage = fullAssistantMessage.slice(0, sugIdx).trim();
  }

  // For non-app platforms, strip any stray suggestion markers
  if (!isAppPlatform) {
    suggestions = [];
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

  // --- Save messages ---
  await _dbLog("postProcess", "save_messages");
  // Include platform column for analytics (defaults to 'app' in DB)
  const platformCol = platform !== "app" ? { platform } : {};

  if (!trigger) {
    await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "user",
      content: content || "[Photo]",
      metadata: imageUrl ? { type: "user_photo", image_url: imageUrl } : null,
      tokens_used: 0,
      ...platformCol,
    });
  }

  // Don't save empty assistant message when photo tag was stripped
  // (the photo message is saved separately inside imagePromise)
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

  // --- Calculate XP ---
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

  // --- Quest hint + async completion check ---
  let questCompleted = false;
  let questBonusXp = 0;
  let questCompletedName: string | null = null;
  let questHint: string | null = null;

  // Check for unnotified completed quest (completed by generate-guidance on a previous message).
  if (currentLevel >= levelFor("quest")) {
    const { data: completedQuest } = await supabase
      .from("character_quests")
      .select("id, quest_title, bonus_xp")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("status", "completed")
      .eq("notified", false)
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (completedQuest) {
      questCompleted = true;
      questBonusXp = completedQuest.bonus_xp ?? 5;
      questCompletedName = completedQuest.quest_title;
      await supabase
        .from("character_quests")
        .update({ notified: true })
        .eq("id", completedQuest.id);
      console.log(`[chat-core] Notifying quest completion: ${completedQuest.quest_title} (+${questBonusXp} XP)`);
    }
  }

  if (activeQuest && currentLevel >= levelFor("quest")) {
    const isNewSession =
      isNewConversation ||
      !prevLastMessageAt ||
      now.getTime() - new Date(prevLastMessageAt).getTime() > SESSION_GAP_MS;

    if (isNewSession || newMessageCount % 10 === 0 || newMessageCount <= 3) {
      questHint = activeQuest.quest_description;
    }

    if (newMessageCount % 5 === 0 && authHeader) {
      const guidanceUrl = `${SUPABASE_URL}/functions/v1/generate-guidance`;
      fetch(guidanceUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
          apikey: SUPABASE_SERVICE_ROLE_KEY,
        },
        body: JSON.stringify({
          characterId,
          relationshipType: currentMode,
          level: currentLevel,
          mode: "refresh",
        }),
      }).catch((err) => console.error("Guidance refresh trigger failed:", err));
    }
  }

  const prevLevel = currentLevel;

  // Award accumulated XP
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

  // Update streak (timezone-aware, called on every user message)
  const { data: streakResult } = await supabase.rpc("update_streak", {
    p_user_id: userId,
    p_character_id: characterId,
  });
  const streakDays = streakResult?.[0]?.streak_days ?? 0;
  const bestStreakDays = streakResult?.[0]?.best_streak_days ?? 0;

  // Read back updated relationship data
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

  // Level-up handling
  const milestoneLevels = milestones.map((m: { level: number }) => m.level);
  let levelUpData: { new_level: number; milestone: string | null } | null = null;
  if (newLevel !== prevLevel) {
    const hitMilestone = milestoneLevels.includes(newLevel);
    let milestoneDesc: string | null = null;
    if (hitMilestone && newLevel > prevLevel) {
      const ms = milestones.find((m: { level: number; name: string }) => m.level === newLevel);
      milestoneDesc = ms?.name ?? null;
    }
    levelUpData = { new_level: newLevel, milestone: milestoneDesc };

    // --- Queue gallery photos ---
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

    // --- Queue secrets ---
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

  // Read daily message count
  const { data: dailyData } = await supabase
    .from("daily_usage")
    .select("messages_sent")
    .eq("user_id", userId)
    .eq("date", now.toISOString().split("T")[0])
    .single();

  const dailyCount = dailyData?.messages_sent ?? 0;

  // Update token usage
  await supabase.rpc("increment_daily_usage", {
    p_user_id: userId,
    p_messages: 0,
    p_tokens: tokensUsed,
  });

  // --- Memory extraction (fire-and-forget, every 5th message) ---
  if (newMessageCount % 5 === 0) {
    const extractUrl = `${SUPABASE_URL}/functions/v1/extract-memories`;
    fetch(extractUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({
        conversation_id: conversationId,
        user_id: userId,
        character_id: characterId,
        last_n: 10,
      }),
    }).catch((err) => console.error("Memory extraction trigger failed:", err));
  }

  // --- Memory count + nudge logic ---
  const memoryCap = MEMORY_CAP[tier] ?? 15;
  const { count: memoryCount } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId);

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

  // Detect feature unlocks
  const unlockedFeatures =
    featureLevels
      ?.filter((f) => newLevel >= f.unlock_level && prevLevel < f.unlock_level)
      .map((f) => f.feature) ?? [];

  // Update last_active_at and last_active_character_id (for proactive routing)
  supabase
    .from("profiles")
    .update({
      last_active_at: new Date().toISOString(),
      last_active_character_id: characterId,
    })
    .eq("id", userId)
    .then(() => {})
    .catch((err: Error) => console.error("last_active_at update failed:", err));

  await _dbLog("postProcess", "DONE", { char: characterId, imgGen: imageGenerating, level: newLevel, xp: newXp });

  return {
    conversationId,
    assistantMessage: fullAssistantMessage,
    suggestions,
    processedText: fullAssistantMessage,
    xp: newXp,
    level: newLevel,
    levelCap,
    newLevel: levelUpData?.new_level ?? null,
    milestone: levelUpData?.milestone ?? null,
    dailyCount,
    dailyLimit,
    tokensUsed,
    messageCount: newMessageCount,
    memoryCount: actualMemoryCount,
    memoryCap,
    memoryNudge,
    questHint,
    questHintXp: activeQuest?.bonus_xp ?? 0,
    questName: questCompletedName ?? activeQuest?.quest_title ?? null,
    questCompleted,
    questBonusXp,
    unlockedFeatures,
    streakDays,
    bestStreakDays,
    imageGenerating,
    imagePromise,
    imageQuotaRemaining,
    imageQuotaLimit,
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

  // For menu photo requests: start image generation IMMEDIATELY, parallel with Claude
  // Server has all the data — no need to wait for Claude's response
  let menuPhotoPromise: Promise<Uint8Array | null> | null = null;
  let menuPhotoTag: import("./selfie_tags.ts").PhotoTag | null = null;

  if (req.photoRequest && prepared.imageQuotaRemaining > 0) {
    const pr = req.photoRequest;
    const isScene = pr.category === "location";
    const supabase = createServiceClient();

    try {
      const { data: charData } = await supabase.from("characters").select("canon, gender").eq("id", prepared.characterId).maybeSingle();
      const charCity = (charData?.canon as Record<string, string> | null)?.current_city ?? "";
      const cityStr = charCity ? `, ${charCity}` : "";
      const charGender = charData?.gender ?? "female";

      let outfitStr = "";
      if (!isScene) {
        const { pickOutfit } = await import("./outfit_pools.ts");
        outfitStr = ", " + pickOutfit(pr.subcategory, charGender);
      }

      const scenePrompt = `${pr.scene_hint}${cityStr}${outfitStr}`;
      menuPhotoTag = { tag: "[menu_request]", type: isScene ? "pov" as const : "selfie" as const, description: scenePrompt };

      console.log(`[MENU_PHOTO] Starting parallel gen: ${scenePrompt.slice(0, 100)}`);

      if (isScene) {
        menuPhotoPromise = generateSceneImage(scenePrompt, "pov", prepared.characterId);
      } else {
        menuPhotoPromise = generateCharacterImage(prepared.characterId, scenePrompt, prepared.visualIdentity);
      }
    } catch (err) {
      console.error("[MENU_PHOTO] Failed to start parallel gen:", err);
    }
  }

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
      stream: true,
    }),
  });

  if (!anthropicResponse.ok) {
    const errBody = await anthropicResponse.text();
    console.error("Anthropic API error:", errBody);
    await prepared.supabase.rpc("increment_daily_usage", {
      p_user_id: req.userId,
      p_messages: -1,
      p_tokens: 0,
    });
    throw new ChatCoreError(502, { error: "AI service error", details: errBody });
  }

  // We need to tee the stream: one branch for the SSE relay, one for collecting the full text.
  // Instead, we use a TransformStream that both relays chunks and accumulates the full message.
  let fullAssistantMessage = "";
  let tokensUsed = 0;

  let resolvePostProcess: (value: ChatCoreResponse) => void;
  let rejectPostProcess: (reason: unknown) => void;
  const postProcessPromise = new Promise<ChatCoreResponse>((resolve, reject) => {
    resolvePostProcess = resolve;
    rejectPostProcess = reject;
  });

  // Pass through the raw Anthropic SSE stream, but also parse it to collect the full text.
  const decoder = new TextDecoder();
  let buffer = "";

  // Early photo detection: start generation while still streaming text
  let earlyPhotoPromise: Promise<Uint8Array | null> | null = null;
  let _earlyPhotoTag: { type: string; description: string } | null = null;
  let photoDetected = false;

  const transformStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      // Pass through the raw chunk
      controller.enqueue(chunk);

      // Also parse it for text accumulation
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") continue;

        try {
          const event = JSON.parse(data);
          if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
            fullAssistantMessage += event.delta.text;
          }
          if (event.type === "message_delta" && event.usage) {
            tokensUsed = event.usage.output_tokens ?? 0;
          }
        } catch {
          // Skip unparseable lines
        }
      }

      // Early photo detection — start generation ASAP while text still streams
      // Only if quota available (actual claim happens in postProcess)
      // SKIP for menu requests — server builds the prompt in postProcess, early detection would use Claude's short marker instead
      if (!photoDetected && !prepared.photoRequest && prepared.imageQuotaRemaining > 0 && fullAssistantMessage.includes("}}")) {
        const tag = extractAnyPhotoTag(fullAssistantMessage);
        if (tag) {
          photoDetected = true;
          _earlyPhotoTag = tag;
          console.log(`[EARLY_PHOTO] Detected ${tag.type} tag mid-stream, starting generation now`);
          if (tag.type === "selfie") {
            earlyPhotoPromise = generateCharacterImage(
              prepared.characterId,
              tag.description,
              prepared.visualIdentity,
            );
          } else {
            earlyPhotoPromise = generateSceneImage(
              tag.description,
              tag.type as "pov" | "pet" | "atmosphere" | "workspace" | "selfie",
              prepared.characterId,
            );
          }
        }
      }
    },

    async flush() {
      // Stream is done -- run post-processing (photo gen already started if tag was found)
      try {
        const result = await postProcess(prepared, fullAssistantMessage, tokensUsed, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag);
        resolvePostProcess(result);
      } catch (err) {
        rejectPostProcess(err);
      }
    },
  });

  const anthropicStream = anthropicResponse.body!.pipeThrough(transformStream);

  return {
    conversationId: prepared.conversationId,
    anthropicStream,
    postProcess: postProcessPromise,
  };
}
