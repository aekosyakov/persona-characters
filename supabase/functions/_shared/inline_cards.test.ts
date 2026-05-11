// Deno tests for inline_cards.ts dispatch contract.
// Run: deno test --no-check --allow-read --allow-env supabase/functions/_shared/inline_cards.test.ts
//
// What this pins:
//
//   1. tv_recs / music_recs / youtube_recs ALWAYS return a defer — NEVER
//      a ready card with the user's own data (watchlist / listening
//      history / subscriptions). This was the production bug surfaced
//      on 2026-05-09 (Nadia chat): user asked "что смотришь?" and got
//      back a card titled "On your watchlist" containing their own
//      shows. The card existed as an "echo your data" path; we replaced
//      it with anchored-defer.
//
//   2. When user data exists, the defer's itemHint embeds it as
//      EXCLUSION LIST + TASTE ANCHOR so Claude recommends NEW items
//      grounded in their taste — same pattern as ritual_emit.ts:1290
//      (Friday Watchlist ritual).
//
//   3. When no user data exists, the defer falls back to character-voice
//      instructions (no anchor).
//
//   4. Title is "Picks for you" when anchored, keeps original copy when
//      no data — never "On your watchlist" / "Recently in your rotation"
//      / "Your YouTube" again.
//
//   5. events / twitch_live are unchanged — they surface real-time data
//      that is NOT an echo (nearby concerts, live streams now).

import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { resolveInlineCard, subtitlesFor, titlesFor } from "./inline_cards.ts";

// ─── Minimal fake SupabaseClient ───────────────────────────────────────────
// Builders call: supabase.from(table).select(...).eq(...).order(...).limit(...)
// or .maybeSingle(). The fake records what was asked and returns a canned
// result keyed by the table name.

type Row = Record<string, unknown>;
type TableResult = { data: Row[] | Row | null; error: null };

function fakeSupabase(rowsByTable: Record<string, Row[] | Row | null>) {
  const captured: string[] = [];

  function makeChain(table: string) {
    const result: TableResult = {
      data: rowsByTable[table] ?? null,
      error: null,
    };

    const chain = {
      select(_cols: string) {
        captured.push(`from:${table}.select`);
        return chain;
      },
      eq(_col: string, _v: unknown) {
        return chain;
      },
      order(_col: string, _opts: unknown) {
        return chain;
      },
      limit(_n: number) {
        // Terminal — return a promise resolving to the array result.
        const arr = Array.isArray(result.data) ? result.data : [];
        return Promise.resolve({ data: arr, error: null });
      },
      maybeSingle() {
        const single = Array.isArray(result.data) ? result.data[0] ?? null : result.data;
        return Promise.resolve({ data: single, error: null });
      },
      then(
        onFulfilled?: (v: { data: Row[]; error: null }) => unknown,
        onRejected?: (e: unknown) => unknown,
      ) {
        const arr = Array.isArray(result.data) ? result.data : [];
        return Promise.resolve({ data: arr, error: null }).then(onFulfilled, onRejected);
      },
    };
    return chain;
  }

  return {
    client: {
      from: (table: string) => makeChain(table),
    },
    captured,
  };
}

// ─── tv_recs ────────────────────────────────────────────────────────────────

Deno.test("tv_recs: with watchlist → defer with exclusion list, NOT ready card", async () => {
  const { client } = fakeSupabase({
    user_watchlist: [
      { tvmaze_show_id: 1, show_name: "Outlander", show_image: null, show_status: "Running", genres: ["Drama"] },
      { tvmaze_show_id: 2, show_name: "The Last Kingdom", show_image: null, show_status: "Ended", genres: ["Drama"] },
    ],
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "tv_shows", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "tv_recs");
  assertStringIncludes(res.defer.itemHint, "Outlander");
  assertStringIncludes(res.defer.itemHint, "The Last Kingdom");
  // anchor must be framed as exclusion, not recommendation
  assertStringIncludes(res.defer.itemHint.toLowerCase(), "do not recommend");
  // title MUST NOT echo "On your watchlist"
  assertEquals(res.defer.title.includes("watchlist"), false, `bad title: ${res.defer.title}`);
});

Deno.test("tv_recs: no watchlist → defer with character-voice instruction (existing fallback)", async () => {
  const { client } = fakeSupabase({ user_watchlist: [] });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "tv_shows", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "tv_recs");
  // No exclusion list — pure character voice
  assertEquals(res.defer.itemHint.toLowerCase().includes("do not recommend"), false);
});

// ─── music_recs ─────────────────────────────────────────────────────────────

Deno.test("music_recs: with listening history → defer with exclusion list, NOT ready card", async () => {
  const { client } = fakeSupabase({
    music_listening_history: [
      { track_title: "Jungle", artist: "Jungle", album: null, artwork_url: null, recorded_at: "2026-05-08" },
      { track_title: "Herbes mauves", artist: "Plaisir de France", album: null, artwork_url: null, recorded_at: "2026-05-08" },
    ],
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "music_recs", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "music_recs");
  assertStringIncludes(res.defer.itemHint, "Plaisir de France");
  assertStringIncludes(res.defer.itemHint.toLowerCase(), "do not recommend");
  assertEquals(res.defer.title.toLowerCase().includes("rotation"), false, `bad title: ${res.defer.title}`);
});

Deno.test("music_recs: no listening history → defer with character-voice instruction", async () => {
  const { client } = fakeSupabase({ music_listening_history: [] });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "music_recs", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "music_recs");
  assertEquals(res.defer.itemHint.toLowerCase().includes("do not recommend"), false);
});

// ─── youtube_recs ───────────────────────────────────────────────────────────

Deno.test("youtube_recs: with subscriptions → defer with exclusion list, NOT ready card", async () => {
  const { client } = fakeSupabase({
    youtube_context_cache: {
      context_json: {
        subscriptionAvatars: [
          { name: "Veritasium", avatarUrl: null },
          { name: "Kurzgesagt", avatarUrl: null },
        ],
        totalSubscriptions: 42,
      },
    },
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "youtube_recs", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "youtube_recs");
  assertStringIncludes(res.defer.itemHint, "Veritasium");
  assertStringIncludes(res.defer.itemHint.toLowerCase(), "do not recommend");
  assertEquals(res.defer.title.toLowerCase().includes("your youtube"), false, `bad title: ${res.defer.title}`);
});

Deno.test("youtube_recs: no cache → defer with character-voice instruction", async () => {
  const { client } = fakeSupabase({ youtube_context_cache: null });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "youtube_recs", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "youtube_recs");
  assertEquals(res.defer.itemHint.toLowerCase().includes("do not recommend"), false);
});

Deno.test("youtube_recs: cache present but needs_reauth → defer (treat as no data)", async () => {
  const { client } = fakeSupabase({
    youtube_context_cache: {
      context_json: { error: "needs_reauth", subscriptionAvatars: [] },
    },
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "youtube_recs", data: "" }, "en");
  if (!res || !("defer" in res)) {
    throw new Error("expected defer, got: " + JSON.stringify(res));
  }
  assertEquals(res.defer.kind, "youtube_recs");
});

// ─── unchanged surfaces ────────────────────────────────────────────────────

Deno.test("resolveInlineCard: returns null when integrationContext is missing", async () => {
  const { client } = fakeSupabase({});
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", null);
  assertEquals(res, null);
});

Deno.test("resolveInlineCard: returns null for unknown integration type", async () => {
  const { client } = fakeSupabase({});
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "unknown_type", data: "" });
  assertEquals(res, null);
});

// twitch_live and events still produce ready cards — they're real-time data,
// not user echo. We don't deeply test them here (they involve external HTTP
// in events' case); the contract that matters is: tv/music/youtube never go
// down the "ready with user's own data" branch.

// ─── Localization ──────────────────────────────────────────────────────────
// Card titles + subtitles follow chat_core's effectiveUserLanguage. RU users
// must not see English "Picks for you" / "5 picks" headers.

Deno.test("tv_recs RU: title and defer.locale are localized", async () => {
  const { client } = fakeSupabase({
    user_watchlist: [
      { tvmaze_show_id: 1, show_name: "Outlander", show_status: "Running", genres: ["Drama"] },
    ],
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "tv_shows", data: "" }, "ru");
  if (!res || !("defer" in res)) throw new Error("expected defer");
  assertEquals(res.defer.title, "Подборка для тебя");
  assertEquals(res.defer.locale, "ru");
});

Deno.test("tv_recs RU no-data fallback: title is localized too", async () => {
  const { client } = fakeSupabase({ user_watchlist: [] });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "tv_shows", data: "" }, "ru");
  if (!res || !("defer" in res)) throw new Error("expected defer");
  assertEquals(res.defer.title, "Что посмотреть");
  assertEquals(res.defer.locale, "ru");
});

Deno.test("music_recs RU: title localized", async () => {
  const { client } = fakeSupabase({
    music_listening_history: [{ track_title: "X", artist: "Y", album: null, artwork_url: null, recorded_at: "" }],
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "music_recs", data: "" }, "ru");
  if (!res || !("defer" in res)) throw new Error("expected defer");
  assertEquals(res.defer.title, "Подборка для тебя");
});

Deno.test("youtube_recs RU: title localized", async () => {
  const { client } = fakeSupabase({
    youtube_context_cache: { context_json: { subscriptionAvatars: [{ name: "X" }], totalSubscriptions: 1 } },
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "youtube_recs", data: "" }, "ru");
  if (!res || !("defer" in res)) throw new Error("expected defer");
  assertEquals(res.defer.title, "Подборка для тебя");
});

// ─── Title/subtitle tables ─────────────────────────────────────────────────

Deno.test("titlesFor: EN and RU have all keys distinct", () => {
  const en = titlesFor("en");
  const ru = titlesFor("ru");
  assertEquals(en.picksForYou !== ru.picksForYou, true);
  assertEquals(en.eventsNearCity("Amsterdam"), "Events near Amsterdam");
  assertEquals(ru.eventsNearCity("Амстердам"), "Концерты — Амстердам");
});

Deno.test("subtitlesFor RU: picksCount uses proper plural (1/2-4/5+)", () => {
  const ru = subtitlesFor("ru");
  assertEquals(ru.picksCount(1), "1 рекомендация");
  assertEquals(ru.picksCount(2), "2 рекомендации");
  assertEquals(ru.picksCount(3), "3 рекомендации");
  assertEquals(ru.picksCount(4), "4 рекомендации");
  assertEquals(ru.picksCount(5), "5 рекомендаций");
  // teens family always "many"
  assertEquals(ru.picksCount(11), "11 рекомендаций");
  assertEquals(ru.picksCount(12), "12 рекомендаций");
  assertEquals(ru.picksCount(21), "21 рекомендация");
});

Deno.test("subtitlesFor EN: picksCount uses correct singular/plural", () => {
  const en = subtitlesFor("en");
  assertEquals(en.picksCount(1), "1 pick");
  assertEquals(en.picksCount(2), "2 picks");
  assertEquals(en.picksCount(5), "5 picks");
});

Deno.test("subtitlesFor RU: twitch live + upcoming localized", () => {
  const ru = subtitlesFor("ru");
  assertEquals(ru.twitchLiveNow(3), "Сейчас в эфире: 3");
  assertEquals(ru.twitchUpcoming(1), "Скоро: 1 стрим");
  assertEquals(ru.twitchUpcoming(2), "Скоро: 2 стрима");
  assertEquals(ru.twitchUpcoming(5), "Скоро: 5 стримов");
});

// Default locale fallback — code paths that don't pass locale should still
// produce a sane (English) card, never a missing-key crash.
Deno.test("resolveInlineCard: omitted locale defaults to en", async () => {
  const { client } = fakeSupabase({
    user_watchlist: [
      { tvmaze_show_id: 1, show_name: "Outlander", show_status: "Running", genres: ["Drama"] },
    ],
  });
  // deno-lint-ignore no-explicit-any
  const res = await resolveInlineCard(client as any, "user-1", { type: "tv_shows", data: "" });
  if (!res || !("defer" in res)) throw new Error("expected defer");
  assertEquals(res.defer.title, "Picks for you");
  assertEquals(res.defer.locale, "en");
});
