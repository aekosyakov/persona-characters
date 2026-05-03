# Weekly Playlist Ritual Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the second ritual — Weekly Playlist (Apple Music only) — by extending sub-spec H's infrastructure. Mondays in the user's local TZ produce a chat card: a real LLM-curated playlist if Apple Music is connected, otherwise a setup card with a Connect CTA. No new tables, no new edge functions, no new migrations.

**Architecture:** Flip `RITUAL_DEFINITIONS.weekly_playlist.shipped=true`, add `runWeeklyPlaylistForUser` orchestrator to `_shared/ritual_emit.ts`, extend `cron-rituals/index.ts` to dispatch both rituals per candidate, widen `WeeklyPlaylistPayload.actions[].type` to include `"connect_apple_music"`. Two card variants from one envelope (sub-spec G § 6.4); state distinguished by `tracks.length === 0`.

**Tech Stack:** TypeScript / Deno (edge functions), Postgres / Supabase, Gemini Flash → Haiku fallback (existing LLM router).

**Spec:** `docs/superpowers/specs/2026-05-03-weekly-playlist-design.md` (sub-spec I).

---

## Task 1: Catalog flip — `_shared/rituals.ts`

**Files:**
- Modify: `supabase/functions/_shared/rituals.ts` — flip `weekly_playlist.shipped` and `default_enabled`

Mechanical 2-line change. Sub-spec H stubbed Weekly Playlist with `shipped: false, default_enabled: false`; we flip both to enable cron firing and lazy-create-on-first-tick.

- [ ] **Step 1: Apply the flip**

In `supabase/functions/_shared/rituals.ts`, find the `weekly_playlist` entry inside `RITUAL_DEFINITIONS`. Change:

```ts
  weekly_playlist: {
    id: "weekly_playlist",
    title: "Weekly Playlist",
    title_ru: "Weekly Playlist",
    icon: "🎧",
    category: "music",
    cadence: { type: "weekly", day_of_week: 1 },
    required_integrations: ["music"],
    requires_city: false,
    output_type: "playlist_card",
    default_enabled: false,                 // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: false,                         // ← was false
  },
```

to:

```ts
  weekly_playlist: {
    id: "weekly_playlist",
    title: "Weekly Playlist",
    title_ru: "Weekly Playlist",
    icon: "🎧",
    category: "music",
    cadence: { type: "weekly", day_of_week: 1 },
    required_integrations: ["music"],
    requires_city: false,
    output_type: "playlist_card",
    default_enabled: true,                  // ← was false
    primary_only: true,
    tier_required: "free",
    shipped: true,                          // ← was false
  },
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/rituals.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/rituals.ts
git commit -m "$(cat <<'EOF'
_shared/rituals.ts: flip weekly_playlist shipped + default_enabled

Sub-spec I: Weekly Playlist ritual goes live. shipped=true makes
cron-rituals fire it (after the orchestrator wiring lands in
subsequent tasks); default_enabled=true matches Daily Look's
auto-on-for-Primary behavior. The other 2 stubs (friday_watchlist,
city_radar) remain shipped=false until sub-specs J/K.

Sub-spec I — docs/superpowers/specs/2026-05-03-weekly-playlist-design.md
EOF
)"
```

Plus the standard `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` footer.

---

## Task 2: Widen `WeeklyPlaylistPayload.actions[].type` — `_shared/level_up_cards.ts`

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — extend the `actions[].type` literal union in `WeeklyPlaylistPayload` only

Sub-spec G locked the `WeeklyPlaylistPayload` shape with `actions: Array<{ label: string; type: "music" | "chat"; content?: string }>`. The setup-card variant (Apple Music not connected) needs a third action type: `"connect_apple_music"`. We widen this union.

- [ ] **Step 1: Locate the existing interface**

```bash
grep -n "WeeklyPlaylistPayload" supabase/functions/_shared/level_up_cards.ts
```

Expected: one definition (around line 60-75 of the file). The `actions` field has the type union.

- [ ] **Step 2: Widen the actions type**

In `supabase/functions/_shared/level_up_cards.ts`, change:

```ts
export interface WeeklyPlaylistPayload {
  title: string;
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
  actions: Array<{ label: string; type: "music" | "chat"; content?: string }>;
}
```

to:

```ts
export interface WeeklyPlaylistPayload {
  title: string;
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
  actions: Array<{
    label: string;
    type: "music" | "chat" | "connect_apple_music";
    content?: string;
  }>;
}
```

(Keep all other payload interfaces — `ScenePackUnlockPayload`, `ModeUnlockPayload`, `DailyLookPayload`, `FridayWatchlistPayload`, `CityRadarPayload` — unchanged. Only Weekly Playlist gets the wider union.)

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors. Existing call sites that build `WeeklyPlaylistPayload` (none in production yet) remain valid because we widened, not narrowed.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: widen WeeklyPlaylistPayload action type

Add "connect_apple_music" to the action type union for the setup-card
variant of Weekly Playlist (Apple Music not connected). Matches the
existing convention from _shared/discovery_suggestions.ts where
"connect_apple_music" is the canonical action slug for the OAuth flow.

Other payload interfaces unchanged.

Sub-spec I — docs/superpowers/specs/2026-05-03-weekly-playlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 3: `_shared/ritual_emit.ts` — connection check, top artists, prompts, validation

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append helpers (no orchestrator yet)

This task ships the read-side helpers + LLM prompts + validators. Task 4 wires them into the orchestrator.

- [ ] **Step 1: Verify upstream signatures**

```bash
grep -n "^export.*deriveTopArtists\|^export async function deriveTopArtists" supabase/functions/_shared/music_patterns.ts
```

Expected output confirms `deriveTopArtists(supabase, userId): Promise<string[] | null>`. NOTE: takes only 2 args (no characterId, no limit). Returns `null` if `music_listening_history` has < 5 rows in the last 30 days.

- [ ] **Step 2: Append imports**

At the top of `_shared/ritual_emit.ts`, add to the existing import block:

```ts
import { deriveTopArtists } from "./music_patterns.ts";
import type { WeeklyPlaylistPayload } from "./level_up_cards.ts";
```

`WeeklyPlaylistPayload` is already exported from sub-spec G's `level_up_cards.ts` (with the widened action type from Task 2).

- [ ] **Step 3: Append connection check + character favorites helpers**

Append to `_shared/ritual_emit.ts`:

```ts
// ─── Weekly Playlist (sub-spec I) ──────────────────────────────────────

/** Apple Music connection check. Returns true if user has an apple_music row. */
export async function isAppleMusicConnected(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("user_integrations")
    .select("id")
    .eq("user_id", userId)
    .eq("integration_type", "apple_music")
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[ritual_emit] apple_music check failed", error);
    return false;
  }
  return data != null;
}

/**
 * Pull the character's known music favorites from `characters.favorites`
 * jsonb column. Tolerates string, string[], or missing values.
 */
export function characterMusicFavorites(
  characterFavorites: unknown,
): string[] {
  if (!characterFavorites || typeof characterFavorites !== "object") return [];
  const m = (characterFavorites as { music?: unknown }).music;
  if (Array.isArray(m)) {
    return m.filter((s): s is string => typeof s === "string" && s.length > 0);
  }
  if (typeof m === "string" && m.length > 0) return [m];
  return [];
}
```

- [ ] **Step 4: Append cadence helper**

Append:

```ts
/** True if the given UTC instant lands on Monday in the given IANA TZ. */
export function isMondayInTimezone(now: Date, timezone: string): boolean {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "long",
    });
    return fmt.format(now) === "Monday";
  } catch {
    // Bad timezone → fall back to UTC.
    return new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(now) === "Monday";
  }
}
```

- [ ] **Step 5: Append prompt builders**

Append:

```ts
interface WeeklyPlaylistPromptArgs {
  character: CharacterRow;
  topArtists: string[];          // empty array when no/low data
  characterFavorites: string[];  // from characters.favorites.music
  localDateHuman: string;
  hasAppleMusic: boolean;
}

/**
 * State A — Apple Music NOT connected. Tiny prompt; LLM returns just `text`.
 */
export function buildWeeklyPlaylistSetupPrompt(
  args: WeeklyPlaylistPromptArgs,
): BuiltPrompt {
  const { character, localDateHuman } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const user = `Today is ${localDateHuman}.

Send a Weekly Playlist setup card — the user hasn't connected Apple Music
yet, so we can't build their playlist. In ${characterName}'s voice, write
ONE short message (80-180 chars, RU primary) that:
- Acknowledges Monday / playlist energy
- Gently nudges to connect Apple Music
- Stays casual, no marketing copy

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU, 80-180 chars, character voice, casual nudge to connect>"
}

Stay in voice. No fourth wall.`;

  return { system, user };
}

/**
 * State B — Apple Music connected. Prompt branches on whether the user has
 * enough listening data (≥3 top artists) to anchor on. Either branch produces
 * the same {text, tracks} JSON output shape.
 */
export function buildWeeklyPlaylistPrompt(
  args: WeeklyPlaylistPromptArgs,
): BuiltPrompt {
  const { character, topArtists, characterFavorites, localDateHuman } = args;
  const characterName =
    (character.display_name as string | undefined) ||
    (character.name as string | undefined) ||
    character.id;
  const system = (character.system_prompt ?? "").trim()
    || `You are ${characterName}, a character in a chat product.`;

  const userAnchored = topArtists.length >= 3;
  const characterFavBlock = characterFavorites.length > 0
    ? characterFavorites.join(", ")
    : "(no specific favorites recorded)";

  const branchBlock = userAnchored
    ? `The user has been listening to: ${topArtists.join(", ")}.
Pick tracks that fit their taste — anchored to those artists' world,
but bring some of YOUR character recommendations too. Mix what they
already love with one or two stretches.`
    : `The user hasn't given me much music data yet, so today's playlist is
MY taste — share tracks YOU love (real artists, real tracks). Brief
character-voice "why" each.`;

  const user = `Today is ${localDateHuman}.

Send a "Weekly Playlist" — 5 to 8 real, listenable tracks for the user's
week ahead. Match ${characterName}'s voice and the user's relationship vibe.

${branchBlock}

Your character's known music favorites (use as flavor regardless):
${characterFavBlock}

Output STRICT JSON only, no preamble or commentary:

{
  "text": "<RU primary, 120-220 chars, character voice intro to the playlist>",
  "tracks": [
    { "title": "<real song title>", "artist": "<real artist name>", "why": "<RU, 1 short line>" }
  ]
}

Rules:
- Exactly 5 to 8 tracks. Real tracks only — don't invent songs. If unsure, omit.
- Don't repeat the same artist more than twice.
- text references the playlist's vibe, doesn't list track names.
- Stay in voice. No fourth wall.
- "why" is short — 30-80 chars each, in ${characterName}'s voice.`;

  return { system, user };
}
```

- [ ] **Step 6: Append validators**

Append:

```ts
interface ParsedSetupCard { text: string }
interface ParsedPlaylistCard {
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
}

/** Validate state-A LLM output: { text }. */
export function validateSetupOutput(raw: unknown): ParsedSetupCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  if (typeof text !== "string" || text.length < 20 || text.length > 280) return null;
  return { text };
}

/** Validate state-B LLM output: { text, tracks[3-10] }. */
export function validatePlaylistOutput(raw: unknown): ParsedPlaylistCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const text = obj.text;
  const tracks = obj.tracks;
  if (typeof text !== "string" || text.length < 50 || text.length > 280) return null;
  if (!Array.isArray(tracks)) return null;
  if (tracks.length < 3 || tracks.length > 10) return null;

  const cleaned: ParsedPlaylistCard["tracks"] = [];
  const artistCounts = new Map<string, number>();
  for (const t of tracks) {
    if (typeof t !== "object" || t === null) return null;
    const tr = t as Record<string, unknown>;
    const title = tr.title;
    const artist = tr.artist;
    const why = tr.why;
    if (
      typeof title !== "string" || title.length === 0 ||
      typeof artist !== "string" || artist.length === 0 ||
      typeof why !== "string" || why.length === 0 || why.length > 100
    ) return null;
    // Defensive: no artist > 3 times
    const count = (artistCounts.get(artist) ?? 0) + 1;
    if (count > 3) return null;
    artistCounts.set(artist, count);
    cleaned.push({ title, artist, why });
  }
  return { text, tracks: cleaned };
}
```

- [ ] **Step 7: Append LLM call helpers (single attempt + retry)**

Append:

```ts
/** Single-attempt LLM call for the setup-card text. */
async function generateSetupOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedSetupCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 400,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] WP setup LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] WP setup JSON parse failed (model=${model})`);
    return null;
  }
  return validateSetupOutput(parsed);
}

/** PRIMARY → FALLBACK retry for state-A setup card. */
export async function generateWeeklyPlaylistSetup(
  built: BuiltPrompt,
): Promise<ParsedSetupCard | null> {
  const primary = await generateSetupOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] WP setup primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generateSetupOnce(built, CHAT_FALLBACK_MODEL);
}

/** Single-attempt LLM call for the playlist card. */
async function generatePlaylistOnce(
  built: BuiltPrompt,
  model: string,
): Promise<ParsedPlaylistCard | null> {
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: 1500,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[ritual_emit] WP playlist LLM threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch {
    console.error(`[ritual_emit] WP playlist JSON parse failed (model=${model})`);
    return null;
  }
  return validatePlaylistOutput(parsed);
}

/** PRIMARY → FALLBACK retry for state-B playlist card. */
export async function generateWeeklyPlaylist(
  built: BuiltPrompt,
): Promise<ParsedPlaylistCard | null> {
  const primary = await generatePlaylistOnce(built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;
  console.warn(
    `[ritual_emit] WP playlist primary failed; retrying with ${CHAT_FALLBACK_MODEL}`,
  );
  return await generatePlaylistOnce(built, CHAT_FALLBACK_MODEL);
}
```

`stripJsonFence` is already exported by sub-spec H from this same file; reuse.

- [ ] **Step 8: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

If lint complains about an unused interface or import, prune. The plan added all the helpers Task 4 needs; nothing here is dead code.

- [ ] **Step 9: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: weekly playlist helpers + LLM prompts

isAppleMusicConnected: SELECT 1 FROM user_integrations
  WHERE integration_type='apple_music'.
characterMusicFavorites: parse characters.favorites.music jsonb (string
  or string[] or missing).
isMondayInTimezone: Intl.DateTimeFormat weekday in user TZ; UTC fallback.

Two prompt builders:
- buildWeeklyPlaylistSetupPrompt: state A, output {text} only
- buildWeeklyPlaylistPrompt: state B, prompt branches by topArtists.length
  but output shape is always {text, tracks[5-8]}

Two validators:
- validateSetupOutput: text 20-280 chars
- validatePlaylistOutput: text 50-280, tracks 3-10, each {title, artist,
  why<=100}, defensive cap of 3 occurrences per artist

Two generate helpers (PRIMARY → FALLBACK retry, mirrors Daily Look):
- generateWeeklyPlaylistSetup
- generateWeeklyPlaylist

Subsequent task wires these into runWeeklyPlaylistForUser orchestrator.

Sub-spec I — docs/superpowers/specs/2026-05-03-weekly-playlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 4: `_shared/ritual_emit.ts` — `runWeeklyPlaylistForUser` orchestrator

**Files:**
- Modify: `supabase/functions/_shared/ritual_emit.ts` — append the orchestrator

The orchestrator follows the same shape as sub-spec H's `runDailyLookForUser`: cadence gate → lazy-create-row → reserve queue row → defensive try/catch over post-queue work → markRun final state.

- [ ] **Step 1: Append the orchestrator**

Append to `_shared/ritual_emit.ts`:

```ts
/**
 * Weekly Playlist orchestrator. Fires only on user's local Monday.
 *
 * Idempotent via UNIQUE(user, character, ritual, dedup_key) where
 * dedup_key = the local Monday's YYYY-MM-DD.
 *
 * Card variant chosen at runtime:
 *  - Apple Music NOT connected → state A: {text only, tracks=[], Connect CTA}
 *  - Apple Music connected     → state B: {text, tracks[5-8], Open in Apple Music CTA}
 *    Within state B the LLM prompt branches by topArtists.length (≥3 vs <3).
 */
export async function runWeeklyPlaylistForUser(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,  // same shape as Daily Look — {userId, characterId, userTier, timezone, localDate, now}
): Promise<RunOutcome> {
  const { userId, characterId, timezone, localDate, now } = args;

  // 1. Cadence gate — only Mondays in user TZ.
  if (!isMondayInTimezone(now, timezone)) {
    return { kind: "skipped", reason: "not_monday" };
  }

  // 2. Lazy-create user_character_rituals row if missing.
  await supabase.from("user_character_rituals").upsert({
    user_id: userId,
    character_id: characterId,
    ritual_id: "weekly_playlist",
    enabled: true,
    state: "active",
  }, { onConflict: "user_id,character_id,ritual_id", ignoreDuplicates: true });

  // 3. Read row; skip if disabled or non-active.
  const { data: ucr } = await supabase
    .from("user_character_rituals")
    .select("enabled, state")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("ritual_id", "weekly_playlist")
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
      ritual_id: "weekly_playlist",
      status: "queued",
      dedup_key: localDate,
    }, { count: "exact" });
  if (queueErr) {
    const code = (queueErr as { code?: string }).code;
    if (code === "23505") return { kind: "skipped", reason: "already_ran_this_week" };
    console.error("[ritual_emit] WP queue insert failed", queueErr);
    return { kind: "failed", reason: "queue_failed" };
  }
  if ((count ?? 0) === 0) {
    return { kind: "skipped", reason: "already_ran_this_week" };
  }

  // 5-12 wrapped in defensive try/catch — same lesson as sub-spec H.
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
      await markWeeklyRun(supabase, args, "skipped", "no_conversation", null);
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
      await markWeeklyRun(supabase, args, "failed", "character_not_found", null);
      return { kind: "failed", reason: "character_not_found" };
    }

    // 7. Connection check.
    const hasAppleMusic = await isAppleMusicConnected(supabase, userId);

    // 8. Top artists if connected (else skip the query).
    let topArtists: string[] = [];
    if (hasAppleMusic) {
      const result = await deriveTopArtists(supabase, userId);
      topArtists = result ?? [];
    }

    const charFavorites = characterMusicFavorites(
      (character as { favorites?: unknown }).favorites,
    );
    const localDateHuman = formatLocalDateHuman(localDate, timezone);

    // 9. Build prompt + generate based on connection state.
    let payload: WeeklyPlaylistPayload;

    if (!hasAppleMusic) {
      const built = buildWeeklyPlaylistSetupPrompt({
        character: character as CharacterRow,
        topArtists,
        characterFavorites: charFavorites,
        localDateHuman,
        hasAppleMusic: false,
      });
      const parsed = await generateWeeklyPlaylistSetup(built);
      if (!parsed) {
        await markWeeklyRun(supabase, args, "failed", "generation_failed", null);
        return { kind: "failed", reason: "generation_failed" };
      }
      payload = {
        title: "Weekly Playlist",
        text: parsed.text,
        tracks: [],
        actions: [
          { label: "Connect Apple Music", type: "connect_apple_music" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему мне стоит подключить Apple Music?",
          },
        ],
      };
    } else {
      const built = buildWeeklyPlaylistPrompt({
        character: character as CharacterRow,
        topArtists,
        characterFavorites: charFavorites,
        localDateHuman,
        hasAppleMusic: true,
      });
      const parsed = await generateWeeklyPlaylist(built);
      if (!parsed) {
        await markWeeklyRun(supabase, args, "failed", "generation_failed", null);
        return { kind: "failed", reason: "generation_failed" };
      }
      payload = {
        title: "Weekly Playlist",
        text: parsed.text,
        tracks: parsed.tracks,
        actions: [
          { label: "Open in Apple Music", type: "music" },
          {
            label: "Discuss",
            type: "chat",
            content: "почему такой плейлист?",
          },
        ],
      };
    }

    // 10. Insert messages row.
    const { error: msgErr } = await supabase.from("messages").insert({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: "weekly_playlist",
        version: 1,
        payload,
      },
    });
    if (msgErr) {
      console.error("[ritual_emit] WP messages insert failed", msgErr);
      await markWeeklyRun(supabase, args, "failed", "messages_insert_failed", null);
      return { kind: "failed", reason: "messages_insert_failed" };
    }

    // 11. Mark run delivered + update user_character_rituals.
    await markWeeklyRun(supabase, args, "delivered", null, payload);

    // next_run_at: rough next-Monday-noon-UTC; informational only.
    const nextMondayUtc = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    nextMondayUtc.setUTCHours(12, 0, 0, 0);
    await supabase.from("user_character_rituals")
      .update({
        last_run_at: now.toISOString(),
        next_run_at: nextMondayUtc.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .eq("ritual_id", "weekly_playlist");

    return { kind: "delivered" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? (err.stack ?? "") : "";
    console.error("[ritual_emit] WP unexpected throw", detail, "\nstack:", stack);
    const stackHead = stack.split("\n").slice(0, 2).join(" | ").slice(0, 150);
    await markWeeklyRun(
      supabase,
      args,
      "failed",
      `unexpected:${detail.slice(0, 80)} | ${stackHead}`,
      null,
    );
    return { kind: "failed", reason: "unexpected_throw" };
  }
}

/** Update the queued ritual_runs row (weekly_playlist) to its final status. */
async function markWeeklyRun(
  supabase: SupabaseClient,
  args: RunDailyLookArgs,
  status: "delivered" | "skipped" | "failed",
  skipReason: string | null,
  payload: WeeklyPlaylistPayload | null,
): Promise<void> {
  const update: Record<string, unknown> = { status };
  if (skipReason) update.skip_reason = skipReason;
  if (status === "delivered") {
    update.delivered_at = new Date().toISOString();
    update.output_type = "playlist_card";
    update.output_payload = payload;
  }
  const { error } = await supabase.from("ritual_runs")
    .update(update)
    .eq("user_id", args.userId)
    .eq("character_id", args.characterId)
    .eq("ritual_id", "weekly_playlist")
    .eq("dedup_key", args.localDate);
  if (error) {
    console.warn("[ritual_emit] WP markRun update failed", error);
  }
}
```

`RunDailyLookArgs`, `RunOutcome`, `CharacterRow`, `BuiltPrompt`, `formatLocalDateHuman`, `stripJsonFence`, `PRIMARY_CHAT_MODEL`, `CHAT_FALLBACK_MODEL`, `callLLM` are already in scope (declared/imported by sub-spec H in this same file).

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/ritual_emit.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/ritual_emit.ts
git commit -m "$(cat <<'EOF'
_shared/ritual_emit.ts: runWeeklyPlaylistForUser orchestrator

12-step orchestrator parallel to runDailyLookForUser:

1. Cadence gate (Monday in user TZ) — fast skip, no DB write
2. Lazy-create user_character_rituals row
3. Read row; skip if disabled
4. Reserve via INSERT ... ON CONFLICT DO NOTHING
   (dedup_key = Monday's local YYYY-MM-DD)
5-11. Wrapped in defensive try/catch (deploy lesson from H)
   5. Find recent conversation
   6. Read character row (favorites jsonb)
   7. Apple Music connection check
   8. deriveTopArtists if connected
   9. Build prompt + generate based on connection state
      - !connected → setup card (text only, Connect CTA)
      - connected → playlist card (text + tracks, Open in Apple Music CTA)
   10. Insert messages row (card_kind='weekly_playlist')
   11. markRun delivered + update next_run_at
12. Outer catch: stack head into skip_reason for SQL-only debug

Reuses sub-spec H utilities: RunDailyLookArgs/RunOutcome shape,
formatLocalDateHuman, stripJsonFence, PRIMARY/FALLBACK model retry.

Sub-spec I — docs/superpowers/specs/2026-05-03-weekly-playlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 5: Extend `cron-rituals/index.ts` — dispatch both rituals + per-ritual stats

**Files:**
- Modify: `supabase/functions/cron-rituals/index.ts` — extend per-candidate loop

The cron currently calls only `runDailyLookForUser`. We extend it to also call `runWeeklyPlaylistForUser` and break stats out per ritual.

- [ ] **Step 1: Read current cron file**

```bash
cat supabase/functions/cron-rituals/index.ts
```

Note current shape: imports `runDailyLookForUser`, fetches candidates, loops, calls the single ritual, accumulates flat stats.

- [ ] **Step 2: Update imports + per-candidate loop**

Replace the existing imports + loop with:

```ts
// supabase/functions/cron-rituals/index.ts
//
// Scheduled by pg_cron every 15 min. Dispatches each per-Primary-character
// ritual to up to 100 users per tick. Idempotent via ritual_runs UNIQUE
// constraint on (user_id, character_id, ritual_id, dedup_key).
//
// Spec: docs/superpowers/specs/2026-05-03-rituals-design.md § 6
//       docs/superpowers/specs/2026-05-03-weekly-playlist-design.md § 9

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  runDailyLookForUser,
  runWeeklyPlaylistForUser,
  type SubscriptionTier,
} from "../_shared/ritual_emit.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const TICK_LIMIT = 100;

function localDateInTimezone(d: Date, timezone: string): string {
  // YYYY-MM-DD in user TZ. Both month and day 2-digit to avoid the
  // 'Invalid time value' bug from sub-spec H deploy.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function coerceTier(raw: string | null | undefined): SubscriptionTier {
  return raw === "plus" || raw === "pro" ? raw : "free";
}

interface RitualStats {
  delivered: number;
  skipped: number;
  failed: number;
}

const RITUALS = ["daily_look", "weekly_playlist"] as const;
type RitualKey = typeof RITUALS[number];

Deno.serve(async (_req) => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const now = new Date();

  const { data: candidates, error: candErr } = await supabase
    .from("profiles")
    .select("id, primary_character_id, timezone, subscription_tier")
    .not("primary_character_id", "is", null)
    .limit(TICK_LIMIT);

  if (candErr || !candidates) {
    console.error("[cron-rituals] candidate fetch failed", candErr);
    return new Response(JSON.stringify({ ok: false, error: "fetch_failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const stats: Record<RitualKey, RitualStats> = {
    daily_look:      { delivered: 0, skipped: 0, failed: 0 },
    weekly_playlist: { delivered: 0, skipped: 0, failed: 0 },
  };

  for (const row of candidates) {
    const userId = row.id as string;
    const characterId = row.primary_character_id as string;
    const timezone = (row.timezone as string | null) || "UTC";
    const userTier = coerceTier(row.subscription_tier as string | null);
    const localDate = localDateInTimezone(now, timezone);
    const args = { userId, characterId, userTier, timezone, localDate, now };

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
  }

  console.log("[cron-rituals] tick complete", {
    total: candidates.length,
    ...stats,
  });
  return new Response(JSON.stringify({
    ok: true,
    total: candidates.length,
    ...stats,
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
```

The structure is the same as sub-spec H's cron — just generalized over the `RITUALS` tuple. If sub-specs J/K add Friday Watchlist / City Radar, they only need to add the ritual to the tuple + dispatch case.

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/cron-rituals/index.ts`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/cron-rituals/index.ts
git commit -m "$(cat <<'EOF'
edge function cron-rituals: dispatch both rituals per candidate

Extend the per-user loop from a single runDailyLookForUser call to a
RITUALS tuple iteration that calls daily_look + weekly_playlist
(sub-spec I). Per-ritual stats break out delivered/skipped/failed.

Response shape changed from flat counters to nested:
  Old: { ok, total, delivered, skipped, failed }
  New: { ok, total,
         daily_look:      { delivered, skipped, failed },
         weekly_playlist: { delivered, skipped, failed } }

Sub-specs J/K (Friday Watchlist, City Radar) plug in by adding
their ritual to the RITUALS tuple + a dispatch branch.

Also: localDateInTimezone now uses month: '2-digit', day: '2-digit'
(both) — sub-spec H's deploy hit "Invalid time value" because
day: 'numeric' produced single-digit days that the orchestrator's
parse couldn't read.

Sub-spec I — docs/superpowers/specs/2026-05-03-weekly-playlist-design.md
EOF
)"
```

Plus standard Co-Authored-By footer.

---

## Task 6: Coordinator-only — deploy + smoke

**Files:** none modified (orchestration only).

This task is **not subagent-implementable** — it requires:
- `supabase` CLI authenticated to the project
- A Monday on the user's calendar OR willingness to manually update a test user's TZ to one where it's currently Monday
- A test user with Apple Music connected (or willingness to fake it via INSERT INTO user_integrations)

NO new migration to apply (sub-spec I adds no schema). NO new edge function to deploy (cron-rituals already exists from H). Just redeploy `cron-rituals` with the new code.

- [ ] **Step 1: Deploy cron-rituals**

```bash
supabase functions deploy cron-rituals --no-verify-jwt
```

`cron-rituals` retains `--no-verify-jwt` (pg_cron-callable; auth via service-role bearer token in the schedule SQL — already configured in sub-spec H).

The `rituals` GET endpoint does NOT need redeploying — it already reads from `RITUAL_DEFINITIONS` and the `shipped` flip is in `_shared/rituals.ts`, which is bundled into both `cron-rituals` AND `rituals` at deploy time. To pick up the catalog flip on the GET endpoint, also redeploy:

```bash
supabase functions deploy rituals
```

- [ ] **Step 2: Smoke check 1 — non-Monday day cadence gate**

If today is NOT Monday, manually trigger:

```bash
SUPABASE_URL=$(grep '^SUPABASE_URL=' .env | cut -d= -f2-)
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}' | head
```

Expected response shape (with `weekly_playlist.skipped === total`, `delivered === 0`):
```json
{
  "ok": true, "total": N,
  "daily_look":      { "delivered": ..., "skipped": ..., "failed": ... },
  "weekly_playlist": { "delivered": 0, "skipped": N, "failed": 0 }
}
```

Verify no `weekly_playlist` rows added to `ritual_runs`:
```sql
SELECT count(*) FROM public.ritual_runs WHERE ritual_id = 'weekly_playlist';
```
Expected: 0 (no Mondays yet hit).

- [ ] **Step 3: Smoke check 2 — force Monday by changing TZ**

To smoke without waiting for Monday, set a test user's TZ to one currently in Monday:

```sql
-- Find a TZ currently in Monday. Easiest: use the SQL date-of-week:
SELECT now() AT TIME ZONE 'Asia/Tokyo' AS tokyo_now;
-- If that's Monday, use Asia/Tokyo. Otherwise try Pacific/Auckland, Australia/Sydney, etc.

-- Update test user's TZ:
UPDATE public.profiles SET timezone='Asia/Tokyo'
WHERE id = '<test_user_id>';
```

Then trigger cron:
```bash
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}'
```

If the test user did NOT have Apple Music connected before, expect a State A card.

Verify:
```sql
SELECT user_id, status, skip_reason, output_type, dedup_key,
       output_payload->>'title' AS title,
       jsonb_array_length(output_payload->'tracks') AS track_count,
       output_payload->'actions'->0->>'type' AS first_action_type
FROM public.ritual_runs
WHERE ritual_id = 'weekly_playlist'
ORDER BY created_at DESC LIMIT 5;
```

Expected: at least one row with `status='delivered'`, `output_type='playlist_card'`, `track_count=0`, `first_action_type='connect_apple_music'`.

Restore the test user's TZ:
```sql
UPDATE public.profiles SET timezone='<original>' WHERE id = '<test_user_id>';
```

- [ ] **Step 4: Smoke check 3 — connected user, with listening history**

Pick a test user with Apple Music + ≥5 rows in `music_listening_history`. (`bc841961-…` may qualify per sub-spec H records — verify with `SELECT count(*) FROM music_listening_history WHERE user_id='<id>'`.)

Set their TZ to Monday (as in step 3). Trigger cron. Expected: `track_count` between 5 and 8, `first_action_type='music'`. Each track has non-empty `title`/`artist`/`why`.

Sample inspection:
```sql
SELECT
  output_payload->'tracks'->0 AS first_track,
  output_payload->>'text' AS card_text,
  length(output_payload->>'text') AS text_len
FROM public.ritual_runs
WHERE ritual_id='weekly_playlist'
  AND user_id='<test_user_id>'
  AND status='delivered'
ORDER BY created_at DESC LIMIT 1;
```

Sanity check the LLM didn't hallucinate: 2-3 of the artists should be googleable.

- [ ] **Step 5: Smoke check 4 — connected user, NO listening history**

Pick a test user with Apple Music connected (or fake it: `INSERT INTO user_integrations (user_id, integration_type) VALUES ('<id>', 'apple_music')`) but with no `music_listening_history` rows.

Trigger. Expected: card delivered with character-anchored tracks (LLM falls back to character's `favorites.music`). Track artists should match Lena's / Marcus's / etc. canon favorites rather than generic chart-toppers.

- [ ] **Step 6: Smoke check 5 — idempotency**

Re-trigger cron immediately after a successful Monday delivery:

```bash
curl -sX POST "$SUPABASE_URL/functions/v1/cron-rituals" \
  -H "Content-Type: application/json" -d '{}'
```

Expected: `weekly_playlist.delivered = 0`, `weekly_playlist.skipped = N` (where N is candidate count). No new rows in `ritual_runs` for `weekly_playlist`.

```sql
SELECT count(*) FROM public.ritual_runs WHERE ritual_id='weekly_playlist';
```
Should equal the count from before the re-trigger.

- [ ] **Step 7: Smoke check 6 — GET /rituals reflects shipped state**

Authenticated GET as a Primary-character user:

```bash
USER_JWT=<test_user_jwt>
curl -sX GET "$SUPABASE_URL/functions/v1/rituals?character_id=<primary_id>" \
  -H "Authorization: Bearer $USER_JWT" | head -200
```

Expected: response includes `weekly_playlist` with:
- `shipped: true`
- `state: "active"` (after first cron tick has lazy-created the row)
- `enabled: true`
- `requirement_label: null` (was "Coming soon" pre-flip)
- `cta: { label: "Manage", action: "manage" }` (was null pre-flip)
- `last_run_at: "<ISO timestamp>"` if Monday cron has fired

The OTHER 2 stubs (`friday_watchlist`, `city_radar`) still report `shipped: false`, `state: "not_implemented_yet"`, `requirement_label: "Coming soon"`.

- [ ] **Step 8: Smoke check 7 — Daily Look still works (no regression)**

Confirm sub-spec H's Daily Look still fires correctly after the cron-rituals refactor:
```sql
SELECT count(*) FROM public.ritual_runs
WHERE ritual_id='daily_look' AND created_at >= now() - interval '1 hour';
```

Expected: non-zero (today's Daily Look triggered for any candidate not already run today).

Spot-check one Daily Look card row:
```sql
SELECT metadata->>'card_kind', length(metadata->'payload'->>'text') AS text_len,
       jsonb_array_length(metadata->'payload'->'new_chips') AS chip_count
FROM public.messages
WHERE metadata->>'card_kind' = 'daily_look'
ORDER BY created_at DESC LIMIT 1;
```
Expected: card present, text non-empty, chip count > 0.

(Sub-spec H Daily Look used `card_kind='daily_look'` with payload containing `text` and `photo_request`. Confirm those fields still populate.)

- [ ] **Step 9: Tail logs during real traffic**

```bash
supabase functions logs cron-rituals --tail
```

Watch for ~30 minutes (covers 2 natural cron ticks). Expected: clean tick logs `[cron-rituals] tick complete { total: N, daily_look: {...}, weekly_playlist: {...} }`. No throws. No `[ritual_emit] WP unexpected throw` warnings.

- [ ] **Step 10: Status report**

Note for the deploy log:
- p95 cron-rituals duration after the extension (target < 60s for 100 users × 2 rituals)
- Distribution of `weekly_playlist` outcomes across smoke tests
- Any LLM hallucinations observed in card output (manual sample of 3-5 cards)
- Any `unexpected:*` skip_reason values in `ritual_runs` for weekly_playlist

---

## Self-Review

Fresh-eyes pass against `docs/superpowers/specs/2026-05-03-weekly-playlist-design.md`:

**Spec coverage:**
- § 3.2 catalog flip: Task 1. ✅
- § 3.3 reuse table (sub-spec H utilities, deriveTopArtists, user_integrations, taste_profile): Task 3 + 4. ✅
- § 4 cadence + dedup_key: Task 3 (`isMondayInTimezone`) + Task 4 (orchestrator step 1 + dedup_key=localDate). ✅
- § 5 data sources: Task 3 (`isAppleMusicConnected`, `characterMusicFavorites`) + Task 4 (deriveTopArtists call). ✅
- § 6 card variants (state A + state B): Task 4 orchestrator branches by `hasAppleMusic`. ✅
- § 6.1 actions[].type widening to "connect_apple_music": Task 2. ✅
- § 7.2 prompt template (state B with branch): Task 3 `buildWeeklyPlaylistPrompt`. ✅
- § 7.3 setup-card prompt (state A): Task 3 `buildWeeklyPlaylistSetupPrompt`. ✅
- § 7.4 validation: Task 3 `validateSetupOutput` + `validatePlaylistOutput`. ✅
- § 8 orchestrator step list: Task 4 mirrors all 12 numbered steps. ✅
- § 9 cron extension + per-ritual stats: Task 5. ✅
- § 10 edge cases: handled by orchestrator branches + cadence gate + UNIQUE constraint + LLM retry + try/catch. ✅
- § 11 out-of-scope: nothing in any task implements deferred items. ✅
- § 12 smoke checks 1-10: Task 6 steps 2-9 cover all 10 (with the spec-numbered LLM-hallucination check rolled into Step 4). ✅
- § 13 mapping: Tasks 1-5 + Task 6. ✅

**Placeholder scan:** No "TBD" / "TODO" / "implement later". Every code step has complete code. Every smoke check has exact SQL or curl.

**Type consistency:**
- `RunDailyLookArgs` reused as `runWeeklyPlaylistForUser` arg type — same shape (sub-spec H exported it).
- `RunOutcome` reused — same return shape across both rituals.
- `BuiltPrompt` reused — sub-spec H declared it at file scope.
- `WeeklyPlaylistPayload` imported from `level_up_cards.ts`, modified in Task 2 to include `connect_apple_music` action type.
- `SubscriptionTier` reused from sub-spec H's exports in cron-rituals.
- `CharacterRow` interface from sub-spec H — applies here too (orchestrator selects `id, name, system_prompt, favorites` — `display_name` correctly omitted per H deploy lesson).

**Schema verification (already done during brainstorm):**
- `characters.favorites` is `jsonb` ✓
- `user_integrations.integration_type='apple_music'` exists in production ✓
- `music_listening_history` exists with columns the existing `deriveTopArtists` already uses ✓
- `messages.content` is NOT NULL — orchestrator uses `""` ✓
- `conversations.last_message_at` exists ✓
- `ritual_runs` UNIQUE on `(user_id, character_id, ritual_id, dedup_key)` from sub-spec H migration 00153 ✓

**Deploy-time gotchas from sub-spec H carried forward:**
- ✅ `characters.display_name` not in SELECT (Task 4 step 1 uses `id, name, system_prompt, favorites`)
- ✅ Defensive try/catch around post-queue work (Task 4 step 2 — wraps steps 5-12)
- ✅ Date.UTC parse / `2-digit` formatting (Task 5 step 2 fixes localDateInTimezone)

No gaps. No drift.
