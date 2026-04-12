// supabase/functions/_shared/action_suggestions.ts
// Hardcoded action suggestions (photo, music, events, youtube, twitch)
// Server injects 1-2 of these into Claude's text suggestions.

export interface ActionSuggestion {
  text: string;
  type: "photo" | "music" | "events" | "youtube" | "twitch";
}

// Pools per language
const POOLS: Record<string, Record<string, string[]>> = {
  photo: {
    en: ["send me a selfie", "got any photos?", "show me a pic", "what do you look like rn?", "selfie time?"],
    ru: ["скинь селфи", "есть фотки?", "покажи фотку", "как выглядишь сейчас?", "давай фотку"],
  },
  music: {
    en: ["what are you listening to?", "recommend a song", "play me something", "what's on your playlist?"],
    ru: ["что слушаешь?", "посоветуй песню", "включи что-нибудь", "что в плейлисте?"],
  },
  events: {
    en: ["any concerts nearby?", "what events are coming up?", "know any good shows?"],
    ru: ["есть концерты рядом?", "какие мероприятия скоро?", "что интересного в городе?"],
  },
  youtube: {
    en: ["watching anything good?", "any YouTube recs?", "what's in your feed?"],
    ru: ["что смотришь?", "посоветуй видео", "что интересного на ютубе?"],
  },
  twitch: {
    en: ["anyone streaming rn?", "who do you watch on Twitch?", "any live streams?"],
    ru: ["кто стримит сейчас?", "кого смотришь на Twitch?", "есть что-то живое?"],
  },
};

// Dedup regex — removes Claude suggestions that overlap with action types
const PHOTO_REGEX = /\b(фото|фотк|селфи|photo|selfie|picture|покажи.*(фото|pic)|скинь.*(фото|сел)|send.*photo|show.*pic|got.*photo)\b/i;
const MUSIC_REGEX = /\b(слушаешь|музык|песн|song|music|playlist|listen|recommend.*song|что.*слуша)\b/i;

function pickRandom(arr: string[]): string {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Detect response language from Claude's text (simple heuristic)
 */
function detectLang(text: string): "ru" | "en" {
  const cyrillicCount = (text.match(/[а-яА-ЯёЁ]/g) || []).length;
  return cyrillicCount > text.length * 0.2 ? "ru" : "en";
}

/**
 * Build action suggestions based on connected integrations.
 * Returns 1-2 action suggestions to inject.
 */
export function buildActionSuggestions(
  responseText: string,
  connectedIntegrations: Set<string>,
  hasCity: boolean,
): ActionSuggestion[] {
  const lang = detectLang(responseText);
  const actions: ActionSuggestion[] = [];

  // Always add 1 photo suggestion
  actions.push({
    text: pickRandom(POOLS.photo[lang]),
    type: "photo",
  });

  // Add 1 contextual integration suggestion (rotate, don't spam)
  const candidates: Array<{ type: ActionSuggestion["type"]; condition: boolean }> = [
    { type: "music", condition: connectedIntegrations.has("apple_music") || connectedIntegrations.has("spotify") },
    { type: "events", condition: hasCity },
    { type: "youtube", condition: connectedIntegrations.has("youtube") },
    { type: "twitch", condition: connectedIntegrations.has("twitch") },
  ];

  const eligible = candidates.filter(c => c.condition);
  if (eligible.length > 0) {
    // Pick random eligible
    const picked = eligible[Math.floor(Math.random() * eligible.length)];
    actions.push({
      text: pickRandom(POOLS[picked.type][lang]),
      type: picked.type,
    });
  }

  return actions;
}

/**
 * Filter out Claude suggestions that overlap with action types.
 */
export function deduplicateSuggestions(
  claudeSuggestions: string[],
): string[] {
  return claudeSuggestions.filter(s => {
    if (PHOTO_REGEX.test(s)) return false;
    if (MUSIC_REGEX.test(s)) return false;
    return true;
  });
}
