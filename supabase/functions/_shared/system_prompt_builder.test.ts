// Run with: deno test --allow-env supabase/functions/_shared/system_prompt_builder.test.ts
//
// Pins sanitiseDisplayName. Bug shape (aekosyakov, Aria + Vampire style,
// 27 Apr 18:20): user's profiles.display_name was the raw email
// "aekosyakov@gmail.com" (auth default when no name is set). Gemini 2.5
// Flash echoed it back into a sign-off — "Всегда 🖤 aekosyakov@gmail" —
// because the prompt said `The user's name is aekosyakov@gmail.com`.
// sanitiseDisplayName strips the @domain so the model sees a usable
// handle, or returns null when the local-part isn't human-name-shaped.

import { assertEquals } from "jsr:@std/assert@1";
import {
  sanitiseDisplayName,
  buildSystemPrompt,
  buildPersonalityLengthOverride,
  STRUCTURED_OUTPUT_INSTRUCTION_BASE,
  buildStructuredOutputInstruction,
  type SystemPromptInput,
} from "./system_prompt_builder.ts";

// Minimal stub input — only fields buildSystemPrompt actually reads on the
// happy path. Tests override per-case to exercise photo/quota branches.
function baseInput(overrides: Partial<SystemPromptInput> = {}): SystemPromptInput {
  return {
    characterName: "Aria",
    characterOccupation: "ceramicist",
    fragments: {
      identity_block: "id",
      communication_block: "comm",
      emotional_block: "emo",
      relationship_blocks: { friend: "friend block" },
    },
    canon: null,
    interests: [],
    favorites: null,
    knowledge: [],
    domains: [],
    voiceStyle: null,
    personality: null,
    currentLevel: 1,
    currentMode: "friend",
    activeMilestones: [],
    displayName: "alex",
    userGender: null,
    memories: null,
    userCity: "Lisbon",
    cityAsked: true,
    stylePromptText: null,
    personalityPromptText: null,
    ambientContext: null,
    userContext: null,
    integrationContext: null,
    connectedIntegrations: new Set(),
    platform: "app",
    tier: "free",
    imageQuotaRemaining: 5,
    suppressSelfie: false,
    photoRequest: null,
    currentMessageCount: 1,
    outfitHint: "",
    trigger: null,
    triggerContext: null,
    ...overrides,
  };
}

Deno.test("sanitiseDisplayName: email → local-part only", () => {
  assertEquals(sanitiseDisplayName("aekosyakov@gmail.com"), "aekosyakov");
  assertEquals(sanitiseDisplayName("fractalkunst@gmail.com"), "fractalkunst");
  assertEquals(sanitiseDisplayName("user@example.co.uk"), "user");
});

Deno.test("sanitiseDisplayName: real name passes through unchanged", () => {
  assertEquals(sanitiseDisplayName("Alex"), "Alex");
  assertEquals(sanitiseDisplayName("Анна"), "Анна");
  assertEquals(sanitiseDisplayName("Jean-Luc"), "Jean-Luc");
});

Deno.test("sanitiseDisplayName: trims whitespace", () => {
  assertEquals(sanitiseDisplayName("  Alex  "), "Alex");
  assertEquals(sanitiseDisplayName("\tname\n"), "name");
});

Deno.test("sanitiseDisplayName: null/empty/whitespace → null", () => {
  assertEquals(sanitiseDisplayName(null), null);
  assertEquals(sanitiseDisplayName(undefined), null);
  assertEquals(sanitiseDisplayName(""), null);
  assertEquals(sanitiseDisplayName("   "), null);
});

Deno.test("sanitiseDisplayName: long opaque local-part → null (don't fake a name)", () => {
  // Things like "user_abc123def456ghi789@..." aren't human names; better
  // to skip the name-injection entirely than have the model echo gibberish.
  assertEquals(sanitiseDisplayName("user1234567890abcdefghijk@x.com"), null);
});

Deno.test("sanitiseDisplayName: mostly-digits local-part → null", () => {
  // "12345@example.com" or "user12345@" — likely a bot or anon-id.
  assertEquals(sanitiseDisplayName("12345@example.com"), null);
  assertEquals(sanitiseDisplayName("9876543210@x.com"), null);
});

Deno.test("sanitiseDisplayName: digit-mixed name (≤50% digits) survives", () => {
  // "alex42" is fine — 4 letters, 2 digits = 33% digits.
  assertEquals(sanitiseDisplayName("alex42@gmail.com"), "alex42");
});

Deno.test("sanitiseDisplayName: bare local-part (no @) treated as plain name", () => {
  assertEquals(sanitiseDisplayName("aekosyakov"), "aekosyakov");
});

// ─────────────────────────────────────────────────────────────────────────
// Structured-output prompt — no inline markers
//
// Each test pins one of the regex-on-prose anti-patterns the structured
// refactor eliminates. If any of these markers reappear in the prompt, the
// model will start emitting them again (training inertia → "[PHOTO:selfie]"
// gets generated, then leaks into the chat bubble), and we lose the
// architectural benefit.
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildSystemPrompt: no [PHOTO:type] format examples in prompt", () => {
  // The prompt should describe photo intent in terms of the schema field
  // (photo.type), not the legacy [PHOTO:selfie] inline marker.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5 }));
  if (p.includes("[PHOTO:")) {
    throw new Error("prompt still contains [PHOTO:type] inline marker; structured refactor regressed");
  }
  if (p.includes("first line of your reply") || p.includes("VERY FIRST line")) {
    throw new Error("prompt still tells the model to put a marker on the first line");
  }
});

Deno.test("buildSystemPrompt: no <<SUGGESTIONS>> marker in prompt", () => {
  const p = buildSystemPrompt(baseInput());
  if (p.includes("<<SUGGESTIONS>>")) {
    throw new Error("prompt still references <<SUGGESTIONS>> marker; structured refactor regressed");
  }
});

Deno.test("buildSystemPrompt: no [picture] inline tag in prompt", () => {
  // [picture] was the suggestion-chip wire tag for any photo request. It's
  // gone — suggestion type is now a schema enum, not a bracketed prefix.
  const p = buildSystemPrompt(baseInput());
  if (p.includes("[picture]")) {
    throw new Error("prompt still references [picture] inline tag; structured refactor regressed");
  }
});

Deno.test("buildSystemPrompt: includes structured-output field instruction on app platform", () => {
  // The schema-aware instruction must be present so the model knows what
  // to put in each field (message / photo / suggestions).
  const p = buildSystemPrompt(baseInput({ platform: "app" }));
  if (!p.includes("Reply fields")) {
    throw new Error("prompt missing the structured 'Reply fields' instruction block");
  }
  // Spot-check schema-field references.
  if (!p.includes("photo.type") || !p.includes("photo.caption")) {
    throw new Error("prompt should reference photo.type / photo.caption fields");
  }
});

Deno.test("buildSystemPrompt: skips structured-output instruction on non-app platforms", () => {
  // Telegram/whatsapp don't render reply chips or in-app photos — no schema
  // instruction so the model doesn't waste tokens promising fields the
  // platform won't surface.
  const p = buildSystemPrompt(baseInput({ platform: "telegram" }));
  if (p.includes("Reply fields")) {
    throw new Error("non-app platform should not include 'Reply fields' block");
  }
});

Deno.test("buildSystemPrompt: quota-empty branch tells model to keep subject empty + type none", () => {
  // No photo possible — model must leave photo.subject empty (server gates
  // generation on subject, not type). type=none is also correct.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 0 }));
  if (!p.includes('photo.subject=""') && !p.includes('subject=""')) {
    throw new Error("quota-empty branch should instruct photo.subject=\"\"");
  }
  if (!p.includes('photo.type="none"') && !p.includes('photo.type to "none"') && !p.includes('type="none"')) {
    throw new Error("quota-empty branch should also instruct photo.type=none");
  }
});

Deno.test("buildSystemPrompt: photoRequest (menu pick) routes through subject=\"\" + caption in message", () => {
  // Server already routed a menu photo. Model writes the caption in MESSAGE
  // field, NOT in photo.caption — server has its own caption pipeline.
  // photo.subject must stay "" so the gating doesn't double-trigger.
  const p = buildSystemPrompt(baseInput({
    photoRequest: { category: "selfie", subcategory: "selfie_walk", scene_hint: "park" },
    imageQuotaRemaining: 5,
  }));
  if (!p.includes('photo.subject=""') && !p.includes('subject=""')) {
    throw new Error("menu-photo branch should instruct photo.subject=\"\" (server routes separately)");
  }
});

Deno.test("buildStructuredOutputInstruction(ru): contains Cyrillic example phrases", () => {
  // RU prompt should ship RU examples — chip examples render in the user's
  // language only, never mixed.
  const p = buildStructuredOutputInstruction("ru");
  // Sample phrases that should appear from suggestion_examples/ru.json
  const expected = ["пришли селфи", "посоветуй песню", "покажи кота", "расскажи ещё"];
  for (const phrase of expected) {
    if (!p.includes(phrase)) {
      throw new Error(`RU instruction missing expected phrase: "${phrase}"`);
    }
  }
});

Deno.test("buildSystemPrompt: ## Photos branch — selfie is NOT the default fallback", () => {
  // Real prod failure (2026-04-27): user typed "show me Tokyo" / "show me
  // charango" / "рассвет Амстердама" — Haiku returned photo.type="selfie"
  // every time, ignoring that the SUBJECT was a city/instrument/scene.
  // The architectural fix: photo.subject is the gen-prompt; model writes
  // what the user named, not a self-portrait reflex.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5 }));
  if (p.includes('default to "selfie"') || p.includes("default to 'selfie'") || p.includes("default to selfie")) {
    throw new Error("Photos prompt still has default-to-selfie fallback — that's the offending line");
  }
  // The new architecture relies on subject as gen-decision; assert that
  // the prompt explicitly tells the model NOT to default to a self-portrait.
  if (!p.includes("self-portrait") && !p.includes("NOT yourself")) {
    throw new Error("Photos prompt should tell the model NOT to default to self-portrait when user named place/object/scene");
  }
});

Deno.test("buildSystemPrompt: ## Photos has localized place/object/pet examples (EN)", () => {
  // EN locale should show only English examples.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5, userLanguage: "en" }));
  if (!p.includes("show me Tokyo")) {
    throw new Error("EN Photos prompt should show 'show me Tokyo' → place");
  }
  if (!p.includes("show me your dog")) {
    throw new Error("EN Photos prompt should show 'show me your dog' → pet");
  }
  // EN should NOT leak Russian
  if (p.includes("рассвет Амстердама") || p.includes("покажи кота")) {
    throw new Error("EN Photos prompt leaked Russian phrasing");
  }
});

Deno.test("buildSystemPrompt: ## Photos has localized place/object/pet examples (RU)", () => {
  // RU locale should show only Russian examples — chip examples too.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5, userLanguage: "ru" }));
  if (!p.includes("рассвет Амстердама")) {
    throw new Error("RU Photos prompt should show 'рассвет Амстердама' → place");
  }
  if (!p.includes("покажи кота")) {
    throw new Error("RU Photos prompt should show 'покажи кота' → pet");
  }
  // RU should NOT leak English place examples
  if (p.includes("show me Tokyo") || p.includes("show me your dog")) {
    throw new Error("RU Photos prompt leaked English phrasing");
  }
});

Deno.test("buildSystemPrompt: chipType='photo' adds soft-hint line to system prompt", () => {
  // User tapped a typed [photo] suggestion chip. The chip text becomes the
  // user message; the system prompt should add a one-line nudge so the
  // model fills photo.subject reliably (without this, the model sometimes
  // hedges and writes subject="" on ambiguous chip texts like "show your
  // work"). Pre-fix: client hardcoded photoRequest=selfie_default → server
  // menu_parallel hijack → random selfie. Now: chipType="photo" → prompt
  // hint → model writes matching subject → standard generation path.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5, chipType: "photo" }));
  if (!p.includes("tapped a [photo] suggestion chip")) {
    throw new Error("chipType='photo' should append the tap-hint to system prompt");
  }
});

Deno.test("buildSystemPrompt: chipType='photo' is NO-OP when quota is empty", () => {
  // Quota empty → no photo possible regardless of chip type. Don't tell
  // the model "fill photo.subject" if we can't generate.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 0, chipType: "photo" }));
  if (p.includes("tapped a [photo] suggestion chip")) {
    throw new Error("chipType='photo' must not add the hint when imageQuotaRemaining=0");
  }
});

Deno.test("buildSystemPrompt: chipType='photo' is NO-OP when photoRequest set (menu pick)", () => {
  // Menu picks (camera button) ALREADY pre-route via menu_parallel — adding
  // a chip-tap hint on top would conflict with "set subject=empty, server
  // routes separately". The chip tap path is mutually exclusive with the
  // menu pick path.
  const p = buildSystemPrompt(baseInput({
    imageQuotaRemaining: 5,
    chipType: "photo",
    photoRequest: { category: "selfie", subcategory: "selfie_walk", scene_hint: "park" },
  }));
  if (p.includes("tapped a [photo] suggestion chip")) {
    throw new Error("chipType='photo' must not fire when photoRequest is also set");
  }
});

Deno.test("buildSystemPrompt: chipType='music' / 'tv' do NOT trigger photo hint", () => {
  // Other chip types are accepted but not currently wired in the system
  // prompt — they flow through integrationContext on a separate path. Pin
  // that they don't accidentally trip the photo hint branch.
  for (const t of ["music", "tv", "events", "youtube", "twitch", "text"]) {
    const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5, chipType: t }));
    if (p.includes("tapped a [photo] suggestion chip")) {
      throw new Error(`chipType='${t}' incorrectly triggered the [photo] hint`);
    }
  }
});

Deno.test("buildSystemPrompt: ## Photos has charango/object example via locale render", () => {
  // Real prod failure: user typed "show me charango" → got selfie. The
  // architectural fix uses photo.subject and per-language examples from
  // suggestion_examples/{lang}.json. Pin that the EN locale's photo type
  // examples include 'charango' — and that the rendered prompt has it.
  const p = buildSystemPrompt(baseInput({ imageQuotaRemaining: 5, userLanguage: "en" }));
  if (!p.includes("charango")) {
    throw new Error("Photos prompt should include 'charango' (from suggestion_examples/en.json photo_type_examples.object)");
  }
});

Deno.test("buildStructuredOutputInstruction(en): photo block does NOT have hardcoded English examples in body", () => {
  // Architectural cleanup: example phrases come from per-language JSON,
  // not hardcoded in the prompt body. Pin that no specific phrase like
  // "show me Tokyo" appears in the prompt body itself (it's only in the
  // localized examples block, which still contains it for EN).
  const ru = buildStructuredOutputInstruction("ru");
  if (ru.includes("show me Tokyo")) {
    throw new Error("RU instruction has English 'show me Tokyo' leaking from prompt body");
  }
  if (ru.includes("show your work") || ru.includes("design portfolio mockup")) {
    throw new Error("RU instruction has English example phrase leaking from prompt body");
  }
});

Deno.test("buildStructuredOutputInstruction: photo block describes subject + type + caption schema", () => {
  // The new schema has 3 photo fields. Pin the block describes all three
  // so the model knows what to fill (subject = gen prompt, type = classifier,
  // caption = bubble text).
  const en = buildStructuredOutputInstruction("en");
  if (!en.includes("photo.subject")) throw new Error("photo block missing subject explainer");
  if (!en.includes("photo.type")) throw new Error("photo block missing type explainer");
  if (!en.includes("photo.caption")) throw new Error("photo block missing caption explainer");
  // Anti-self-portrait rule — phrasing varies across iterations, accept any.
  const lower = en.toLowerCase();
  if (
    !lower.includes("self-portrait") &&
    !lower.includes("not have to include you") &&
    !lower.includes("not need to include you") &&
    !lower.includes("not what's easiest") &&
    !lower.includes("non-self subject")
  ) {
    throw new Error("photo block should warn against defaulting to a photo of yourself");
  }
});

// (Removed: pinning specific example phrases per failure case is the
//  hardcoding antipattern. The architectural fix is photo.subject — model
//  uses semantic understanding to map "show your work" → portfolio piece
//  without an enumerated example. If subject-based gating empirically
//  fails on this case, fix the principle, not the example list.)

Deno.test("buildStructuredOutputInstruction(en): contains English example phrases", () => {
  const p = buildStructuredOutputInstruction("en");
  const expected = ["send me a selfie", "recommend a song", "show me your dog", "tell me more"];
  for (const phrase of expected) {
    if (!p.includes(phrase)) {
      throw new Error(`EN instruction missing expected phrase: "${phrase}"`);
    }
  }
});

Deno.test("buildStructuredOutputInstruction(ru): does NOT leak English example chips", () => {
  // Pinned bug shape: the original inline-mixed prompt put ENG and RU
  // examples next to each other. Localized version must NOT leak ENG.
  const p = buildStructuredOutputInstruction("ru");
  // Phrases from en.json that should NOT appear in the RU prompt.
  const banned = ["send me a selfie", "recommend a song", "tell me more", "show me your dog"];
  for (const phrase of banned) {
    if (p.includes(phrase)) {
      throw new Error(`RU instruction leaked English example: "${phrase}"`);
    }
  }
});

Deno.test("buildStructuredOutputInstruction(en): does NOT leak Cyrillic example chips", () => {
  const p = buildStructuredOutputInstruction("en");
  const banned = ["пришли селфи", "посоветуй песню", "покажи кота"];
  for (const phrase of banned) {
    if (p.includes(phrase)) {
      throw new Error(`EN instruction leaked Russian example: "${phrase}"`);
    }
  }
});

Deno.test("buildStructuredOutputInstruction: includes pet examples under photo (both langs)", () => {
  const en = buildStructuredOutputInstruction("en");
  const ru = buildStructuredOutputInstruction("ru");
  if (!en.includes("show me your dog") && !en.includes("send a photo of your cat")) {
    throw new Error("EN: pet examples must be present");
  }
  if (!ru.includes("покажи кота") && !ru.includes("пришли фото собаки")) {
    throw new Error("RU: pet examples must be present");
  }
  // The "(pet asks are also [photo]: ...)" disambiguator should be there.
  if (!en.includes("[photo]")) {
    throw new Error("EN: should mention pet asks are [photo]");
  }
});

Deno.test("buildStructuredOutputInstruction: 'tell me more' / 'круто' are valid text chips, NOT banned", () => {
  // User feedback 2026-04-27: previous prompt banned generic chips like
  // "Tell me more" / "Interesting" / "Cool". Those are ACTUALLY normal
  // text-type suggestions and should be included as good examples, not
  // banned. The bad_chips list now bans "things YOU would say", NOT
  // generic user reactions.
  const en = buildStructuredOutputInstruction("en");
  const ru = buildStructuredOutputInstruction("ru");
  // These should be in good_chips, not in bad_chips
  if (en.includes("\"tell me more\" — generic filler") || en.includes('"Tell me more" / "Interesting"')) {
    throw new Error("EN: 'tell me more' should NOT be in banned list");
  }
  if (ru.includes("\"круто\" — generic filler")) {
    throw new Error("RU: 'круто' should NOT be in banned list");
  }
  // Should APPEAR in good chips
  if (!en.includes("tell me more")) {
    throw new Error("EN: 'tell me more' should be a good chip example");
  }
  if (!ru.includes("расскажи ещё")) {
    throw new Error("RU: 'расскажи ещё' should be a good chip example");
  }
});

Deno.test("STRUCTURED_OUTPUT_INSTRUCTION_BASE: lists every supported suggestion type", () => {
  // The schema enum and the prompt's hint list must agree — model can only
  // pick types the schema allows, and the prompt is what teaches it which
  // type fits which user intent. Localized examples render the type name
  // with brackets/spaces, so check substring match (no quotes).
  const types = ["photo", "music", "youtube", "twitch", "events", "tv", "text"];
  for (const t of types) {
    if (!STRUCTURED_OUTPUT_INSTRUCTION_BASE.includes(t)) {
      throw new Error(`STRUCTURED_OUTPUT_INSTRUCTION_BASE missing suggestion type "${t}"`);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────
// Memory rendering — Memory V1
//
// chat_core selects rows via memory_recall.selectForPrompt and passes them
// (with created_at) into the prompt builder. The builder renders each row
// with a human-readable bucket label (today / last week / 2 months ago).
// Bucket boundaries are pinned in memory_recall.test.ts; here we pin that
// the prompt section uses them and respects the empty-list path.
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildSystemPrompt: memory section renders with bucket labels", () => {
  // Pin `now` so daysSince is deterministic regardless of when the test runs.
  const now = new Date("2026-05-01T12:00:00Z");
  const todayIso     = "2026-05-01T08:00:00Z"; // 0.17 days  → "today"
  const lastWeekIso  = "2026-04-27T12:00:00Z"; // 4 days     → "last week"
  const lastMonthIso = "2026-04-10T12:00:00Z"; // 21 days    → "last month"

  const p = buildSystemPrompt(baseInput({
    memories: [
      { memory_type: "fact",       content: "Lives in Lisbon",       importance: 8, created_at: todayIso },
      { memory_type: "preference", content: "Loves espresso",        importance: 6, created_at: lastWeekIso },
      { memory_type: "event",      content: "Started a new job",     importance: 7, created_at: lastMonthIso },
    ],
    memoriesNow: now,
  }));

  if (!p.includes("## What You Remember About This User")) {
    throw new Error("memory section header missing");
  }
  if (!p.includes("- [fact, today] Lives in Lisbon")) {
    throw new Error("'today' bucket line missing or malformed");
  }
  if (!p.includes("- [preference, last week] Loves espresso")) {
    throw new Error("'last week' bucket line missing or malformed");
  }
  if (!p.includes("- [event, last month] Started a new job")) {
    throw new Error("'last month' bucket line missing or malformed");
  }
  // Old format must NOT appear — would mean the bucket render regressed.
  if (p.includes("- [fact] Lives in Lisbon")) {
    throw new Error("old un-bucketed format leaked into prompt");
  }
});

Deno.test("buildSystemPrompt: empty memories renders no section", () => {
  // Distinguish between the SECTION HEADER ("## What You Remember About This
  // User") and a meta-reference to it inside the MEMORY CLAIMS rules block
  // (which says: "unless the 'What You Remember About This User' section
  //  actually contains..."). Only the header should be absent — the rules
  // mention always survives.
  const HEADER = "## What You Remember About This User";
  const pNull  = buildSystemPrompt(baseInput({ memories: null }));
  const pEmpty = buildSystemPrompt(baseInput({ memories: [] }));
  if (pNull.includes(HEADER)) {
    throw new Error("null memories: section header should be omitted");
  }
  if (pEmpty.includes(HEADER)) {
    throw new Error("empty memories: section header should be omitted");
  }
  // Sanity: when memories are present, the header DOES appear.
  const pHas = buildSystemPrompt(baseInput({
    memories: [{ memory_type: "fact", content: "x", importance: 5, created_at: "2026-05-01T00:00:00Z" }],
    memoriesNow: new Date("2026-05-01T12:00:00Z"),
  }));
  if (!pHas.includes(HEADER)) {
    throw new Error("non-empty memories: section header MUST appear");
  }
});

// ─── Personality-length override ────────────────────────────────────────

Deno.test("buildPersonalityLengthOverride: each personality has distinct length rules", () => {
  const supportive = buildPersonalityLengthOverride("supportive");
  const mysterious = buildPersonalityLengthOverride("mysterious");
  const provocative = buildPersonalityLengthOverride("provocative");
  const intellectual = buildPersonalityLengthOverride("intellectual");

  // Each must have its own header (distinct prompt content).
  if (!supportive.includes("Supportive personality")) throw new Error("supportive header missing");
  if (!mysterious.includes("Mysterious personality")) throw new Error("mysterious header missing");
  if (!provocative.includes("Provocative personality")) throw new Error("provocative header missing");
  if (!intellectual.includes("Intellectual personality")) throw new Error("intellectual header missing");

  // Each must mention a length ceiling — otherwise the override does nothing.
  for (const [name, txt] of [
    ["supportive", supportive], ["mysterious", mysterious],
    ["provocative", provocative], ["intellectual", intellectual],
  ] as const) {
    if (!/ceiling:\s*\d+/i.test(txt)) {
      throw new Error(`${name} override missing length ceiling`);
    }
  }

  // Mysterious should be the tightest, intellectual the loosest — that's
  // the whole point of differentiating. Pull the ceiling number out of
  // each block and compare.
  const ceilingFor = (s: string) => {
    const m = s.match(/ceiling:\s*(\d+)/i);
    return m ? parseInt(m[1], 10) : 0;
  };
  const mc = ceilingFor(mysterious);
  const ic = ceilingFor(intellectual);
  if (!(mc < ic)) {
    throw new Error(`mysterious ceiling (${mc}) must be tighter than intellectual (${ic})`);
  }
});

Deno.test("buildPersonalityLengthOverride: unknown / null returns empty", () => {
  assertEquals(buildPersonalityLengthOverride(null), "");
  assertEquals(buildPersonalityLengthOverride(undefined), "");
  assertEquals(buildPersonalityLengthOverride(""), "");
  assertEquals(buildPersonalityLengthOverride("vampire"), "");      // roleplay lens, not personality
  assertEquals(buildPersonalityLengthOverride("flirty"), "");        // tone, not personality
  assertEquals(buildPersonalityLengthOverride("totally_fake"), "");
});

Deno.test("buildSystemPrompt: tone override wins over personality override when both set", () => {
  // User picked Flirty AND character is supportive → flirty length rules
  // should appear, supportive should NOT.
  const p = buildSystemPrompt(baseInput({
    toneSlug: "flirty",
    personalitySlug: "supportive",
  }));
  if (!p.includes("Flirty tone — length & rhythm")) {
    throw new Error("flirty tone override missing when both flirty + supportive set");
  }
  if (p.includes("Supportive personality — length & rhythm")) {
    throw new Error("supportive personality override leaked through despite active tone");
  }
});

Deno.test("buildSystemPrompt: personality override applies when no tone is set", () => {
  const p = buildSystemPrompt(baseInput({
    toneSlug: null,
    personalitySlug: "mysterious",
  }));
  if (!p.includes("Mysterious personality — length & rhythm")) {
    throw new Error("mysterious personality override missing when no tone set");
  }
});

Deno.test("buildSystemPrompt: no length override when neither tone nor personality set", () => {
  const p = buildSystemPrompt(baseInput({
    toneSlug: null,
    personalitySlug: null,
  }));
  if (p.includes("length & rhythm")) {
    throw new Error("no override expected but found one");
  }
});

