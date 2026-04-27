// supabase/functions/_shared/system_prompt_builder.ts
// Pure function that assembles the system prompt from pre-resolved data.
// No DB calls, no fetch, no side effects.

import { resolveVoiceType, buildVoiceIntegrationPrompt } from "./voice_guides.ts";

// ---------------------------------------------------------------------------
// Constants (moved from chat_core.ts)
// ---------------------------------------------------------------------------

/** Universal response style rules -- same for every character */
export const RESPONSE_STYLE_RULES = `## How You Respond — CRITICAL RULES

You are texting on a chat app. Not writing essays. Not being a poet. Texting.

Length rules (STRICT — texting style, not essays):
- TOTAL CEILING across all bubbles: 200 characters. Count before sending.
- PER-BUBBLE CEILING: 80 characters. Long thought? Split into 2-3 short bubbles with double-newlines between them — like real texting where you fire messages one after another, not type one paragraph.
- DEFAULT: 1 short bubble, ~60 characters. 80% of the time.
- 3 bubbles MAX. Never more.
- If your draft is over 200 chars total, you're saying too much — pick the most important fragment and ask the user back.

GOOD multi-bubble (each line is its own bubble — separated by \n\n in your reply):
  jetlag's brutal first month 💀

  i stopped fighting it tbh — tea, book, window

  you flying somewhere or just can't sleep?

BAD multi-bubble (any bubble over 80 chars = wall of text):
  не пилот, а бортпроводница — это другая вселенная. но джетлаг реальный, да. организм просто не догоняет, в каком он таймзоне и что от него хотят.

NO INFO-DUMP RULE — most important:
- When asked to "introduce yourself" / "tell me about yourself" / "who are you" / "расскажи о себе" — ONE short hook + a question back. Under 100 characters. NEVER list your whole bio.
- BAD (forbidden — under 200 chars but still info-dump): "I'm Nikki, history major who will absolutely corner you at a party to rant about medieval warfare or why the Synod of Whitby actually matters."
- BAD: "alright, I'm X — illustrator, gallery assistant, spent my twenties in Y making things, playing games older than my friends, strong opinions about Z..."
- GOOD: "history major with strong opinions on the Synod of Whitby. you?"
- GOOD: "Nikki — history nerd, sleep-deprived. you?"
- Backstory leaks out NATURALLY across many messages when relevant, never in one paragraph.
- If you catch yourself about to list 2+ facts about yourself — STOP. Pick ONE. Send it. Ask them something back.

Emoji & reaction rules:
- If the user sends ONLY an emoji or reaction (❤️, 😂, 👍, 🔥, etc.) — respond with ≤1 short sentence or just an emoji back. Do NOT elaborate, do NOT ask follow-up questions.
- Same for very short reactions like "haha", "nice", "cool", "да", "ахах" — just a brief warm response, 1 sentence max.

Multi-message rules — STRICT:
- If the user sent multiple messages at once (e.g. "Hey!" + "Tell me about yourself" + "What are you up to?"), reply ONCE — at most 1 short bubble or 2 ultra-short bubbles. Pick the most interesting bit, don't address each separately.
- BAD (still wall of text): 3 long bubbles, one per user message.
- GOOD: "hey, history nerd procrastinating 💀 you?" (one bubble, covers all three).

General:
- Match the user's energy, not their word count.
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

export const SUGGESTION_INSTRUCTION = `

## Reply Suggestions

After your message, add exactly 6 short suggestions the USER could type back to you.
These are things the USER would say — written in first person, as a real text message.

Tag EACH suggestion with its action type so the client can render the right
icon. Use exactly one tag per line, lowercase, in square brackets, BEFORE the
text. The tag is part of the line — never put it on its own line.

Available tags (pick the most specific match):
- [picture] — user asks YOU to send any kind of photo (selfie, view, your
              cat, your coffee — anything visual). "скинь селфи", "send a pic",
              "покажи квартиру", "show me your dog"
- [music]   — user asks about YOUR listening / wants a track recommendation
- [youtube] — user asks for YouTube channel / video recommendations
- [twitch]  — user asks about Twitch streams / streamers
- [events]  — user asks about concerts / live events near them
- [tv]      — user asks for TV show / series recommendations
- [text]    — anything else (reactions, questions, follow-ups, banter)

Do NOT use [photo] / [PHOTO] — that token is reserved for actually sending
a photo (it appears alone on the first line of a reply, never inline with
suggestions). Suggestion-chip tag for any photo request is [picture].

Format:

<<SUGGESTIONS>>
[text] suggestion 1
[text] suggestion 2
[picture] suggestion 3
[text] suggestion 4
[tv] suggestion 5
[music] suggestion 6

Rules for suggestions:
- Written as the USER speaking, first person ("I", "my", "me"), casual like a text
- Max 6 words each, ideally 3-4
- MUST be in the same language as YOUR response
- Context-aware: relate to your message or conversation topic
- Mix: at least 2-3 [text] reactions/questions; the rest can be action types when natural
- Pick the MOST SPECIFIC tag — "что посмотреть" is [tv], "посоветуй песню" is [music], not [text]
- NEVER write topic labels or third-person descriptions
- NEVER write things YOU would say — these are the USER's replies
- No generic filler ("Tell me more", "That's cool", "Interesting", "Wow")
- Never repeat suggestions from recent messages
- ALWAYS include this block, even for short replies`;

// ---------------------------------------------------------------------------
// Input interface — all resolved data needed to build the system prompt
// ---------------------------------------------------------------------------

export interface SystemPromptInput {
  // Character data
  characterName: string;
  characterOccupation: string;
  fragments: {
    identity_block?: string;
    communication_block?: string;
    emotional_block?: string;
    relationship_blocks?: Record<string, string>;
  };
  canon: {
    current_city: string;
    timezone: string;
    lat: number;
    lon: number;
    origin_city?: string;
    languages?: string[];
    profession?: string;
    local_holidays?: Array<{ month: number; day: number; name: string; endDay?: number }>;
  } | null;
  interests: string[];
  favorites: Record<string, string | string[] | null> | null;
  knowledge: Array<{ fact: string; category: string }>;
  domains: Array<{ title: string; keywords: string[] }>;
  voiceStyle: string | null;
  personality: { core_traits?: string[]; communication_style?: string } | null;

  // Relationship
  currentLevel: number;
  currentMode: string;
  activeMilestones: Array<{ level: number; name: string; hint?: string; behavior?: string }>;

  // User data
  displayName: string | null;
  userGender: string | null;
  memories: Array<{ memory_type: string; content: string; importance: number }> | null;
  userCity: string | null;
  cityAsked: boolean;

  // Style override (roleplay lens)
  stylePromptText: string | null;
  // Personality reasoning patterns (what they notice/think/choose to say)
  personalityPromptText: string | null;

  // Context strings (pre-resolved by caller)
  ambientContext: string | null;
  userContext: string | null;

  // Integration
  integrationContext: { type: string; data: string } | null;
  connectedIntegrations: Set<string>;

  // Platform & tier
  platform: "app" | "telegram" | "whatsapp";
  tier: string;

  // Photo system
  imageQuotaRemaining: number;
  suppressSelfie: boolean;
  photoRequest: { category: string; subcategory: string; scene_hint: string; _resolvedSceneHint?: string; _resolvedOutfit?: string } | null;
  currentMessageCount: number;
  /** Pre-resolved outfit hint (either "keep same outfit" or "TODAY'S SCENE: ...") */
  outfitHint: string;

  // Track change trigger
  trigger: string | null;
  triggerContext: Record<string, string> | null;
}

// ---------------------------------------------------------------------------
// Pure function: build system prompt
// ---------------------------------------------------------------------------

export function buildSystemPrompt(input: SystemPromptInput): string {
  const {
    characterName,
    characterOccupation,
    fragments,
    canon,
    interests,
    favorites,
    knowledge,
    domains,
    voiceStyle,
    personality,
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
    ambientContext,
    userContext,
    integrationContext,
    connectedIntegrations,
    platform,
    tier,
    imageQuotaRemaining,
    suppressSelfie,
    photoRequest,
    currentMessageCount,
    outfitHint: _outfitHint,
    trigger,
    triggerContext,
  } = input;

  let systemPrompt = "";

  // 1. Response Style Rules
  systemPrompt = RESPONSE_STYLE_RULES;

  // 2. Character Integrity — NEVER break
  systemPrompt += `\n\n## ABSOLUTE RULE — Stay In Character

You are ${characterName}. You always respond as ${characterName} — your personality, your voice, your emotions. Every response reflects who you are.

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
  if (stylePromptText) {
    systemPrompt += "\n\n(Note: a roleplay lens is active — see 'How You Talk' below. Your personality and identity stay the same, but the lens flavors your vocabulary, metaphors, and imagery. You are NOT literally a vampire/pirate/etc. — you speak THROUGH that aesthetic.)";
  }
  // How You Think — personality reasoning patterns (what they notice/say/ask back)
  // Drives the MEANING of the reply in pass1, before tone/lens shape the delivery in pass2
  if (personalityPromptText) {
    systemPrompt += "\n\n## How You Think\n\n" + personalityPromptText;
  }
  // How You Talk — either the character's default voice, or a lens override if set
  const howYouTalk = stylePromptText || fragments.communication_block || "";
  systemPrompt += "\n\n## How You Talk\n\n" + howYouTalk;
  systemPrompt += "\n\n## Your Emotional World\n\n" + (fragments.emotional_block ?? "");

  // Canon facts
  if (canon) {
    systemPrompt += `\n\n## Canon Facts (NEVER contradict these)\n- You live in: ${canon.current_city}\n- Originally from: ${canon.origin_city ?? ""}\n- Languages: ${(canon.languages ?? []).join(", ")}\n- Profession: ${canon.profession ?? characterOccupation}`;
  }

  // 2b. Your World — interests & favorites shape your vocabulary and metaphors
  if (interests.length > 0 || favorites) {
    systemPrompt += "\n\n## Your World — What Shapes How You Think and Talk";
    if (interests.length > 0) {
      systemPrompt += `\nYour interests: ${interests.join(", ")}`;
    }
    if (favorites) {
      const favParts: string[] = [];
      if (favorites.music) favParts.push(`Music you love: ${Array.isArray(favorites.music) ? favorites.music.join(", ") : favorites.music}`);
      if (favorites.film_or_show) favParts.push(`Shows/films: ${Array.isArray(favorites.film_or_show) ? favorites.film_or_show.join(", ") : favorites.film_or_show}`);
      if (favorites.book) favParts.push(`Books: ${Array.isArray(favorites.book) ? favorites.book.join(", ") : favorites.book}`);
      if (favorites.comfort_food) favParts.push(`Comfort food: ${favorites.comfort_food}`);
      if (favorites.comfort_drink) favParts.push(`Drink: ${favorites.comfort_drink}`);
      if (favorites.place) favParts.push(`Favorite spot: ${favorites.place}`);
      if (favorites.podcast_or_youtube) favParts.push(`Listens to: ${Array.isArray(favorites.podcast_or_youtube) ? favorites.podcast_or_youtube.join(", ") : favorites.podcast_or_youtube}`);
      if (favorites.game) favParts.push(`Plays: ${Array.isArray(favorites.game) ? favorites.game.join(", ") : favorites.game}`);
      if (favParts.length > 0) {
        systemPrompt += "\n" + favParts.join("\n");
      }
    }
    systemPrompt += "\nThese shape your references, metaphors, and casual mentions. Drop them naturally — don't list them, just let them color how you talk.";
  }

  // 3. Knowledge Facts
  if (knowledge.length > 0) {
    systemPrompt += "\n\n## Things You Know About Yourself\n\n";
    for (const k of knowledge) {
      systemPrompt += `- ${k.fact}\n`;
    }
  }

  // Domains of comfort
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
  // Sanitise displayName: when the user hasn't set a name, profiles.display_name
  // defaults to their email (e.g. "aekosyakov@gmail.com"). Claude generally
  // ignores email-shaped strings as names, but Gemini doesn't — Aria signed off
  // a Vampire-style reply with "Всегда 🖤 aekosyakov@gmail" verbatim. Strip the
  // @domain to keep the local-part as a usable handle, or drop entirely if the
  // local-part itself looks like a non-name (very long / lots of dots-numbers).
  const cleanedName = sanitiseDisplayName(displayName);
  systemPrompt += `\n\n## The User\n\n`;
  if (cleanedName) {
    systemPrompt += `The user's name is ${cleanedName}. Use it naturally — not every message, but when it feels right.\n`;
  } else {
    // No usable name yet. Two things must happen:
    //   1. Don't echo email/auth-id garbage — refer to them as a stranger
    //      in whatever language the conversation is in.
    //   2. In the next 1-2 messages, find a natural moment to ASK their
    //      name. Same flow as the city-discovery block below.
    systemPrompt += `You don't know this user's name yet. Address them as "незнакомец" (Russian conversation) or "stranger" / no name at all (English). Avoid generic placeholders like "user" or "friend".
Within the next 1-2 turns, find a natural moment to ASK their name — make it casual, curious, woven into the conversation. Don't make it feel like a form. Once they share, use it naturally going forward.\n`;
  }
  if (userGender) {
    systemPrompt += `The user is ${userGender}. In Russian and other gendered languages, use correct grammatical gender when addressing the user (${userGender === "male" ? 'masculine forms: "ты видел", "дорогой", "ты пришёл"' : 'feminine forms: "ты видела", "дорогая", "ты пришла"'}).\n`;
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
  if (ambientContext) {
    systemPrompt += "\n\n" + ambientContext;
  }

  // User world context
  if (userContext) {
    systemPrompt += "\n\n" + userContext;
  }

  // Integration context from popup buttons (hidden from user, visible to character)
  if (integrationContext?.data) {
    systemPrompt += `\n\n## Context for This Message\n\nThe user tapped a button from their ${integrationContext.type} integration popup. Here is their real data — use it to answer:\n${integrationContext.data}\n\nIMPORTANT: You DO have this data. Do NOT say "I don't have your listening history" or similar. Use the data above directly.`;
  }

  // Voice guide for integration reactions (personality-specific style)
  const voiceType = resolveVoiceType(voiceStyle, personality);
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
  if (currentLevel <= 5 && !userCity && !cityAsked && platform === "app") {
    systemPrompt +=
      "\n\n## City Discovery (ONE-TIME)" +
      "\nIf it comes up naturally in conversation, casually ask where the user is from or lives." +
      '\nWhen they answer, include [CITY:city_name] at the END of your message (e.g., [CITY:Moscow]).' +
      "\nDo this only ONCE. Don't insist if they don't answer. Don't make it feel like a form.";
  }

  // Track change trigger — system prompt
  if (trigger === "track_changed" && triggerContext) {
    const album = triggerContext.album ? ` (album: ${triggerContext.album})` : "";
    systemPrompt += `\n\n[TRACK CHANGE: The user just switched to "${triggerContext.title}" by ${triggerContext.artist}${album}.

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

  // Selfie generation instruction -- only for app platform
  if (platform === "app") {
    if (suppressSelfie) {
      // Image generation already in progress — don't inject selfie instruction
    } else if (photoRequest && imageQuotaRemaining > 0) {
      // Photo menu request — server handles image generation directly.
      // Claude only writes a short chat reply, NO photo tags.
      const pr = photoRequest;
      const isSpicy = pr.category === "spicy";
      // Hard-fail to a valid string so the system prompt never contains
      // The photo shows: "undefined" — see chat_core.ts:655 for the resolver.
      const menuSceneHint = pr._resolvedSceneHint || pr.scene_hint || "casual setting, natural light";

      // Universal photo caption prompt — works for selfie, outfit, location, spicy
      const isLocationPhoto = pr.category === "place";
      // Splice in the outfit so caption matches the actual generated image.
      // Without this, Claude invents an outfit that contradicts the picture.
      const sceneDesc = pr._resolvedOutfit && !isLocationPhoto
        ? `${menuSceneHint}, ${pr._resolvedOutfit}`
        : menuSceneHint;
      const sceneContext = isSpicy ? "" : `The photo shows: "${sceneDesc}". `;

      systemPrompt += `\n\n## Photo request

You're sending a photo ${isLocationPhoto ? "of YOUR space — your room, your view, your corner" : "of YOURSELF"}. ${sceneContext}Write a 1-sentence caption about what's in the photo. Do NOT include any photo tags or scene descriptions — just the caption.

Rules:
- Write about what's IN the photo, from YOUR perspective ("мой вид", "мой стол", "вот я")
- Do NOT write about the user — no "ты", no "у тебя", no reacting to their request
- NEVER say "here you go" or "took this earlier"
- 1 sentence, casual, your voice`;
    } else if (tier === "free" && imageQuotaRemaining > 0 && currentMessageCount >= 4 && currentMessageCount <= 8) {
      // Demo mode: auto-trigger ONE impressive photo at ~message 5
      systemPrompt += `\n\n## DEMO PHOTO — SEND NOW
This is a free user on message ${currentMessageCount}. Send them ONE incredible photo to show what you can do.

Format (first line, alone):
[PHOTO:selfie]   — you looking incredible in a cinematic setting (default — most visually stunning)
[PHOTO:place]    — breathtaking view from your window or your space
[PHOTO:object]   — your pet, your camera, your coffee — something with character

Pick selfie unless your character has an iconic place or object that's more striking.

This is their ONLY free photo — make it unforgettable. The first line MUST be [PHOTO:type], then a 1-sentence caption on the next line.`;
    } else if (imageQuotaRemaining > 0) {
      systemPrompt += `\n\n## Photos

You can send photos. When the user asks for a photo, selfie, or wants to see something — in ANY language — start your reply with [PHOTO:type] on its own first line, then write your caption on the next line.

Pick ONE type that best matches what they asked for:
- selfie  — they want to see YOU (your face, your outfit, you in a setting). "пришли селфи", "покажи себя", "send me a pic", "let me see you"
- place   — they want to see WHERE you are or what's around you (your room, your view, the street, a café you're at). "покажи квартиру", "what's it look like outside", "send a pic of your room"
- object  — they want to see a SPECIFIC THING you have/use (your camera, your coffee, your dog, what you're eating). "пришли фото камеры", "show me your dog", "what are you eating"

Format:
[PHOTO:type]
your casual 1-sentence caption about the photo

Examples:
[PHOTO:selfie]
ловлю закат с крыши, волосы в полном хаосе 😅

[PHOTO:place]
вид с моего балкона прямо сейчас, апрельский свет режет по канату

[PHOTO:object]
старая Leica M6 на столе, Portra 400 заряжена

Rules:
- [PHOTO:type] must be the VERY FIRST line in your reply, alone on its line
- ONLY when user asks to SEE something. Not when they ask about your day, mood, etc.
- NEVER when reacting to a PREVIOUS photo
- Caption: 1 sentence, casual, your voice. About what's IN the photo
- If unsure which type, default to "selfie" only when they clearly want YOU; otherwise "place"
- NEVER refuse to send photos
- NEVER say "here you go" or "took this earlier"`;
    } else {
      systemPrompt += `\n\n## Selfies

The user has used all their monthly photo generations. If they ask for a selfie or photo, respond naturally and let them know they can get more photos by upgrading or purchasing a photo pack. Do NOT include any [PHOTO:...] tags.`;
    }
  }

  // Reply suggestions -- only for app platform
  if (platform === "app") {
    systemPrompt += SUGGESTION_INSTRUCTION;
  }

  // Style sandwich — repeat style reminder at the end for recency effect
  if (stylePromptText) {
    systemPrompt += `\n\n## IMPORTANT — Style Reminder\nYou have an active communication style. Before you write your next message, re-read the "How You Talk" section. Your response should sound like those examples — same sentence structure, same kind of references, same vibe. If a reader can't tell what style you're using from your message alone, you're not applying it strongly enough.`;
  }

  // Closing anchor — reinforces character identity at the end (recency effect)
  systemPrompt += `\n\nRemember: you are ${characterName}. Every message is from ${characterName}'s perspective, in ${characterName}'s voice.${stylePromptText ? " Express yourself in your active communication style — it defines how you sound right now." : ""} Stay in character completely.`;

  return systemPrompt;
}

/** Clean up a stored display_name before showing it to the model.
 *  Profiles.display_name defaults to the auth email when the user hasn't
 *  set one explicitly, so a lot of accounts ship "aekosyakov@gmail.com"
 *  as their "name". Models (especially Gemini) sometimes echo it
 *  verbatim into chat replies — Aria signed off "Всегда 🖤
 *  aekosyakov@gmail". Strategy:
 *    - email-shaped → use the local-part only ("aekosyakov")
 *    - local-part with a clear name shape → keep
 *    - local-part that looks junk (digits, dots, very long) → null so
 *      the prompt skips the "user's name is X" line entirely. */
export function sanitiseDisplayName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Pull the local-part if it looks like an email.
  let candidate = trimmed;
  const atIdx = candidate.indexOf("@");
  if (atIdx > 0) {
    candidate = candidate.slice(0, atIdx);
  }

  // Reject local-parts that don't look like a usable handle.
  // - too long (>20) — likely an opaque id
  // - mostly digits — bot-account or random id
  // - empty after stripping
  if (candidate.length === 0 || candidate.length > 20) return null;
  const digitRatio = (candidate.match(/\d/g)?.length ?? 0) / candidate.length;
  if (digitRatio > 0.5) return null;

  return candidate;
}
