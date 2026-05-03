// supabase/functions/_shared/ritual_emit.ts
//
// Ritual emit helpers — sub-spec H.
//
// Public surface (used by cron-rituals edge function):
//   - runDailyLookForUser(supabase, args) — Task 4
//
// Internals exported for testing:
//   - filterUnlockedChips
//   - buildDailyLookPrompt
//   - validateLLMOutput              (Task 4)
//   - buildDailyLookPayload          (Task 4)
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 6

import { PHOTO_MENU } from "./photo_menu.ts";
import {
  selectForPrompt, bucketForTimestamp, type MemoryForRecall,
} from "./memory_recall.ts";

// ─── Types (Task 4 references these) ───────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

export interface UnlockedChip {
  id: string;
  label: string;
  category: "selfie" | "outfit" | "place" | "mood";
  scene_hint: string;
}

export interface CharacterCanonForRitual {
  pet?: unknown;
}

// ─── Chip filter ───────────────────────────────────────────────────────

/**
 * Resolve the set of photo chips the user has unlocked given their level
 * and tier, with the same petless filter the photo menu applies.
 *
 * Output is the universe of chips the LLM can pick from for today's Daily Look.
 */
export function filterUnlockedChips(
  userLevel: number,
  userTier: SubscriptionTier,
  characterCanon: CharacterCanonForRitual | null,
): UnlockedChip[] {
  const userRank = TIER_RANK[userTier];
  const hasPet = characterCanon?.pet != null;
  const out: UnlockedChip[] = [];

  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      // Skip chips that lack a category (incomplete catalog rows).
      if (!sub.category) continue;

      // Skip spicy entirely (chat-history persistence; spec § 3.4).
      if (sub.category === "spicy") continue;

      // Level gate. Default to 1 if unlockLevel is undefined.
      const unlockLevel = sub.unlockLevel ?? 1;
      if (unlockLevel > userLevel) continue;

      // Tier gate (availability is a proxy for tier when not "level"/"base").
      const avail = sub.availability;
      if (avail === "plus" && userRank < 1) continue;
      if (avail === "pro"  && userRank < 2) continue;

      // Mobile visibility — Daily Look surfaces in chat (which is mobile-rendered),
      // so apply the mobile=hidden filter here too.
      if (sub.visibility?.mobile === "hidden") continue;

      // Pet gate.
      if (sub.requires?.petInCanon && !hasPet) continue;

      // Only the 4 V1 chat-rendered categories.
      if (
        sub.category !== "selfie" && sub.category !== "outfit" &&
        sub.category !== "place" && sub.category !== "mood"
      ) continue;

      out.push({
        id: sub.id,
        label: sub.label,
        category: sub.category,
        scene_hint: sub.scene_hint ?? "",
      });
    }
  }

  return out;
}

// ─── LLM prompt builder ────────────────────────────────────────────────

interface CharacterRow {
  id: string;
  name?: string | null;
  display_name?: string | null;
  system_prompt?: string | null;
}

interface BuildPromptArgs {
  character: CharacterRow;
  memories: MemoryForRecall[];
  unlockedChips: UnlockedChip[];
  localDateHuman: string;
  now: Date;
}

interface BuiltPrompt {
  system: string;
  user: string;
}

/** Render today's local date as "Saturday May 3" in user TZ. */
export function formatLocalDateHuman(localDate: string, timezone: string): string {
  const noon = new Date(`${localDate}T12:00:00`);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: timezone,
  }).format(noon);
}

/**
 * Build the Daily Look LLM prompt — character voice + memory context +
 * unlocked chip catalog. Output schema asks for { text, chip_id } JSON.
 */
export function buildDailyLookPrompt(args: BuildPromptArgs): BuiltPrompt {
  const { character, memories, unlockedChips, localDateHuman, now } = args;

  const top = selectForPrompt(memories, now, 10);
  const memoryBlock = top.length === 0
    ? "(no memories yet)"
    : top.map((m, i) => {
        const ts = bucketForTimestamp(m.created_at, now);
        return `${i + 1}. [${ts}] ${m.content}`;
      }).join("\n");

  const chipBlock = unlockedChips.length === 0
    ? "(no chips unlocked — should not happen; abort)"
    : unlockedChips.map((c) =>
        `- ${c.id} (${c.category}): ${c.label}`,
      ).join("\n");

  const characterName =
    character.display_name || character.name || character.id;

  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const user = `Today is ${localDateHuman}.

Send a "Daily Look" — a one-off playful note about how you look or feel
today. Match ${characterName}'s voice and the user's relationship vibe.

Recent memories about the user (top ${top.length} by recall score):
${memoryBlock}

Photo chips the user has unlocked at their level — pick ONE that fits today's vibe:
${chipBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 1-280 chars, casual, in-character>",
  "chip_id": "<one of the unlocked chip ids above>"
}

Rules:
- Pick exactly ONE chip — that's the photo the user can tap "More" to materialize.
- text references the chip's vibe (outfit / place / mood) but does NOT need to name it literally.
- No CTA in text; the card has buttons.
- Stay in voice. No fourth wall.`;

  return { system, user };
}
