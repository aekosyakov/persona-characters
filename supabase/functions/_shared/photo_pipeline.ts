// supabase/functions/_shared/photo_pipeline.ts
// Photo generation pipeline extracted from postProcess in chat_core.ts.
// Handles: tag detection, quota claiming, image generation, upload, and captioning.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { extractAnyPhotoTag, stripSelfieTag, detectLeakedDescription, type PhotoTag } from "./selfie_tags.ts";
import { findSubcategory, PHOTO_MENU } from "./photo_menu.ts";
import { pickOutfit } from "./outfit_pools.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

export interface PhotoPipelineInput {
  supabase: SupabaseClient;
  userId: string;
  characterId: string;
  conversationId: string;
  tier: string;
  platform: string;
  content: string; // user's message (for language detection)
  imageQuotaRemaining: number;
  imageQuotaLimit: number;
  visualIdentity: Record<string, string> | null;
  photoRequest?: { category: string; subcategory: string; scene_hint: string; _resolvedSceneHint?: string };
  trigger?: string;
  authHeader?: string;
  // Pre-started promises from streaming
  earlyPhotoPromise?: Promise<Uint8Array | null> | null;
  menuPhotoPromise?: Promise<Uint8Array | null> | null;
  menuPhotoTag?: PhotoTag | null;
}

export interface PhotoPipelineResult {
  cleanedMessage: string;
  imageGenerating: boolean;
  /** ID of the placeholder message row inserted while photo gen runs in
   *  background. Client subscribes to messages via Realtime and swaps the
   *  bubble when this row's metadata.image_url is filled in by generate-photo.
   *  Null when no photo was triggered. */
  pendingMessageId: string | null;
  /** Generation ID stamped on the placeholder, for analytics + dedup. */
  pendingGenerationId: string | null;
  imageQuotaRemaining: number;
  suggestions: Array<{ text: string; type: string }>; // photo-reaction suggestions (if generated)
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function processPhotoTags(
  input: PhotoPipelineInput,
  fullAssistantMessage: string,
  log: (msg: string, data?: unknown) => Promise<void>,
): Promise<PhotoPipelineResult> {
  const {
    supabase,
    userId,
    characterId,
    conversationId,
    tier,
    platform,
    content,
    imageQuotaLimit,
    visualIdentity,
    photoRequest,
    earlyPhotoPromise,
    menuPhotoPromise,
    menuPhotoTag,
  } = input;

  let imageQuotaRemaining = input.imageQuotaRemaining;
  let imageGenerating = false;
  let pendingMessageId: string | null = null;
  let pendingGenerationId: string | null = null;
  const suggestions: Array<{ text: string; type: string }> = [];

  if (platform !== "app") {
    return {
      cleanedMessage: fullAssistantMessage,
      imageGenerating: false,
      pendingMessageId: null,
      pendingGenerationId: null,
      imageQuotaRemaining,
      suggestions: [],
    };
  }

  let photoTag: PhotoTag | null = null;

  // --- Menu photo request: image already generating in parallel (started before Claude call) ---
  if (photoRequest && menuPhotoTag) {
    photoTag = menuPhotoTag;

    // Strip any tags or leaked descriptions Claude might have written anyway
    fullAssistantMessage = stripSelfieTag(fullAssistantMessage);
    const charName = characterId?.replace(/-.*/, "") ?? "";
    let leaked;
    while ((leaked = detectLeakedDescription(fullAssistantMessage, charName)) !== null) {
      fullAssistantMessage = leaked.cleanedText;
    }

    await log(`MENU_PARALLEL: ${photoRequest.category}/${photoRequest.subcategory}, prompt: ${photoTag.description.slice(0, 100)}`);
  }

  // --- [PHOTO] flag detection: Haiku writes [PHOTO] when user asks for a photo ---
  if (!photoTag && imageQuotaRemaining > 0) {
    const hasPhotoFlagAnywhere = /\[PHOTO\]/i.test(fullAssistantMessage);
    if (hasPhotoFlagAnywhere) {
      fullAssistantMessage = fullAssistantMessage.replace(/\s*\[PHOTO\]\s*/gi, " ").trim();

      // Detect intent from the user's actual message: place/POV vs selfie.
      // "пришли фото камеры" / "покажи квартиру" → place scene without person.
      const userMsg = (content ?? "").toLowerCase();
      const placeRegex =
        /\b(квартир|комнат|кухн|спальн|ванн|балкон|вид из|окн|стол|рабоч|студи|камер|объектив|город|улиц|двор|апартамент|room|apartment|kitchen|bedroom|bathroom|balcony|view|window|desk|workspace|studio|camera|lens|street)\w*/u;
      const isPlace = placeRegex.test(userMsg);

      const targetCategoryId = isPlace ? "place" : "selfie";
      const cat = PHOTO_MENU.find((c) => c.id === targetCategoryId)
        ?? PHOTO_MENU.find((c) => c.id === "selfie");
      const subs = cat?.subcategories ?? [];
      const pickedId = subs.length > 0
        ? subs[Math.floor(Math.random() * subs.length)].id
        : "selfie_mirror";
      const found = findSubcategory(pickedId);
      const sceneHint = found?.sub.scene_hint ?? "casual setting, natural light";

      photoTag = {
        tag: "[PHOTO]",
        type: isPlace ? "atmosphere" : "selfie",
        description: sceneHint,
        // Resolved id — used downstream so pickOutfit() uses the matching pool
        // instead of the bogus `selfie_default` key.
        subcategory: pickedId,
      } as PhotoTag & { subcategory: string };
      await log(`[PHOTO] flag detected — sub: ${pickedId}, type: ${isPlace ? "place" : "selfie"}, scene: "${sceneHint.slice(0, 60)}"`);
    }
  }


  // --- Legacy: parse <<PHOTO:>> / {{selfie:}} tags from Claude's response ---
  if (!photoTag) {
    photoTag = extractAnyPhotoTag(fullAssistantMessage);
    if (photoTag) {
      fullAssistantMessage = stripSelfieTag(fullAssistantMessage);
    }

    // Fallback: detect leaked description when model forgets the tag
    if (!photoTag && imageQuotaRemaining > 0) {
      const charName = characterId?.replace(/-.*/, "") ?? "";
      const leaked = detectLeakedDescription(fullAssistantMessage, charName);
      if (leaked) {
        await log(`FALLBACK: leaked description detected (${leaked.description.length} chars)`);
        photoTag = { tag: leaked.description, type: "selfie", description: leaked.description };
        fullAssistantMessage = leaked.cleanedText;
      }
    }
  }

  // For text-flow photo requests, enrich with city + outfit (menu path already has these)
  if (photoTag && !photoRequest) {
    try {
      const { data: charData2 } = await supabase.from("characters").select("canon, gender").eq("id", characterId).maybeSingle();
      const charCity = (charData2?.canon as Record<string, string> | null)?.current_city ?? "";
      const charGender = charData2?.gender ?? "female";

      let enriched = photoTag.description;
      // Add city
      if (charCity) enriched += `, ${charCity}`;
      // Add random outfit for selfie type (scene descriptions don't need outfits).
      // Use the subcategory the [PHOTO]-flag block resolved (selfie_walk, selfie_cafe, ...)
      // so we hit a real outfit pool — `selfie_default` is not a key in COMBOS and
      // silently fell through to a 4-item generic FALLBACK that produced the
      // monotonous white-tee/jeans look on every photo.
      if (photoTag.type === "selfie") {
        const sub = (photoTag as PhotoTag & { subcategory?: string }).subcategory ?? "selfie_default";
        enriched += ", " + pickOutfit(sub, charGender);
      }
      photoTag = { ...photoTag, description: enriched };
    } catch { /* non-critical */ }
  }

  await log(`tag found: ${!!photoTag}, type: ${photoTag?.type ?? 'none'}, quotaRemaining: ${imageQuotaRemaining}, tier: ${tier}, char: ${characterId}`);

  if (photoTag) {
    // Strip the tag/marker from the displayed text
    fullAssistantMessage = stripSelfieTag(fullAssistantMessage);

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

      await log(`claim result: claimed=${imageClaimed}`);

      if (imageClaimed) {
        imageGenerating = true;
        imageQuotaRemaining = Math.max(0, imageQuotaRemaining - 1);

        // Log photo generation for analytics
        supabase.from("photo_generation_log").insert({
          user_id: userId,
          character_id: characterId,
          photo_type: photoTag.type,
          trigger: photoRequest ? "menu" : "user_request",
          tier,
          quota_remaining: imageQuotaRemaining,
          conversation_id: conversationId,
        }).then(() => {}).catch(() => {});

        // ─── Async photo path ────────────────────────────────
        // We INSERT a placeholder message row NOW (so the chat history shows
        // a "photo loading" bubble immediately and survives reconnect), then
        // fire generate-photo on its own worker. The chat-stream worker is
        // freed in <50ms instead of being held for ~30-70s of image gen.
        // Client subscribes to messages via Realtime; generate-photo UPDATEs
        // this same row when the image is ready.
        const generationId = crypto.randomUUID();
        const { data: placeholder, error: phErr } = await supabase
          .from("messages")
          .insert({
            conversation_id: conversationId,
            role: "assistant",
            content: "[photo]",
            tokens_used: 0,
            metadata: {
              type: "ai_generated",
              photo_type: photoTag.type,
              subcategory: photoRequest?.subcategory ?? null,
              generation_id: generationId,
              pending: true,
              watermark: tier === "free",
            },
          })
          .select("id")
          .single();

        if (phErr || !placeholder) {
          await log(`placeholder INSERT failed: ${phErr?.message ?? "unknown"}`);
          imageGenerating = false;
        } else {
          pendingMessageId = placeholder.id as string;
          pendingGenerationId = generationId;
          await log(`placeholder=${pendingMessageId}, firing generate-photo (no await)`);

          // Note that menuPhotoPromise / earlyPhotoPromise from the OLD
          // pre-start optimization are intentionally ignored here: those
          // ran on THIS worker. The new model runs gen on its own worker,
          // and parallelism with Claude is preserved by firing this fetch
          // before chat-stream awaits Claude's final state.
          if (menuPhotoPromise) menuPhotoPromise.catch(() => {});
          if (earlyPhotoPromise) earlyPhotoPromise.catch(() => {});

          // EdgeRuntime.waitUntil keeps the chat-stream worker alive long
          // enough for the fetch to actually go out. Without it, when the
          // worker returns its SSE response Deno may cancel the unawaited
          // fetch promise — the request never reaches generate-photo and
          // the placeholder row stays "pending" forever (we saw exactly
          // this: stuck "Sending photo…" placeholders in the DB with no
          // matching log entry on generate-photo).
          const photoFetch = fetch(`${SUPABASE_URL}/functions/v1/generate-photo`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            },
            body: JSON.stringify({
              message_id: pendingMessageId,
              character_id: characterId,
              user_id: userId,
              conversation_id: conversationId,
              tier,
              generation_id: generationId,
              photo_tag: photoTag,
              visual_identity: visualIdentity,
              photo_request_subcategory: photoRequest?.subcategory ?? null,
            }),
          }).then((res) => {
            if (!res.ok) {
              console.error(`generate-photo returned ${res.status}`);
            }
          }).catch((err) => {
            console.error("Failed to fire generate-photo:", err);
          });
          // @ts-ignore: EdgeRuntime is provided by Supabase Edge Runtime
          if (typeof EdgeRuntime !== "undefined") {
            // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
            EdgeRuntime.waitUntil(photoFetch);
          }
        }
      }
    } else {
      await log(`quota exhausted — tag stripped, sending text only`);
    }
  }

  // --- Photo-reaction suggestions fallback ---
  if (imageGenerating) {
    const isCyrillic = /[а-яА-ЯёЁ]/.test(content ?? fullAssistantMessage);
    if (isCyrillic) {
      suggestions.push(
        { text: "можно ещё?", type: "text" },
        { text: "выглядишь круто", type: "text" },
        { text: "красиво!", type: "text" },
        { text: "покажи ещё", type: "text" },
      );
    } else {
      suggestions.push(
        { text: "can I see more?", type: "text" },
        { text: "you look amazing", type: "text" },
        { text: "love it!", type: "text" },
        { text: "send another one", type: "text" },
      );
    }
  }

  return {
    cleanedMessage: fullAssistantMessage,
    imageGenerating,
    pendingMessageId,
    pendingGenerationId,
    imageQuotaRemaining,
    suggestions,
  };
}
