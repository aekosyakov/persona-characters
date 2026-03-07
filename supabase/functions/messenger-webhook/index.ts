// supabase/functions/messenger-webhook/index.ts
// Unified webhook receiver for Telegram (and later WhatsApp).
// Routes: POST .../telegram → handleTelegram()

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processChat,
  ChatCoreError,
  MESSAGE_LIMITS,
  createServiceClient,
} from "../_shared/chat_core.ts";
import {
  sendTelegramMessage,
  sendTelegramPhoto,
  sendTelegramTypingAction,
  verifyTelegramWebhook,
  answerCallbackQuery,
  editMessageText,
  type InlineKeyboardButton,
} from "../_shared/telegram.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";

// ---------------------------------------------------------------------------
// Rate limiting: in-memory, 10 messages per minute per user
// ---------------------------------------------------------------------------

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10;

// Periodic cleanup of stale entries (every 5 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitMap) {
    if (entry.resetAt < now) rateLimitMap.delete(key);
  }
}, 5 * 60_000);

function checkRateLimit(platformUserId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(platformUserId);

  if (!entry || entry.resetAt < now) {
    rateLimitMap.set(platformUserId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) return false;

  entry.count++;
  return true;
}

// ---------------------------------------------------------------------------
// Telegram types (subset)
// ---------------------------------------------------------------------------

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface TelegramMessage {
  message_id: number;
  from: { id: number; first_name: string; username?: string };
  chat: { id: number };
  text?: string;
  sticker?: unknown;
  photo?: unknown;
  voice?: unknown;
  video?: unknown;
  document?: unknown;
}

interface TelegramCallbackQuery {
  id: string;
  from: { id: number };
  message?: { message_id: number; chat: { id: number } };
  data?: string;
}

// ---------------------------------------------------------------------------
// Character emoji (fetched from DB, cached for function lifetime)
// ---------------------------------------------------------------------------

const emojiCache = new Map<string, string>();

async function getCharacterEmoji(supabase: ReturnType<typeof createClient>, characterId: string): Promise<string> {
  if (emojiCache.has(characterId)) return emojiCache.get(characterId)!;

  const { data } = await supabase
    .from("characters")
    .select("emoji")
    .eq("id", characterId)
    .single();

  const emoji = data?.emoji ?? "\uD83D\uDDE3\uFE0F"; // 🗣️ fallback
  emojiCache.set(characterId, emoji);
  return emoji;
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const pathSegments = url.pathname.split("/").filter(Boolean);
  const platform = pathSegments[pathSegments.length - 1]; // "telegram" or "whatsapp"

  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200 });
  }

  if (platform === "telegram" && req.method === "POST") {
    return handleTelegram(req);
  }

  // WhatsApp GET challenge (for future)
  // if (platform === "whatsapp" && req.method === "GET") { ... }

  return new Response("Not found", { status: 404 });
});

// ---------------------------------------------------------------------------
// Telegram handler
// ---------------------------------------------------------------------------

async function handleTelegram(req: Request): Promise<Response> {
  // 1. Verify webhook secret
  if (TELEGRAM_WEBHOOK_SECRET) {
    const headerToken = req.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (!verifyTelegramWebhook(TELEGRAM_WEBHOOK_SECRET, headerToken)) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  let update: TelegramUpdate;
  try {
    update = await req.json();
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // Telegram expects 200 OK quickly — process in background
  // But Edge Functions can't do that easily, so we process inline but fast.
  // Return 200 early if possible; for now, process synchronously.

  try {
    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
    } else if (update.message) {
      await handleMessage(update.message);
    }
  } catch (err) {
    console.error("[Telegram] Handler error:", err);
  }

  // Always return 200 to Telegram to prevent retries
  return new Response("OK", { status: 200 });
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

async function handleMessage(msg: TelegramMessage): Promise<void> {
  const chatId = msg.chat.id;
  const telegramUserId = String(msg.from.id);
  const text = msg.text?.trim();

  // Unsupported content types
  if (!text && (msg.sticker || msg.photo || msg.voice || msg.video || msg.document)) {
    await sendTelegramMessage(chatId, "I can only read text messages for now.\nPhotos and voice messages are coming soon!");
    return;
  }

  if (!text) return; // Empty message, ignore

  // --- Rate limiting ---
  if (!checkRateLimit(telegramUserId)) {
    await sendTelegramMessage(chatId, "Slow down a bit!\nWait a few seconds before sending another message.");
    return;
  }

  // --- Command routing ---
  if (text.startsWith("/")) {
    await handleCommand(msg, text, telegramUserId, chatId);
    return;
  }

  // --- Regular text message → chat with character ---
  const supabase = createServiceClient();

  // Deduplication: check if this Telegram message was already processed
  const externalMsgId = `tg:${msg.message_id}`;
  const { data: existingMsg } = await supabase
    .from("messages")
    .select("id")
    .eq("external_message_id", externalMsgId)
    .maybeSingle();

  if (existingMsg) {
    console.log("[Telegram] Duplicate message", externalMsgId, "— skipping");
    return;
  }

  // Lookup messenger link
  const { data: link } = await supabase
    .from("messenger_links")
    .select("user_id, active_character_id, active")
    .eq("platform", "telegram")
    .eq("platform_user_id", telegramUserId)
    .maybeSingle();

  if (!link) {
    await sendTelegramMessage(
      chatId,
      "Hi! To chat with a character, first link your Persona account.\n\nSend /start for instructions."
    );
    return;
  }

  // Re-activate if user was previously blocked and is now messaging again
  if (link.active === false) {
    await supabase
      .from("messenger_links")
      .update({ active: true })
      .eq("platform", "telegram")
      .eq("platform_user_id", telegramUserId);
  }

  if (!link.active_character_id) {
    await showCharacterPicker(supabase, chatId, link.user_id, "You haven't picked a character yet!\nWho would you like to chat with?");
    return;
  }

  // Message length check (stricter for messenger: 2000 chars)
  if (text.length > 2000) {
    await sendTelegramMessage(chatId, "That message is too long. Please keep it under 2000 characters.");
    return;
  }

  // Send typing indicator immediately
  await sendTelegramTypingAction(chatId);

  // Refresh typing every 4 seconds
  const typingInterval = setInterval(() => {
    sendTelegramTypingAction(chatId).catch(() => {});
  }, 4000);

  try {
    // Call chat_core with a 25-second timeout
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("TIMEOUT")), 25_000)
    );

    let result;
    try {
      result = await Promise.race([
        processChat({
          userId: link.user_id,
          characterId: link.active_character_id,
          content: text,
          platform: "telegram",
          streaming: false,
        }),
        timeoutPromise,
      ]);
    } catch (err) {
      if (err instanceof ChatCoreError) {
        if (err.status === 429) {
          // Daily limit reached
          const limit = (err.body.limit as number) ?? 30;
          await sendTelegramMessage(
            chatId,
            `You've used all your messages for today (${limit}/${limit}).\n\nCome back tomorrow or upgrade to Plus for ${MESSAGE_LIMITS["plus"]} messages/day!\n\nMore info in the app \u2192 Settings \u2192 Subscription`
          );
          return;
        }
        if (err.status === 403 && err.body.error === "character_limit") {
          await sendTelegramMessage(
            chatId,
            `Free accounts can chat with ${err.body.limit} characters.\nUpgrade to Plus to unlock all characters!\n\nOpen the app \u2192 Settings \u2192 Subscription`
          );
          return;
        }
        // Other ChatCoreErrors
        console.error("[Telegram] ChatCoreError:", err.status, err.body);
        await sendTelegramMessage(chatId, "Something went wrong. Try sending that again?");
        return;
      }
      // Timeout
      if ((err as Error)?.message === "TIMEOUT") {
        await sendTelegramMessage(chatId, "Hmm, I got a bit lost in thought.\nTry sending that again?");
        return;
      }
      throw err;
    }

    // Mark the user message with external_message_id for deduplication
    // processChat already saved the user message; update it with the external ID
    const { data: conv } = await supabase
      .from("conversations")
      .select("id, platform_chat_id")
      .eq("user_id", link.user_id)
      .eq("character_id", link.active_character_id)
      .maybeSingle();

    if (conv) {
      // Backfill external_message_id for deduplication
      await supabase
        .from("messages")
        .update({ external_message_id: externalMsgId })
        .eq("conversation_id", conv.id)
        .eq("role", "user")
        .is("external_message_id", null)
        .order("created_at", { ascending: false })
        .limit(1);

      // Store Telegram chat_id on conversation for spontaneous message routing
      if (!conv.platform_chat_id) {
        await supabase
          .from("conversations")
          .update({ platform_chat_id: String(chatId) })
          .eq("id", conv.id);
      }
    }

    // Send the response — detect bot block (403)
    const sent = await sendTelegramMessage(chatId, result.assistantMessage);
    if (!sent) {
      // Possibly blocked — mark link inactive so scheduled-messages skips this user
      await supabase
        .from("messenger_links")
        .update({ active: false })
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId);
      return;
    }

    // Send generated selfie photo if present
    if (result.imageGenerating && result.imagePromise) {
      try {
        await sendTelegramTypingAction(chatId);
        const imageResult = await result.imagePromise;
        if (imageResult?.imageUrl) {
          await sendTelegramPhoto(chatId, imageResult.imageUrl);
        }
      } catch (imgErr) {
        console.error("[Telegram] Image generation failed:", imgErr);
      }
    }

    // Level-up notification
    if (result.newLevel !== null) {
      let levelMsg = `\u2B50 Level ${result.level}!`;
      if (result.milestone) {
        levelMsg += `\n${result.milestone}`;
      }
      levelMsg += "\nNew gallery photo unlocked in the app.";
      await sendTelegramMessage(chatId, levelMsg);
    }

    // Daily limit approaching nudge (5 messages left)
    if (result.dailyCount >= result.dailyLimit - 5 && result.dailyCount < result.dailyLimit) {
      const remaining = result.dailyLimit - result.dailyCount;
      await sendTelegramMessage(
        chatId,
        `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\n\uD83D\uDCDD ${remaining} message${remaining !== 1 ? "s" : ""} left today (${result.dailyCount}/${result.dailyLimit})`
      );
    }
  } finally {
    clearInterval(typingInterval);
  }
}

// ---------------------------------------------------------------------------
// Command handler
// ---------------------------------------------------------------------------

async function handleCommand(
  msg: TelegramMessage,
  text: string,
  telegramUserId: string,
  chatId: number,
): Promise<void> {
  const supabase = createServiceClient();
  const parts = text.split(/\s+/);
  const command = parts[0].toLowerCase().replace(/@\w+$/, ""); // strip @botname suffix

  switch (command) {
    case "/start": {
      await sendTelegramMessage(
        chatId,
        "\uD83D\uDC4B Hey! I'm the Persona bot.\n\nI connect you to your Persona characters right here in Telegram \u2014\nsame conversations, same memories, same levels.\n\nTo get started, link your Persona account:\n\n1. Open the Persona app \u2192 Settings \u2192 Integrations \u2192 Telegram\n2. Copy the code you see there\n3. Send it to me: /link YOUR_CODE\n\nExample: /link A7F2K9",
        {
          reply_markup: {
            inline_keyboard: [[
              { text: "\uD83D\uDD17 How to link", callback_data: "help:link" },
              { text: "\u2753 How it works", callback_data: "help:how" },
            ]],
          },
        },
      );
      return;
    }

    case "/link": {
      const code = parts[1]?.toUpperCase();
      if (!code) {
        await sendTelegramMessage(
          chatId,
          "Please provide your linking code.\nExample: /link A7F2K9\n\nGet the code from the Persona app \u2192 Settings \u2192 Integrations \u2192 Telegram",
        );
        return;
      }

      // Check if already linked
      const { data: existingLink } = await supabase
        .from("messenger_links")
        .select("id")
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId)
        .maybeSingle();

      if (existingLink) {
        await sendTelegramMessage(
          chatId,
          "You're already linked! Your account is connected.\nUse /characters to switch characters or just start chatting.",
        );
        return;
      }

      // Verify code
      const { data: linkingCode } = await supabase
        .from("messenger_linking_codes")
        .select("user_id, platform, expires_at, used")
        .eq("code", code)
        .eq("platform", "telegram")
        .maybeSingle();

      if (!linkingCode || linkingCode.used || new Date(linkingCode.expires_at) < new Date()) {
        await sendTelegramMessage(
          chatId,
          "\u274C Invalid or expired code.\n\nOpen the Persona app \u2192 Settings \u2192 Integrations \u2192 Telegram\nto get a fresh code.",
        );
        return;
      }

      // Mark code as used
      await supabase
        .from("messenger_linking_codes")
        .update({ used: true })
        .eq("code", code);

      // Create messenger link
      await supabase.from("messenger_links").insert({
        user_id: linkingCode.user_id,
        platform: "telegram",
        platform_user_id: telegramUserId,
        platform_username: msg.from.username ?? null,
      });

      // Get user's display name
      const { data: profile } = await supabase
        .from("profiles")
        .select("display_name")
        .eq("id", linkingCode.user_id)
        .single();

      const displayName = profile?.display_name ?? msg.from.first_name;

      await sendTelegramMessage(chatId, `\u2705 Account linked!\n\nWelcome, ${displayName}! Your characters are ready.`);

      // Show character picker
      await showCharacterPicker(supabase, chatId, linkingCode.user_id, "Who would you like to chat with?");
      return;
    }

    case "/characters": {
      const { data: link } = await supabase
        .from("messenger_links")
        .select("user_id, active_character_id")
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId)
        .maybeSingle();

      if (!link) {
        await sendTelegramMessage(chatId, "Link your account first!\nSend /start for instructions.");
        return;
      }

      let activeCharName = "";
      if (link.active_character_id) {
        const { data: activeChar } = await supabase
          .from("characters")
          .select("name")
          .eq("id", link.active_character_id)
          .single();
        activeCharName = activeChar?.name ?? link.active_character_id;
      }

      await showCharacterPicker(
        supabase,
        chatId,
        link.user_id,
        `\uD83C\uDFAD Your characters:${activeCharName ? `\n\nCurrently chatting with: ${activeCharName}` : ""}\n\nTap a button to switch.`,
      );
      return;
    }

    case "/status": {
      const { data: link } = await supabase
        .from("messenger_links")
        .select("user_id, active_character_id")
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId)
        .maybeSingle();

      if (!link || !link.active_character_id) {
        await sendTelegramMessage(chatId, "No active character. Use /characters to pick one.");
        return;
      }

      await showStatus(supabase, chatId, link.user_id, link.active_character_id);
      return;
    }

    case "/mode": {
      const { data: link } = await supabase
        .from("messenger_links")
        .select("user_id, active_character_id")
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId)
        .maybeSingle();

      if (!link || !link.active_character_id) {
        await sendTelegramMessage(chatId, "No active character. Use /characters to pick one.");
        return;
      }

      const { data: rel } = await supabase
        .from("relationship_levels")
        .select("mode")
        .eq("user_id", link.user_id)
        .eq("character_id", link.active_character_id)
        .maybeSingle();

      const currentMode = rel?.mode ?? "friend";

      const { data: char } = await supabase
        .from("characters")
        .select("name")
        .eq("id", link.active_character_id)
        .single();

      const charName = char?.name ?? link.active_character_id;

      await sendTelegramMessage(
        chatId,
        `Current mode with ${charName}: ${currentMode}\n\nYour level and memories stay the same when you switch modes.`,
        {
          reply_markup: {
            inline_keyboard: [[
              { text: "\uD83D\uDCAC Friend", callback_data: "mode:friend" },
              { text: "\uD83D\uDC95 Flirt", callback_data: "mode:flirt" },
            ]],
          },
        },
      );
      return;
    }

    case "/unlink": {
      const { data: link } = await supabase
        .from("messenger_links")
        .select("id")
        .eq("platform", "telegram")
        .eq("platform_user_id", telegramUserId)
        .maybeSingle();

      if (!link) {
        await sendTelegramMessage(chatId, "Your account is not linked.\nSend /start to get started.");
        return;
      }

      await sendTelegramMessage(
        chatId,
        "Are you sure you want to disconnect your Persona account?\n\nYour conversations and progress are saved in the app \u2014 nothing will be lost.",
        {
          reply_markup: {
            inline_keyboard: [[
              { text: "Yes, disconnect", callback_data: "unlink:confirm" },
              { text: "Cancel", callback_data: "unlink:cancel" },
            ]],
          },
        },
      );
      return;
    }

    case "/help": {
      await sendTelegramMessage(
        chatId,
        "\uD83E\uDD16 Persona Bot \u2014 Help\n\nJust type a message to chat with your current character.\nEverything syncs with the Persona app.\n\nCommands:\n/characters \u2014 switch character\n/status \u2014 see level, XP, streak\n/mode \u2014 toggle friend/flirt\n/link \u2014 connect your account\n/unlink \u2014 disconnect\n\nTips:\n\u2022 Your daily message limit is shared with the app\n\u2022 Characters remember everything across platforms\n\u2022 Level up to unlock gallery photos (check the app!)\n\nQuestions? support@persona.app",
      );
      return;
    }

    default: {
      // Unknown command — treat as regular message if linked
      // But first check if it looks like a command with no handler
      if (text.startsWith("/")) {
        await sendTelegramMessage(chatId, "Unknown command. Send /help to see available commands.");
      }
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Callback query handler (inline keyboard button presses)
// ---------------------------------------------------------------------------

async function handleCallbackQuery(query: TelegramCallbackQuery): Promise<void> {
  const data = query.data;
  if (!data) {
    await answerCallbackQuery(query.id);
    return;
  }

  const chatId = query.message?.chat.id;
  const messageId = query.message?.message_id;
  const telegramUserId = String(query.from.id);
  const supabase = createServiceClient();

  // Character switch: "switch:lena"
  if (data.startsWith("switch:")) {
    const characterId = data.slice("switch:".length);

    const { data: link } = await supabase
      .from("messenger_links")
      .select("id, user_id")
      .eq("platform", "telegram")
      .eq("platform_user_id", telegramUserId)
      .maybeSingle();

    if (!link) {
      await answerCallbackQuery(query.id, "Account not linked");
      return;
    }

    // Update active character
    await supabase
      .from("messenger_links")
      .update({ active_character_id: characterId })
      .eq("id", link.id);

    // Get character name
    const { data: char } = await supabase
      .from("characters")
      .select("name")
      .eq("id", characterId)
      .single();

    const charName = char?.name ?? characterId;
    const emoji = await getCharacterEmoji(supabase, characterId);

    await answerCallbackQuery(query.id, `Switched to ${charName}`);

    // Update the picker message
    if (chatId && messageId) {
      await editMessageText(
        chatId,
        messageId,
        `Now chatting with ${charName} ${emoji}`,
      );
    }

    // Get relationship level + character details for the greeting
    const { data: rel } = await supabase
      .from("relationship_levels")
      .select("level, xp, last_interaction_at")
      .eq("user_id", link.user_id)
      .eq("character_id", characterId)
      .maybeSingle();

    const level = rel?.level ?? 1;
    const xp = rel?.xp ?? 0;

    // Get character city from canon
    const { data: charFull } = await supabase
      .from("characters")
      .select("occupation, canon")
      .eq("id", characterId)
      .single();

    const canon = charFull?.canon as { current_city?: string } | null;
    const city = canon?.current_city ?? "";

    if (chatId) {
      const header = `Now chatting with ${charName} ${emoji}\nLevel ${level} \u2022 ${xp} XP${city ? ` \u2022 ${city}` : ""}`;

      // Generate AI greeting
      let greeting = "";
      try {
        const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

        let timeSinceText = "";
        if (rel?.last_interaction_at) {
          const hoursSince = (Date.now() - new Date(rel.last_interaction_at).getTime()) / 3600000;
          if (hoursSince < 1) timeSinceText = "a few minutes ago";
          else if (hoursSince < 24) timeSinceText = `${Math.round(hoursSince)} hours ago`;
          else timeSinceText = `${Math.round(hoursSince / 24)} days ago`;
        }

        // Load recent memories for context
        const { data: memories } = await supabase
          .from("character_memories")
          .select("content")
          .eq("user_id", link.user_id)
          .eq("character_id", characterId)
          .order("importance", { ascending: false })
          .limit(3);

        const memCtx = memories && memories.length > 0
          ? `\nYou remember about the user: ${memories.map((m: { content: string }) => m.content).join("; ")}`
          : "";

        const prompt = `You are ${charName}, ${charFull?.occupation ?? "a character"}. Write a very short greeting (1-2 sentences) for a user who just switched to chatting with you in Telegram.${timeSinceText ? ` You last talked ${timeSinceText}.` : ""}${memCtx}\nKeep it casual and in-character. No quotation marks. No emoji spam. Just a natural short text message.`;

        const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-haiku-4-5-20251001",
            max_tokens: 128,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: AbortSignal.timeout(10_000),
        });

        if (aiRes.ok) {
          const result = await aiRes.json();
          greeting = (result.content?.[0]?.text ?? "").trim();
          // Strip surrounding quotes
          if (
            (greeting.startsWith('"') && greeting.endsWith('"')) ||
            (greeting.startsWith("'") && greeting.endsWith("'"))
          ) {
            greeting = greeting.slice(1, -1);
          }
        }
      } catch (err) {
        console.error("[Telegram] Greeting generation failed:", err);
      }

      const greetingLine = greeting ? `\n\n"${greeting}"` : "";
      await sendTelegramMessage(
        chatId,
        `${header}${greetingLine}\n\n\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\nTo switch: /characters\nYour stats: /status`,
      );
    }
    return;
  }

  // Mode switch: "mode:friend" or "mode:flirt"
  if (data.startsWith("mode:")) {
    const newMode = data.slice("mode:".length);
    if (newMode !== "friend" && newMode !== "flirt") {
      await answerCallbackQuery(query.id);
      return;
    }

    const { data: link } = await supabase
      .from("messenger_links")
      .select("user_id, active_character_id")
      .eq("platform", "telegram")
      .eq("platform_user_id", telegramUserId)
      .maybeSingle();

    if (!link?.active_character_id) {
      await answerCallbackQuery(query.id, "No active character");
      return;
    }

    // Update relationship mode
    await supabase
      .from("relationship_levels")
      .update({ mode: newMode })
      .eq("user_id", link.user_id)
      .eq("character_id", link.active_character_id);

    // Update conversation mode too
    await supabase
      .from("conversations")
      .update({ mode: newMode })
      .eq("user_id", link.user_id)
      .eq("character_id", link.active_character_id);

    const { data: char } = await supabase
      .from("characters")
      .select("name")
      .eq("id", link.active_character_id)
      .single();

    const charName = char?.name ?? link.active_character_id;
    const modeEmoji = newMode === "flirt" ? "\uD83D\uDC95" : "\uD83D\uDCAC";

    await answerCallbackQuery(query.id, `Switched to ${newMode} mode`);

    if (chatId && messageId) {
      await editMessageText(
        chatId,
        messageId,
        `Switched to ${newMode} mode with ${charName} ${modeEmoji}`,
      );
    }
    return;
  }

  // Unlink: "unlink:confirm" or "unlink:cancel"
  if (data === "unlink:confirm") {
    await supabase
      .from("messenger_links")
      .delete()
      .eq("platform", "telegram")
      .eq("platform_user_id", telegramUserId);

    await answerCallbackQuery(query.id, "Account disconnected");

    if (chatId && messageId) {
      await editMessageText(
        chatId,
        messageId,
        "Account disconnected. Your data is safe in the Persona app.\nTo reconnect anytime: /link YOUR_CODE",
      );
    }
    return;
  }

  if (data === "unlink:cancel") {
    await answerCallbackQuery(query.id, "Cancelled");
    if (chatId && messageId) {
      await editMessageText(chatId, messageId, "Disconnect cancelled. Keep chatting!");
    }
    return;
  }

  // Help buttons from /start
  if (data === "help:link") {
    await answerCallbackQuery(query.id);
    if (chatId) {
      await sendTelegramMessage(
        chatId,
        "1. Open the Persona app\n2. Go to Settings \u2192 Integrations \u2192 Telegram\n3. Copy the 6-digit code\n4. Come back here and send: /link YOUR_CODE\n\nExample: /link A7F2K9",
      );
    }
    return;
  }

  if (data === "help:how") {
    await answerCallbackQuery(query.id);
    if (chatId) {
      await sendTelegramMessage(
        chatId,
        "\uD83D\uDCA1 How Persona works in Telegram:\n\n\u2022 You chat with AI characters who have unique personalities\n\u2022 They remember your conversations and grow closer over time\n\u2022 Your level, XP, and memories sync between the app and Telegram\n\u2022 Characters can even message you first!\n\nEach character is different \u2014 a musician, a firefighter,\na photographer, a game developer...\n\nLink your account to meet them: /link YOUR_CODE",
      );
    }
    return;
  }

  // Unknown callback
  await answerCallbackQuery(query.id);
}

// ---------------------------------------------------------------------------
// Helper: show character picker with inline keyboard
// ---------------------------------------------------------------------------

async function showCharacterPicker(
  supabase: ReturnType<typeof createClient>,
  chatId: number,
  userId: string,
  headerText: string,
): Promise<void> {
  // Get all characters the user has relationships with
  const { data: relationships } = await supabase
    .from("relationship_levels")
    .select("character_id, level")
    .eq("user_id", userId)
    .order("level", { ascending: false });

  if (!relationships || relationships.length === 0) {
    // User has no characters yet — list all available
    const { data: allChars } = await supabase
      .from("characters")
      .select("id, name")
      .order("name");

    if (!allChars || allChars.length === 0) {
      await sendTelegramMessage(chatId, "No characters available.");
      return;
    }

    const buttons: InlineKeyboardButton[][] = [];
    let row: InlineKeyboardButton[] = [];
    for (const char of allChars) {
      const emoji = await getCharacterEmoji(supabase, char.id);
      row.push({
        text: `${char.name} ${emoji}`,
        callback_data: `switch:${char.id}`,
      });
      if (row.length === 2) {
        buttons.push(row);
        row = [];
      }
    }
    if (row.length > 0) buttons.push(row);

    await sendTelegramMessage(chatId, headerText, { reply_markup: { inline_keyboard: buttons } });
    return;
  }

  // Get character names
  const charIds = relationships.map((r: { character_id: string }) => r.character_id);
  const { data: chars } = await supabase
    .from("characters")
    .select("id, name")
    .in("id", charIds);

  const charNameMap = new Map<string, string>();
  for (const c of (chars ?? [])) {
    charNameMap.set(c.id, c.name);
  }

  const buttons: InlineKeyboardButton[][] = [];
  let row: InlineKeyboardButton[] = [];
  for (const rel of relationships) {
    const name = charNameMap.get(rel.character_id) ?? rel.character_id;
    const emoji = await getCharacterEmoji(supabase, rel.character_id);
    row.push({
      text: `${name} ${emoji} Lv${rel.level}`,
      callback_data: `switch:${rel.character_id}`,
    });
    if (row.length === 2) {
      buttons.push(row);
      row = [];
    }
  }
  if (row.length > 0) buttons.push(row);

  await sendTelegramMessage(chatId, headerText, { reply_markup: { inline_keyboard: buttons } });
}

// ---------------------------------------------------------------------------
// Helper: show character status
// ---------------------------------------------------------------------------

async function showStatus(
  supabase: ReturnType<typeof createClient>,
  chatId: number,
  userId: string,
  characterId: string,
): Promise<void> {
  const { data: char } = await supabase
    .from("characters")
    .select("name")
    .eq("id", characterId)
    .single();

  const { data: rel } = await supabase
    .from("relationship_levels")
    .select("level, xp, mode, streak_days")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();

  const { data: profile } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", userId)
    .single();

  const tier = profile?.subscription_tier ?? "free";
  const charName = char?.name ?? characterId;
  const level = rel?.level ?? 1;
  const xp = rel?.xp ?? 0;
  const mode = rel?.mode ?? "friend";
  const streak = rel?.streak_days ?? 0;

  // XP needed for next level: DB formula is level = FLOOR(SQRT(xp / 10)) + 1
  // So for level L, XP threshold = (L)^2 * 10
  const xpForNextLevel = level * level * 10;
  const xpProgress = xpForNextLevel > 0 ? Math.min(xp / xpForNextLevel, 1) : 0;
  const barLength = 20;
  const filledBars = Math.round(xpProgress * barLength);
  const emptyBars = barLength - filledBars;
  const progressBar = "\u2593".repeat(filledBars) + "\u2591".repeat(emptyBars);
  const percent = Math.round(xpProgress * 100);

  // Memory count
  const { count: memoryCount } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId);

  const memoryCap = tier === "free" ? 15 : 200;

  // Daily usage
  const today = new Date().toISOString().split("T")[0];
  const { data: dailyData } = await supabase
    .from("daily_usage")
    .select("messages_sent")
    .eq("user_id", userId)
    .eq("date", today)
    .maybeSingle();

  const dailyCount = dailyData?.messages_sent ?? 0;
  const dailyLimit = MESSAGE_LIMITS[tier] ?? 30;

  let statusText = `\uD83D\uDCCA ${charName} \u2014 Level ${level}\n`;
  statusText += "\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\u2504\n";
  statusText += `XP:       ${xp} / ${xpForNextLevel}\n`;
  statusText += `Mode:     ${mode}\n`;
  statusText += `Streak:   ${streak} day${streak !== 1 ? "s" : ""}${streak > 0 ? " \uD83D\uDD25" : ""}\n`;
  statusText += `Memories: ${memoryCount ?? 0} / ${memoryCap}\n`;
  statusText += `Messages today: ${dailyCount} / ${dailyLimit}\n\n`;
  statusText += `${progressBar} ${percent}%`;

  await sendTelegramMessage(chatId, statusText);
}
