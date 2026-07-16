// Run with: deno test --allow-env supabase/functions/_shared/photo_pipeline.test.ts
//
// Integration tests for the REAL processPhotoTags function — not a parallel
// extracted copy. The function takes a `deps` parameter (see PhotoPipelineDeps)
// that abstracts the three I/O calls it makes: insert placeholder, log
// analytics, fire generate-photo. The pre-spend claim was removed when
// the charge-on-success ledger took over (sub-spec B); the spend now
// happens inside runPhotoGenJob on successful gen. Tests pass fakes that
// record what was asked for; everything else (PHOTO_MENU resolution,
// photo_intent parsing, outfit picking, suggestion build) runs the real
// production code.
//
// Each test is named after the historical bug it pins down. If it ever
// fails, that bug shipped again.

import { assertEquals, assertExists } from "jsr:@std/assert@1";

// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are read at import time inside
// photo_pipeline.ts. We don't actually use them — defaultDeps() is bypassed
// in every test by passing fake deps — but the module-level `!` non-null
// assertions would crash on import without these set.
Deno.env.set("SUPABASE_URL", "http://test.local");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-srk");

import {
  processPhotoTags,
  type PhotoPipelineDeps,
  type PhotoPipelineInput,
  type PlaceholderRow,
  type AnalyticsRow,
  type GenPhotoPayload,
} from "./photo_pipeline.ts";

// ─────────────────────────────────────────────────────────────────────────
// Test harness — records every dep call so tests can assert against it.
// ─────────────────────────────────────────────────────────────────────────

interface Recorder {
  placeholderInserts: PlaceholderRow[];
  analyticsLogged: AnalyticsRow[];
  photoGenFired: GenPhotoPayload[];
  reservations: { userId: string; referenceId: string }[];
  placeholdersFailed: string[];
  logs: string[];
}

function makeDeps(opts: {
  placeholderId?: string | null;
  fixedGenId?: string;
  /** Balance returned by reservePhotoCredit; <0 means insufficient. Default
   *  is a large positive balance so photo generation proceeds. */
  reserveResult?: number;
} = {}): { deps: PhotoPipelineDeps; rec: Recorder } {
  const rec: Recorder = {
    placeholderInserts: [],
    analyticsLogged: [],
    photoGenFired: [],
    reservations: [],
    placeholdersFailed: [],
    logs: [],
  };
  const deps: PhotoPipelineDeps = {
    insertPlaceholder: (row) => {
      rec.placeholderInserts.push(row);
      return Promise.resolve(
        opts.placeholderId === undefined ? "ph-default" : opts.placeholderId,
      );
    },
    failPlaceholder: (messageId) => {
      rec.placeholdersFailed.push(messageId);
    },
    logAnalytics: (row) => {
      rec.analyticsLogged.push(row);
    },
    firePhotoGen: (payload) => {
      rec.photoGenFired.push(payload);
    },
    reservePhotoCredit: (userId, referenceId) => {
      rec.reservations.push({ userId, referenceId });
      return Promise.resolve(opts.reserveResult ?? 99);
    },
    genId: () => opts.fixedGenId ?? "gen-fixed",
  };
  return { deps, rec };
}

// Minimal sham for a SupabaseClient — processPhotoTags only uses it via
// `defaultDeps(input.supabase)` which we bypass by passing deps explicitly.
// Cast so the type system is satisfied without pulling in the real client.
const fakeSupabase = {} as PhotoPipelineInput["supabase"];

function baseInput(overrides: Partial<PhotoPipelineInput> = {}): PhotoPipelineInput {
  return {
    supabase: fakeSupabase,
    userId: "user-1",
    characterId: "nadia",
    conversationId: "conv-1",
    tier: "pro",
    platform: "app",
    content: "пришли селфи",
    imageQuotaRemaining: 50,
    imageQuotaLimit: 100,
    visualIdentity: null,
    ...overrides,
  };
}

const noopLog = (_msg: string, _data?: unknown) => Promise.resolve();
function captureLog(rec: Recorder) {
  return (msg: string, _data?: unknown) => {
    rec.logs.push(msg);
    return Promise.resolve();
  };
}

// ─────────────────────────────────────────────────────────────────────────
// happy path — Claude tagged a selfie, full pipeline runs
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: [PHOTO:selfie] inserts placeholder, fires generate-photo", async () => {
  const { deps, rec } = makeDeps({ placeholderId: "msg-42", fixedGenId: "gen-42" });
  const result = await processPhotoTags(
    baseInput(),
    "[PHOTO:selfie]\nловлю закат с крыши, волосы в полном хаосе 😅",
    captureLog(rec),
    deps,
  );

  // Placeholder inserted with the gen id we control
  assertEquals(rec.placeholderInserts.length, 1);
  const ph = rec.placeholderInserts[0];
  assertEquals(ph.role, "assistant");
  assertEquals(ph.content, "[photo]");
  assertEquals(ph.metadata.generation_id, "gen-42");
  assertEquals(ph.metadata.photo_type, "selfie");
  assertEquals(ph.metadata.pending, true);

  // generate-photo fired with the same id
  assertEquals(rec.photoGenFired.length, 1);
  assertEquals(rec.photoGenFired[0].message_id, "msg-42");
  assertEquals(rec.photoGenFired[0].generation_id, "gen-42");
  assertEquals(rec.photoGenFired[0].photo_tag.type, "selfie");

  // Analytics fired
  assertEquals(rec.analyticsLogged.length, 1);
  assertEquals(rec.analyticsLogged[0].photo_type, "selfie");
  assertEquals(rec.analyticsLogged[0].trigger, "user_request");

  // Result wired correctly
  assertEquals(result.imageGenerating, true);
  assertEquals(result.pendingMessageId, "msg-42");
  assertEquals(result.pendingGenerationId, "gen-42");
  assertEquals(result.imageQuotaRemaining, 49);
  // Caption left in the bubble (without the flag)
  assertEquals(
    result.cleanedMessage,
    "ловлю закат с крыши, волосы в полном хаосе 😅",
  );
});

Deno.test("processPhotoTags: [PHOTO:place] routes to atmosphere — no person in frame", async () => {
  // place-type pin: regression check for the manual-text path that used to
  // hardcode type=selfie regardless of intent (so "покажи квартиру" still
  // produced a selfie).
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput({ content: "покажи квартиру" }),
    "[PHOTO:place]\nвид с моего балкона прямо сейчас",
    noopLog,
    deps,
  );

  assertEquals(rec.photoGenFired.length, 1);
  assertEquals(rec.photoGenFired[0].photo_tag.type, "atmosphere");
  assertEquals(rec.placeholderInserts[0].metadata.photo_type, "atmosphere");
});

Deno.test("processPhotoTags: [PHOTO:object] routes to pov", async () => {
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput({ content: "пришли фото камеры" }),
    "[PHOTO:object]\nстарая Leica M6 на столе",
    noopLog,
    deps,
  );

  assertEquals(rec.photoGenFired.length, 1);
  assertEquals(rec.photoGenFired[0].photo_tag.type, "pov");
});

// ─────────────────────────────────────────────────────────────────────────
// regression: Frank Ocean false positive
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: NO photo when Claude wrote a normal reply with a Frank Ocean track link", async () => {
  // The exact bug shape that produced the "phantom second selfie" in prod:
  // Claude's reply contained `[Pink Noise - Frank Ocean](https://...)` and
  // the old detectLeakedDescription heuristic matched on "ocean" → triggered
  // a selfie out of nowhere. With the leaked-description path deleted and
  // [PHOTO:type] as the only intent channel, this MUST be a no-op.
  const { deps, rec } = makeDeps();
  const result = await processPhotoTags(
    baseInput({ content: "это очень мне нравится" }),
    "[Pink Noise - Frank Ocean](https://music.apple.com/album/pink-noise/123) " +
    "да, я так к тебе отношусь — и это, честно, пугает сильнее, чем любой " +
    "рассвет над обрывом. это не плёнка и не фильтр 🖤",
    noopLog,
    deps,
  );

  assertEquals(rec.placeholderInserts.length, 0, "must not insert placeholder");
  assertEquals(rec.photoGenFired.length, 0, "must not fire generate-photo");
  assertEquals(result.imageGenerating, false);
  assertEquals(result.pendingMessageId, null);
});

// ─────────────────────────────────────────────────────────────────────────
// regression: bare [PHOTO] (legacy clients/cached prompts)
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: bare [PHOTO] still works (legacy fallback)", async () => {
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput(),
    "[PHOTO]\nкаптион",
    noopLog,
    deps,
  );

  assertEquals(rec.photoGenFired.length, 1);
  assertEquals(rec.photoGenFired[0].photo_tag.type, "selfie");
});

// ─────────────────────────────────────────────────────────────────────────
// quota / boundary conditions
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: imageQuotaRemaining=0 → tag stripped, text-only response", async () => {
  const { deps, rec } = makeDeps();
  const result = await processPhotoTags(
    baseInput({ imageQuotaRemaining: 0 }),
    "[PHOTO:selfie]\nyou look amazing",
    noopLog,
    deps,
  );

  // No placeholder, no fetch — but the flag is stripped from the visible
  // bubble so the user doesn't see "[PHOTO:selfie]" leak through. (The
  // pre-spend claim is gone under charge-on-success; the imageQuotaRemaining
  // gate alone keeps zero-balance users from firing gen.)
  assertEquals(rec.placeholderInserts.length, 0);
  assertEquals(rec.photoGenFired.length, 0);
  assertEquals(result.imageGenerating, false);
  assertEquals(result.cleanedMessage, "you look amazing");
});

Deno.test("processPhotoTags: placeholder INSERT failure → imageGenerating=false, no fetch fires", async () => {
  // Defensive: if the messages.insert returns null we should NOT fire
  // generate-photo into the void. Without this guard we'd produce stuck
  // "Sending photo…" UI states forever.
  const { deps, rec } = makeDeps({ placeholderId: null });
  const result = await processPhotoTags(
    baseInput(),
    "[PHOTO:selfie]\ncaption",
    noopLog,
    deps,
  );

  assertEquals(rec.placeholderInserts.length, 1);
  assertEquals(rec.photoGenFired.length, 0,
    "generate-photo MUST NOT fire when placeholder insert failed");
  assertEquals(result.imageGenerating, false);
  assertEquals(result.pendingMessageId, null);
});

Deno.test("processPhotoTags: reserves a credit before generating and marks the job pre-charged", async () => {
  // BL-4: the authoritative spend is the atomic reservation, keyed on the
  // generationId, and the fired job carries pre_charged so it won't debit
  // again (it refunds on failure instead).
  const { deps, rec } = makeDeps({ placeholderId: "msg-7", fixedGenId: "gen-7" });
  const result = await processPhotoTags(
    baseInput(),
    "[PHOTO:selfie]\ncaption",
    noopLog,
    deps,
  );

  assertEquals(rec.reservations.length, 1);
  assertEquals(rec.reservations[0].referenceId, "gen-7");
  assertEquals(rec.photoGenFired.length, 1);
  assertEquals(rec.photoGenFired[0].pre_charged, true);
  assertEquals(result.imageGenerating, true);
});

Deno.test("processPhotoTags: insufficient credits at reservation → no gen, placeholder retired, text-only", async () => {
  // BL-4: even when the (racy) imageQuotaRemaining snapshot says >0, the
  // atomic reservation is the real gate. When it comes back insufficient
  // (-1) we must NOT fire generation, and must retire the placeholder so the
  // client stops waiting on a photo that will never arrive.
  const { deps, rec } = makeDeps({ placeholderId: "msg-9", reserveResult: -1 });
  const result = await processPhotoTags(
    baseInput({ imageQuotaRemaining: 5 }),
    "[PHOTO:selfie]\ncaption",
    noopLog,
    deps,
  );

  assertEquals(rec.reservations.length, 1);
  assertEquals(rec.photoGenFired.length, 0, "must not fire gen when reservation insufficient");
  assertEquals(rec.placeholdersFailed, ["msg-9"], "orphaned placeholder must be retired");
  assertEquals(result.imageGenerating, false);
  assertEquals(result.cleanedMessage, "caption");
});

Deno.test("processPhotoTags: platform=telegram → bypasses photo path entirely", async () => {
  // Photos only render in the app — for messenger platforms, the pipeline
  // returns early without firing gen, so a [PHOTO:selfie] from a Telegram
  // user doesn't trigger an image.
  const { deps, rec } = makeDeps();
  const result = await processPhotoTags(
    baseInput({ platform: "telegram" }),
    "[PHOTO:selfie]\ncaption",
    noopLog,
    deps,
  );

  assertEquals(rec.placeholderInserts.length, 0);
  assertEquals(rec.photoGenFired.length, 0);
  assertEquals(result.imageGenerating, false);
});

// ─────────────────────────────────────────────────────────────────────────
// menu request path
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: photoRequest from menu → trigger='menu' in analytics", async () => {
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput({
      photoRequest: { category: "selfie", subcategory: "selfie_walk", scene_hint: "" },
      menuPhotoTag: {
        tag: "[menu_request]",
        type: "selfie",
        description: "on a walk, golden hour",
      },
    }),
    "ловлю свет на канале",
    noopLog,
    deps,
  );

  assertEquals(rec.analyticsLogged.length, 1);
  assertEquals(rec.analyticsLogged[0].trigger, "menu");
  assertEquals(rec.placeholderInserts[0].metadata.subcategory, "selfie_walk");
});

// ─────────────────────────────────────────────────────────────────────────
// suggestions — Russian/English language detection
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: photo-reaction suggestions are Russian when user content is Cyrillic", async () => {
  const { deps } = makeDeps();
  const result = await processPhotoTags(
    baseInput({ content: "пришли селфи" }),
    "[PHOTO:selfie]\nкаптион",
    noopLog,
    deps,
  );

  assertEquals(result.suggestions.length, 4);
  assertExists(result.suggestions.find((s) => s.text === "можно ещё?"));
});

Deno.test("processPhotoTags: photo-reaction suggestions are English when user content is Latin", async () => {
  const { deps } = makeDeps();
  const result = await processPhotoTags(
    baseInput({ content: "send me a pic" }),
    "[PHOTO:selfie]\ncaption",
    noopLog,
    deps,
  );

  assertEquals(result.suggestions.length, 4);
  assertExists(result.suggestions.find((s) => s.text === "you look amazing"));
});

// ─────────────────────────────────────────────────────────────────────────
// Caption-to-image alignment — the suki+alexdepijp 27 Apr 04:15 fix
// ─────────────────────────────────────────────────────────────────────────

Deno.test("processPhotoTags: Claude's caption text becomes the Gemini photo_tag description", async () => {
  // BUG: previously the description sent to Gemini came from the
  // subcategory template (e.g. "casual setting, natural light"), so a
  // chat reply that read "наушники, телефон, ночной город за окном"
  // produced a picture of an empty daytime room — caption and image
  // drifted apart. Now Claude's caption is THE prompt.
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput({ content: "покажи как ты слушаешь музыку" }),
    "[PHOTO:object]\nнаушники, телефон, ночной город за окном — that's literally it",
    noopLog,
    deps,
  );

  assertEquals(rec.photoGenFired.length, 1);
  // The fired payload's photo_tag.description must include Claude's
  // caption — that's what Gemini is going to draw from.
  const firedDescription = rec.photoGenFired[0].photo_tag.description;
  assertEquals(
    firedDescription.includes("наушники"),
    true,
    `expected Claude's caption ("наушники...") in image prompt, got: "${firedDescription}"`,
  );
});

Deno.test("processPhotoTags: bare [PHOTO:type] with no caption falls back to template scene_hint", async () => {
  // When Claude only writes the flag (no description after), there's
  // nothing for Gemini except the subcategory template. Falling back to
  // scene_hint preserves the existing behaviour for that case.
  const { deps, rec } = makeDeps();
  await processPhotoTags(
    baseInput(),
    "[PHOTO:selfie]",
    noopLog,
    deps,
  );

  assertEquals(rec.photoGenFired.length, 1);
  const firedDescription = rec.photoGenFired[0].photo_tag.description;
  // Description is non-empty (template scene_hint kicked in).
  assertEquals(firedDescription.length > 0, true);
});
