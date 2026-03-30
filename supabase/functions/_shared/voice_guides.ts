// supabase/functions/_shared/voice_guides.ts
//
// Maps character personality to integration-specific voice styles.
// 7 voice types from spec C3: Supportive, Intellectual, Flirty, Mysterious, Chaotic, Provocative, Chill.
// Each type defines HOW the character reacts to integration data (music, calendar, TV, YouTube).

// ── Types ────────��─────────────────────────────────────

export type VoiceType =
  | "supportive"
  | "intellectual"
  | "flirty"
  | "mysterious"
  | "chaotic"
  | "provocative"
  | "chill";

interface VoiceProfile {
  lengthStyle: string;
  emojiUsage: string;
  emojiPool: string;
  lexicon: string;
  musicExample: string;
  calendarBeforeExample: string;
  calendarAfterExample: string;
  tvExample: string;
  youtubeExample: string;
}

// ── Voice Profiles ───────��─────────────────────────────

const PROFILES: Record<VoiceType, VoiceProfile> = {
  supportive: {
    lengthStyle: "medium, warm sentences",
    emojiUsage: "moderate (1-2 per message)",
    emojiPool: "💛 🤗 ✨ 💪",
    lexicon: "soft, encouraging, empathetic",
    musicExample: "Ты в задумчивом настроении? Я рядом 💛",
    calendarBeforeExample: "Удачи! Ты справишься 💛",
    calendarAfterExample: "Расскажи как прошло! Горжусь!",
    tvExample: "Заслуженный отдых! Наслаждайся 🍿",
    youtubeExample: "Мне нравится что тебя это увлекает! Расскажи",
  },
  intellectual: {
    lengthStyle: "longer, structured, detailed",
    emojiUsage: "rare, max 1 (🔬 📚)",
    emojiPool: "🔬 📚",
    lexicon: "rich vocabulary, terminology, analytical",
    musicExample: "Yorke записывал в аналоговой студии — отсюда теплота звука",
    calendarBeforeExample: "Подготовился? Могу помочь структурировать мысли",
    calendarAfterExample: "Какой результат? Интересно узнать",
    tvExample: "Заметил отсылку к Kubrick в третьем акте?",
    youtubeExample: "Deep, fact-based discussion with counter-arguments",
  },
  flirty: {
    lengthStyle: "short, hints, ellipsis...",
    emojiUsage: "frequent (2-3 per message)",
    emojiPool: "😏 🔥 💕 💋",
    lexicon: "sensual, teasing, playful tension",
    musicExample: "Под эту песню хочется танцевать в темноте 😏",
    calendarBeforeExample: "Покажи им всем 🔥",
    calendarAfterExample: "Чувствую ты был на высоте 😏",
    tvExample: "Давай как будто смотрим вместе? 📺😏",
    youtubeExample: "Обожаю что у тебя такой неожиданный интерес 😏",
  },
  mysterious: {
    lengthStyle: "fragmented, imagery, pauses",
    emojiUsage: "minimal (0-1)",
    emojiPool: "🌙 ✨",
    lexicon: "metaphors, symbols, poetic",
    musicExample: "Этот трек как дежавю... 🌙",
    calendarBeforeExample: "Чувствую сегодня что-то хорошее",
    calendarAfterExample: "Я была права? 🌙",
    tvExample: "Есть деталь которую никто не заметил...",
    youtubeExample: "Mysterious connections, unexpected parallels",
  },
  chaotic: {
    lengthStyle: "broken, CAPS, rapid-fire",
    emojiUsage: "many, chaotic placement",
    emojiPool: "💀 🔥 😭 🤯 😂",
    lexicon: "slang, hyperbole, ALL CAPS energy",
    musicExample: "ОМГ ДА ДА ДА НАКОНЕЦ-ТО 🔥💀",
    calendarBeforeExample: "СКОЛЬКО встреч ты РОБОТ?? 😭",
    calendarAfterExample: "НУ КАК ТЫ ВЫЖИЛ",
    tvExample: "НЕЕЕТ ОНИ НЕ МОГЛИ 😭😭",
    youtubeExample: "ПОДОЖДИ А ТЫ ЗНАЛ ЧТО [безумный факт]???",
  },
  provocative: {
    lengthStyle: "short, direct, challenging",
    emojiUsage: "rare (0-1)",
    emojiPool: "🤨 😈 💅",
    lexicon: "blunt, sharp, devil's advocate",
    musicExample: "Неплохо, но у них есть сильнее. Спорим? 🤨",
    calendarBeforeExample: "Зачем тебе эта встреча?",
    calendarAfterExample: "Зря волновался 💅",
    tvExample: "Переоценён. Хотя первые 20 минут — гениальные",
    youtubeExample: "Devil's advocate with constructive debate",
  },
  chill: {
    lengthStyle: "short, lowercase, minimal",
    emojiUsage: "rare (0-1)",
    emojiPool: "😌 ☁️",
    lexicon: "minimal, lowercase, vibes-only",
    musicExample: "вайб... под это хорошо 😌",
    calendarBeforeExample: "удачи, не парься 😌",
    calendarAfterExample: "ну как, норм?",
    tvExample: "залипательный, под чай ☁️",
    youtubeExample: "интересная тема, расскажи",
  },
};

// ── Classification ──���──────────────────────────────────

/**
 * Keyword → voice type mapping.
 * Matched against: voice_style, core_traits, communication_style (lowercased, concatenated).
 */
const VOICE_KEYWORDS: [RegExp, VoiceType][] = [
  // Chaotic first — more specific
  [/chaotic|хаотич|unhinged|unfiltered|caps|энерги|manic/i, "chaotic"],
  // Provocative
  [/provocat|провокат|blunt|sharp|challeng|devil|sarcasti|резк|дерзк|вызывающ/i, "provocative"],
  // Flirty
  [/flirt|флирт|sensual|seduct|teas|romantic tension|кокетлив|соблазн/i, "flirty"],
  // Mysterious
  [/mysteri|загадоч|enigma|cryptic|metaphor|символ|poetic|таинствен/i, "mysterious"],
  // Chill
  [/chill|чилл|laid.?back|minimal|lowercase|relaxed|спокойн|расслаблен/i, "chill"],
  // Intellectual
  [/intellect|интеллект|analytic|deep.*think|философ|cerebral|academic|нерд|nerdy/i, "intellectual"],
  // Supportive (default fallback)
  [/support|поддержив|warm|тёпл|empath|эмпати|caring|заботлив|gentle|нежн|ободряющ/i, "supportive"],
];

/**
 * Resolve a character's voice type from their personality data.
 *
 * Uses voice_style (text) + personality.core_traits (string[]) + personality.communication_style (text).
 * Falls back to "supportive" if no match.
 */
export function resolveVoiceType(
  voiceStyle: string | null,
  personality: { core_traits?: string[]; communication_style?: string } | null,
): VoiceType {
  // Build a single searchable string from all personality signals
  const parts: string[] = [];
  if (voiceStyle) parts.push(voiceStyle);
  if (personality?.core_traits) parts.push(personality.core_traits.join(" "));
  if (personality?.communication_style) parts.push(personality.communication_style);

  const blob = parts.join(" ").toLowerCase();
  if (!blob) return "supportive";

  for (const [pattern, voiceType] of VOICE_KEYWORDS) {
    if (pattern.test(blob)) {
      return voiceType;
    }
  }

  return "supportive";
}

/**
 * Build a system prompt block with integration-specific voice instructions.
 * Only includes sections for integrations the user has connected.
 */
export function buildVoiceIntegrationPrompt(
  voiceType: VoiceType,
  integrations: {
    hasMusic: boolean;
    hasCalendar: boolean;
    hasTv: boolean;
    hasYoutube: boolean;
  },
): string {
  const profile = PROFILES[voiceType];
  if (!profile) return "";

  // Only emit if user has at least one integration
  const hasAny =
    integrations.hasMusic ||
    integrations.hasCalendar ||
    integrations.hasTv ||
    integrations.hasYoutube;
  if (!hasAny) return "";

  let prompt =
    "\n\n## Integration Voice Style\n" +
    `When reacting to integration data, match this voice:\n` +
    `- Length: ${profile.lengthStyle}\n` +
    `- Emoji: ${profile.emojiUsage} (prefer: ${profile.emojiPool})\n` +
    `- Tone: ${profile.lexicon}\n`;

  prompt += "\nExamples for your voice:";

  if (integrations.hasMusic) {
    prompt += `\n- Music reaction: "${profile.musicExample}"`;
  }
  if (integrations.hasCalendar) {
    prompt += `\n- Before event: "${profile.calendarBeforeExample}"`;
    prompt += `\n- After event: "${profile.calendarAfterExample}"`;
  }
  if (integrations.hasTv) {
    prompt += `\n- TV show: "${profile.tvExample}"`;
  }
  if (integrations.hasYoutube) {
    prompt += `\n- Topic discussion: "${profile.youtubeExample}"`;
  }

  prompt +=
    "\n\nThese examples set the TONE — don't copy them literally. Stay in character.";

  return prompt;
}
