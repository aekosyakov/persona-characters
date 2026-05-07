// scripts/smoke_daily_look.ts
//
// Force-fire a daily_look ritual for a specific (user, character) pair.
// Bypasses the 72h active-user gate built into runDailyLookForUser, so this
// is the right tool for "send daily_look to user X regardless of activity"
// (re-engagement nudges, demo seeds, etc.).
//
// What it does (mirrors runDailyLookForUser sans the active-user check):
//   1. Find the conversation
//   2. Read character + level + memories + active mode
//   3. Filter unlocked chips
//   4. Build prompt + generate Daily Look (LLM picks chip + writes text)
//   5. Resolve sceneHint via findSubcategoryById, build prompt
//      (sceneHint + city + outfit) — same shape as menu-tap photos
//   6. Generate photo + upload
//   7. Insert messages row with card_kind="daily_look"
//   8. UPSERT ritual_runs row (delete existing for today's dedup_key first)
//
// Usage:
//   deno run --allow-env --allow-net --allow-read \
//     scripts/smoke_daily_look.ts <user_id> <character_id>
//
// Env: reads .env for SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//      ATLAS_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY,
//      and gen-side keys (FAL_KEY, REPLICATE_API_TOKEN, etc — whatever
//      image_gen.ts needs).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildDailyLookPayload,
  buildDailyLookPrompt,
  filterUnlockedChips,
  generateDailyLook,
  formatLocalDateHuman,
  type SubscriptionTier,
} from "../supabase/functions/_shared/ritual_emit.ts";
import {
  selectForPrompt,
  bucketForTimestamp,
  type MemoryForRecall,
} from "../supabase/functions/_shared/memory_recall.ts";
import { findSubcategoryById } from "../supabase/functions/_shared/photo_menu.ts";
import { pickOutfit } from "../supabase/functions/_shared/outfit_pools.ts";
import {
  generateCharacterImage,
  generateSceneImage,
  uploadGeneratedSelfie,
} from "../supabase/functions/_shared/image_gen.ts";

const env: Record<string, string> = {};
try {
  for (const line of (await Deno.readTextFile(".env")).split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
} catch { /* fine */ }

for (const [k, v] of Object.entries(env)) {
  if (!Deno.env.get(k)) Deno.env.set(k, v);
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const [userId, characterId] = Deno.args;
if (!userId || !characterId) {
  console.error("Usage: scripts/smoke_daily_look.ts <user_id> <character_id>");
  Deno.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

console.log(`\n→ Force-firing daily_look for user=${userId} character=${characterId}`);

// 1. Conversation
const { data: convo } = await supabase
  .from("conversations")
  .select("id")
  .eq("user_id", userId)
  .eq("character_id", characterId)
  .order("last_message_at", { ascending: false })
  .limit(1)
  .maybeSingle();
if (!convo?.id) {
  console.error("✗ no conversation");
  Deno.exit(1);
}
const conversationId = convo.id as string;

// 2. Character + level + memories + style
const [
  { data: character },
  { data: rel },
  { data: memoryRows },
  { data: styleRow },
  { data: profile },
] = await Promise.all([
  supabase.from("characters")
    .select("id, name, system_prompt, life_details, visual_identity, canon, gender")
    .eq("id", characterId).maybeSingle(),
  supabase.from("relationship_levels")
    .select("level").eq("user_id", userId).eq("character_id", characterId).maybeSingle(),
  supabase.from("character_memories")
    .select("id, memory_type, content, importance, created_at, pinned, used_count, last_used_at")
    .eq("user_id", userId).eq("character_id", characterId).is("archived_at", null),
  supabase.from("user_character_styles")
    .select("roleplay_id").eq("user_id", userId).eq("character_id", characterId).maybeSingle(),
  supabase.from("profiles")
    .select("subscription_tier, timezone").eq("id", userId).maybeSingle(),
]);

if (!character) {
  console.error("✗ no character");
  Deno.exit(1);
}

const userTier: SubscriptionTier =
  (profile?.subscription_tier === "plus" || profile?.subscription_tier === "pro")
    ? profile.subscription_tier : "free";
const timezone = profile?.timezone ?? "UTC";
const userLevel = (rel?.level as number | undefined) ?? 1;
const now = new Date();
const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(now);

console.log(`  tier=${userTier} tz=${timezone} level=${userLevel} localDate=${localDate}`);

// 3. Chip universe
const lifeDetails = (character as { life_details?: { pet?: unknown } | null }).life_details;
const canon = { pet: lifeDetails?.pet };
const unlockedChips = filterUnlockedChips(userLevel, userTier, canon);
if (unlockedChips.length === 0) {
  console.error("✗ no unlocked chips");
  Deno.exit(1);
}
console.log(`  ${unlockedChips.length} unlocked chips`);

// 4. Prompt + generate
const memories = (memoryRows ?? []) as MemoryForRecall[];
const localDateHuman = formatLocalDateHuman(localDate, timezone);
const built = buildDailyLookPrompt({
  character: character as Parameters<typeof buildDailyLookPrompt>[0]["character"],
  memories,
  unlockedChips,
  localDateHuman,
  now,
});
const parsed = await generateDailyLook(built, unlockedChips);
if (!parsed) {
  console.error("✗ daily_look LLM gen failed");
  Deno.exit(1);
}
console.log(`  LLM picked chip=${parsed.chip_id}, text="${parsed.text.slice(0, 80)}..."`);

// 5. Payload
const activeMode = (styleRow?.roleplay_id as string | null | undefined) ?? null;
const payload = buildDailyLookPayload(parsed, unlockedChips, activeMode);
if (!payload) {
  console.error("✗ payload build failed");
  Deno.exit(1);
}

// 6. Photo gen — same as orchestrator
const subId = payload.photo_request.subcategory;
const resolved = findSubcategoryById(subId);
const sceneHint = resolved?.sub.scene_hint ?? "casual setting, natural light";
const charCanon = (character as { canon?: Record<string, unknown> | null }).canon ?? null;
const charCity = (charCanon?.["current_city"] as string | undefined) ?? "";
const charGender = (character as { gender?: string }).gender ?? "female";
const cityStr = charCity ? `, ${charCity}` : "";
const isScene = payload.photo_request.category === "place";
const outfitStr = !isScene ? ", " + pickOutfit(subId, charGender) : "";
const description = `${sceneHint}${cityStr}${outfitStr}`;
payload.photo_request.scene_hint = sceneHint;
console.log(`  photo prompt: ${description.slice(0, 120)}`);

const visualIdentity = (character as { visual_identity?: unknown }).visual_identity as
  | Record<string, string> | null;
const photoBytes = isScene
  ? await generateSceneImage(description, "atmosphere", characterId)
  : await generateCharacterImage(characterId, description, visualIdentity);
if (!photoBytes) {
  console.error("✗ photo gen returned null");
  Deno.exit(1);
}
const upload = await uploadGeneratedSelfie(photoBytes, userId, characterId);
if (!upload?.signedUrl) {
  console.error("✗ photo upload failed");
  Deno.exit(1);
}
payload.photo_url = upload.signedUrl;
payload.photo_storage_path = upload.storagePath;
console.log(`  photo uploaded to ${upload.storagePath}`);

// 7. Reset existing dedup row for today (so re-runs don't conflict)
await supabase.from("ritual_runs")
  .delete()
  .eq("user_id", userId).eq("character_id", characterId)
  .eq("ritual_id", "daily_look").eq("dedup_key", localDate);

// 8. Insert messages row
const { error: msgErr } = await supabase.from("messages").insert({
  conversation_id: conversationId,
  role: "assistant",
  content: "",
  metadata: {
    kind: "card",
    card_kind: "daily_look",
    version: 1,
    payload,
  },
});
if (msgErr) {
  console.error("✗ messages insert failed", msgErr);
  Deno.exit(1);
}

// 9. Insert ritual_runs as delivered
await supabase.from("ritual_runs").insert({
  user_id: userId,
  character_id: characterId,
  ritual_id: "daily_look",
  status: "delivered",
  dedup_key: localDate,
  delivered_at: new Date().toISOString(),
  output_type: "photo_card",
  output_payload: payload,
});

// 10. Lazy-create + update user_character_rituals
await supabase.from("user_character_rituals").upsert({
  user_id: userId,
  character_id: characterId,
  ritual_id: "daily_look",
  enabled: true,
  state: "active",
  last_run_at: now.toISOString(),
  updated_at: now.toISOString(),
}, { onConflict: "user_id,character_id,ritual_id" });

console.log(`✓ delivered for ${userId}/${characterId}\n`);
