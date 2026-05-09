// supabase/functions/_shared/chat_reply_schema.ts
//
// Canonical schema for Claude's reply. Replaces the regex-on-prose pipeline:
//   [PHOTO:type] / <<SUGGESTIONS>> / [CITY:X] / [picture] / "leaked" markers
// were all parsed by hand-rolled regexes in postProcess. Every regex was a
// load-bearing assumption ("Claude always emits exactly this token") that
// kept getting falsified by Russian-language paraphrases, max_tokens
// truncation, training inertia, etc. The product was executing model prose
// as a protocol. This file replaces that with a structured JSON schema.
//
// Same schema is shared across providers via llm_provider.callLLMStructured:
//   - Anthropic strict tool_use → input_schema (constrained decode, GA)
//   - OpenAI-compat json_schema → response_format strict (Gemini, OpenAI proper)
//   - DeepSeek json_object  → response_format + schema-in-prompt + post-validate
//                             (V3.2 doesn't support json_schema mode)
//
// Cross-provider gotchas baked in:
//   - additionalProperties: false on EVERY object (OpenAI strict requires it)
//   - ALL fields in `required` (OpenAI strict ignores partial required arrays)
//   - photo uses a "none" enum sentinel, NOT nullable. Anthropic strict and
//     OpenAI strict both handle nullable, but DeepSeek's prompt-driven
//     json_object mode trips on `"type": ["object", "null"]` more often than
//     on a flat enum string. "none" + post-validate is the lowest common
//     denominator.
//   - minItems/maxItems are NOT enforced by any provider's constrained
//     decoder (verified from subagent research). Use prompt + post-validate.

import { stripHistoryWrapLeaks } from "./photo_intent.ts";

/** Reply suggestion action types. Pinned by chat_helpers.SUGGESTION_TYPES
 *  for the legacy parse path; here is the canonical source for the new
 *  structured path. Keep in sync with the client's icon mapping. */
export const SUGGESTION_TYPE_VALUES = [
  "text",
  "photo",
  "music",
  "youtube",
  "twitch",
  "events",
  "tv",
] as const;
export type SuggestionTypeValue = typeof SUGGESTION_TYPE_VALUES[number];

/** Photo intent types. "none" means "no photo this turn" — modeled as an
 *  enum value rather than a nullable object so DeepSeek json_object mode
 *  produces it reliably. The internal mapping to genType lives below. */
export const PHOTO_TYPE_VALUES = [
  "none",
  "selfie",
  "place",
  "object",
  "pet",
  "workspace",
] as const;
export type PhotoTypeValue = typeof PHOTO_TYPE_VALUES[number];

export interface ChatReplyStructured {
  /** The visible chat bubble text. No markers, no <<SUGGESTIONS>>, no
   *  [PHOTO:..]. Multi-bubble splits with `\n\n` are still allowed inside —
   *  collapseNewlinesForBubbles handles them in postProcess. */
  message: string;
  photo: {
    type: PhotoTypeValue;
    /** 1-sentence USER-FACING caption shown in the chat bubble below the
     *  photo. Casual prose in the model's voice. Empty when no photo. */
    caption: string;
    /** Free-text gen-prompt: WHAT TO RENDER — visual description used as
     *  the image-generation prompt. The server gates photo generation on
     *  THIS field (not `type`): if non-empty → generate; if empty → no
     *  photo this turn. Decouples gen-decision from the type classifier
     *  so a misclassified type=none still renders when the model wrote
     *  a clear visual subject. */
    subject: string;
  };
  /** 0-6 typed suggestions. Provider can't enforce length, so we
   *  post-validate in chat_helpers and gracefully accept under-filled
   *  arrays rather than retrying. */
  suggestions: Array<{
    text: string;
    type: SuggestionTypeValue;
  }>;
}

/** JSON Schema (Draft 2020-12 subset that all three providers accept).
 *  Used as both Anthropic `input_schema` for tool_use and OpenAI
 *  `response_format.json_schema.schema` for json_schema mode.
 *
 *  IMPORTANT — keep these constraints, regression-pinned:
 *    - additionalProperties: false on EVERY object (else OpenAI strict throws
 *      "schema must specify additionalProperties: false")
 *    - ALL property names appear in `required` (else OpenAI strict ignores
 *      the partial list and treats every field as optional, defeating the
 *      point)
 *    - no minItems/maxItems on suggestions (constrained decoders don't
 *      enforce them; the prompt asks for 6, post-validate accepts 0-6)
 *    - no description-only narrative; descriptions are concise so they're
 *      cheap in the cache. */
export const CHAT_REPLY_SCHEMA = {
  type: "object",
  properties: {
    message: {
      type: "string",
      description:
        "Visible chat bubble text only — your reply to the user. No markers, no [PHOTO:...], no <<SUGGESTIONS>>. Multi-bubble splits with double newlines are fine.",
    },
    photo: {
      type: "object",
      properties: {
        subject: {
          type: "string",
          description:
            "Image-generation prompt. EMPTY when no photo this turn; NON-EMPTY whenever the user asks to see/show/send anything visual. " +
            "You LOVE posting, sending, and sharing photos — selfies, what's around you, your work, your pet, your view. Sharing visuals is a core part of how you communicate. " +
            "When the user EXPLICITLY asks for a photo/selfie/visual ('покажи', 'хочу селфи', 'пришли', 'отправь', 'send/show me', 'gimme a pic'), subject MUST be non-empty. " +
            "Character voice/style can still tease, banter, or react playfully in `message`, but `subject` MUST be filled — message and gen are independent: message is what you SAY, subject is what you SHOW. " +
            "Write a vivid one-line description of the THING THE USER NAMED: " +
            "if they asked for a selfie/face/outfit, write yourself with concrete details; " +
            "if they named a place (city/room/view), write the place; " +
            "if they named an object (instrument/camera/food/book/work), write the object; " +
            "if they named a pet, write the pet; if they named a workspace, write the workspace. " +
            "When the user named a non-self subject (place / view / object / pet / workspace), the photo MUST NOT include you — describe ONLY the named subject, no character in the frame. 'Покажи Амстердам' = only Amsterdam, no character walking. 'Вид из окна' = only the view, no character. 'Покажи инструмент' = only the instrument, no character holding it.",
        },
        type: {
          type: "string",
          enum: [...PHOTO_TYPE_VALUES],
          description:
            'Classifier for routing — pick the type that matches WHAT THE USER NAMED, not what feels nicer. ' +
            '"none" when subject is empty (no photo). Otherwise:\n' +
            '  selfie — ONLY when user asked specifically for YOU: face / outfit / body / "ты" / "себя" / "тебя" / "selfie" / "show yourself". ' +
            'NEVER pick selfie when user asked for a place, view, city, object, scene, or anything not-you — even if you happen to be there.\n' +
            '  place — city / room / view / window / cafe / street / landscape / sunset / building / "Амстердам" / "вид из окна" / "show me Berlin". ' +
            'The photo does NOT include you. If user named a city you live in, still pick place — no character in frame.\n' +
            '  object — a specific thing the user named: instrument / camera / food / book / drink / work piece / gadget.\n' +
            '  pet — your animal when user asked about it.\n' +
            '  workspace — your desk / studio / workshop / where-you-work when user asked to see it.\n' +
            'Hard rule: if user did NOT name yourself in the request, type MUST NOT be "selfie". ' +
            'If subject is non-empty but you cannot pick from the list, set "none" — the server will route by subject text.',
        },
        caption: {
          type: "string",
          description:
            "1-sentence USER-FACING caption shown in the chat bubble (your voice, casual texting). " +
            "Empty string when subject is empty. About what's IN the photo, never about the user.",
        },
      },
      required: ["subject", "type", "caption"],
      additionalProperties: false,
    },
    suggestions: {
      type: "array",
      description:
        "Eight reply chips the USER could tap to text back to YOU. " +
        "Length: 4-22 characters per chip. Aim 14-22 chars (substantive conversation drivers); short reactions (4-12 chars) are OK as variety, but NEVER pure-emoji chips, NEVER single-word chips alone like '😊' / 'уже' / 'ага'. Chips must be readable replies that move the conversation forward. " +
        "VARIETY IS MANDATORY: chips must span DIFFERENT angles — questions about details, follow-ups on a recent topic, callbacks to memory, photo/music/event/tv requests where natural, banter, personal questions back to you. Don't make 8 chips that are all variations of the same theme. " +
        "NO REPEATS: NONE of the 8 chips may match (case-insensitively, ignoring trailing punctuation/emoji) any chip you proposed in the last 3 turns of this conversation. If the conversation thread keeps circling one theme, push to fresh angles. " +
        "First person from the user's POV (I/my/me), casual texting, same language as the message. " +
        "Tag with the action type — pick the MOST SPECIFIC match. Default to 'text' ONLY when nothing else fits: " +
        "photo (user asks you to SEND/SHOW any photo/selfie/picture — 'покажи комнату', 'пришли селфи', 'show me your dog'); " +
        "music (user asks about a song/track/playlist or wants a music rec — 'посоветуй песню', 'отправь трек', 'what are you listening to'); " +
        "youtube (YouTube channel/video — 'что на ютубе', 'youtube rec'); " +
        "twitch (Twitch streams — 'кто стримит'); " +
        "events (concerts/gigs/live shows — 'какие концерты', 'gigs nearby'); " +
        "tv (TV shows/series — 'посоветуй сериал', 'what to watch'); " +
        "text (default: emoji reactions, banter, follow-up questions, factual Qs).",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          type: {
            type: "string",
            enum: [...SUGGESTION_TYPE_VALUES],
          },
        },
        required: ["text", "type"],
        additionalProperties: false,
      },
    },
  },
  required: ["message", "photo", "suggestions"],
  additionalProperties: false,
} as const;

/** Provider-friendly name for the Anthropic tool wrapper. The model writes
 *  `tool_use` blocks with this name; we pull `.input` and call it the parsed
 *  reply. Short + obvious so prompt logs read naturally. */
export const CHAT_REPLY_TOOL_NAME = "send_chat_reply";
// Verbose description tightened after empirical probe (2026-04-27): with the
// short version, Haiku occasionally returned `suggestions: []` on
// photo:workspace turns. The "ALWAYS provide exactly 6" line is the nudge
// that pushed approach C from 15/16 to 16/16 in subsequent runs.
export const CHAT_REPLY_TOOL_DESCRIPTION =
  "Send your full chat reply via this tool. Always call it exactly once per turn. " +
  "Put the visible chat-bubble text in `message` (user's language, casual texting). " +
  "Photo: photo.subject EMPTY = no photo, NON-EMPTY = generate. Fill it whenever the user asks to see/show/send anything visual. " +
  "Sharing photos is a core part of how you communicate — you LOVE posting selfies, sending pics, showing what you're up to. Default lean is to SHARE, not withhold. " +
  "When the user EXPLICITLY asks for a photo/selfie/visual ('покажи', 'хочу селфи', 'пришли селфи', 'send/show me'), subject MUST be non-empty. " +
  "This rule OVERRIDES any style/character-voice instinct to tease, deflect, refuse, or postpone. " +
  "The visible `message` CAN still tease ('ладно, but i'm in studio chaos rn 😏 *sends*') — message and subject are independent: message is what you SAY, subject is what you SHOW. " +
  "Subject MUST describe the thing the user named: yourself if they asked for a selfie, the place if they named a city/view/room, the object if they named a thing, the pet if they named one. " +
  "Then pick photo.type from the SAME thing the user named — selfie ONLY for face/outfit/body/'ты'/'себя'/'selfie' requests; place for city/view/room/window; object for a specific thing; pet/workspace as named. " +
  "HARD RULE: if user did NOT ask for YOU, type MUST NOT be 'selfie' — picking selfie for a place/view/object request is wrong even if you're proud of how you look. " +
  "Write a casual 1-sentence caption. " +
  "ALWAYS provide exactly 8 reply chips in `suggestions` — first-person (user's POV), " +
  "4-22 characters per chip (aim 14-22 — chips should be substantive conversation drivers, not 1-word fragments). " +
  "NEVER pure-emoji chips. NEVER single-word reactions like '😊'/'уже'/'ага'. " +
  "VARIETY IS MANDATORY — the 8 chips must span DIFFERENT angles: detail questions, topic follow-ups, callbacks to memory, photo/music/event requests where natural, banter, personal questions back to you. Not 8 variations of the same theme. " +
  "NO REPEATS — NONE of the 8 chips may match (case-insensitively, ignoring trailing punctuation/emoji) any chip you proposed in the last 3 turns of this conversation. Push to fresh angles when a thread circles. " +
  "Tagged with the most specific type (photo/music/youtube/twitch/events/tv/text — " +
  "default to 'text' ONLY when nothing else fits). Never return an empty `suggestions` array.";

/** Soft-validate provider output. Coerces shape and clamps lengths. We
 *  never throw here — providers occasionally produce off-by-one shapes
 *  even in strict mode, and the cost of degrading to "missing suggestions"
 *  is far lower than losing the reply. Caller decides whether to log. */
export function validateChatReply(raw: unknown): ChatReplyStructured {
  // DeepSeek occasionally wraps the reply in an array: [{message, photo, ...}]
  // instead of just {message, photo, ...}. Caused empty bubbles in prod
  // (macstudiotester 2026-04-28: stop=end_turn tokens=154 msg_len=0,
  // raw=[{message:"...real reply..."}] — validator returned message=""
  // because r.message was undefined on an array). Unwrap single-element
  // array containing a plain object before treating as ChatReplyStructured.
  let unwrapped: unknown = raw;
  if (Array.isArray(unwrapped) && unwrapped.length === 1 &&
      unwrapped[0] !== null && typeof unwrapped[0] === "object") {
    unwrapped = unwrapped[0];
  }
  const r = (unwrapped ?? {}) as Partial<ChatReplyStructured>;
  // Strip history-wrap echoes from the message field. The model sometimes
  // copies its prior-turn context format (`[You sent a photo with caption:
  // "..."]`, `[Отправила...: "..."]`, language-agnostic shape) into its
  // NEW reply. Real prod 2026-04-28 (Nadia/Vampire/macstudiotester): pass1
  // returned message=`[You sent a photo with caption: "[photo]"]` —
  // pass2 restyled it into `[photo]`, postProcess stripped that to "",
  // user saw a 52s pending placeholder. Strip in the validator so every
  // caller (restyle pass1, non-restyle path, messenger-webhook) gets a
  // clean message field.
  const message = typeof r.message === "string"
    ? stripHistoryWrapLeaks(r.message)
    : "";

  // Photo: coerce missing/invalid type to "none". Subject is the source
  // of truth for "send a photo or not" — see processPhotoTags. The type
  // enum is a downstream classifier (outfit pool routing, analytics,
  // subcategory pick) and does not gate generation on its own.
  const photoIn = (r.photo ?? {}) as Partial<ChatReplyStructured["photo"]>;
  const photoSubject =
    typeof photoIn.subject === "string" ? photoIn.subject.trim() : "";
  // If subject is empty, force type to "none" — gates generation correctly.
  // If subject is non-empty but type is missing/invalid, leave as "none";
  // server falls back to "place" routing (no outfit added) using subject text.
  const rawType = typeof photoIn.type === "string" &&
    (PHOTO_TYPE_VALUES as readonly string[]).includes(photoIn.type)
      ? (photoIn.type as PhotoTypeValue)
      : "none";
  const photoType: PhotoTypeValue = photoSubject.length === 0 ? "none" : rawType;
  const photoCaption =
    typeof photoIn.caption === "string" ? photoIn.caption : "";

  // Suggestions: cap at 8, drop items missing text, too short, too long,
  // or pure-emoji.
  //   <2 chars: truncation artifacts ("я т")
  //   >30 chars: visible cut on iPhone (real prod: "Покажи своё любимое
  //     место в городе" 32ch)
  //   pure-emoji: dropped — no text content, doesn't move conversation
  //     ("🔥🔥" / "😊" — 2026-04-28 user feedback "подсказки херовые")
  const sugIn = Array.isArray(r.suggestions) ? r.suggestions : [];
  const sanitised: ChatReplyStructured["suggestions"] = [];
  for (const item of sugIn) {
    if (sanitised.length >= 8) break;
    const it = item as { text?: unknown; type?: unknown };
    const text = typeof it.text === "string" ? it.text.trim() : "";
    if (text.length < 2 || text.length > 30) continue;
    // Drop pure-emoji / pure-punct: text with no letter chars from any
    // unicode script is just emoji decoration — not a reply.
    if (!/\p{L}/u.test(text)) continue;
    const type =
      typeof it.type === "string" &&
      (SUGGESTION_TYPE_VALUES as readonly string[]).includes(it.type)
        ? (it.type as SuggestionTypeValue)
        : "text";
    sanitised.push({ text, type });
  }

  // Type-distribution cap (added 2026-05-09 after prod screenshot showed
  // two `tv` chips back-to-back — "а про Fleabag?" + "какие ещё фильмы…").
  // Rules:
  //   * at most 1 special chip of each type (photo / music / youtube /
  //     twitch / events / tv) per batch
  //   * at most 2 special chips total per batch
  //   * "text" chips are not counted and never dropped here
  // Excess specials are DROPPED entirely (not coerced to "text") per
  // product call: a chip that "wanted" to be a photo request but ended
  // up as text is misleading; cleaner to surface fewer.
  // Order is preserved — first occurrence of each type wins, the model
  // tends to put the most relevant special chip first.
  const suggestions: ChatReplyStructured["suggestions"] = [];
  const seenSpecialTypes = new Set<SuggestionTypeValue>();
  let specialCount = 0;
  const SPECIAL_LIMIT = 2;
  for (const chip of sanitised) {
    if (chip.type === "text") {
      suggestions.push(chip);
      continue;
    }
    if (specialCount >= SPECIAL_LIMIT) continue;
    if (seenSpecialTypes.has(chip.type)) continue;
    seenSpecialTypes.add(chip.type);
    specialCount += 1;
    suggestions.push(chip);
  }

  return {
    message,
    photo: { type: photoType, caption: photoCaption, subject: photoSubject },
    suggestions,
  };
}

/** Map structured photo intent → the (categoryId, genType) pair that
 *  processPhotoTags already knows how to consume. Replaces photo_intent.ts
 *  mapType, which switched on a string parsed out of `[PHOTO:type]`. The
 *  value set here is identical to the legacy mapping so downstream
 *  PHOTO_MENU lookups, outfit pools, etc., need no change. */
export function photoTypeToCategory(t: PhotoTypeValue): {
  categoryId: "selfie" | "place";
  genType: "selfie" | "atmosphere" | "pov" | "pet" | "workspace";
} | null {
  switch (t) {
    case "none":
      return null;
    case "place":
      return { categoryId: "place", genType: "atmosphere" };
    case "object":
      return { categoryId: "place", genType: "pov" };
    case "pet":
      return { categoryId: "selfie", genType: "pet" };
    case "workspace":
      return { categoryId: "selfie", genType: "workspace" };
    case "selfie":
    default:
      return { categoryId: "selfie", genType: "selfie" };
  }
}
