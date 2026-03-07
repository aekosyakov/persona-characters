// _shared/telegram.ts
// Telegram Bot API helper module.
//
// Sends messages, typing indicators, and handles callback queries via the
// Telegram Bot API. Requires TELEGRAM_BOT_TOKEN in Supabase secrets.
//
// Usage:
//   import { sendTelegramMessage, sendTelegramTypingAction } from "../_shared/telegram.ts";
//   await sendTelegramMessage(chatId, "Hello!");
//   await sendTelegramTypingAction(chatId);

const LOG_TAG = "[Telegram]";

/** Get the bot token, or null if not configured. */
function getBotToken(): string | null {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) {
    console.error(`${LOG_TAG} TELEGRAM_BOT_TOKEN not set — skipping`);
    return null;
  }
  return token;
}

/** Build the base URL for a Telegram Bot API method. */
function apiUrl(token: string, method: string): string {
  return `https://api.telegram.org/bot${token}/${method}`;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Telegram InlineKeyboardMarkup */
export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface SendMessageOptions {
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2";
  reply_markup?: InlineKeyboardMarkup;
  disable_web_page_preview?: boolean;
}

// ---------------------------------------------------------------------------
// 1. sendTelegramMessage
// ---------------------------------------------------------------------------

/**
 * Send a text message via Telegram Bot API.
 * Returns true on success, false on failure (logs errors internally).
 */
export async function sendTelegramMessage(
  chatId: number | string,
  text: string,
  options?: SendMessageOptions,
  botToken?: string,
): Promise<boolean> {
  const token = botToken ?? getBotToken();
  if (!token) return false;

  try {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text,
    };

    if (options?.parse_mode) {
      body.parse_mode = options.parse_mode;
    }
    if (options?.reply_markup) {
      body.reply_markup = options.reply_markup;
    }
    if (options?.disable_web_page_preview) {
      body.disable_web_page_preview = true;
    }

    const res = await fetch(apiUrl(token, "sendMessage"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resText = await res.text();
      console.error(`${LOG_TAG} sendMessage failed (${res.status}):`, resText);
      return false;
    }

    return true;
  } catch (e) {
    console.error(`${LOG_TAG} sendMessage error:`, e);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 1b. sendTelegramPhoto
// ---------------------------------------------------------------------------

/**
 * Send a photo via Telegram Bot API using a URL.
 * Returns true on success, false on failure (logs errors internally).
 */
export async function sendTelegramPhoto(
  chatId: number | string,
  photoUrl: string,
  caption?: string,
  botToken?: string,
): Promise<boolean> {
  const token = botToken ?? getBotToken();
  if (!token) return false;

  try {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      photo: photoUrl,
    };

    if (caption) {
      body.caption = caption;
    }

    const res = await fetch(apiUrl(token, "sendPhoto"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resText = await res.text();
      console.error(`${LOG_TAG} sendPhoto failed (${res.status}):`, resText);
      return false;
    }

    return true;
  } catch (e) {
    console.error(`${LOG_TAG} sendPhoto error:`, e);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 2. sendTelegramTypingAction
// ---------------------------------------------------------------------------

/**
 * Send a "typing" chat action indicator.
 * Telegram clears this after ~5 seconds, so call repeatedly for long operations.
 * Returns true on success, false on failure.
 */
export async function sendTelegramTypingAction(
  chatId: number | string,
  botToken?: string,
): Promise<boolean> {
  const token = botToken ?? getBotToken();
  if (!token) return false;

  try {
    const res = await fetch(apiUrl(token, "sendChatAction"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        action: "typing",
      }),
    });

    if (!res.ok) {
      const resText = await res.text();
      console.error(`${LOG_TAG} sendChatAction failed (${res.status}):`, resText);
      return false;
    }

    return true;
  } catch (e) {
    console.error(`${LOG_TAG} sendChatAction error:`, e);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 3. verifyTelegramWebhook
// ---------------------------------------------------------------------------

/**
 * Verify a Telegram webhook request by comparing the secret token header.
 * Returns true if the tokens match.
 *
 * @param secretToken - The secret_token configured when setting the webhook.
 * @param headerToken - The value of the X-Telegram-Bot-Api-Secret-Token header.
 */
export function verifyTelegramWebhook(
  secretToken: string,
  headerToken: string | null,
): boolean {
  if (!headerToken) {
    console.error(`${LOG_TAG} Webhook verification failed: missing header token`);
    return false;
  }

  if (secretToken !== headerToken) {
    console.error(`${LOG_TAG} Webhook verification failed: token mismatch`);
    return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// 4. answerCallbackQuery
// ---------------------------------------------------------------------------

/**
 * Answer a callback query (triggered by inline keyboard button press).
 * If text is provided, the user sees a brief notification.
 * Returns true on success, false on failure.
 */
export async function answerCallbackQuery(
  queryId: string,
  text?: string,
  botToken?: string,
): Promise<boolean> {
  const token = botToken ?? getBotToken();
  if (!token) return false;

  try {
    const body: Record<string, unknown> = {
      callback_query_id: queryId,
    };

    if (text) {
      body.text = text;
    }

    const res = await fetch(apiUrl(token, "answerCallbackQuery"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resText = await res.text();
      console.error(`${LOG_TAG} answerCallbackQuery failed (${res.status}):`, resText);
      return false;
    }

    return true;
  } catch (e) {
    console.error(`${LOG_TAG} answerCallbackQuery error:`, e);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 5. editMessageText
// ---------------------------------------------------------------------------

/**
 * Edit an existing message's text.
 * Used for updating inline keyboard messages (e.g., character picker after selection).
 * Returns true on success, false on failure.
 */
export async function editMessageText(
  chatId: number | string,
  messageId: number,
  text: string,
  replyMarkup?: InlineKeyboardMarkup,
  botToken?: string,
): Promise<boolean> {
  const token = botToken ?? getBotToken();
  if (!token) return false;

  try {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text,
    };

    if (replyMarkup) {
      body.reply_markup = replyMarkup;
    }

    const res = await fetch(apiUrl(token, "editMessageText"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const resText = await res.text();
      console.error(`${LOG_TAG} editMessageText failed (${res.status}):`, resText);
      return false;
    }

    return true;
  } catch (e) {
    console.error(`${LOG_TAG} editMessageText error:`, e);
    return false;
  }
}
