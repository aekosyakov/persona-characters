// supabase/functions/_shared/chat_history.ts
//
// Pure helpers for the conversation-history load step in chat_core.ts.
// Pulled out of prepareChat (lines 740-796) so the two rules that have
// shipped wrong at least once each are pinned by tests:
//
//   decideHistoryLimit:
//     BUG: when the user changed communication style mid-conversation,
//     Claude kept reading the old reply patterns from the message
//     history and copied the previous voice — so flipping from Sarcastic
//     to Vampire still produced sarcastic Vampire replies for several
//     turns. Fix: when `user_character_styles.updated_at` is later than
//     the last assistant message, load 0 history rows ("fresh start").
//
//   transformHistoryMessage:
//     BUG: assistant photo replies with metadata.type='photo' were fed
//     to Claude as just the caption, so Claude didn't know it had sent
//     a photo at all and would re-offer to send one ("давай я сделаю
//     селфи?" right after sending one). Fix: wrap photo/secret/spontaneous
//     in `[You sent X: "caption"]` so Claude can read its own action
//     history. User-side photos get `[User sent a photo with caption: X]`.

export interface HistoryRow {
  role: string;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const FULL_HISTORY_LIMIT = 50;
const FRESH_START_LIMIT = 0;

/** How many recent messages to load for Claude. Returns 0 ("fresh start")
 *  when an active communication style was updated AFTER the last assistant
 *  message — so old replies in the wrong voice don't bleed into the new
 *  turn. Returns 50 in every other case.
 *
 *  Pure: takes timestamps, returns a number. No I/O. */
export function decideHistoryLimit(args: {
  hasActiveStyle: boolean;
  styleUpdatedAt: string | null | undefined;
  lastAssistantMessageAt: string | null | undefined;
}): number {
  if (!args.hasActiveStyle) return FULL_HISTORY_LIMIT;
  if (!args.styleUpdatedAt || !args.lastAssistantMessageAt) {
    // Style is active but we have no signals to compare → load full history.
    // This covers fresh conversations and the "first message after enabling
    // a style" case (no last assistant message yet).
    return FULL_HISTORY_LIMIT;
  }
  const styleChangedMs = new Date(args.styleUpdatedAt).getTime();
  const lastMsgMs = new Date(args.lastAssistantMessageAt).getTime();
  // NaN-safe: if either parse failed, fall back to full history rather
  // than accidentally clearing.
  if (Number.isNaN(styleChangedMs) || Number.isNaN(lastMsgMs)) {
    return FULL_HISTORY_LIMIT;
  }
  return styleChangedMs > lastMsgMs ? FRESH_START_LIMIT : FULL_HISTORY_LIMIT;
}

/** Transform a raw `messages` row into the {role, content} shape Claude
 *  consumes. Special metadata types get wrapped in self-describing prose
 *  so Claude knows what it (or the user) actually did, not just the raw
 *  caption.
 *
 *  Pure: input row → output turn. No I/O. */
export function transformHistoryMessage(m: HistoryRow): ChatTurn {
  const meta = m.metadata ?? {};
  const role = m.role === "assistant" ? "assistant" : "user";

  // Two paths save assistant photos with different metadata.type values:
  //   "photo"        — proactive (scheduled-messages)
  //   "ai_generated" — chat-stream placeholder inserted by photo_pipeline
  // Both must be wrapped, otherwise the placeholder content "[photo]"
  // leaks into Claude's history as a literal pattern, and the next turn
  // Claude pattern-matches and prefixes its reply with "[photo]" too —
  // a self-reinforcing loop that produced selfies on every chat turn for
  // unlimited-tier users (lena+alexdepijp, 26 Apr).
  if (m.role === "assistant" && (meta.type === "photo" || meta.type === "ai_generated")) {
    return { role, content: `[You sent a photo with caption: "${m.content}"]` };
  }
  if (m.role === "assistant" && meta.type === "secret") {
    return { role, content: `[You shared a personal secret: "${m.content}"]` };
  }
  if (m.role === "assistant" && meta.type === "spontaneous") {
    return { role, content: `[You sent a spontaneous message: "${m.content}"]` };
  }
  if (m.role === "user" && meta.type === "user_photo") {
    const hasCaption = m.content && m.content !== "[Photo]";
    return {
      role,
      content: hasCaption
        ? `[User sent a photo with caption: "${m.content}"]`
        : `[User sent a photo]`,
    };
  }
  return { role, content: m.content };
}

/** Take the raw `messages` query result (newest-first because the SQL
 *  used `order desc + limit`) and produce the chronologically-ordered
 *  Claude history. The reverse() is what makes the rule tested:
 *  newest-first DB → oldest-first conversation. Drop messages with
 *  empty content after transform so Claude doesn't see blank turns. */
export function buildConversationHistory(rows: HistoryRow[] | null | undefined): ChatTurn[] {
  return (rows ?? [])
    .slice() // don't mutate caller's array
    .reverse()
    .map(transformHistoryMessage)
    .filter((t) => t.content.length > 0);
}
