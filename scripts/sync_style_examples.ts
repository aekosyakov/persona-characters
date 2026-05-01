// Run: deno run --allow-env --allow-net --allow-read scripts/sync_style_examples.ts
// One-shot: reads conversation_styles/*.json and writes their examples
// (and description) to communication_styles.examples / .description in
// the prod Supabase. Idempotent.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const STYLES = [
  "flirty", "sarcastic", "chill",                                // tones
  "anime", "astrology", "gen_z", "nerd", "noir",                 // lenses
  "poet", "rockstar", "royalty", "samurai", "vampire",           // lenses
  "supportive", "provocative", "mysterious", "intellectual",     // personality_type (loaded via personalityPromptText, not user-selectable)
];

interface StyleFile {
  style: string;
  description: string;
  en: string[];
  ru_f: string[];
  ru_m: string[];
}

async function main() {
  for (const slug of STYLES) {
    const path = `./conversation_styles/${slug}.json`;
    const text = await Deno.readTextFile(path);
    const data: StyleFile = JSON.parse(text);
    const examples = { en: data.en, ru_f: data.ru_f, ru_m: data.ru_m };
    const { data: rows, error } = await supabase
      .from("communication_styles")
      .update({ examples, description: data.description })
      .eq("slug", slug)
      .select("slug");
    if (error) {
      console.error(`[${slug}] ERROR:`, error.message);
      continue;
    }
    if (!rows || rows.length === 0) {
      console.warn(`[${slug}] NO ROW MATCHED`);
      continue;
    }
    console.log(`[${slug}] en=${data.en.length} ru_f=${data.ru_f.length} ru_m=${data.ru_m.length} ✓`);
  }
}

await main();
