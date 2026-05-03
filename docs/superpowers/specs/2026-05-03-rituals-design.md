# Sub-spec H — Rituals (Daily Look + Infrastructure) — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec sources:**
- `photo-packs-and-rituals-v1-spec.md` § 12-19 (rituals model, scheduler, API)
- `docs/superpowers/specs/2026-05-03-level-up-cards-design.md` § 6.3 (daily_look payload contract — already locked)

---

## 1. Intent

Ship the ritual infrastructure (DB tables, cron scheduler, GET API, card-emit plumbing) plus the first ritual: **Daily Look**. Three additional rituals (Weekly Playlist, Friday Watchlist, City Radar) are spec'd in `photo-packs-and-rituals-v1-spec.md` § 13 and ship as separate follow-up sub-specs (I/J/K) that plug into this infrastructure with no schema changes.

Closes the rituals portion of `photo-packs-and-rituals-v1-spec.md` § 22 — the unshipped check on the server-side checklist.

The `daily_look` card payload was locked by sub-spec G § 6.3 (level-up cards). This sub-spec ships the emitter that writes that payload via cron rather than via xp_engine.

---

## 2. UX summary (informative; client owns rendering)

### Insights tab Rituals section (per `photo-packs-and-rituals-v1-spec.md` § 12.2)

```text
Insights

Rituals
1 active · 3 coming soon

📸 Daily Look
Every day · active · last sent today
[Manage]

🎧 Weekly Playlist
Monday · coming soon
(no CTA)

📺 Friday Watchlist
Friday evening · coming soon

🎟️ City Radar
Event-based · coming soon
```

### Daily Look card in chat (per spec § 18.1)

The card is a `messages` row with `metadata.card_kind = "daily_look"` and the payload from sub-spec G § 6.3. Rendered like:

```text
📸 Daily Look

сегодня я в режиме: мягкий свитер, город за окном,
никакой героики — просто выжить красиво.

[More]   [Discuss]
```

`More` re-runs the photo pipeline with the card's `photo_request` (consumes a normal photo credit). `Discuss` is a chat shortcut.

Server provides data; client renders. No rendering logic in scope here.

---

## 3. Architecture

### 3.1 Cron-driven, in-chat delivery

```
pg_cron (every 15 min)
  → cron-rituals edge function
  → For each (user × Primary character) eligible for Daily Look:
     1. Skip if today's run already exists (dedup_key = local_date)
     2. Lazily create user_character_rituals row if missing
        (default_enabled=true for daily_look, state='active')
     3. Build context: character row + top-N memories + unlocked chips
     4. Generate text + chip selection via callLLMStructured
        (Gemini Flash primary, Haiku fallback)
     5. Build daily_look payload (sub-spec G § 6.3)
     6. Insert messages row (role='assistant', metadata.card_kind='daily_look')
        into the user's most recent conversation with this character
     7. Insert ritual_runs row (status='delivered', dedup_key=local_date)
     8. Update user_character_rituals.last_run_at + next_run_at

User opens Insights tab
  → GET /functions/v1/rituals?character_id=X
  → handler joins RITUAL_DEFINITIONS (static) with user_character_rituals
  → returns merged list with state, cadence_label, CTA
```

### 3.2 Why cron rather than chat-time

- **User doesn't have to chat to receive a Daily Look.** Sub-spec G's cards fire on level cross (chat-driven). Rituals fire regardless of whether the user is chatting today.
- **Cron tick distributes load.** A 15-min cadence keeps the cron job small, and each tick processes at most 100 users (configurable rate limit). Subsequent ticks pick up the rest.
- **Idempotency is natural.** The `ritual_runs` UNIQUE constraint on `(user, character, ritual, dedup_key)` makes a re-tick a no-op at the DB level.

### 3.3 Reuse, not new mechanics

| Layer | Source |
|---|---|
| Card envelope (`messages.metadata.kind/card_kind/payload`) | sub-spec G — unchanged |
| `daily_look` payload shape | sub-spec G § 6.3 — unchanged |
| LLM router (Gemini Flash → Haiku) | `_shared/llm_provider.ts` — unchanged |
| Memory recall (top-N by score) | `_shared/memory_recall.ts` — unchanged |
| Photo chip catalog (unlock by level/tier) | `_shared/photo_menu.ts` — unchanged |
| pg_cron scheduling | existing pattern from migration 00027 — unchanged |

This sub-spec adds: 2 DB tables, 1 static TS config, 1 cron edge function, 1 GET API endpoint.

---

## 4. Data — 2 new tables, 1 new migration

### 4.1 `user_character_rituals` — per-(user, character, ritual) state

```sql
CREATE TABLE IF NOT EXISTS public.user_character_rituals (
  user_id      UUID NOT NULL REFERENCES public.profiles(id)    ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES public.characters(id)  ON DELETE CASCADE,
  ritual_id    TEXT NOT NULL,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  state        TEXT NOT NULL DEFAULT 'active'
                 CHECK (state IN ('active','suggested','needs_integration',
                                  'needs_city','paused','locked_tier','not_enough_data')),
  next_run_at  TIMESTAMPTZ,
  last_run_at  TIMESTAMPTZ,
  settings     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id, ritual_id)
);

CREATE INDEX idx_ucr_due ON public.user_character_rituals (next_run_at)
  WHERE enabled = TRUE AND state = 'active';

ALTER TABLE public.user_character_rituals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own ritual state"
  ON public.user_character_rituals
  FOR SELECT USING (auth.uid() = user_id);
```

The `state` column lists all 7 values from spec § 12.3 even though Daily Look only uses `active` in V1. Future rituals (sub-specs I/J/K) will use the others; locking the constraint now avoids a CHECK migration later.

### 4.2 `ritual_runs` — history + dedup

```sql
CREATE TABLE IF NOT EXISTS public.ritual_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES public.profiles(id)    ON DELETE CASCADE,
  character_id  TEXT NOT NULL REFERENCES public.characters(id)  ON DELETE CASCADE,
  ritual_id     TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('queued','skipped','delivered','failed')),
  skip_reason   TEXT,
  output_type   TEXT,
  output_payload JSONB,
  dedup_key     TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at  TIMESTAMPTZ
);

CREATE UNIQUE INDEX ritual_runs_dedup_idx
  ON public.ritual_runs (user_id, character_id, ritual_id, dedup_key);

ALTER TABLE public.ritual_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own ritual runs"
  ON public.ritual_runs
  FOR SELECT USING (auth.uid() = user_id);
```

`dedup_key` is the cadence-appropriate key:
- Daily Look → user's local date `YYYY-MM-DD`
- Weekly Playlist → ISO year-week `YYYY-Www`
- Friday Watchlist → ISO year-week `YYYY-Www`
- City Radar → event id (one entry per event matched)

### 4.3 GRANTs

```sql
GRANT SELECT ON public.user_character_rituals TO authenticated;
GRANT ALL    ON public.user_character_rituals TO service_role;
GRANT SELECT ON public.ritual_runs            TO authenticated;
GRANT ALL    ON public.ritual_runs            TO service_role;
```

### 4.4 Tables touched

| Table | Action |
|---|---|
| `user_character_rituals` | CREATE (new) |
| `ritual_runs` | CREATE (new) |
| `messages` | INSERT (existing — card row written by cron-rituals) |
| `profiles` | SELECT (read `primary_character_id`, `timezone`, `subscription_tier`) |
| `relationship_levels` | SELECT (read `level` for chip filter) |
| `character_memories` | SELECT (read for memory_recall) |
| `characters` | SELECT (read `system_prompt`, `life_details`) |
| `conversations` | SELECT (find most recent for inserting card) |

---

## 5. Static catalog — `_shared/rituals.ts`

```ts
// supabase/functions/_shared/rituals.ts
//
// Ritual catalog — static config (mirrors SCENE_PACKS / MODE_METADATA pattern).
// Sub-spec H ships the daily_look emitter; the other 3 are stubbed here as
// "coming soon" placeholders so the GET endpoint can already return them
// without a schema change when sub-specs I/J/K go live.

export type RitualId =
  | "daily_look"
  | "weekly_playlist"
  | "friday_watchlist"
  | "city_radar";

/** Stored states (constrained by DB CHECK constraint). */
export type StoredRitualState =
  | "active"
  | "suggested"
  | "needs_integration"
  | "needs_city"
  | "paused"
  | "locked_tier"
  | "not_enough_data";

/** Computed states returned by GET /rituals — superset including stub markers. */
export type RitualState = StoredRitualState | "not_implemented_yet";

export interface RitualDefinition {
  id: RitualId;
  title: string;
  title_ru: string;
  icon: string;
  category: "photo" | "music" | "tv" | "events";
  cadence:
    | { type: "daily" }
    | { type: "weekly"; day_of_week: number }       // 0=Sun … 6=Sat
    | { type: "event_based"; max_freq_days: number };
  required_integrations: Array<"music" | "tv_shows" | "ticketmaster">;
  requires_city: boolean;
  output_type: "photo_card" | "playlist_card" | "watchlist_card" | "event_card";
  default_enabled: boolean;
  primary_only: boolean;
  tier_required: "free" | "plus" | "pro";
  /** True if cron-rituals knows how to fire this ritual today. False = stub. */
  shipped: boolean;
}

export const RITUAL_DEFINITIONS: Record<RitualId, RitualDefinition> = {
  daily_look: {
    id: "daily_look",
    title: "Daily Look",
    title_ru: "Daily Look",
    icon: "📸",
    category: "photo",
    cadence: { type: "daily" },
    required_integrations: [],
    requires_city: false,
    output_type: "photo_card",
    default_enabled: true,
    primary_only: true,
    tier_required: "free",
    shipped: true,
  },
  weekly_playlist: {
    id: "weekly_playlist",
    title: "Weekly Playlist",
    title_ru: "Weekly Playlist",
    icon: "🎧",
    category: "music",
    cadence: { type: "weekly", day_of_week: 1 },     // Monday
    required_integrations: ["music"],
    requires_city: false,
    output_type: "playlist_card",
    default_enabled: false,
    primary_only: true,
    tier_required: "free",
    shipped: false,
  },
  friday_watchlist: {
    id: "friday_watchlist",
    title: "Friday Watchlist",
    title_ru: "Friday Watchlist",
    icon: "📺",
    category: "tv",
    cadence: { type: "weekly", day_of_week: 5 },     // Friday
    required_integrations: ["tv_shows"],
    requires_city: false,
    output_type: "watchlist_card",
    default_enabled: false,
    primary_only: true,
    tier_required: "free",
    shipped: false,
  },
  city_radar: {
    id: "city_radar",
    title: "City Radar",
    title_ru: "City Radar",
    icon: "🎟️",
    category: "events",
    cadence: { type: "event_based", max_freq_days: 7 },
    required_integrations: ["ticketmaster"],
    requires_city: true,
    output_type: "event_card",
    default_enabled: false,
    primary_only: true,
    tier_required: "free",
    shipped: false,
  },
};
```

The `shipped: boolean` field guards the cron loop — `if (!def.shipped) continue;` skips unshipped rituals so they sit in the catalog as previewable stubs.

---

## 6. Cron edge function — `cron-rituals`

### 6.1 Pseudocode

```
1. Build candidate list (rate-limited per tick):
   SELECT p.id AS user_id, p.primary_character_id AS character_id,
          p.timezone, p.subscription_tier
   FROM profiles p
   WHERE p.primary_character_id IS NOT NULL
   ORDER BY (random())                              -- avoid head-of-line
   LIMIT 100;

2. For each candidate (user_id, character_id, timezone, subscription_tier):
   a. Compute today's local_date in user TZ.
   b. Lazily create user_character_rituals row for daily_look if missing
      (enabled=true, state='active', settings={}).
   c. Read user_character_rituals row. Skip if !enabled or state != 'active'.
   d. INSERT INTO ritual_runs with status='queued', dedup_key=local_date,
      ON CONFLICT DO NOTHING. If 0 rows affected → already ran today, skip.
   e. Find user's most recent conversation with this character:
      `SELECT id FROM conversations
       WHERE user_id=$ AND character_id=$
       ORDER BY last_message_at DESC LIMIT 1`.
      If none → mark run as skipped(no_conversation) and continue.
   f. Read top-N stable memories (memory_recall.selectForPrompt, limit 10).
   g. Read unlocked chips for (level, tier) from photo_menu.ts.
   h. Build LLM prompt: character voice + memory context + chip catalog.
   i. Call callLLMStructured (Gemini Flash → Haiku).
      Output: { text: "сегодня я в режиме...", chip_id: "outfit_cozy" }.
   j. Validate output: text length 1-280, chip_id is in unlocked chips.
      On failure → mark run as failed(generation_failed), continue.
   k. Look up user's active mode:
      `SELECT roleplay_id FROM user_character_styles
       WHERE user_id=$ AND character_id=$ LIMIT 1`. May be null.
   l. Build daily_look payload (sub-spec G § 6.3 shape):
      {
        title: "Daily Look",
        text: <generated>,
        photo_request: {
          category: <chip.category>,
          subcategory: <chip.id>,
          scene_hint: <chip.scene_hint>,
          mode: <roleplay_id or null>
        },
        actions: [
          { label: "More",     type: "photo_more" },
          { label: "Discuss",  type: "chat", content: "разбери мой daily look" }
        ]
      }
   m. INSERT messages row (role='assistant', content='', metadata={
        kind:'card', card_kind:'daily_look', version:1, payload:<above>
      }).
   n. UPDATE ritual_runs SET status='delivered', delivered_at=now(),
      output_type='photo_card', output_payload=<payload>
      WHERE user_id=$, character_id=$, ritual_id='daily_look', dedup_key=local_date.
   o. UPDATE user_character_rituals SET last_run_at=now(),
      next_run_at=<tomorrow noon UTC> (rough next-fire time; cron checks daily anyway),
      updated_at=now()
      WHERE (user_id, character_id, 'daily_look').
```

### 6.2 Rate limit

Per-tick cap of 100 users at random. With 15-min cron cadence:
- 100 users × 96 ticks/day = 9,600 candidate scans per day.
- Each candidate scan is ~10ms (3 SELECTs + lazy INSERT + dedup INSERT). Well within edge-function timeout.
- Active Daily Look fires (text + photo_request, ~1s LLM call) limited to ~9,600/day max — at $0.001/call = ~$10/day at full saturation.
- For DAU < 9,600 with one Primary character each, every user fires daily.
- For larger DAU, increase the per-tick cap or shrink cron interval.

### 6.3 Authentication / pg_cron invocation

`cron-rituals` deploys with `--no-verify-jwt` (per CLAUDE.md convention for cron-callable functions). pg_cron calls it via `pg_net` with the service role key (existing pattern from `00027_pg_cron_scheduled_jobs.sql`).

### 6.4 LLM prompt structure

Modeled on `daily-take` from sub-spec E (similar character-voice generation). Key differences:
- Output schema includes `chip_id` selection from unlocked chip catalog (provided in prompt).
- Text length budget: 1-280 chars (Daily Look text is shorter than Lena's take full body).
- Tone matches character setup; no fixed type taxonomy (vs daily-take's 4 types).

Full prompt template:

```
You are {character.display_name}, sending a "Daily Look" — a one-off
playful note about how you look or feel today. Match {character.name}'s
voice and the user's relationship vibe.

Today is {local_date_human}.

Recent memories about the user (top 10 by recall score):
{memory_block}

The user has these photo chips unlocked at their level:
{chip_block — list of {id, label, category, scene_hint}}

Output STRICT JSON only:
{
  "text": "<RU primary, 1-280 chars, casual, in-character>",
  "chip_id": "<one of the unlocked chip ids that fits today's vibe>"
}

Rules:
- Pick ONE chip — the photo the user can tap "More" to materialize.
- text references the chip's vibe (outfit / place / mood).
- No CTA in text; the card has buttons.
- Stay in voice. No fourth wall.
```

Validation: parse JSON, assert `text.length ∈ [1, 280]`, assert `chip_id` is in the unlocked chip set, assert `text` is a string. Reject and mark `failed(generation_failed)` on any check fail.

---

## 7. API — `GET /functions/v1/rituals`

### 7.1 Request / response

```
GET /functions/v1/rituals?character_id=lena
Auth: Supabase user JWT (verify_jwt = true)

200 OK:
{
  "rituals": [
    {
      "id": "daily_look",
      "title": "Daily Look",
      "title_ru": "Daily Look",
      "icon": "📸",
      "category": "photo",
      "cadence_label": "Every day",
      "state": "active",
      "enabled": true,
      "shipped": true,
      "requirement_label": null,
      "cta": { "label": "Manage", "action": "manage" },
      "next_run_at": "2026-05-04T09:00:00Z",
      "last_run_at": "2026-05-03T09:14:22Z"
    },
    {
      "id": "weekly_playlist",
      "title": "Weekly Playlist",
      "title_ru": "Weekly Playlist",
      "icon": "🎧",
      "category": "music",
      "cadence_label": "Monday",
      "state": "not_implemented_yet",
      "enabled": false,
      "shipped": false,
      "requirement_label": "Coming soon",
      "cta": null,
      "next_run_at": null,
      "last_run_at": null
    },
    /* friday_watchlist, city_radar similar */
  ]
}

401 Unauthorized — missing/invalid JWT
400 Bad Request — missing/invalid character_id
500 Internal — DB error (logged server-side; client renders empty list)
```

### 7.2 Field semantics

- `state` — runtime computed:
  - If `character_id != user.primary_character_id` AND `def.primary_only == true` → ritual is filtered out of the response entirely (not returned).
  - Else if `def.shipped == false` → `not_implemented_yet`
  - Else copy from `user_character_rituals.state` (default `active` if no row exists yet — the cron will lazily create it on next tick).
- `enabled` — runtime: copy from row; `false` for unshipped rituals
- `shipped` — copied from `RITUAL_DEFINITIONS[id].shipped`
- `cadence_label` — server-rendered from `def.cadence`:
  - `daily` → "Every day"
  - `weekly day_of_week=1` → "Monday"
  - `weekly day_of_week=5` → "Friday"
  - `event_based` → "Event-based"
- `requirement_label` — server-rendered:
  - `def.shipped == false` → "Coming soon"
  - `state == 'needs_integration'` → "Needs Music" / "Needs TV" depending on category
  - `state == 'needs_city'` → "Needs city"
  - else null
- `cta` — `null` for unshipped; otherwise `{ label: 'Manage', action: 'manage' }` for `active`, etc.

For V1 with only Daily Look shipped, the only state that can fire is `active`. The label/action map exists for sub-specs I/J/K to plug in without changing the response shape.

### 7.3 No PATCH endpoint in V1

Per the brainstorm Q3 = B: skip `PATCH /rituals/{id}` for sub-spec H. Daily Look is auto-on for Primary; the user has no configuration to toggle yet. Sub-spec I (Weekly Playlist) will add PATCH when it ships the "Connect Music" affordance.

---

## 8. Edge cases and failure modes

| Case | Behavior |
|---|---|
| User has no `primary_character_id` set | Skipped at candidate-list step (WHERE clause). No ritual fires. |
| User has Primary but no conversation with them yet | Step 6.1.e → mark run `skipped('no_conversation')`. Card never appears. Ritual fires the day after the first chat is created. |
| User changes Primary character mid-day | Old Primary's run already wrote today; new Primary fires on next cron tick. User gets two Daily Looks for the day (one per character). Acceptable; rare. |
| User is on Lv 0 (no relationship) for their Primary | Lazy `user_character_rituals` row still gets created, but unlocked chips are limited to base. Daily Look fires from base chips only. Acceptable. |
| User's tier is Plus/Pro | Catalog filter (level + tier) still respected; richer chip pool available. No special behavior. |
| LLM returns malformed JSON | Mark run `failed('generation_failed')`. Try again next cron tick. UNIQUE constraint on `(dedup_key)` prevents same-day duplicate; the failed row blocks today's retry but the next tick checks `INSERT ... ON CONFLICT DO NOTHING` and gets 0 rows, which is treated as "already processed today" → skip. **Net behavior:** one shot per day; if it fails, no Daily Look that day. Acceptable trade for not retrying with stale prompts. |
| Selected chip is `selfie_pet` for petless character | Validation catches this — chip must be in unlocked set, and the unlocked set already filters petless chips per the photo_menu chip filter. Defense-in-depth at validation step. |
| User has `subscription_tier = 'unlimited'` (legacy) | Sub-spec D's migration 00151 already renamed to 'pro'; defensive coercion to 'free' if seen. |
| Cron fires twice in 15-min window (pg_cron retry / manual run) | UNIQUE index on `(user, character, ritual, dedup_key)` blocks the second insert. Second tick is a no-op. |
| User's timezone is invalid | Default to 'UTC' (defensive coerce). |
| User has 0 stable memories | Daily Look still fires; LLM gets "(no memories)" block. Output still valid as long as chip selection is valid. |
| User crosses local-date boundary mid-cron-tick | Race window <1s; UNIQUE constraint resolves to last-write-wins. |
| Concurrent cron-rituals invocations | pg_cron schedules one per cadence; no concurrent invocations expected. If they happen, dedup index handles it. |
| GET /rituals called for a character_id that's not the user's Primary | Server returns an empty `rituals` array. Daily Look is `primary_only=true` per the catalog; no other rituals are shipped in V1. Client renders the Rituals section as empty for non-Primary characters. |

---

## 9. Out of V1 scope

| Deferred | Reason |
|---|---|
| Weekly Playlist, Friday Watchlist, City Radar emit logic | Sub-specs I, J, K. Catalog stubs are in place; only resolver + LLM prompt + integration plumbing per ritual remain. |
| `PATCH /rituals/{id}` | No user-configurable knobs in V1. Adds in sub-spec I when "Connect Music" is needed. |
| Photo gen upfront for active users | Q2 = B; text + photo_request only, photo materializes on tap. |
| Push notifications | In-chat card only. |
| Per-user time-window preference (morning / evening) | Add when user feedback shows demand. |
| "Skip if user sent a message in last 2h" gate | Card lands in chat history regardless; doesn't disrupt active session like a push would. |
| Manual ritual trigger ("Run now" button) | Cron is the only path. |
| Backfill of historical ritual runs | None to backfill; new system. |
| Multiple Primary characters per user | `profiles.primary_character_id` is single-valued. |
| `ritual_definitions` DB table | Static TS config per Q3. |
| `updated_at` trigger on `user_character_rituals` | Manual update by cron-rituals when writing last_run_at. Trigger is overhead for V1. |
| Ritual dismissal / "don't send again today" | Daily Look has 1/day limit by design; no UI for in-day dismissal. |
| Cross-character rituals | Spec § 20 V2. |
| Per-character ritual flavor (Lena's Daily Look style vs Maya's) | Voice is per-character via the character's `system_prompt`. Catalog itself is universal in V1. |

---

## 10. Smoke checks (informative — for implementation plan)

1. **Migration applies** — `00153_rituals_schema.sql` creates tables, indexes, RLS policies; `to_regclass` returns both tables.
2. **Cron edge function deployable** — `supabase functions deploy cron-rituals --no-verify-jwt` succeeds.
3. **First cron tick on a fresh DB** — for a test user with `primary_character_id='lena'` and 10+ memories: lazy row created in `user_character_rituals` for `daily_look`, ritual_run row written with `status='delivered'`, messages row appended to most recent conversation with `metadata.card_kind='daily_look'`.
4. **Idempotency** — manually trigger cron-rituals twice within 15 min; second trigger inserts 0 new ritual_runs rows (dedup); 0 new messages rows.
5. **No conversation case** — user with Primary but no conversation: ritual_run row written with `status='skipped'`, `skip_reason='no_conversation'`, no messages row.
6. **GET /rituals (Daily Look user)** — returns 4 rituals; daily_look has `state='active'`, `enabled=true`, `shipped=true`, `last_run_at` set; the other 3 have `state='not_implemented_yet'`, `shipped=false`, `cta=null`.
7. **GET /rituals for non-Primary character** — daily_look state degrades gracefully (no per-pair row → falls back to default per § 8 last row); no 500.
8. **Petless character chip filter** — for character with `life_details.pet=null`, generated `chip_id` is never `selfie_pet`. Validate by running cron on a Marcus/Maya/Nadia × user pair and checking output.
9. **LLM failure handling** — induce LLM error (e.g. invalid env temporarily): ritual_run row written with `status='failed'`, `skip_reason='generation_failed'`; no messages row; next tick is also a no-op (dedup_key already taken).
10. **Local-date dedup across midnight** — user in TZ where local midnight passed mid-day: same UTC tick fires, but new local_date → new dedup_key → new run. Verify by running cron at multiple wall-clock times for a user in non-UTC TZ.

---

## 11. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/migrations/00153_rituals_schema.sql` | NEW migration |
| `supabase/functions/_shared/rituals.ts` | NEW — static `RITUAL_DEFINITIONS` catalog |
| `supabase/functions/_shared/ritual_emit.ts` | NEW — Daily Look generator + payload builder + DB writes |
| `supabase/functions/cron-rituals/index.ts` | NEW edge function (pg_cron callable) |
| `supabase/functions/rituals/index.ts` | NEW edge function (GET API for Insights tab) |
| `supabase/functions/_shared/llm_provider.ts` | REUSE — `callLLMStructured` for text generation |
| `supabase/functions/_shared/memory_recall.ts` | REUSE — `selectForPrompt` for memory context |
| `supabase/functions/_shared/photo_menu.ts` | REUSE — chip catalog + filter by level/tier |
| `supabase/functions/_shared/level_up_cards.ts` | REUSE — `DailyLookPayload` interface (already locked in sub-spec G § 6.3) |
| Cron schedule SQL | NEW row in `cron.schedule(...)` for cron-rituals every 15 min |

---

## 12. Why this is the right shape

- **Static catalog + DB state** mirrors the codebase's existing pattern (`SCENE_PACKS` / `MODE_METADATA` are static; per-user data is in tables). No DB migration for the definitions catalog.
- **Sub-spec G's card envelope already locked the `daily_look` payload.** Sub-spec H is purely the emit path; the schema for the chat-thread persistence didn't move.
- **Cron + dedup index = idempotent for free.** No need for distributed locks or "is this user being processed right now" tracking.
- **Stub the 3 future rituals in the catalog from day 1.** Client can render "coming soon" cards without a deploy when sub-specs I/J/K go live; the GET endpoint just starts returning their `state` differently.
- **Lazy `user_character_rituals` row creation** means we don't need a backfill: any active user with a Primary lands in the system on the next cron tick.
- **Per-tick rate limit (100 users)** keeps the cron job's blast radius tiny — at worst, 1 in 96 cron ticks runs slow; rest are sub-second.
