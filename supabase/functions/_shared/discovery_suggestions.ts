// supabase/functions/_shared/discovery_suggestions.ts
//
// Discovery suggestion engine for integration onboarding.
//
// Not connected → branded bubble (service color + icon).
// Connected → invisible (normal pink bubble, no icon).
//
// Rules gate:
// 1. Check which integrations the user has NOT connected
// 2. Check keyword triggers in user's latest message
// 3. Enforce cooldown: 1/day base, exponential backoff after ignore (1→2→4→8 days)
// 4. Return 0-2 discovery suggestions with visual metadata

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── Types ──────────────────────────────────────────────

export interface DiscoverySuggestion {
  text: string;
  integration_type: string;
  service_color: string;
  icon: string;
  is_discovery: true;
}

export interface DiscoveryContext {
  userId: string;
  userMessage: string;
  connectedIntegrations: Set<string>;
}

// ── Constants ──────────────────────────────────────────

const SERVICE_COLORS: Record<string, string> = {
  apple_music: "#FA2D48",
  google_calendar: "#4285F4",
  tvmaze: "#9B59B6",
  youtube: "#FF0000",
  twitch: "#9146FF",
};

const SERVICE_ICONS: Record<string, string> = {
  apple_music: "♫",
  google_calendar: "📅",
  tvmaze: "📺",
  youtube: "▶",
  twitch: "🎮",
};

/** Keywords that trigger discovery suggestions (Russian + English). */
const KEYWORD_TRIGGERS: Record<string, RegExp> = {
  apple_music:
    /музык|слуша|песн|плейлист|концерт|трек|наушник|music|listen|song|playlist|track|headphone/i,
  google_calendar:
    /встреч|завтра|план|занят|расписани|дедлайн|deadline|meeting|tomorrow|schedule|busy|calendar/i,
  tvmaze:
    /сериал|смотр|сери[юяи]|netflix|фильм|show|watch|series|episode|tv/i,
  youtube:
    /интерес|увлека|нишев|хобби|interest|hobby|niche|passion/i,
  twitch:
    /стрим|стример|twitch|твич|stream|gamer|gaming|геймер|летсплей|letsplay/i,
};

/**
 * Fallback pool — used when no LLM text is available.
 * Discovery bubbles include the service icon prefix.
 */
const DISCOVERY_FALLBACKS: Record<string, string[]> = {
  apple_music: [
    "♫ Угадай что сейчас у меня в наушниках",
    "♫ Подберёшь мне трек под настроение?",
    "♫ Хочу обсудить одну песню",
    "♫ Какая музыка тебе нравится?",
  ],
  google_calendar: [
    "📅 У меня завтра немного хаос...",
    "📅 Завтра важный день",
    "📅 Хочешь помочь мне собраться с мыслями?",
    "📅 Столько дел, не знаю за что взяться",
  ],
  tvmaze: [
    "📺 Смотрю сейчас крутой сериал",
    "📺 Посоветуй что посмотреть",
    "📺 Нужно что-нибудь залипательное",
  ],
  youtube: [
    "▶ Есть тема, о которой ты мало с кем говоришь?",
    "▶ Хочу обсудить одну странную тему",
    "▶ Расскажи, чем ты тайно увлекаешься",
    "▶ У тебя бывают niche interests?",
  ],
  twitch: [
    "🎮 Смотришь стримы?",
    "🎮 Есть любимые стримеры?",
    "🎮 Залипаешь на Twitch?",
  ],
};

/**
 * Connected bubbles — normal text without icons, indistinguishable from regular suggestions.
 * Max 40 chars each (spec B3).
 */
const CONNECTED_FALLBACKS: Record<string, string[]> = {
  apple_music: [
    "Что думаешь о плейлисте?",
    "Расскажи про песню",
    "Посоветуй похожее",
  ],
  google_calendar: [
    "Что у меня сегодня?",
    "Завтра сложный день...",
    "Напомни про встречу",
  ],
  tvmaze: [
    "Вышла новая серия?",
    "Обсудим эпизод",
    "Что посмотреть вечером?",
  ],
  youtube: [
    "Расскажи интересное",
    "Давно хотела спросить...",
    "Есть одна тема",
  ],
  twitch: [
    "Кто сейчас стримит?",
    "Что смотришь на Twitch?",
    "Есть крутой стример?",
  ],
};

// All integration types we can show discovery for
const ALL_SERVICES = ["apple_music", "google_calendar", "tvmaze", "youtube", "twitch"];

// ── Public API ─────────────────────────────────────────

/**
 * Generate discovery suggestions based on the user's message and integration state.
 * Returns 0-2 discovery suggestions. Each has visual metadata for the client.
 */
export async function getDiscoverySuggestions(
  supabase: SupabaseClient,
  ctx: DiscoveryContext,
): Promise<DiscoverySuggestion[]> {
  // 1. Find which services are NOT connected
  const disconnected = ALL_SERVICES.filter(
    (s) => !ctx.connectedIntegrations.has(s),
  );
  if (disconnected.length === 0) return [];

  // 2. Check keyword triggers against user's message
  const triggered = disconnected.filter((s) =>
    checkKeywordTrigger(ctx.userMessage, s),
  );
  if (triggered.length === 0) return [];

  // 3. Load discovery state for triggered services
  const { data: states } = await supabase
    .from("integration_discovery_state")
    .select("integration_type, last_shown_at, ignore_count, last_interacted_at")
    .eq("user_id", ctx.userId)
    .in("integration_type", triggered);

  const stateMap = new Map(
    (states ?? []).map((s: {
      integration_type: string;
      last_shown_at: string | null;
      ignore_count: number;
      last_interacted_at: string | null;
    }) => [s.integration_type, s]),
  );

  // 4. Filter by cooldown
  const now = Date.now();
  const eligible = triggered.filter((service) => {
    const state = stateMap.get(service);
    if (!state || !state.last_shown_at) return true; // never shown → eligible

    // If user interacted after last show → reset cooldown
    if (
      state.last_interacted_at &&
      new Date(state.last_interacted_at) > new Date(state.last_shown_at)
    ) {
      return true;
    }

    // Exponential backoff: 2^ignore_count days
    const cooldownMs =
      Math.pow(2, Math.min(state.ignore_count, 3)) * 24 * 60 * 60 * 1000; // max 8 days
    const nextAllowed = new Date(state.last_shown_at).getTime() + cooldownMs;
    return now >= nextAllowed;
  });

  if (eligible.length === 0) return [];

  // 5. Build suggestions (max 2)
  const results: DiscoverySuggestion[] = [];
  for (const service of eligible.slice(0, 2)) {
    const fallbacks = DISCOVERY_FALLBACKS[service];
    if (!fallbacks || fallbacks.length === 0) continue;

    const text = fallbacks[Math.floor(Math.random() * fallbacks.length)];
    results.push({
      text,
      integration_type: service,
      service_color: SERVICE_COLORS[service] ?? "#E8668A",
      icon: SERVICE_ICONS[service] ?? "",
      is_discovery: true,
    });
  }

  // 6. Mark as shown (fire-and-forget)
  if (results.length > 0) {
    const shownTypes = results.map((r) => r.integration_type);
    for (const service of shownTypes) {
      markDiscoveryShown(supabase, ctx.userId, service).catch(() => {});
    }
  }

  return results;
}

/**
 * Check if a user message contains keywords for a given integration type.
 */
export function checkKeywordTrigger(
  message: string,
  integrationType: string,
): boolean {
  const pattern = KEYWORD_TRIGGERS[integrationType];
  if (!pattern) return false;
  return pattern.test(message);
}

/**
 * Mark that a discovery suggestion was shown. Updates cooldown tracking.
 */
export async function markDiscoveryShown(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string,
): Promise<void> {
  // Upsert: if exists → increment ignore_count and update last_shown_at
  // If not → create with ignore_count = 0
  const { data: existing } = await supabase
    .from("integration_discovery_state")
    .select("id, ignore_count, last_interacted_at, last_shown_at")
    .eq("user_id", userId)
    .eq("integration_type", integrationType)
    .maybeSingle();

  if (existing) {
    // If user interacted since last show, reset ignore count
    const wasInteracted =
      existing.last_interacted_at &&
      existing.last_shown_at &&
      new Date(existing.last_interacted_at) >
        new Date(existing.last_shown_at);

    await supabase
      .from("integration_discovery_state")
      .update({
        last_shown_at: new Date().toISOString(),
        ignore_count: wasInteracted ? 0 : existing.ignore_count + 1,
      })
      .eq("id", existing.id);
  } else {
    await supabase.from("integration_discovery_state").insert({
      user_id: userId,
      integration_type: integrationType,
      last_shown_at: new Date().toISOString(),
      ignore_count: 0,
    });
  }
}

/**
 * Mark that the user interacted with a topic (resets cooldown for that integration).
 * Call this when the user taps a discovery bubble or talks about the integration topic.
 */
export async function markDiscoveryInteracted(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string,
): Promise<void> {
  await supabase
    .from("integration_discovery_state")
    .upsert(
      {
        user_id: userId,
        integration_type: integrationType,
        last_interacted_at: new Date().toISOString(),
      },
      { onConflict: "user_id,integration_type" },
    );
}

/**
 * Get connected fallback text for a connected integration (no icon, normal style).
 * Returns null if no fallback available.
 */
export function getConnectedFallback(integrationType: string): string | null {
  const pool = CONNECTED_FALLBACKS[integrationType];
  if (!pool || pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

// ── CTA Card ──────────────────────────────────────────

export interface CtaCard {
  service: string;
  title: string;
  subtitle: string;
  color: string;
  icon: string;
  action: string;
}

const CTA_DATA: Record<string, { title: string; subtitle: string; action: string }> = {
  apple_music: {
    title: "Подключить Apple Music",
    subtitle: "Буду знать что ты слушаешь",
    action: "connect_apple_music",
  },
  google_calendar: {
    title: "Подключить Google Calendar",
    subtitle: "Смогу поддержать в важные моменты",
    action: "connect_google_calendar",
  },
  tvmaze: {
    title: "Добавить сериалы",
    subtitle: "Будем обсуждать вместе",
    action: "connect_tvmaze",
  },
  youtube: {
    title: "Подключить YouTube",
    subtitle: "Узнаю твои интересы",
    action: "connect_youtube",
  },
  twitch: {
    title: "Подключить Twitch",
    subtitle: "Буду знать что ты смотришь",
    action: "connect_twitch",
  },
};

/**
 * Detect if a user message matches a discovery bubble text.
 * If so, return the CTA card data for inline connection prompt.
 * Returns null if the message is not a discovery bubble tap.
 */
export function detectDiscoveryTap(userMessage: string): CtaCard | null {
  const msg = userMessage.trim();

  for (const [service, fallbacks] of Object.entries(DISCOVERY_FALLBACKS)) {
    for (const fallback of fallbacks) {
      // Exact match (discovery bubble text sent as-is)
      if (msg === fallback) {
        const cta = CTA_DATA[service];
        if (!cta) return null;
        return {
          service,
          title: cta.title,
          subtitle: cta.subtitle,
          color: SERVICE_COLORS[service] ?? "#E8668A",
          icon: SERVICE_ICONS[service] ?? "",
          action: cta.action,
        };
      }
    }
  }

  // Also match without the icon prefix (e.g. "Угадай что сейчас у меня в наушниках")
  for (const [service, fallbacks] of Object.entries(DISCOVERY_FALLBACKS)) {
    for (const fallback of fallbacks) {
      const withoutIcon = fallback.replace(/^[♫📅📺▶📸]\s*/, "");
      if (msg === withoutIcon) {
        const cta = CTA_DATA[service];
        if (!cta) return null;
        return {
          service,
          title: cta.title,
          subtitle: cta.subtitle,
          color: SERVICE_COLORS[service] ?? "#E8668A",
          icon: SERVICE_ICONS[service] ?? "",
          action: cta.action,
        };
      }
    }
  }

  return null;
}
