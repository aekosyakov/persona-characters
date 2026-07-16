// supabase/functions/_shared/photo_pipeline.ts
// Photo generation pipeline extracted from postProcess in chat_core.ts.
// Handles: tag detection, quota claiming, image generation, upload, and captioning.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { stripSelfieTag, type PhotoTag } from "./selfie_tags.ts";
import { canUsePhotoSubcategory, findSubcategory, PHOTO_MENU } from "./photo_menu.ts";
import { pickOutfit } from "./outfit_pools.ts";
import { extractPhotoIntent, extractCaptionAfterFlag, stripPhotoFlag, stripHistoryWrapLeaks } from "./photo_intent.ts";
import type { TypedSuggestion } from "./chat_helpers.ts";
import { photoTypeToCategory, type PhotoTypeValue } from "./chat_reply_schema.ts";
import { normalizeTier } from "./normalize_tier.ts";

// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY were used by the legacy fetch-
// to-generate-photo path; the inline waitUntil refactor uses the supplied
// supabase client directly, so neither is needed at module level anymore.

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
  /** Structured photo intent from the model's tool_use / json_schema reply.
   *  Generation is gated on `subject.length > 0`, NOT on type. type is a
   *  classifier hint for routing (outfit pool, subcategory). When subject
   *  is non-empty but type is "none", server falls back to "place" routing.
   *  The legacy regex path runs when claudePhotoIntent is absent. */
  claudePhotoIntent?: { type: PhotoTypeValue; caption: string; subject: string } | null;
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
  suggestions: TypedSuggestion[]; // photo-reaction suggestions (if generated)
}

// ---------------------------------------------------------------------------
// Dependency interface — every external I/O the pipeline performs goes
// through this. Production wiring is in `defaultDeps()` below; tests pass
// fakes so the *real* processPhotoTags function (not a parallel copy) can be
// exercised end-to-end with deterministic returns. Without this seam the
// only way to test the pipeline was to spin up a real Supabase project.
// ---------------------------------------------------------------------------

export interface PhotoPipelineDeps {
  /** Insert the placeholder messages row. Returns the inserted row id, or
   *  null on failure (caller flips imageGenerating=false). */
  insertPlaceholder: (row: PlaceholderRow) => Promise<string | null>;
  /** Retire an orphaned placeholder (mark failed) so the client stops
   *  waiting — used when the atomic credit reservation comes back
   *  insufficient after the placeholder was already inserted. */
  failPlaceholder: (messageId: string) => void;
  /** Fire-and-forget analytics insert into `photo_generation_log`. */
  logAnalytics: (row: AnalyticsRow) => void;
  /** Fire-and-forget HTTP call to generate-photo. Production also wraps
   *  EdgeRuntime.waitUntil so the worker doesn't kill the fetch. */
  firePhotoGen: (payload: GenPhotoPayload) => void;
  /** Atomically reserve one photo credit for `userId`, keyed on
   *  `referenceId` for idempotency. Returns the new balance on success, or
   *  -1 when the balance is insufficient (caller must not generate). This is
   *  the authoritative spend gate — the pre-flight `imageQuotaRemaining` read
   *  is only a cheap short-circuit and is racy under concurrency. */
  reservePhotoCredit: (userId: string, referenceId: string) => Promise<number>;
  /** Unique generation id. Production = crypto.randomUUID. */
  genId: () => string;
}

export interface PlaceholderRow {
  conversation_id: string;
  role: "assistant";
  content: string;
  tokens_used: 0;
  metadata: {
    type: "ai_generated";
    photo_type: PhotoTag["type"];
    subcategory: string | null;
    generation_id: string;
    pending: true;
    watermark: boolean;
  };
}

export interface AnalyticsRow {
  user_id: string;
  character_id: string;
  photo_type: PhotoTag["type"];
  trigger: "menu" | "user_request";
  tier: string;
  quota_remaining: number;
  conversation_id: string;
}

export interface GenPhotoPayload {
  message_id: string;
  character_id: string;
  user_id: string;
  conversation_id: string;
  tier: string;
  generation_id: string;
  photo_tag: PhotoTag;
  visual_identity: Record<string, string> | null;
  photo_request_subcategory: string | null;
  /** Set when the pipeline already atomically reserved the credit — the job
   *  must not debit again and must refund on failure. */
  pre_charged?: boolean;
}

/** Production wiring of the deps interface. Lives next to the interface so
 *  the contract and the implementation can't drift. */
export function defaultDeps(supabase: SupabaseClient): PhotoPipelineDeps {
  return {
    insertPlaceholder: async (row) => {
      const { data, error } = await supabase
        .from("messages")
        .insert(row)
        .select("id")
        .single();
      if (error || !data) return null;
      return (data as { id: string }).id;
    },
    failPlaceholder: (messageId) => {
      Promise.resolve(
        supabase.from("messages").update({
          metadata: { type: "ai_generated", failed: true, error: "insufficient_credits" },
        }).eq("id", messageId),
      ).catch(() => {});
    },
    logAnalytics: (row) => {
      // Fire-and-forget. PostgrestBuilder is a thenable, not a real Promise —
      // wrap in Promise.resolve() so .catch() is available.
      Promise.resolve(supabase.from("photo_generation_log").insert(row)).catch(() => {});
    },
    reservePhotoCredit: async (userId, referenceId) => {
      const { data, error } = await supabase.rpc("spend_photo_credit", {
        p_user_id: userId,
        p_reference_id: referenceId,
      });
      // On RPC error, fail closed (treat as insufficient) so we never generate
      // a paid photo we couldn't account for.
      if (error) return -1;
      return typeof data === "number" ? data : -1;
    },
    firePhotoGen: (payload) => {
      // Inline path: run the gen job in THIS edge function's instance via
      // EdgeRuntime.waitUntil — no HTTP roundtrip back through the Supabase
      // router. The previous fetch-to-generate-photo pattern produced 503s
      // with deployment_id=null in ~25ms (router dropped the request before
      // it reached the function), leaving placeholders pending forever.
      // Background-task docs explicitly recommend this same-instance pattern
      // over inter-function fetch.
      //
      // The job logic (gen → upload → row update → caption) lives in
      // _shared/photo_gen_job.ts and is shared with the still-deployed
      // generate-photo HTTP wrapper, so cron/external callers (deliver-
      // photos) keep working unchanged.
      const log = (msg: string, data?: Record<string, unknown>) => {
        Promise.resolve(
          supabase.from("debug_log").insert({
            tag: "FIRE_PHOTO",
            message: msg,
            data: { messageId: payload.message_id, ...(data ?? {}) },
          }),
        ).catch(() => {});
      };

      log("inline run via waitUntil");

      const job = (async () => {
        const { runPhotoGenJob } = await import("./photo_gen_job.ts");
        return runPhotoGenJob(supabase, {
          messageId: payload.message_id,
          characterId: payload.character_id,
          userId: payload.user_id,
          conversationId: payload.conversation_id,
          tier: payload.tier,
          generationId: payload.generation_id,
          photoTag: payload.photo_tag,
          visualIdentity: payload.visual_identity,
          subcategory: payload.photo_request_subcategory ?? null,
          preCharged: payload.pre_charged ?? false,
        }, (msg, data) => log(msg, data));
      })().then((result) => {
        log("inline_done", { ok: result.ok, reason: result.reason });
      }).catch((err) => {
        log("inline_threw", { err: String(err).slice(0, 200) });
        console.error("Inline photo gen threw:", err);
      });

      // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
      const hasEdgeRuntime = typeof EdgeRuntime !== "undefined";
      log(`EdgeRuntime present: ${hasEdgeRuntime}`);
      if (hasEdgeRuntime) {
        // @ts-ignore: EdgeRuntime global injected by Deno Edge Runtime, not in standard TS types
        EdgeRuntime.waitUntil(job);
      }
    },
    genId: () => crypto.randomUUID(),
  };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function processPhotoTags(
  input: PhotoPipelineInput,
  fullAssistantMessage: string,
  log: (msg: string, data?: unknown) => Promise<void>,
  deps?: PhotoPipelineDeps,
): Promise<PhotoPipelineResult> {
  const d = deps ?? defaultDeps(input.supabase);
  const {
    supabase,
    userId,
    characterId,
    conversationId,
    tier,
    platform,
    content,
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
  const suggestions: TypedSuggestion[] = [];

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

  // Clean history-wrap leaks on every reply (must NOT touch [PHOTO:type]
  // here — extractPhotoIntent below needs to see it). Claude pattern-
  // matches on `[You sent a photo with caption: "..."]` shown in prior
  // turns and copies the wrap into its NEW reply. Surfaced in suki+
  // alexdepijp 27 Apr.
  fullAssistantMessage = stripHistoryWrapLeaks(fullAssistantMessage);

  // --- Menu photo request: image already generating in parallel (started before Claude call) ---
  if (photoRequest && menuPhotoTag) {
    photoTag = menuPhotoTag;

    // Strip any legacy {{selfie:}}/<<PHOTO:>> tags Claude might have written
    // anyway. The keyword-based "leaked description" cleanup is gone — see
    // selfie_tags.ts for why.
    fullAssistantMessage = stripSelfieTag(fullAssistantMessage);
    // Also strip [picture] / [photo] / [PHOTO:type] — menu-path doesn't
    // run extractPhotoIntent (photoTag already set), so the bracket strip
    // below is skipped. Without this, Claude's "[picture] getting ready,
    // ..." caption leaks the literal tag into the bubble.
    fullAssistantMessage = stripPhotoFlag(fullAssistantMessage);

    await log(`MENU_PARALLEL: ${photoRequest.category}/${photoRequest.subcategory}, prompt: ${photoTag.description.slice(0, 100)}`);
  }

  // --- Photo intent from Claude's structured reply ---
  // GATE: photo generation is gated on `subject` (free text), NOT on
  // `type`. The classifier (type enum) was unreliable on edge cases like
  // "show me your studio" → model wrote a description but tagged
  // type=none. Subject decouples gen-decision from classification:
  //   subject empty       → no photo
  //   subject non-empty   → generate, regardless of `type`
  //   type=none + subject → fall back to "place" routing (no outfit added)
  //
  // Subject is also the IMAGE-GEN PROMPT directly (replaces caption-as-
  // prompt, since caption is now user-facing prose for the bubble).
  if (!photoTag) {
    const structured = input.claudePhotoIntent ?? null;
    if (structured && structured.subject?.trim().length) {
      // The model wants a photo. type is the classifier hint; if missing
      // ("none") fall back to "place" (no outfit, generic scene).
      const effectiveType: PhotoTypeValue = structured.type === "none" ? "place" : structured.type;
      const mapped = photoTypeToCategory(effectiveType);
      if (mapped && imageQuotaRemaining > 0) {
        const cat = PHOTO_MENU.find((c) => c.id === mapped.categoryId)
          ?? PHOTO_MENU.find((c) => c.id === "selfie");
        const subs = cat?.subcategories ?? [];
        // Free-text photo requests (Claude wrote the subject) MUST resolve
        // to a base-level subcategory. The subcategory only feeds outfit
        // routing + per-character scene flavor — it is NOT a chip the user
        // tapped. Pre-fix bug: random pick across all subcategories often
        // landed on a chip with unlockLevel > 1 (place_train, selfie_in_bed,
        // etc.) and the level-gate validation later silently rejected the
        // photo, leaving an empty bubble. Real example, prod 2026-05-07
        // 01:48 (user bc841961, level 61): "Пришли фото книги" → subject
        // filled → random pick `place_train` (lvl 5) → rejected. Filter
        // to unlockLevel ≤ 1 first; fall back to the full list only if a
        // category somehow has zero base-level chips (it shouldn't).
        const baseSubs = subs.filter(
          (s) => ((s as { unlockLevel?: number }).unlockLevel ?? 1) <= 1,
        );
        const pickPool = baseSubs.length > 0 ? baseSubs : subs;
        const pickedId = pickPool.length > 0
          ? pickPool[Math.floor(Math.random() * pickPool.length)].id
          : "selfie_mirror";
        // Subject is the gen prompt directly — what the model said to render.
        const description = structured.subject.trim();
        const fellBack = structured.type === "none";
        photoTag = {
          tag: `[PHOTO:${effectiveType}]`, // synthetic — analytics still expects a tag string
          type: mapped.genType,
          description,
          subcategory: pickedId,
        } as PhotoTag & { subcategory: string };
        await log(
          `[PHOTO] structured — modelType="${structured.type}"${fellBack ? "→place(fallback)" : ""}, genType=${mapped.genType}, sub=${pickedId} (basePool=${baseSubs.length}/${subs.length}), subject="${description.slice(0, 80)}"`,
        );
      }
    } else if (!structured) {
      // Legacy text-parse fallback — kept for non-structured callers.
      const intent = extractPhotoIntent(fullAssistantMessage);
      const claudeCaption = intent ? extractCaptionAfterFlag(fullAssistantMessage) : null;
      if (intent) {
        fullAssistantMessage = stripPhotoFlag(fullAssistantMessage);
      }
      if (intent && imageQuotaRemaining > 0) {
        const cat = PHOTO_MENU.find((c) => c.id === intent.categoryId)
          ?? PHOTO_MENU.find((c) => c.id === "selfie");
        const subs = cat?.subcategories ?? [];
        // Same base-level filter as the structured path above — the user
        // didn't tap a chip, so don't randomly land on a level-gated one.
        const baseSubs = subs.filter(
          (s) => ((s as { unlockLevel?: number }).unlockLevel ?? 1) <= 1,
        );
        const pickPool = baseSubs.length > 0 ? baseSubs : subs;
        const pickedId = pickPool.length > 0
          ? pickPool[Math.floor(Math.random() * pickPool.length)].id
          : "selfie_mirror";
        const found = findSubcategory(pickedId);
        const sceneHint = found?.sub.scene_hint ?? "casual setting, natural light";
        const description = claudeCaption ?? sceneHint;
        photoTag = {
          tag: intent.tag,
          type: intent.genType,
          description,
          subcategory: pickedId,
        } as PhotoTag & { subcategory: string };
        await log(
          `[PHOTO] legacy-flag — claudeType="${intent.rawType}" → category=${intent.categoryId}/genType=${intent.genType}, sub=${pickedId}, source=${claudeCaption ? "claude_caption" : "template"}, desc="${description.slice(0, 80)}"`,
        );
      }
    }
  }

  // (Legacy `{{selfie:}}` / `{{photo:}}` / `<<PHOTO:>>` parser removed —
  //  the only path now is [PHOTO:type] above, with Claude declaring the
  //  type itself. The leaked-description heuristic that backed it up was a
  //  zombie from the old prompt format and only created false positives on
  //  music links like "Frank Ocean" → matched "ocean".)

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

  // ─── Sub-spec D: server-side validation gate ──────────────────────────
  // canUsePhotoSubcategory rejects chips above the user's level, hidden on
  // mobile, missing canon (pet/city), missing required integration, or
  // missing tier. On rejection: skip photo gen silently — chat reply
  // continues without the photo (no 403 to client). Reason logged to
  // debug_log for observability.
  //
  // Skip validation entirely if neither DB lookup succeeded — that
  // signals no-supabase (tests) and we don't want to punish users for
  // infra failures. In production both lookups normally succeed; if both
  // throw, the broader chat reply is also broken.
  if (photoTag) {
    const subId = (photoTag as PhotoTag & { subcategory?: string }).subcategory ?? null;
    if (subId) {
      let canonObj: Record<string, unknown> = {};
      let cityKnown = false;
      let userLevel = 1;
      let canonOk = false;
      let levelOk = false;

      try {
        const { data: charRow } = await supabase
          .from("characters")
          .select("canon")
          .eq("id", characterId)
          .maybeSingle();
        canonObj = (charRow?.canon as Record<string, unknown> | null) ?? {};
        cityKnown = typeof (canonObj as { current_city?: unknown }).current_city === "string"
          && ((canonObj as { current_city?: string }).current_city ?? "").length > 0;
        canonOk = true;
      } catch { /* test path or transient DB error */ }

      try {
        // Table is `relationship_levels`, NOT `relationships` (that name has
        // never existed in this schema — see saved memory
        // "Verify table+column names against remote"). Pre-fix bug: silent
        // null returned, userLevel stayed 1 for everyone, validation
        // rejected every chip with unlockLevel > 1 — even for level-61
        // users. Surfaces as photo_validation_rejected with userLevel=1
        // in debug_log.
        const { data: relRow } = await supabase
          .from("relationship_levels")
          .select("level")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .maybeSingle();
        userLevel = (relRow as { level?: number } | null)?.level ?? 1;
        levelOk = true;
      } catch { /* test path */ }

      // Only enforce validation if we have at least one real signal from
      // the DB. No-supabase test path → skip validation entirely.
      if (canonOk || levelOk) {
        // Connected integrations — current chip catalog has no
        // requires.integration entries, so an empty list is acceptable
        // for V1. When chips with integration gates ship, load this from
        // the user_integrations table.
        const connectedIntegrations: string[] = [];

        const validation = canUsePhotoSubcategory({
          subcategoryId: subId,
          userLevel,
          subscriptionTier: normalizeTier(tier),
          // platform === "app" by the time we get here (early return
          // above catches everything else). Treat as mobile for
          // visibility checks.
          platform: "ios",
          characterCanon: canonObj as { pet?: { name: string } | null },
          cityKnown,
          connectedIntegrations,
        });

        if (!validation.ok) {
          try {
            await supabase.from("debug_log").insert({
              tag: "photo_validation_rejected",
              message: `chip=${subId} reason=${validation.reason}`,
              data: {
                subcategoryId: subId,
                reason: validation.reason,
                userLevel,
                tier: normalizeTier(tier),
                characterId,
                userId,
              },
            });
          } catch { /* non-critical */ }
          await log(`validation_rejected: chip=${subId} reason=${validation.reason}`);
          // Strip the tag from the visible bubble so users don't see
          // leftover [PHOTO:type] markers, then return without firing
          // photo gen.
          fullAssistantMessage = stripSelfieTag(fullAssistantMessage);
          return {
            cleanedMessage: fullAssistantMessage,
            imageGenerating: false,
            pendingMessageId: null,
            pendingGenerationId: null,
            imageQuotaRemaining,
            suggestions: [],
          };
        }
      }
    }
  }

  // ─── Sub-spec D: per-character chip flavor (curated chars only) ───────
  // When character_photo_chip_flavor has rows for (character_id, chip_id),
  // pick a random scene_hint variant from the character-specific pool and
  // APPEND it to the description (alongside Claude's subject + city +
  // outfit enrichment that already happened above). Universal chip
  // scene_hints are currently empty strings, so this is the first concrete
  // scene flavor injected — but we still preserve user/identity context.
  // The table doesn't exist until Task 8 lands; the .maybeSingle() may
  // throw, so wrap in try/catch and fall through.
  if (photoTag) {
    const subId = (photoTag as PhotoTag & { subcategory?: string }).subcategory ?? null;
    if (subId) {
      try {
        const { data } = await supabase
          .from("character_photo_chip_flavor")
          .select("scene_hints")
          .eq("character_id", characterId)
          .eq("chip_id", subId)
          .maybeSingle();
        const hints = (data as { scene_hints?: unknown } | null)?.scene_hints;
        if (Array.isArray(hints) && hints.length > 0) {
          const pick = hints[Math.floor(Math.random() * hints.length)];
          if (typeof pick === "string" && pick.length > 0) {
            photoTag = {
              ...photoTag,
              description: `${photoTag.description}, ${pick}`,
            };
          }
        }
      } catch { /* table missing pre-Task-8 or supabase not wired in tests */ }
    }
  }

  // (Sub-spec D mode visual patch + mode_photo_addon were applied here.
  // Disabled: photo prompt no longer varies by active communication style /
  // voice mode. The composeModeVisualPatch helper and per-character
  // mode_photo_addon flavor field still exist for future re-enable.)

  if (photoTag) {
    // Strip the tag/marker from the displayed text
    fullAssistantMessage = stripSelfieTag(fullAssistantMessage);

    // Cheap pre-filter on the (racy) snapshot balance. The authoritative,
    // atomic spend happens below via d.reservePhotoCredit once we have a
    // placeholder to key on — that's what actually prevents overspend under
    // concurrency. Users only pay for photos that actually ship (the job
    // refunds the reservation on generation failure).
    if (imageQuotaRemaining > 0) {
      imageGenerating = true;
      imageQuotaRemaining = Math.max(0, imageQuotaRemaining - 1);

      d.logAnalytics({
        user_id: userId,
        character_id: characterId,
        photo_type: photoTag.type,
        trigger: photoRequest ? "menu" : "user_request",
        tier,
        quota_remaining: imageQuotaRemaining,
        conversation_id: conversationId,
      });

      // ─── Async photo path ────────────────────────────────
      // INSERT a placeholder messages row, then fire generate-photo on its
      // own worker. The chat-stream worker is freed in <50ms instead of
      // being held for ~30-70s of image gen. Client subscribes to messages
      // via Realtime; generate-photo UPDATEs this same row when the image
      // is ready.
      const generationId = d.genId();
      const placeholderId = await d.insertPlaceholder({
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
      });

      if (!placeholderId) {
        await log(`placeholder INSERT failed`);
        imageGenerating = false;
      } else {
        // Authoritative, atomic spend gate. The `imageQuotaRemaining > 0`
        // pre-filter above is a racy snapshot — a burst of concurrent photo
        // requests could all pass it on a balance of 1. Reserve the credit
        // here (keyed on generationId for idempotency); only generate if the
        // reservation succeeds, and pass pre_charged so the job doesn't debit
        // again (it refunds this reservation if generation fails).
        const newBalance = await d.reservePhotoCredit(userId, generationId);
        if (newBalance < 0) {
          await log(`credit reservation failed — insufficient balance, text only`);
          imageGenerating = false;
          imageQuotaRemaining = 0;
          // Retire the placeholder so the client doesn't wait on a photo that
          // will never arrive.
          d.failPlaceholder(placeholderId);
        } else {
          // Keep the decremented snapshot as the display value (contract
          // unchanged); the reservation above is purely the authoritative gate.
          pendingMessageId = placeholderId;
          pendingGenerationId = generationId;
          await log(`placeholder=${pendingMessageId}, reserved (bal=${newBalance}), firing generate-photo (no await)`);

          // Drop legacy pre-start promises on the floor (they ran on the OLD
          // single-worker model; the new model runs gen on its own worker).
          if (menuPhotoPromise) menuPhotoPromise.catch(() => {});
          if (earlyPhotoPromise) earlyPhotoPromise.catch(() => {});

          d.firePhotoGen({
            message_id: pendingMessageId,
            character_id: characterId,
            user_id: userId,
            conversation_id: conversationId,
            tier,
            generation_id: generationId,
            photo_tag: photoTag,
            visual_identity: visualIdentity,
            photo_request_subcategory: photoRequest?.subcategory ?? null,
            pre_charged: true,
          });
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
