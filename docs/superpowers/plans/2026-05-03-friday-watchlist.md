# Friday Watchlist Ritual Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the third ritual — Friday Watchlist (TVMaze only) — by extending sub-specs H + I infrastructure. Fridays in the user's local TZ produce a chat card: 2-3 NEW show recommendations anchored to the user's TVMaze watchlist when connected, character's own taste otherwise. The user's watchlist is taste signal AND exclusion list — never re-surfaced as recommendations.

**Architecture:** Flip `RITUAL_DEFINITIONS.friday_watchlist.shipped=true` (and fix the wrong slug `tv_shows → tvmaze`), add `runFridayWatchlistForUser` orchestrator to `_shared/ritual_emit.ts`, extend `cron-rituals/index.ts` `RITUALS` tuple to include `"friday_watchlist"`, widen `FridayWatchlistPayload.actions[].type` to include `"connect_tvmaze"`. Two card variants from one envelope (sub-spec G § 6.5); state distinguished by `actions[0].type`.

**Tech Stack:** TypeScript / Deno (edge functions), Postgres / Supabase, Gemini Flash → Haiku fallback (existing LLM router).

**Spec:** `docs/superpowers/specs/2026-05-03-friday-watchlist-design.md` (sub-spec J).

---

## Task 1: Catalog flip + slug fix — `_shared/rituals.ts`

**Files:**
- Modify: `supabase/functions/_shared/rituals.ts` — flip `friday_watchlist.shipped` and `default_enabled`, fix `required_integrations` slug

Three-line change. Sub-spec H stubbed Friday Watchlist with `shipped: false, default_enabled: false, required_integrations: ["tv_shows"]`. The slug is wrong — actual integration is `"tvmaze"` (verified per `_shared/discovery_suggestions.ts` and `user_integrations` rows on remote).

Note that `RitualDefinition.required_integrations` is typed as `Array<"music" | "tv_shows" | "ticketmaster">`. Changing the literal in `friday_watchlist`'s value alone will fail TS compile because `"tvmaze"` isn't in the union — the type itself must change too.

- [ ] **Step 1: Update the `RitualDefinition` interface union**

In `supabase/functions/_shared/rituals.ts`, find the `RitualDefinition` interface. Change:

```ts
required_integrations: Array<"music" | "tv_shows" | "ticketmaster">;
```

to:

```ts
required_integrations: Array<"music" | "tvmaze" | "ticketmaster">;
```

Sub-spec K (City Radar) is unaffected since it uses `"ticketmaster"`. No other ritual currently uses `"tv_shows"` (it was a stub).

- [ ] **Step 2: Apply the flip + slug fix on the `friday_watchlist` entry**

Find the `friday_watchlist` entry inside `RITUAL_DEFINITIONS`. Change:

```ts
  friday_watchlist: {
    id: "friday_watchlist",
    title: "Friday Watchlist",
    title_ru: "Friday Watchlist",
    icon: "📺",
    category: "tv",
    cadence: { type: "weekly", day_of_week: 5 },
    required_integrations: ["tv_shows"],     // ← wrong slug
    requires_city: false,
    output_type: "watchlist_card",
    default_enabled: false,                  // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: false,                          // ← was false
  },
```

to:

```ts
  friday_watchlist: {
    id: "friday_watchlist",
    title: "Friday Watchlist",
    title_ru: "Friday Watchlist",
    icon: "📺",
    category: "tv",
    cadence: { type: "weekly", day_of_week: 5 },
    required_integrations: ["tvmaze"],       // ← was ["tv_shows"]
    requires_city: false,
    output_type: "watchlist_card",
    default_enabled: true,                   // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: true,                           // ← was false
  },
```

Leave all other ritual entries (`daily_look`, `weekly_playlist`, `city_radar`) unchanged. `city_radar` keeps its `required_integrations: ["ticketmaster"]`.

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/rituals.ts`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/rituals.ts
git commit -m "$(cat <<'EOF'
_shared/rituals.ts: flip friday_watchlist + fix tvmaze slug

Sub-spec J: Friday Watchlist ritual goes live.

- shipped=true makes cron-rituals fire it (after orchestrator wiring
  lands in subsequent tasks)
- default_enabled=true matches Daily Look + Weekly Playlist's
  auto-on-for-Primary behavior
- required_integrations: ["tv_shows"] → ["tvmaze"]. The actual
  user_integrations.integration_type slug is "tvmaze" (verified on
  remote); "tv_shows" was incorrect from sub-spec H's stub.

RitualDefinition.required_integrations type union also updated:
"music" | "tv_shows" | "ticketmaster" → "music" | "tvmaze" |
"ticketmaster". No other ritual currently uses "tv_shows".

city_radar (sub-spec K) stub remains unchanged with shipped=false.

Sub-spec J — docs/superpowers/specs/2026-05-03-friday-watchlist-design.md
EOF
)"
```

Plus the standard `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` footer.

---

## Task 2: Widen `FridayWatchlistPayload.actions[].type` — `_shared/level_up_cards.ts`

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — extend the `actions[].type` literal union in `FridayWatchlistPayload` only

Sub-spec G locked the `FridayWatchlistPayload` shape with `actions: Array<{ label: string; type: "tv" | "chat"; content?: string }>`. The setup-card variant (TVMaze not connected) needs a third action type: `"connect_tvmaze"`. Mirrors sub-spec I's `"connect_apple_music"` extension.

- [ ] **Step 1: Locate the existing interface**

```bash
grep -n "FridayWatchlistPayload" supabase/functions/_shared/level_up_cards.ts
```

Expected: one definition.

- [ ] **Step 2: Widen the actions type**

In `supabase/functions/_shared/level_up_cards.ts`, change:

```ts
export interface FridayWatchlistPayload {
  title: string;
  text: string;
  shows: Array<{ title: string; reason: string }>;
  actions: Array<{ label: string; type: "tv" | "chat"; content?: string }>;
}
```

to:

```ts
export interface FridayWatchlistPayload {
  title: string;
  text: string;
  shows: Array<{ title: string; reason: string }>;
  actions: Array<{
    label: string;
    type: "tv" | "chat" | "connect_tvmaze";
    content?: string;
  }>;
}
```

(Keep all other payload interfaces — `ScenePackUnlockPayload`, `ModeUnlockPayload`, `DailyLookPayload`, `WeeklyPlaylistPayload`, `CityRadarPayload` — unchanged. Only Friday Watchlist gets the wider union here.)

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors. Existing call sites that build `FridayWatchlistPayload` (none in production yet) remain valid because we widened, not narrowed.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: widen FridayWatchlistPayload action type

Add "connect_tvmaze" to the action type union for the setup-card
variant of Friday Watchlist (TVMaze not connected). Matches the
existing convention from _shared/discovery_suggestions.ts where
"connect_tvmaze" is the canonical action slug for the OAuth flow,
parallel to "connect_apple_music" added by sub-spec I.

Other payload interfaces unchanged.

Sub-spec J — docs/superpowers/specs/2026-05-03-friday-watchlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 3: `_shared/ritual_emit.ts` — connection check, TV context, prompts, validation

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append helpers (no orchestrator yet)

This task ships the read-side helpers + LLM prompts + validators. Task 4 wires them into the orchestrator.

- [ ] **Step 1: Verify upstream signatures**

```bash
grep -A 14 "^export interface TvContext" supabase/functions/_shared/tvmaze_context.ts
grep -n "^export async function getTvContext" supabase/functions/_shared/tvmaze_context.ts
```

Expected:

```ts
export interface TvContext {
  shows: Array<{
    name: string;
    status: string;
    network: string | null;
    genres: string[];
    spoiler_level: string;
    spoiler_state: SpoilerState;
    user_progress: string | null;
    next_episode: string | null;
    last_aired: string | null;
  }>;
}

export async function getTvContext(supabase, userId): Promise<TvContext | null>
```

Note the field is `name`, NOT `title` or `show_name` (the helper maps from the DB column to in-memory `name`). Returns `null` if `user_watchlist` is empty.

- [ ] **Step 2: Append imports**

At the top of `_shared/ritual_emit.ts`, add to the existing import block:

```ts
import { getTvContext } from "./tvmaze_context.ts";
import type { FridayWatchlistPayload } from "./level_up_cards.ts";
```

`FridayWatchlistPayload` is already exported from sub-spec G's `level_up_cards.ts` (with the widened action type from Task 2 / commit landed earlier this task chain).

- [ ] **Step 3: Append connection check + character TV favorites helpers**

Append to `_shared/ritual_emit.ts` (after the Weekly Playlist helpers from sub-spec I):

```ts
// ─── Friday Watchlist (sub-spec J) ─────────────────────────────────────

/** TVMaze connection check. Returns true if user has a tvmaze row. */
export async function isTvmazeConnected(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_integrations")
    .select("id")
    .eq("user_id", userId)
    .eq("integration_type", "tvmaze")
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[ritual_emit] tvmaze check failed", error);
    return false;
  }
  return data != null;
}

/**
 * Pull the character's known TV/film favorites from `characters.favorites`
 * jsonb column. Tolerates string, string[], or missing values.
 * Mirrors characterMusicFavorites from sub-spec I.
 */
export function characterTvFavorites(
  characterFavorites: unknown,
): string[] {
  if (!characterFavorites || typeof characterFavorites !== "object") return [];
  const f = (characterFavorites as { film_or_show?: unknown }).film_or_show;
  if (Array.isArray(f)) {
    return f.filter((s): s is string => typeof s === "string" && s.length > 0);
  }
  if (typeof f === "string" && f.length > 0) return [f];
  return [];
}
```

- [ ] **Step 4: Append cadence helper**

```ts
/** True if the given UTC instant lands on Friday in the given IANA TZ. */
export function isFridayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Friday";
  } catch {
    // Bad timezone → fall back to UTC.
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Friday";
  }
}
```

- [ ] **Step 5: Append prompt builder**

```ts
interface FridayWatchlistPromptArgs {
  character: CharacterRow;
  userShows: string[];           // titles from user's watchlist (taste anchor + exclusion list)
  characterFavorites: string[];  // from characters.favorites.film_or_show
  localDateHuman: string;
  hasTvmaze: boolean;
}

/**
 * Build the Friday Watchlist LLM prompt. Output schema is the same
 * regardless of branch — only the body text differs.
 *
 * Branch by user data availability:
 *  - hasTvmaze && userShows.length >= 2 → user-anchored ("based on what you watch")
 *  - else → character-anchored ("MY taste")
 *
 * In ALL branches: prompt instructs LLM to NEVER recommend titles already
 * in user's watchlist (exclusion list).
 */
export function buildFridayWatchlistPrompt(
  args: FridayWatchlistPromptArgs,
): BuiltPrompt {
  const { character, userShows, characterFavorites, localDateHuman, hasTvmaze } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const userAnchored = hasTvmaze && userShows.length >= 2;
  const characterFavBlock = characterFavorites.length > 0
    ? characterFavorites.join(", ")
    : "(no specific TV/film favorites recorded)";
  const exclusionBlock = userShows.length > 0
    ? userShows.join(", ")
    : "(empty)";

  const branchBlock = userAnchored
    ? `The user has been watching: ${userShows.join(", ")}.
Recommend 2-3 DIFFERENT shows the user would love this weekend —
NEW shows (NOT already in their watchlist), anchored to the same vibe
as what they've been watching.`
    : `The user hasn't given me much TV data yet, so today's picks are
MY taste — share 2-3 shows YOU love (real shows). Brief
character-voice "reason" each.`;

  const user = `Today is ${localDateHuman}.

Send a "Friday Watchlist" — 2 to 3 real, watchable shows for the user's
weekend. Match ${characterName}'s voice and the user's relationship vibe.

${branchBlock}

Your character's known TV/film favorites (use as flavor regardless):
${characterFavBlock}

User's existing watchlist (DO NOT recommend these — they're already watching):
${exclusionBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro>",
  "shows": [
    { "title": "<real show name>", "reason": "<RU, 30-100 chars, 1 short line>" }
  ]
}

Rules:
- Exactly 2 to 3 shows. Real shows only — don't invent. If unsure, omit.
- DO NOT recommend shows already in the user's watchlist.
- Avoid spoilers in the reason text.
- Don't repeat the same show across reasons.
- Stay in voice. No fourth wall.`;

  return { system, user };
}
```

(Note: unlike sub-spec I, there's no separate "setup-only" prompt for Friday Watchlist. Even in State A, we still produce 2-3 shows from character's taste — the user gets value either way. The prompt branches once between user-anchored vs character-anchored; both produce the same `{text, shows}` shape.)

- [ ] **Step 6: Append validator**

```ts
interface ParsedWatchlistCard {
  text: string;
  shows: Array<{ title: string; reason: string }>;
}

/** Validate Friday Watchlist LLM output: { text, shows[2-4] }. */
export function validateWatchlistOutput(raw: unknown): ParsedWatchlistCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const shows = obj.shows;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(shows)) return null;
  if (shows.length < 2 || shows.length > 4) return null;

  const cleaned: ParsedWatchlistCard["shows"] = [];
  const titles = new Set<string>();
  for (const s of shows) {
    if (typeof s !== "object" || s === null) return null;
    const sh = s as Record<string, unknown>;
    const title = sh.title;
    const reason = sh.reason;
    if (
      typeof title !== "string" || title.length === 0 || title.length > 120 ||
      typeof reason !== "string" || reason.length < 10 || reason.length > 150
    ) return null;
    // Defensive: drop duplicate titles rather than reject the whole output.
    const norm = title.trim().toLowerCase();
    if (titles.has(norm)) continue;
    titles.add(norm);
    cleaned.push({ title, reason });
  }
  // After dedup, still need at least 2 shows.
  if (cleaned.length < 2) return null;
  return { text, shows: cleaned };
}
```

- [ ] **Step 7: Append LLM call helpers**

```ts
/** Single-attempt LLM call for the Friday Watchlist card. */
async function generateWatchlistOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedWatchlistCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 1200,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] FW LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] FW JSON parse failed (model=${model})`);
    return null;
  }
  return validateWatchlistOutput(parsed);
}

/** PRIMARY → FALLBACK retry for Friday Watchlist. */
export async function generateFridayWatchlist(
  built: BuiltPrompt,
): Promise<ParsedWatchlistCard | null> {
  const primary = await generateWatchlistOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] FW primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateWatchlistOnce(built, CHAT_FALLBACK_MODEL);
}
```

`stripJsonFence`, `callLLM`, `PRIMARY_CHAT_MODEL`, `CHAT_FALLBACK_MODEL` are already in scope from sub-spec H/I.

- [ ] **Step 8: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

If lint complains about unused interface or import, prune. Task 4 will reference everything.

- [ ] **Step 9: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: friday watchlist helpers + LLM prompt

isTvmazeConnected: SELECT 1 FROM user_integrations
  WHERE integration_type='tvmaze' (note: 'tvmaze' slug, NOT 'tv_shows').
characterTvFavorites: parse characters.favorites.film_or_show jsonb
  (string or string[] or missing).
isFridayInTimezone: Intl.DateTimeFormat weekday in user TZ; UTC fallback.

One unified prompt builder buildFridayWatchlistPrompt:
- Output shape always {text, shows[2-3]}, regardless of state
- Prompt body branches by hasTvmaze + userShows.length:
  - hasTvmaze && >= 2 shows → user-anchored ("based on what you watch")
  - else → character-anchored ("MY taste")
- ALL branches enforce: NEVER recommend titles already in user's
  watchlist (exclusion list passed verbatim)
- Spoilers: prompt rule "Avoid spoilers in the reason text"

Validator validateWatchlistOutput:
- text 50-280 chars
- shows 2-4 (prompt asks 2-3, validator tolerates 4)
- per show: title 1-120 chars, reason 10-150 chars
- defensive duplicate-title dedup (drops dups, requires ≥2 after)

generateFridayWatchlist: PRIMARY → FALLBACK retry, mirrors sub-spec I.

Subsequent task wires these into runFridayWatchlistForUser
orchestrator.

Sub-spec J — docs/superpowers/specs/2026-05-03-friday-watchlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 4: `_shared/ritual_emit.ts` — `runFridayWatchlistForUser` orchestrator

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append the orchestrator

The orchestrator follows the same shape as sub-spec H's `runDailyLookForUser` and sub-spec I's `runWeeklyPlaylistForUser`: cadence gate → lazy-create-row → reserve queue row → defensive try/catch over post-queue work → markRun final state.

- [ ] **Step 1: Append the orchestrator**

Append to `_shared/ritual_emit.ts`:

```ts
/**
 * Friday Watchlist orchestrator. Fires only on user's local Friday.
 *
 * Idempotent via UNIQUE(user, character, ritual, dedup_key) where
 * dedup_key = the local Friday's YYYY-MM-DD.
 *
 * Single card variant (always 2-3 shows in the payload), but actions
 * differ by connection state:
 *  - TVMaze NOT connected → [Connect TV shows, Discuss]
 *  - TVMaze connected     → [Open in TV, Discuss]
 *
 * The LLM prompt branches by user data availability (≥2 shows in
 * watchlist vs not), but the card payload shape is identical across
 * states.
 */
export async function runFridayWatchlistForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,  // same shape — {userId, characterId, userTier, timezone, localDate, now}
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate — only Fridays in user TZ.
  if (!isFridayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_friday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "friday_watchlist",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "friday_watchlist")
    .maybeSingle();
  if (!ucr || ucr.enabled === false || ucr.state !== "active") {
    return { kind: "skipped", reason: "disabled_or_inactive" };
  }

  // 4. Reserve today's run via INSERT ... ON CONFLICT DO NOTHING.
  const { error: queueErr, count } = await supabase
    .from("ritual_runs")
    .insert({
      user_id: userId,
      character_id: characterId,
      ritual_id: "friday_watchlist",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] FW queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch — same lesson as sub-specs H + I.
  try {
    // 5. Find user's most recent conversation with this character.
    const { data: convo } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!convo?.id) {
      await markFridayRun(supabase, args, "skipped", "no_conversation", null);
      return { kind: "skipped", reason: "no_conversation" };
    }
    const conversationId = convo.id as string;

    // 6. Read character row (system_prompt, name, favorites).
    const { data: character } = await supabase
      .from("characters")
      .select("id, name, system_prompt, favorites")
      .eq("id", characterId)
      .maybeSingle();
    if (!character) {
      await markFridayRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Connection check.
    const hasTvmaze = await isTvmazeConnected(supabase, userId);

    // 8. Watchlist if connected (else skip the query).
    let userShows: string[] = [];
    if (hasTvmaze) {
      const tvCtx = await getTvContext(supabase, userId);
      // TvContext.shows[].name (NOT title/show_name) is the in-memory field.
      userShows = (tvCtx?.shows ?? [])
        .map((s) => s.name)
        .filter((n) => typeof n === "string" && n.length > 0);
    }

    const charFavorites = characterTvFavorites(
      (character as { favorites?: unknown }).favorites,
    );
    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 9. Build prompt + generate (single prompt builder; branches internally).
    const built = buildFridayWatchlistPrompt({
      character: character as CharacterRow,
      userShows,
      characterFavorites: charFavorites,
      localDateHuman,
      hasTvmaze,
    });
    const parsed = await generateFridayWatchlist(built);
    if (!parsed) {
      await markFridayRun(supabase, args, "failed", "generation_failed", null);
      return { kind: "failed", reason: "generation_failed" };
    }

    // 10. Build payload — actions vary by hasTvmaze; shows always populated.
    const actions: FridayWatchlistPayload["actions"] = hasTvmaze
      ? [
          { label: "Open in TV", type: "tv" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему такой выбор?",
          },
        ]
      : [
          { label: "Connect TV shows", type: "connect_tvmaze" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему мне стоит подключить TV?",
          },
        ];

    const payload: FridayWatchlistPayload = {
      title: "Friday Watchlist",
      text: parsed.text,
      shows: parsed.shows,
      actions,
    };

    // 11. Insert messages row.
    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "friday_watchlist",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] FW messages insert failed", msgErr);
      await markFridayRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // 12. Mark run delivered + update user_character_rituals.
    await markFridayRun(supabase, args, "delivered", null, payload);

    // next_run_at: rough next-Friday-noon-UTC; informational only.
    const nextFridayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextFridayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextFridayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "friday_watchlist");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] FW unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markFridayRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (friday_watchlist) to its final status. */
async function markFridayRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: FridayWatchlistPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "watchlist_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "friday_watchlist")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] FW markRun update failed", error);
  }
}
```

`RunDailyLookArgs`, `RunOutcome`, `CharacterRow`, `BuiltPrompt`, `formatLocalDateHuman`, `stripJsonFence`, `PRIMARY_CHAT_MODEL`, `CHAT_FALLBACK_MODEL`, `callLLM` are already in scope (sub-spec H + I in this same file).

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: runFridayWatchlistForUser orchestrator

12-step orchestrator parallel to runDailyLookForUser /
runWeeklyPlaylistForUser:

1. Cadence gate (Friday in user TZ) — fast skip, no DB write
2. Lazy-create user_character_rituals row
3. Read row; skip if disabled
4. Reserve via INSERT ... ON CONFLICT DO NOTHING
   (dedup_key = Friday's local YYYY-MM-DD)
5-11. Wrapped in defensive try/catch (deploy lesson from H)
   5. Find recent conversation
   6. Read character row (favorites jsonb)
   7. TVMaze connection check
   8. getTvContext if connected → userShows[]
   9. Single buildFridayWatchlistPrompt — branches internally by
      hasTvmaze + userShows.length, but output shape is identical
   10. Generate via PRIMARY → FALLBACK; validate
   11. Build payload — actions vary by hasTvmaze:
      - !connected → [Connect TV shows, Discuss]
      - connected → [Open in TV, Discuss]
       shows always populated (2-3 picks); same card shape both ways
   12. Insert messages row (card_kind='friday_watchlist'); markRun
       delivered + update last_run_at/next_run_at
13. Outer catch: stack head into skip_reason for SQL-only debug

Reuses sub-spec H utilities: RunDailyLookArgs/RunOutcome shape,
formatLocalDateHuman, stripJsonFence, PRIMARY/FALLBACK model retry.

Sub-spec J — docs/superpowers/specs/2026-05-03-friday-watchlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 5: Extend `cron-rituals/index.ts` — add `friday_watchlist` to `RITUALS` tuple

**Files:**
- Modify: `supabase/functions/cron-rituals/index.ts`

The cron currently dispatches `daily_look` + `weekly_playlist` via a `RITUALS` tuple iteration. We add `"friday_watchlist"` and a third dispatch arm.

- [ ] **Step 1: Read current cron file**

```bash
cat supabase/functions/cron-rituals/index.ts
```

Note current shape: `RITUALS = ["daily_look", "weekly_playlist"] as const`. Dispatch is a ternary inside the per-ritual loop. We need a 3-way branch.

- [ ] **Step 2: Update imports**

In `supabase/functions/cron-rituals/index.ts`, find the import block:

```ts
import {
  runDailyLookForUser,
  runWeeklyPlaylistForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";
```

Change to:

```ts
import {
  runDailyLookForUser,
  runWeeklyPlaylistForUser,
  runFridayWatchlistForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";
```

- [ ] **Step 3: Extend the `RITUALS` tuple**

Find:

```ts
const RITUALS = ["daily_look", "weekly_playlist"] as const;
type RitualKey = typeof RITUALS[number];
```

Change to:

```ts
const RITUALS = ["daily_look", "weekly_playlist", "friday_watchlist"] as const;
type RitualKey = typeof RITUALS[number];
```

- [ ] **Step 4: Initialize stats for the new ritual**

Find:

```ts
const stats: Record<RitualKey, RitualStats> = {
  daily_look:      { delivered: 0, skipped: 0, failed: 0 },
  weekly_playlist: { delivered: 0, skipped: 0, failed: 0 },
};
```

Change to:

```ts
const stats: Record<RitualKey, RitualStats> = {
  daily_look:       { delivered: 0, skipped: 0, failed: 0 },
  weekly_playlist:  { delivered: 0, skipped: 0, failed: 0 },
  friday_watchlist: { delivered: 0, skipped: 0, failed: 0 },
};
```

- [ ] **Step 5: Convert ternary dispatch to switch**

Find the current dispatch (a ternary):

```ts
    for (const ritualName of RITUALS) {
      try {
        const outcome = ritualName === "daily_look"
          ? await runDailyLookForUser(supabase, args)
          : await runWeeklyPlaylistForUser(supabase, args);
        if (outcome.kind === "delivered") stats[ritualName].delivered++;
        else if (outcome.kind === "skipped") stats[ritualName].skipped++;
        else stats[ritualName].failed++;
      } catch (err) {
        console.error(`[cron-rituals] ${ritualName} threw`, err);
        stats[ritualName].failed++;
      }
    }
```

Change to a switch on `ritualName`:

```ts
    for (const ritualName of RITUALS) {
      try {
        let outcome;
        switch (ritualName) {
          case "daily_look":
            outcome = await runDailyLookForUser(supabase, args);
            break;
          case "weekly_playlist":
            outcome = await runWeeklyPlaylistForUser(supabase, args);
            break;
          case "friday_watchlist":
            outcome = await runFridayWatchlistForUser(supabase, args);
            break;
        }
        if (!outcome) {
          // exhaustive switch — shouldn't reach
          stats[ritualName].failed++;
          continue;
        }
        if (outcome.kind === "delivered") stats[ritualName].delivered++;
        else if (outcome.kind === "skipped") stats[ritualName].skipped++;
        else stats[ritualName].failed++;
      } catch (err) {
        console.error(`[cron-rituals] ${ritualName} threw`, err);
        stats[ritualName].failed++;
      }
    }
```

The `if (!outcome)` is a defensive guard for TypeScript exhaustiveness; in practice the switch is exhaustive since `RitualKey` covers all three cases.

- [ ] **Step 6: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/cron-rituals/index.ts`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/cron-rituals/index.ts
git commit -m "$(cat <<'EOF'
edge function cron-rituals: add friday_watchlist dispatch

Extend the RITUALS tuple from 2 to 3 entries:
  ["daily_look", "weekly_playlist"] → [..., "friday_watchlist"]

Dispatch converts from ternary to switch on ritualName for
exhaustiveness with the wider tuple. Per-ritual stats break out
delivered/skipped/failed for all three.

Response shape:
{ ok, total,
  daily_look:       { delivered, skipped, failed },
  weekly_playlist:  { delivered, skipped, failed },
  friday_watchlist: { delivered, skipped, failed } }

Sub-spec K (City Radar) plugs in by adding the ritual to the
RITUALS tuple + a switch arm.

Sub-spec J — docs/superpowers/specs/2026-05-03-friday-watchlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 6: Coordinator-only — deploy + smoke

**Files:** none modified.

This task is **not subagent-implementable** — it requires:
- `supabase` CLI authenticated to the project
- A Friday on the user's calendar OR willingness to manually flip a test user's TZ to one currently in Friday
- A test user with TVMaze connected (`integration_type='tvmaze'`) and at least 2 watchlist rows (or willingness to fake it)

NO new migration to apply. NO new edge function to deploy. Just redeploy `cron-rituals` and `rituals` with the new code.

- [ ] **Step 1: Deploy**

```bash
supabase functions deploy cron-rituals --no-verify-jwt
supabase functions deploy rituals
```

`cron-rituals` retains `--no-verify-jwt` (pg_cron-callable). `rituals` retains verify_jwt enabled (user-scoped GET).

- [ ] **Step 2: Smoke check 1 — non-Friday day cadence gate**

If today is NOT Friday, manually trigger:

```bash
SUPABASE_URL=$(grep '^SUPABASE_URL=' .env | cut -d= -f2-)
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}' --max-time 180
```

Expected response (with `friday_watchlist.skipped === total`, `delivered === 0`):
```json
{
  "ok": true, "total": N,
  "daily_look":       { "delivered": ..., "skipped": ..., "failed": ... },
  "weekly_playlist":  { "delivered": ..., "skipped": ..., "failed": ... },
  "friday_watchlist": { "delivered": 0, "skipped": N, "failed": 0 }
}
```

Verify:
```sql
SELECT count(*) FROM public.ritual_runs WHERE ritual_id = 'friday_watchlist';
```
Expected: 0 — cadence gate didn't write anything.

- [ ] **Step 3: Smoke check 2 — force Friday by changing TZ**

To smoke without waiting, set a test user's TZ to one currently in Friday. Find one:

```sql
-- Find timezones currently in Friday:
SELECT to_char(now() AT TIME ZONE 'Pacific/Auckland', 'Day') AS auckland,
       to_char(now() AT TIME ZONE 'Asia/Tokyo', 'Day') AS tokyo,
       to_char(now() AT TIME ZONE 'America/Los_Angeles', 'Day') AS la;
```

Pick whichever shows "Friday". Then:

```sql
UPDATE public.profiles SET timezone='<friday_tz>' WHERE id='<test_user_id>';
```

Pick a test user WITHOUT TVMaze connected (verify with `SELECT 1 FROM user_integrations WHERE user_id='<id>' AND integration_type='tvmaze'` returning empty).

Trigger cron:

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}'
```

Expected: 1 friday_watchlist delivered for that user. Inspect:

```sql
SELECT user_id, status, dedup_key,
       output_payload->>'title' AS title,
       jsonb_array_length(output_payload->'shows') AS show_count,
       length(output_payload->>'text') AS text_chars,
       output_payload->'actions'->0->>'type' AS first_action_type,
       output_payload->'actions'->0->>'label' AS first_action_label
FROM public.ritual_runs
WHERE ritual_id='friday_watchlist'
ORDER BY created_at DESC LIMIT 5;
```

Expected: `status='delivered'`, `show_count` between 2 and 4, `first_action_type='connect_tvmaze'`, `first_action_label='Connect TV shows'`.

Restore the test user's TZ when done:
```sql
UPDATE public.profiles SET timezone='<original>' WHERE id='<test_user_id>';
```

- [ ] **Step 4: Smoke check 3 — connected user with watchlist (≥2 shows)**

Pick a test user with TVMaze connected AND at least 2 rows in `user_watchlist`. If none qualifies, fake it:

```sql
-- Add Apple Music style row for tvmaze (if not present):
INSERT INTO user_integrations (user_id, integration_type, context_data)
VALUES ('<test_user_id>', 'tvmaze', '{}'::jsonb)
ON CONFLICT DO NOTHING;

-- Add 2 watchlist rows (real TVMaze IDs of well-known shows):
INSERT INTO user_watchlist (user_id, tvmaze_show_id, show_name, show_status, network, genres,
                            current_season, current_episode, spoiler_level, spoiler_state)
VALUES
  ('<test_user_id>', 169, 'Breaking Bad', 'Ended', 'AMC', ARRAY['Drama','Crime'], 1, 1, 'safe', '{}'::jsonb),
  ('<test_user_id>', 530, 'True Detective', 'Running', 'HBO', ARRAY['Drama','Crime'], 1, 1, 'safe', '{}'::jsonb)
ON CONFLICT DO NOTHING;
```

Set TZ to Friday. Trigger cron. Inspect the card:

```sql
SELECT
  output_payload->>'text' AS card_text,
  output_payload->'shows' AS shows,
  output_payload->'actions'->0->>'type' AS first_action_type,
  output_payload->'actions'->0->>'label' AS first_action_label
FROM public.ritual_runs
WHERE ritual_id='friday_watchlist'
  AND user_id='<test_user_id>'
ORDER BY created_at DESC LIMIT 1;
```

Expected:
- `first_action_type='tv'`, `first_action_label='Open in TV'`
- `shows.length` between 2 and 3
- Each show has `title` + `reason`
- **None of the show titles** match "Breaking Bad" or "True Detective" (the user's existing watchlist — the LLM should exclude them)

If any recommendation matches the watchlist, flag — the prompt's exclusion rule is working but the LLM may have ignored it. Document and iterate on prompt language if it happens repeatedly.

Cleanup the fake watchlist if you inserted it:
```sql
DELETE FROM user_watchlist WHERE user_id='<test_user_id>' AND tvmaze_show_id IN (169, 530);
DELETE FROM user_integrations WHERE user_id='<test_user_id>' AND integration_type='tvmaze' AND <only-if-fake>;
```

- [ ] **Step 5: Smoke check 4 — connected but empty watchlist**

If you have a test user with TVMaze connected but `user_watchlist` empty, trigger cron on Friday TZ. Expected: card delivers with State B actions (`Open in TV` etc.) but with character-anchored shows (no exclusion list to honor). Same `card_kind='friday_watchlist'` envelope.

If no such user exists, skip this step or create one by inserting the integration row without the watchlist rows.

- [ ] **Step 6: Smoke check 5 — idempotency**

Re-trigger cron immediately after a successful Friday delivery:

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}'
```

Expected: `friday_watchlist.delivered = 0`, `friday_watchlist.skipped = N`. No new rows in `ritual_runs` for `friday_watchlist`.

```sql
SELECT count(*) FROM public.ritual_runs WHERE ritual_id='friday_watchlist';
```
Should equal the count from before the re-trigger.

- [ ] **Step 7: Smoke check 6 — GET /rituals reflects shipped state**

Authenticated GET as a Primary-character user:

```bash
USER_JWT=<test_user_jwt>
curl -sX GET "$SUPABASE_URL/functions/v1/rituals?character_id=<primary_id>" \
  -H "Authorization: Bearer $USER_JWT" | head -200
```

Expected: response includes `friday_watchlist` with:
- `shipped: true`
- `state: "active"` (after first cron tick has lazy-created the row)
- `enabled: true`
- `requirement_label: null`
- `cta: { label: "Manage", action: "manage" }`

The remaining stub (`city_radar`) still reports `shipped: false`, `state: "not_implemented_yet"`, `requirement_label: "Coming soon"`.

- [ ] **Step 8: Smoke check 7 — Daily Look + Weekly Playlist still work (no regression)**

Confirm no regression after the cron-rituals refactor:

```sql
SELECT ritual_id, count(*) AS total_today,
       count(*) FILTER (WHERE status='delivered') AS delivered_today
FROM public.ritual_runs
WHERE created_at >= now() - interval '1 hour'
GROUP BY ritual_id
ORDER BY ritual_id;
```

Expected: rows for `daily_look` (any non-Mon/Fri test user delivered), and depending on day for `weekly_playlist` / `friday_watchlist`. No `failed` runs unless explicitly induced.

- [ ] **Step 9: Tail logs during real traffic**

```bash
supabase functions logs cron-rituals --tail
```

Watch for ~30 minutes. Expected: clean tick logs `[cron-rituals] tick complete { total: N, daily_look: {...}, weekly_playlist: {...}, friday_watchlist: {...} }`. No throws. No `[ritual_emit] FW unexpected throw` warnings.

- [ ] **Step 10: Status report**

Note for the deploy log:
- p95 cron-rituals duration after the third ritual added (target < 90s for 100 users × 3 rituals)
- Distribution of `friday_watchlist` outcomes across smoke tests
- Any LLM hallucinations or exclusion-rule violations observed (manual sample of 3-5 cards)
- Any `unexpected:*` skip_reason values in `ritual_runs` for friday_watchlist

---

## Self-Review

Fresh-eyes pass against `docs/superpowers/specs/2026-05-03-friday-watchlist-design.md`:

**Spec coverage:**
- § 2 watchlist-as-input clarification: Task 3 prompt builder + § 8 of spec mapped to prompt rules. ✅
- § 4.2 catalog flip + slug fix: Task 1. ✅
- § 4.3 reuse table (sub-spec H/I utilities, getTvContext, user_integrations, characters.favorites): Task 3 + 4. ✅
- § 5 cadence + dedup_key: Task 3 (`isFridayInTimezone`) + Task 4 orchestrator step 1 + dedup_key=localDate. ✅
- § 6 data sources: Task 3 (`isTvmazeConnected`, `characterTvFavorites`) + Task 4 (getTvContext call). ✅
- § 7 card variants (state A + state B): Task 4 orchestrator builds actions[] by `hasTvmaze`. ✅
- § 7 actions[].type widening to "connect_tvmaze": Task 2. ✅
- § 8 prompt template (single prompt, branches by data): Task 3 `buildFridayWatchlistPrompt`. ✅
- § 8 validation: Task 3 `validateWatchlistOutput`. ✅
- § 9 orchestrator step list: Task 4 mirrors all 12 numbered steps. ✅
- § 10 cron extension + 3-way stats: Task 5. ✅
- § 11 edge cases: handled by orchestrator branches + cadence gate + UNIQUE constraint + LLM retry + try/catch. ✅
- § 12 out-of-scope: nothing in any task implements deferred items. ✅
- § 13 smoke checks 1-10: Task 6 steps 2-9 cover all 10. ✅
- § 14 mapping: Tasks 1-5 + Task 6. ✅

**Placeholder scan:** No "TBD" / "TODO" / "implement later". Every code step has complete code. Every smoke check has exact SQL or curl.

**Type consistency:**
- `RunDailyLookArgs` reused as `runFridayWatchlistForUser` arg type — same shape (sub-spec H exported it).
- `RunOutcome` reused — same return shape across all three rituals.
- `BuiltPrompt` reused — sub-spec H declared it at file scope.
- `FridayWatchlistPayload` imported from `level_up_cards.ts`, modified in Task 2 to include `connect_tvmaze` action type.
- `SubscriptionTier` reused from sub-spec H's exports in cron-rituals.
- `CharacterRow` interface from sub-spec H — already extended with `favorites?: unknown` in sub-spec I; orchestrator selects `id, name, system_prompt, favorites` (no `display_name` per H deploy lesson).
- `TvContext.shows[].name` (NOT title or show_name) — used in `userShows = tvCtx.shows.map(s => s.name)`. Verified upstream.

**Schema verification (already done during brainstorm):**
- `characters.favorites` is `jsonb` ✓
- `user_integrations.integration_type='tvmaze'` exists in production ✓
- `user_watchlist` exists with the columns getTvContext reads ✓
- `messages.content` is NOT NULL — orchestrator uses `""` ✓
- `conversations.last_message_at` exists ✓
- `ritual_runs` UNIQUE on `(user_id, character_id, ritual_id, dedup_key)` from sub-spec H migration 00153 ✓

**Deploy-time gotchas from sub-spec H carried forward:**
- ✅ `characters.display_name` not in SELECT (Task 4 step 6 uses `id, name, system_prompt, favorites`)
- ✅ Defensive try/catch around post-queue work (Task 4 step 1 outer flow — wraps steps 5-12)
- ✅ Date.UTC parse / `2-digit` formatting (already fixed in cron-rituals by sub-spec I; no further change)
- ✅ Slug-name mismatch (`tv_shows` → `tvmaze`) caught + fixed in Task 1

No gaps. No drift.
