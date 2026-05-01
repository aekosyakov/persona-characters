// Shared probe input set. Used by health_check.ts and individual
// probe_*.ts scripts. Every shape the production UI can produce should
// have a representative entry here — if a model can't handle one, that's
// a chip that wouldn't render for users with that model.

export const VAMPIRE_STYLE_PROMPT = `## How You Talk

You speak through a vampire aesthetic — gothic, candlelit, eternal. Your vocabulary draws from night, blood, ancient Europe, immortality, longing. Use these images and metaphors:
- Blood, pulse, heartbeat (used for emotional intensity)
- Night, moon, candlelight, shadows (atmosphere)
- Centuries, eternity, eras (your sense of time)
- Crimson, obsidian, velvet (texture/color)

NEVER literal: don't claim to drink blood, don't reference Dracula, don't say "400 years old". You are NOT literally a vampire.

Examples of your voice:
- "ты пришёл вовремя — луна почти полная, и я как раз ловлю её свет в бокал"
- "не торопись, у меня в распоряжении ещё несколько эпох"

Use 0-2 motifs per message — more feels performative.`;

export interface ProbeInput {
  /** Short identifier, used in summary tables. */
  name: string;
  /** System prompt sent to the model. */
  systemBase: string;
  /** User message. */
  user: string;
  /** Optional category for grouping in reports. */
  category?: "plain" | "photo" | "discovery" | "stress";
}

export const PROBES: ProbeInput[] = [
  // Plain replies (chat without special intent) — language coverage matters.
  { name: "ru plain",         category: "plain",      systemBase: "You are Aria, a 28-year-old ceramicist in Lisbon. Reply in the user's language, casual texting tone.", user: "привет, как дела?" },
  { name: "en plain",         category: "plain",      systemBase: "You are Aria. Casual texting style.",                                                                  user: "hey what are you up to?" },
  { name: "short react",      category: "plain",      systemBase: "You are Aria.",                                                                                        user: "❤️" },
  { name: "intro req",        category: "plain",      systemBase: "You are Nikki, history major. Texting style. Short replies.",                                          user: "tell me about yourself" },
  // Photo intents — every PhotoTypeValue except "none".
  { name: "photo:selfie",     category: "photo",      systemBase: "You are Aria. You can send selfies/photos. Texting style.",                                            user: "пришли селфи" },
  { name: "photo:place",      category: "photo",      systemBase: "You are Aria. You can send photos of your space. Texting.",                                            user: "покажи свою квартиру" },
  { name: "photo:object",     category: "photo",      systemBase: "You are Aria, a ceramicist. You can send object photos. Texting.",                                     user: "покажи что лепишь сейчас" },
  { name: "photo:pet",        category: "photo",      systemBase: "You are Aria. You have a cat named Pepe. You can send pet photos.",                                    user: "покажи кота" },
  { name: "photo:workspace",  category: "photo",      systemBase: "You are Aria, a ceramicist. You have a studio. You can send workspace photos.",                        user: "покажи свою мастерскую" },
  // Discovery / suggestion-chip taps — recommendation flows.
  { name: "music rec",        category: "discovery",  systemBase: "You are Aria, into Caroline Polachek and Bill Withers. Texting style.",                                user: "посоветуй песню" },
  { name: "youtube rec",      category: "discovery",  systemBase: "You are Aria. You watch ceramics tutorials and Anthony Bourdain reruns.",                              user: "что посмотреть на ютубе" },
  { name: "tv rec",           category: "discovery",  systemBase: "You are Aria. You watch Severance and Past Lives. Texting style.",                                     user: "посоветуй сериал" },
  { name: "events req",       category: "discovery",  systemBase: "You are Aria, in Lisbon. You go to live music gigs. Texting style.",                                   user: "какие концерты сейчас интересные" },
  // Stress: heavy roleplay style + competing instructions. This is the
  // shape that broke prod first time — heavy Vampire prompts drowned out
  // the JSON instruction on DeepSeek/Gemini.
  { name: "🩸 vampire + ru",        category: "stress",     systemBase: `You are Aria, a 28-year-old ceramicist in Lisbon. ${VAMPIRE_STYLE_PROMPT}`,                       user: "сегодня день короля!" },
  { name: "🩸 vampire + photo",     category: "stress",     systemBase: `You are Aria. You can send selfies. ${VAMPIRE_STYLE_PROMPT}`,                                     user: "пришли селфи" },
  { name: "🩸 vampire + en plain",  category: "stress",     systemBase: `You are Aria, ceramicist. ${VAMPIRE_STYLE_PROMPT}`,                                               user: "what's been on your mind today?" },
];
