// _shared/persist_starters.ts
//
// After Claude returns a profile, two pieces of UGC ugc_params need to be
// kept in sync:
//   * legacy single-language fields — `conversation_starters`,
//     `greeting_sequence` — read by older client builds.
//   * bilingual fields — `conversation_starters_by_lang.{en,ru}`,
//     `greeting_sequence_by_lang.{en,ru}` — read by Phase B2 clients.
//
// This helper writes the primary-language copy to both, then fires the
// translate pass to fill the missing-language slot. Lives in `_shared`
// because BOTH the inline enrich path (generate-character) AND the
// background enrich path (enrich-character-claude) need to do the same
// thing — extracting it keeps them from drifting.
//
// The translate pass is intentionally fire-and-forget: the legacy field
// is already populated with the primary language, so the chat experience
// is never blocked. Subsequent reads (after Haiku finishes) upgrade the
// blob in place.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { translateStarters, type LangPair } from "./translate_starters.ts";

export async function persistStartersWithTranslate(
  supabase: SupabaseClient,
  characterId: string,
  input: {
    openingLine: string;
    conversationStarters: string[];
    primaryLang: LangPair;
  },
): Promise<void> {
  const greetingSeq = [
    input.openingLine,
    ...input.conversationStarters.slice(0, 2),
  ];
  const targetLang: LangPair = input.primaryLang === "ru" ? "en" : "ru";

  // ── 1. Write primary language copy synchronously ───────────────────────
  const { data: row } = await supabase
    .from("characters")
    .select("ugc_params, name")
    .eq("id", characterId)
    .maybeSingle();
  const ugcParams = ((row?.ugc_params ?? {}) as Record<string, unknown>);
  const characterName =
    (row?.name as string | null) ?? input.openingLine.split(",")[0];

  ugcParams.conversation_starters = input.conversationStarters;
  ugcParams.greeting_sequence = greetingSeq;

  const startersByLang =
    (ugcParams.conversation_starters_by_lang as Record<string, unknown> | undefined) ?? {};
  const greetingByLang =
    (ugcParams.greeting_sequence_by_lang as Record<string, unknown> | undefined) ?? {};
  startersByLang[input.primaryLang] = input.conversationStarters;
  greetingByLang[input.primaryLang] = greetingSeq;
  ugcParams.conversation_starters_by_lang = startersByLang;
  ugcParams.greeting_sequence_by_lang = greetingByLang;
  ugcParams.primary_language = input.primaryLang;

  await supabase
    .from("characters")
    .update({ ugc_params: ugcParams })
    .eq("id", characterId);

  // ── 2. Background-translate to the missing language ───────────────────
  // Re-read ugc_params before writing so we don't clobber concurrent
  // updates (the avatar pipeline also touches this row).
  void (async () => {
    try {
      const localised = await translateStarters({
        sourceLang: input.primaryLang,
        targetLang,
        characterName,
        greetingSequence: greetingSeq,
        conversationStarters: input.conversationStarters,
      });
      const { data: r2 } = await supabase
        .from("characters")
        .select("ugc_params")
        .eq("id", characterId)
        .maybeSingle();
      const u2 = (r2?.ugc_params ?? {}) as Record<string, unknown>;
      const sb2 =
        (u2.conversation_starters_by_lang as Record<string, unknown> | undefined) ?? {};
      const gb2 =
        (u2.greeting_sequence_by_lang as Record<string, unknown> | undefined) ?? {};
      sb2[targetLang] = localised.conversationStarters;
      gb2[targetLang] = localised.greetingSequence;
      u2.conversation_starters_by_lang = sb2;
      u2.greeting_sequence_by_lang = gb2;
      await supabase
        .from("characters")
        .update({ ugc_params: u2 })
        .eq("id", characterId);
    } catch (err) {
      console.warn(
        `[persist_starters] translate failed for ${characterId}:`,
        err,
      );
    }
  })();
}
