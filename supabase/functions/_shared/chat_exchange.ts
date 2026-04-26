// supabase/functions/_shared/chat_exchange.ts
//
// Owns the ORDER in which the three database writes that bracket a chat
// turn happen:
//
//     1. user message INSERT (unless this is a trigger / already saved)
//     2. photo pipeline (which may INSERT a placeholder messages row)
//     3. assistant message INSERT (unless empty after photo-tag strip)
//     4. conversation metadata UPDATE
//
// This used to be inlined in chat_core.ts:postProcess. The bug it caused
// was sneaky: the user message INSERT lived at the bottom of postProcess,
// AFTER processPhotoTags had already INSERTed the photo placeholder. Since
// both rows defaulted `created_at` to `now()`, the placeholder landed with
// an earlier timestamp than the user message that triggered it, and the
// photo bubble rendered ABOVE the user request in the UI.
//
// Pulling the sequence out into a function with a deps seam means we can
// test the ORDER (record callback order, assert userMessage came before
// the photo intermediate, assert assistantMessage came after) instead of
// hoping a future refactor doesn't move the lines around again.

export interface MessageRow {
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  metadata: Record<string, unknown> | null;
  tokens_used: number;
  /** Optional — only set on non-app platforms (telegram/whatsapp). */
  platform?: string;
}

export interface ConversationMeta {
  last_message_preview: string;
  last_message_at: string;
  message_count: number;
}

export interface ExchangeDeps {
  /** Insert the user message row. Called only when both
   *  `userMessage !== null` (built by caller — null = trigger or already
   *  saved during batching). */
  saveUserMessage(row: MessageRow): Promise<void>;
  /** Insert the assistant message row. Called only when
   *  `assistantMessage !== null` (null = empty after photo-tag strip;
   *  the photo placeholder itself is the visible bubble in that case). */
  saveAssistantMessage(row: MessageRow): Promise<void>;
  /** Update the conversation row's last_message_* fields. Always called. */
  updateConversation(conversationId: string, meta: ConversationMeta): Promise<void>;
}

export interface ExchangeInput {
  conversationId: string;
  /** null = skip user-message insert (trigger or batched-save). */
  userMessage: MessageRow | null;
  /** null = skip assistant insert (empty after photo-tag strip). */
  assistantMessage: MessageRow | null;
  /** Used as the conversation preview / fallback when assistant is empty. */
  conversationMeta: ConversationMeta;
  /** Async work that runs BETWEEN user-message save and assistant save —
   *  in production this is processPhotoTags (which may insert a placeholder
   *  messages row). The seam exists so the placeholder's `created_at` is
   *  guaranteed to land AFTER the user message. */
  intermediate: () => Promise<void>;
}

/**
 * Run the user → intermediate → assistant → conversation-update sequence
 * with the ordering invariant enforced. Each step is awaited before the
 * next so DB-side `now()` timestamps reflect logical order.
 */
export async function runChatExchange(
  deps: ExchangeDeps,
  input: ExchangeInput,
): Promise<void> {
  if (input.userMessage) {
    await deps.saveUserMessage(input.userMessage);
  }

  await input.intermediate();

  if (input.assistantMessage) {
    await deps.saveAssistantMessage(input.assistantMessage);
  }

  await deps.updateConversation(input.conversationId, input.conversationMeta);
}

/**
 * Build the conversation-meta payload used by [runChatExchange].
 * Pure helper — pulled out so the preview-when-empty rule (which used to
 * live as an inline ternary in postProcess) is testable.
 *
 * Rule: when the assistant text is empty (only a photo tag was generated)
 * and a photo IS being generated, the preview shows "[Photo]" — otherwise
 * the assistant text wins (with a 100-char cap so the conversation list
 * doesn't show a wall of text).
 */
export function buildConversationMeta(args: {
  assistantMessage: string;
  imageGenerating: boolean;
  newMessageCount: number;
  now: Date;
}): ConversationMeta {
  const trimmed = args.assistantMessage.trim();
  const preview = trimmed.length > 0
    ? args.assistantMessage.slice(0, 100)
    : args.imageGenerating
    ? "[Photo]"
    : args.assistantMessage.slice(0, 100);
  return {
    last_message_preview: preview,
    last_message_at: args.now.toISOString(),
    message_count: args.newMessageCount,
  };
}
