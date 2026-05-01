// supabase/functions/_shared/restyle_pipeline.ts
// Two-pass restyle pipeline extracted from chat_core.ts processChatStreaming.
// Pass 1: non-streaming Claude call (Haiku) to get raw response
// Pass 2: streaming Claude call (Sonnet) to restyle in communication style

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
// (image_gen imports removed — generation now happens in generate-photo
//  edge function, fired by processPhotoTags via fetch.)
import type { PhotoTag } from "./selfie_tags.ts";
import { callLLM as _callLLM, callLLMStructured, StructuredOutputError } from "./llm_provider.ts";
import type { ChatReplyStructured } from "./chat_reply_schema.ts";
void _callLLM;

/** Same floor as in chat_core. 2500 to fit Cyrillic in JSON envelope —
 *  Russian is ~2-3× more expensive per char in BPE tokenizers, and 1500
 *  was still truncating mid-6th-suggestion on Gemini. */
const STRUCTURED_MAX_TOKENS_FLOOR = 2500;

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;
const ATLAS_API_KEY = Deno.env.get("ATLAS_API_KEY") ?? "";

// Restyle model config — Opus for best quality, DeepSeek as cheap fallback
const RESTYLE_PROVIDER = "anthropic" as "anthropic" | "deepseek";
const RESTYLE_ANTHROPIC_MODEL = "claude-opus-4-6";
const _RESTYLE_DEEPSEEK_MODEL = "deepseek-ai/deepseek-v3.2";
const RESTYLE_API_URL = "https://api.atlascloud.ai/v1/chat/completions";

// ---------------------------------------------------------------------------
// Style → photo atmosphere map
// ---------------------------------------------------------------------------

export const STYLE_PHOTO_VIBES: Record<string, string> = {
  vampire: ", gothic mood, dark elegant tones, candlelight or moonlight, pale skin",
  mafia: ", Italian cinema lighting, warm shadows, classic elegance",
  samurai: ", zen minimalism, Japanese aesthetic, clean composition, muted earth tones",
  pirate: ", nautical textures, weathered wood, ocean tones, adventurous",
  "film noir": ", film noir lighting, high contrast shadows, moody black and white feel",
  cowboy: ", warm desert tones, golden hour, rustic western textures",
  shakespeare: ", Renaissance aesthetics, theatrical dramatic lighting, rich fabrics",
  royalty: ", regal setting, gold accents, luxurious fabrics, palace atmosphere",
  rockstar: ", stage lighting, rebellious edge, leather and neon",
  anime: ", anime-inspired soft lighting, vibrant colors, expressive",
  yoda: ", mystical swamp glow, ancient wisdom atmosphere, green tones",
  detective: ", moody investigative atmosphere, dim office light, evidence board behind",
  bollywood: ", vibrant Bollywood colors, warm golden light, dramatic beauty",
  nerd: ", geeky cozy setting, screen glow, collectibles visible",
  boss: ", corporate power aesthetic, clean modern office, sharp lighting",
  mentor: ", wise warm atmosphere, study or library setting, thoughtful lighting",
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StyleRestyleData {
  styleName: string;        // Primary style driving pass2 restyle (tone if set, else roleplay)
  styleDescription: string;
  examplePool: string[];    // Examples from the primary style
  characterVoice: string;
  baseVoiceExamples: string[];
  characterInterests: string;
  characterGender: string;
  userGender: string | null;
  characterName?: string;
  personalityType?: string;
  // Two-axis style picks (either/both can be null)
  toneName?: string;
  toneDescription?: string;
  lensName?: string;
  lensDescription?: string;
}

// Clichés to explicitly ban per roleplay/lens style — these are the phrases models overuse
const LENS_CLICHE_BAN: Record<string, string> = {
  vampire: "Dracula, Nosferatu, \"400/500 years old\", \"sleeping in a coffin\", literal blood-drinking, \"children of the night\", defaulting to \"приходи после заката\" / \"come after sunset\" every reply — vary the ask. ALSO BAN — old 'centuries-old vampire describing a city' tropes that produce identical photo captions for every character: \"this city remembers everything\" / \"Берлин помнит всё\" / \"город помнит всё\" / \"I've seen this place change\" / \"this place has soul\" / \"the night/city dances\" / \"streets that have witnessed centuries\" — these are the #1 caption-leak phrases across users; pick concrete sensory details (a specific smell, a specific corner, a specific person) instead of city-personification metaphors",
  pirate: "\"arrr\" / \"aye\" in every sentence, forced accent, buried treasure, peg-leg jokes, \"ye scurvy dog\"",
  samurai: "\"honor above all\", \"ancient path\", literal bushido lectures, \"my katana\" in every reply",
  cowboy: "\"partner\" in every message, \"yeehaw\", \"rustlin'\", sunset clichés",
  noir: "\"dame\" / \"broad\", always raining, \"I got a bad feeling\", making every reply feel like a police report / investigation log — noir is mood, not paperwork",
  mafia: "\"forget about it\" every message, \"gabagool\" every message, literal Don speeches",
  detective: "\"elementary\", overusing \"suspect\" / \"evidence\", trench coat mentions",
  yoda: "\"hmm\" on every line, \"the Force\" in every sentence, constant inversion to the point of parody",
  royalty: "\"peasant\", constant \"one\", repeated \"I shall\" / \"thou\", bureaucratic court-speak — royalty is elegant, not administrative",
  rockstar: "\"baby/детка\" in every message, 🎸 emoji spam, generic tour-bus talk without specifics",
  anime: "\"b-baka\" every reply, overuse of \"senpai\", \"UwU\", catchphrase spam",
  astrology: "Lecturing on the chart unprompted, constant \"it's in my chart\", \"the universe\" fluff",
  bollywood: "\"mere jaan\" every message, generic \"dil\" / \"pyaar\" without context",
  boss: "LinkedIn-guru speak, \"synergy\" / \"bandwidth\" in every reply, constant corporate jargon",
  mentor: "\"you got this\", empty motivation, constant \"believe in yourself\"",
  nerd: "excessive \"actually\" / \"well ackchyually\", same emoji every reply, cringe over-explaining",
  gen_z: "\"slay\" in every reply, \"it's giving\" every reply, \"delulu\" every reply, stacking 5+ slang words in one sentence",
  flirty: "\"are you sure?\" / \"а ты уверен?\" every reply, 😏 in every reply, \"mmm/hmm\" opener every time",
  poet: "forcing rhyme when meaning breaks, overly ornate vocabulary, Shakespearean archaic words",
};

/** Minimal subset of PreparedChat needed by the restyle pipeline */
export interface RestylePreparedChat {
  supabase: SupabaseClient;
  userId: string;
  conversationId: string;
  characterId: string;
  systemPrompt: string;
  conversationHistory: Array<{ role: string; content: string | unknown[] }>;
  model: string;
  maxTokens: number;
  tier: string;
  imageQuotaRemaining: number;
  imageQuotaLimit: number;
  visualIdentity: Record<string, string> | null;
  photoRequest?: { category: string; subcategory: string; scene_hint: string; _resolvedSceneHint?: string };
  styleRestyle: StyleRestyleData;
  userMessageAlreadySaved: boolean;
  // Pass-through fields needed by postProcess
  [key: string]: unknown;
}

export interface RestyleResult {
  conversationId: string;
  anthropicStream: ReadableStream<Uint8Array>;
  postProcess: Promise<unknown>;
}

function buildPass2UserContent(userMessage: string, draft: string): string {
  const trimmedUser = userMessage.trim();
  if (!trimmedUser) return draft;
  return `User said: "${trimmedUser}"\n\nDraft idea/intent to convey: "${draft}"\n\nReply to the user in style.`;
}

/** Error class for API failures — mirrors ChatCoreError shape */
class RestyleError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: Record<string, unknown>,
  ) {
    super(JSON.stringify(body));
    this.name = "RestyleError";
  }
}

// ---------------------------------------------------------------------------
// Main pipeline
// ---------------------------------------------------------------------------

/**
 * Execute the two-pass restyle pipeline:
 *   Pass 1: Non-streaming Claude call to get raw character response
 *   Pass 2: Streaming Claude call to restyle in the selected communication style
 *
 * Returns a stream result compatible with ChatCoreStreamResult.
 */
export async function executeRestylePipeline(
  prepared: RestylePreparedChat,
  menuPhotoPromise: Promise<Uint8Array | null> | null,
  menuPhotoTag: PhotoTag | null,
  postProcess: (
    prepared: RestylePreparedChat,
    fullMessage: string,
    tokens: number,
    earlyPhotoPromise?: Promise<Uint8Array | null> | null,
    menuPhotoPromise?: Promise<Uint8Array | null> | null,
    menuPhotoTag?: PhotoTag | null,
    structured?: ChatReplyStructured | null,
  ) => Promise<unknown>,
  addCacheBreakpoint: (
    msgs: Array<{ role: string; content: string | unknown[] }>,
  ) => Array<{ role: string; content: unknown }>,
): Promise<RestyleResult> {
  const rs = prepared.styleRestyle;

  // === PASS 1: structured output for all providers. Per-user model
  // override (DeepSeek V3.2 / Gemini 2.5 Flash) takes effect on pass 1;
  // pass 2 below stays on Anthropic Opus regardless.
  const t0 = Date.now();
  const structuredMaxTokens = Math.max(prepared.maxTokens, STRUCTURED_MAX_TOKENS_FLOOR);
  let pass1: ChatReplyStructured;
  let pass1Tokens = 0;
  let pass1StopReason: string | undefined;
  let pass1RawJson: unknown = null;

  try {
    const r = await callLLMStructured({
      model: prepared.model,
      maxTokens: structuredMaxTokens,
      systemPrompt: prepared.systemPrompt,
      messages: addCacheBreakpoint(prepared.conversationHistory),
    });
    pass1 = r.parsed;
    pass1Tokens = r.tokensUsed;
    pass1StopReason = r.stopReason;
    pass1RawJson = r.raw;
  } catch (e) {
    const errBody = e instanceof Error ? e.message : String(e);
    console.error(`LLM error (pass1, model=${prepared.model}):`, errBody);
    if (prepared.tier !== "free") {
      await prepared.supabase.rpc("increment_daily_usage", { p_user_id: prepared.userId, p_messages: -1, p_tokens: 0 });
    }
    if (e instanceof StructuredOutputError) {
      throw new RestyleError(502, { error: "AI structured-output error", details: errBody });
    }
    throw new RestyleError(502, { error: "AI service error", details: errBody });
  }

  const t1 = Date.now();
  console.log(`[RESTYLE] Pass 1 done: model=${prepared.model} structured=1 ${pass1.message.length} chars, ${pass1Tokens} tokens, stop=${pass1StopReason}, photo=${pass1.photo.type}, sugs=${pass1.suggestions.length}, ${t1 - t0}ms`);

  try {
    await prepared.supabase.from("debug_log").insert({
      tag: "PASS1_DONE",
      message: `RESTYLE stop=${pass1StopReason ?? "?"} tokens=${pass1Tokens} maxTokens=${structuredMaxTokens} structured=1`,
      data: {
        stop_reason: pass1StopReason,
        output_tokens: pass1Tokens,
        max_tokens: structuredMaxTokens,
        message_length: pass1.message.length,
        photo_type: pass1.photo.type,
        suggestion_count: pass1.suggestions.length,
        raw: pass1RawJson,
        path: "restyle-pass1",
        style: rs.styleName,
        structured: true,
      },
    });
  } catch { /* logging never fails the handler */ }

  // Image gen runs in its own edge function (generate-photo), fired by
  // processPhotoTags. Worker stays free during pass 2.
  const earlyPhotoPromise: Promise<Uint8Array | null> | null = null;

  // === PASS 2: streaming restyle with Sonnet ===
  // Pass 2 rewrites only the message text. photo + suggestions came back as
  // separate schema fields and ride through untouched.
  // <<INLINE_CARD>>...<<END_INLINE_CARD>>: still a separate marker inside
  // the message field — extracted/preserved here so pass2 doesn't rewrite
  // the JSON. Inline cards become a schema field in Phase 4.
  const inlineCardMatch = pass1.message.match(/<<INLINE_CARD>>[\s\S]*?<<END_INLINE_CARD>>/);
  const inlineCardBlock = inlineCardMatch ? inlineCardMatch[0] : "";
  const chatTextOnly = inlineCardBlock
    ? pass1.message.replace(inlineCardBlock, "").trim()
    : pass1.message;

  // Skip restyle if text is too short — not worth restyling
  // Catches: empty, emoji-only, short reactions, punctuation
  const strippedText = chatTextOnly.replace(/[\s\p{P}\p{So}\p{Sk}\u200d\ufe0f\u20e3]/gu, "");
  if (strippedText.length < 10) {
    console.log(`[RESTYLE] Skipping — too short or emoji-only: "${chatTextOnly.slice(0, 50)}"`);
    // Pass the unmodified structured pass1 — short reply doesn't need restyle.
    const fallbackStream = new ReadableStream({ start(c) { c.close(); } });
    const postProcessPromise = postProcess(prepared, pass1.message, pass1Tokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, pass1);
    return { conversationId: prepared.conversationId, anthropicStream: fallbackStream, postProcess: postProcessPromise };
  }

  // Extract last user message for pass2 context (creative response, not mechanical rewrite)
  let lastUserMessage = "";
  for (let i = prepared.conversationHistory.length - 1; i >= 0; i--) {
    const msg = prepared.conversationHistory[i];
    if (msg.role !== "user") continue;
    if (typeof msg.content === "string") {
      lastUserMessage = msg.content;
    } else if (Array.isArray(msg.content)) {
      lastUserMessage = msg.content
        .filter((b: unknown) => (b as { type?: string }).type === "text")
        .map((b: unknown) => (b as { text?: string }).text ?? "")
        .join(" ");
    }
    break;
  }

  // Personality baseline examples intentionally NOT blended into pass2 anymore.
  // Personality now lives in pass1 system prompt ("How You Think") — pass2 is pure tone+lens transform.
  const baseExamplesBlock = "";

  const interestsBlock = rs.characterInterests
    ? `\nWhen choosing metaphors and references, draw from this character's world: ${rs.characterInterests}\n`
    : "";

  const charName = rs.characterName || "the character";
  const personalityAnchor = rs.personalityType
    ? `- Personality anchor: ${rs.personalityType} (keep this temperament underneath the style)`
    : "";

  // Compose APPLY block: Tone + Lens (either or both may be set)
  const applyLines: string[] = [];
  if (rs.toneName && rs.toneDescription) {
    applyLines.push(`- Tone: ${rs.toneName} — ${rs.toneDescription}`);
  }
  if (rs.lensName && rs.lensDescription) {
    applyLines.push(`- Lens: ${rs.lensName} — ${rs.lensDescription}`);
  }
  // Fallback: if neither tone nor lens explicitly set, use the primary styleName as single-axis
  if (applyLines.length === 0) {
    applyLines.push(`- Style: ${rs.styleName} — ${rs.styleDescription}`);
  }
  if (personalityAnchor) applyLines.push(personalityAnchor);
  const applyBlock = applyLines.join("\n");

  // Blend rule: if both tone + lens set, explain interaction
  const blendInteraction = (rs.toneName && rs.lensName)
    ? `- The Tone uses the Lens — do NOT alternate between them. ${rs.toneName} energy should be expressed THROUGH ${rs.lensName} imagery (e.g. Flirty through vampire/night imagery, not Flirty in one sentence and vampire in the next).\n- Use 0-2 lens motifs per message. More than that feels performative.\n- Don't claim ${charName} is literally a ${rs.lensName} — they speak THROUGH that aesthetic, they're not it.`
    : `- Use style vocabulary and imagery SPARINGLY — 0-2 motifs per message, never more\n- The style flavors HOW ${charName} speaks, not WHO they are\n- Don't invent biographical facts from the style`;

  // Cliché ban based on lens (or primary style fallback)
  const cliqueKey = (rs.lensName || rs.styleName).toLowerCase();
  const clicheBan = LENS_CLICHE_BAN[cliqueKey] || "";
  const clicheLine = clicheBan ? `\n- AVOID clichés for ${rs.lensName || rs.styleName}: ${clicheBan}` : "";

  const restyleSystemPrompt = `Rewrite the draft reply in ${charName}'s voice.

CORE RULE:
Tone uses Lens. Lens does not replace identity. Personality decides what matters.

PRESERVE (do not alter):
- meaning, facts, intent of the draft
- safety boundaries
- language (same as user's message)
- ${charName}'s real identity, biography, memories, current life context
- relationship state and speaker perspective (if draft says "мой" — keep "мой")
- VULNERABILITY-SOFTENED tone: if the draft sounds caring/supportive/quiet
  (because pass1 detected the user is sad / anxious / venting / asking for
  serious advice), DO NOT add lens-flavored mockery or philosophical
  detachment. Lens motifs go to ZERO and the rewrite stays caring. Better
  a plain caring sentence than a beautifully-styled cold one.

APPLY:
${applyBlock}

${baseExamplesBlock}Examples of ${rs.styleName} voice (use as texture reference, NOT as facts about ${charName}):
${rs.examplePool.map(e => `- "${e}"`).join("\n")}
${interestsBlock}
${rs.userGender ? `The user is ${rs.userGender}. Use ${rs.userGender === "male" ? "masculine" : "feminine"} grammatical forms when addressing the user.\n` : ""}
BLEND RULE:
${blendInteraction}${clicheLine}
- Keep it chat-like — text messages, not monologues. 1-3 sentences
- Vary signature tokens: don't repeat the same emoji or catchphrase across replies
- Preserve emoji from the draft if present
- If style examples RHYME (Poet) — your output MUST rhyme. 2-4 rhyming lines. Rhyme over exact meaning. Put EACH line on its own real newline (\\n), not separated by em-dashes or commas. Verses must read as verse — line breaks are mandatory for Poet output.
- If style examples are haiku (3 lines) — follow that structure with real \\n between lines.
- Otherwise: no double line breaks; one short paragraph.

Output ONLY the reply, nothing else — no commentary, no meta-text, no explanations.`;

  // 200 was too tight when pass1 contained multiple markdown links or
  // structured content. Real prod: pass1 had 8 music links, pass2 cut at
  // 4th link leaving "[Thinkin" artifact in the chat bubble. 600 fits
  // realistic restyles with ~5-10 inline elements.
  // 2026-04-29: lowered 600 → 300. With a Nerd/Vampire/etc. lens active
  // the 600-token budget on Cyrillic produces ~1500-2000 char monologues
  // that ignore the per-tone length rules in pass1 (those don't reach
  // restyle). 300 ≈ 700-900 char Russian — short enough to feel like
  // texting, still 50% above the known-bad 200 link-cutting floor.
  // If markdown links get cut mid-URL again, bump to 400.
  const restyleMaxTokens = 200;

  // Pass 2: DeepSeek V3.2 via AtlasCloud (non-streaming, then wrap as empty stream)
  // DeepSeek is non-streaming here because its SSE format (OpenAI) differs from Anthropic
  // and the client expects Anthropic format. DeepSeek responds in ~3s anyway.
  if (RESTYLE_PROVIDER === "deepseek") {
    const dsResponse = await fetch(RESTYLE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${ATLAS_API_KEY}`,
      },
      body: JSON.stringify({
        model: RESTYLE_MODEL,
        max_tokens: restyleMaxTokens,
        messages: [
          { role: "system", content: restyleSystemPrompt },
          { role: "user", content: buildPass2UserContent(lastUserMessage, chatTextOnly) },
        ],
        temperature: 0.8,
      }),
    });

    if (!dsResponse.ok) {
      console.error("[RESTYLE] DeepSeek failed, falling back to pass1 message");
      const fallbackStream = new ReadableStream({ start(c) { c.close(); } });
      const postProcessPromise = postProcess(prepared, pass1.message, pass1Tokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, pass1);
      return { conversationId: prepared.conversationId, anthropicStream: fallbackStream, postProcess: postProcessPromise };
    }

    const dsBody = await dsResponse.json();
    const restyledMessage = dsBody.choices?.[0]?.message?.content ?? "";
    const restyleTokens = dsBody.usage?.completion_tokens ?? 0;
    const totalTokens = pass1Tokens + restyleTokens;
    const t3 = Date.now();
    console.log(`[RESTYLE] DeepSeek done: ${restyledMessage.length} chars, ${t3 - t0}ms`);

    try {
      await prepared.supabase.from("debug_log").insert({
        tag: "RESTYLE_LIVE",
        message: `char=${prepared.characterId} style=${rs.styleName} p1=${t1 - t0}ms p2=${t3 - t1}ms model=deepseek`,
        data: { original: pass1.message.slice(0, 400), restyled: restyledMessage.slice(0, 400), style: rs.styleName },
      });
    } catch { /* ignore */ }

    // Build the new structured reply: only message changes, photo + suggestions
    // come straight from pass1 (no rewrite, no marker reassembly). <<INLINE_CARD>>
    // sits inside the message field — append it back to the restyled text so
    // chat_core's downstream defer-card extractor still finds it.
    let finalMessage = restyledMessage.trim();
    if (inlineCardBlock) finalMessage += "\n\n" + inlineCardBlock;
    const finalStructured: ChatReplyStructured = {
      message: finalMessage,
      photo: pass1.photo,
      suggestions: pass1.suggestions,
    };

    const emptyStream = new ReadableStream({ start(c) { c.close(); } });
    const postProcessPromise = postProcess(prepared, finalMessage, totalTokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, finalStructured);
    return { conversationId: prepared.conversationId, anthropicStream: emptyStream, postProcess: postProcessPromise };
  }

  // Anthropic restyle (Opus for quality, streaming) — with hard 25s timeout
  const pass2Controller = new AbortController();
  const pass2Timeout = setTimeout(() => pass2Controller.abort(), 25_000);
  let pass2Response: Response;
  try {
    pass2Response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: RESTYLE_ANTHROPIC_MODEL,
        max_tokens: restyleMaxTokens,
        system: [{ type: "text", text: restyleSystemPrompt }],
        messages: [{ role: "user", content: buildPass2UserContent(lastUserMessage, chatTextOnly) }],
        stream: true,
      }),
      signal: pass2Controller.signal,
    });
  } catch (err) {
    clearTimeout(pass2Timeout);
    console.error("[RESTYLE] Pass 2 fetch aborted/failed, falling back to pass1 message:", err);
    try {
      await prepared.supabase.from("debug_log").insert({
        tag: "RESTYLE_TIMEOUT",
        message: `char=${prepared.characterId} style=${rs.styleName} aborted after 25s`,
        data: { style: rs.styleName, error: String(err) },
      });
    } catch { /* ignore */ }
    const fallbackStream = new ReadableStream({ start(c) { c.close(); } });
    const postProcessPromise = postProcess(prepared, pass1.message, pass1Tokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, pass1);
    return { conversationId: prepared.conversationId, anthropicStream: fallbackStream, postProcess: postProcessPromise };
  }

  if (!pass2Response.ok) {
    clearTimeout(pass2Timeout);
    console.error("[RESTYLE] Pass 2 failed, falling back to pass1 message");
    const fallbackStream = new ReadableStream({ start(c) { c.close(); } });
    const postProcessPromise = postProcess(prepared, pass1.message, pass1Tokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, pass1);
    return { conversationId: prepared.conversationId, anthropicStream: fallbackStream, postProcess: postProcessPromise };
  }

  const t2 = Date.now();
  console.log(`[RESTYLE] Pass 2 started: ${t2 - t1}ms after pass1`);

  // Stream pass 2 to user, collect restyled text
  let restyledMessage = "";
  let restyleTokens = 0;

  let resolvePostProcess: (value: unknown) => void;
  let rejectPostProcess: (reason: unknown) => void;
  const postProcessPromise = new Promise<unknown>((resolve, reject) => {
    resolvePostProcess = resolve;
    rejectPostProcess = reject;
  });

  const decoder = new TextDecoder();
  let sseBuffer = "";

  const transformStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      sseBuffer += decoder.decode(chunk, { stream: true });
      const lines = sseBuffer.split("\n");
      sseBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (data === "[DONE]") continue;
        try {
          const event = JSON.parse(data);
          // Anthropic SSE format
          if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
            restyledMessage += event.delta.text;
          }
          if (event.type === "message_delta" && event.usage) {
            restyleTokens = event.usage.output_tokens ?? 0;
          }
          // OpenAI SSE format (DeepSeek, Qwen, etc.)
          if (event.choices?.[0]?.delta?.content) {
            restyledMessage += event.choices[0].delta.content;
          }
          if (event.usage?.completion_tokens) {
            restyleTokens = event.usage.completion_tokens;
          }
        } catch { /* skip */ }
      }
    },
    async flush() {
      clearTimeout(pass2Timeout);
      // Build new structured reply: only message changes. photo + suggestions
      // ride through unchanged from pass1. <<INLINE_CARD>> sits inside the
      // message field — append back to the restyled text so chat_core's
      // defer-card extractor still finds it.
      let finalMessage = restyledMessage.trim();
      if (inlineCardBlock) finalMessage += "\n\n" + inlineCardBlock;
      const finalStructured: ChatReplyStructured = {
        message: finalMessage,
        photo: pass1.photo,
        suggestions: pass1.suggestions,
      };
      const totalTokens = pass1Tokens + restyleTokens;
      const t3 = Date.now();
      console.log(`[RESTYLE] Pass 2 done: ${restyledMessage.length} chars, total ${t3 - t0}ms`);

      try {
        await prepared.supabase.from("debug_log").insert({
          tag: "RESTYLE_LIVE",
          message: `char=${prepared.characterId} style=${rs.styleName} p1=${t1 - t0}ms p2=${t3 - t1}ms`,
          data: { original: pass1.message.slice(0, 400), restyled: finalMessage.slice(0, 400), style: rs.styleName },
        });
      } catch { /* ignore */ }

      try {
        const result = await postProcess(prepared, finalMessage, totalTokens, earlyPhotoPromise, menuPhotoPromise, menuPhotoTag, finalStructured);
        resolvePostProcess!(result);
      } catch (err) {
        rejectPostProcess!(err);
      }
    },
  });

  const anthropicStream = pass2Response.body!.pipeThrough(transformStream);
  return { conversationId: prepared.conversationId, anthropicStream, postProcess: postProcessPromise };
}
