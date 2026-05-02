# Sub-spec C: Mode/Tier Gating Cleanup — Design

**Status:** Approved
**Date:** 2026-05-02
**Owner:** Server (this repo) — primarily; client work tracked in handoff doc.
**Depends on:** Sub-spec A (Reward Catalog, migrations 00138–00139). Sub-spec B (Photo Credits, 00141–00143) is independent.

---

## 1. Goal & Philosophy

Bring the server-side data model for chat communication styles in sync with the actually-shipping client picker. Drop dead legacy code (`feature_unlock_levels` table + adjacent helpers) and surface unlock metadata for the new client UI through the existing `rewards_catalog` table.

**Explicit non-goal: server-side enforcement of style locks.** The chat-stream pipeline does **not** refuse, downgrade, or 403 on a user-submitted style that exceeds the user's level/tier. The client is authoritative for picker UI; the server applies whatever style the client wrote into `user_character_styles`. Rationale: free users are hard-paywalled at 100 messages, the value of a maliciously-crafted API request bypassing the picker is low, and defense-in-depth code costs more (review, tests, edge cases on tier downgrades) than it buys.

The catalog (`rewards_catalog`) is the single source of truth for **display** unlock metadata — what the picker shows as locked, with what level/tier hint. Not for prompt-path enforcement.

## 2. Current State (verified 2026-05-02)

### 2.1 Style tables

- **`communication_styles`** — seeded across migrations 00117/00122/00124/00128/00130 plus follow-ups. `is_premium boolean` exists but is **never read** by edge functions. `axis` column splits into `tone` and `roleplay`.
- **`user_character_styles`** — per-user×character `tone_id` + `roleplay_id`. RLS lets the user write their own row.
- Style loading lives in `supabase/functions/_shared/chat_core.ts:597-750`. No level or tier check on the load path; whatever IDs are written get applied.

The exact slug count in the live DB depends on which migrations are applied (and on remote-vs-local migration drift); the implementation plan will compute the dead-slug set as `(all rows where is_active = true) MINUS (active whitelist in §2.2) MINUS (intellectual, mysterious from §2.3)` rather than hard-coding a list.

### 2.2 Active set per shipping client picker

Confirmed against the live `Communication Style` modal (Tone + Roleplay sections):

- **Tone (4):** `natural`, `sarcastic`, `flirty`, `chill`
- **Roleplay (10):** `samurai`, `vampire`, `noir`, `royalty`, `astrology`, `gen_z`, `anime`, `poetic`, `rockstar`, `nerd` (plus `natural` = no-lens default)

### 2.3 Dead/deprecated style rows in DB

Anything in `communication_styles` that's not in the §2.2 active whitelist and not a personality_type row is dead — no longer rendered by the client. Probable candidates from earlier migrations: `tender`, `philosopher`, `poet` (predecessor of `poetic`), `rapper`, `lovecraft`, `royal` (predecessor of `royalty`), `pirate`, `cowboy`, `mafia`, `yoda`, `bollywood`, `boss`, `detective`, `mentor`, `shakespeare`. The implementation plan must verify against the live DB before applying.

**Caveat (must not deactivate):** four slugs in `communication_styles` are **not picker entries** but ARE used at runtime — `chat_core.ts:567-595` and `:650-654` load them by `personality_type` slug match for personality reasoning patterns. The four are `intellectual`, `mysterious`, `provocative`, `supportive` — confirmed by grepping `personality_type` literal values in `supabase/seed.sql` (chaotic/chill/etc. you may see in seed are vibe categories on a different column). They must remain `is_active = true` regardless of picker presence. The loaders match by slug only and do **not** currently filter by `is_active`, but defensive whitelisting protects against a future refactor adding the filter and silently breaking personality reasoning across the catalog.

### 2.4 Reward catalog

8 `mode_unlock` rows in `rewards_catalog` (seeded by migration 00138 / `supabase/seed.sql`):

| catalog id        | level | tier      | payload mode_id |
|-------------------|-------|-----------|-----------------|
| `mode_poetic`     | 6     | free      | `poetic`        |
| `mode_nerd`       | 11    | free      | `nerd`          |
| `mode_vampire`    | 18    | free      | `vampire`       |
| `mode_noir`       | 28    | free      | `noir`          |
| `mode_samurai`    | 38    | free      | `samurai`       |
| `mode_rockstar`   | 1     | plus      | `rockstar`      |
| `mode_royalty`    | 1     | plus      | `royalty`       |
| `mode_astrology`  | 1     | unlimited | `astrology`     |

`anime` and `gen_z` are in the active picker but **missing from the catalog** — client cannot render unlock hints for them. The naming pair `poet`/`royal` (DB) vs `poetic`/`royalty` (catalog payload) is a known cosmetic mismatch but **does not break the client today** (client looks up rows by uuid, not by slug). The display labels "Poetic"/"Royalty" are also cosmetic-only and intentionally left untouched.

### 2.5 `feature_unlock_levels` table (legacy)

Migration 00045 created a 5-row table for photo/memory/quest/diary/secret unlock levels.

- `quest` deleted in 00119.
- `chat_core.ts:439-442` loads the table; the result is threaded through `PreparedChat.featureLevels` and exposed via a `_levelFor` helper at `chat_core.ts:1184`. **`_levelFor` is never called.** It's dead code; the field is dead in the prompt builder.
- `generate-diary-entry/index.ts:62-65` reads it for `feature='diary'` (default 25). This is the only live consumer — and the diary feature is currently dormant (no client surface, no scheduler invocation).

## 3. Decisions

### 3.1 No server-side gating

The chat-stream prompt path stays as it is — load whatever `tone_id`/`roleplay_id` the client wrote, apply it, log via `STYLE_APPLIED`. No new RPCs, no new check helpers, no warnings in the response payload.

### 3.2 Catalog additions

Two new rows in `rewards_catalog`, free-tier, level-gated:

| catalog id    | level | tier | payload mode_id |
|---------------|-------|------|-----------------|
| `mode_anime`  | 14    | free | `anime`         |
| `mode_gen_z`  | 8     | free | `gen_z`         |

Final progression: `poetic 6` → `gen_z 8` → `nerd 11` → `anime 14` → `vampire 18` → `noir 28` → `samurai 38` (free) + `rockstar`/`royalty` (Plus) + `astrology` (Unlimited).

The eight existing catalog entries stay byte-identical. The `mode_poetic`/`mode_royalty` ids and `mode_id: "poetic"`/`"royalty"` payloads are left as-is — they are working today and rewriting them is a coordinated client breaking change for cosmetic value only.

### 3.3 Drop `feature_unlock_levels` entirely

The diary unlock concept (level 25) is not coming back as an unlock. If the diary feature ever returns it will be as a special-message surface, not a level reward. So: drop the table without migrating its values anywhere.

- `generate-diary-entry/index.ts:62-65` — remove the lookup. The function keeps its Claude prompt, conversation context, and `diary_entries` insert intact; it just no longer gates on level. Currently dormant in production.
- `chat_core.ts` — remove the load (439-442), the `featureLevels` field on `PreparedChat` (325), the `_levelFor` helper (1184-1185), and the propagation through `prepared` (1102, 1176, 1492).
- `xp_engine.ts` — remove `featureLevels` from `XpContext` (61), the destructure (122), and the legacy `unlockedFeatures` computation (447-451). The field `unlockedFeatures: string[]` on `XpResult` (75) is kept and shipped via SSE in chat-stream/index.ts:196 — its value is just always `[]` after this change. The new replacement source is `user_level_up_events` populated by the catalog branch (xp_engine.ts:218-243) — Memory V1 and Reward Catalog V1 already moved client-side celebrations to that stream. Memory(10) and secret(50) legacy unlock pings disappear from this SSE field; if those celebrations are still needed they belong as new rows in `rewards_catalog`, out of scope here.

### 3.4 Soft-deactivate dead picker styles

Deactivate every row in `communication_styles` whose slug is **not** in the §2.2 active whitelist and **not** `intellectual`/`mysterious`. The migration is best expressed as a whitelist `UPDATE communication_styles SET is_active = false WHERE slug NOT IN (<active_whitelist>, 'intellectual', 'mysterious')`, so newly-seeded historical rows can't accidentally survive deactivation.

Rationale for soft (not hard) delete:

- `examples` JSONs in those rows are expensive content (~50 entries × language × gender). Cheap to keep, expensive to regenerate.
- FK in `user_character_styles.tone_id` / `roleplay_id` is `ON DELETE SET NULL`, so a hard delete is technically safe — but if any legacy user still has e.g. `tone_id = pirate.id`, soft-deactivation degrades them to no-style (matches the `WHERE is_active = true` filter at `chat_core.ts:612`) without data loss.
- Reversing requires one row update per slug.

`intellectual` and `mysterious` are explicitly excluded — they are personality_type reasoning rows, not picker entries.

### 3.5 Client work (out of scope for this repo)

Tracked in the client handoff doc. Summary:

1. Load `rewards_catalog` filtered to `type = 'mode_unlock'` at startup (alongside the existing feature unlock load path).
2. For each roleplay chip in the picker: if `payload.mode_id == slug` and `user_level < row.level` → render with 🔒 + "Lv {N}" hint. If `row.tier_required > user.tier` → tier badge ("Plus" / "Unlimited").
3. If the slug has no catalog row → free-for-all (no badge). This covers `natural` and the four tones.
4. Tap on locked chip → toast, no apply.
5. On `user_level_up_events` containing a `mode_unlock` reward → unlock celebration UI.

Server changes required for client work: **none**.

## 4. Migrations & Deploy Order

Functions ship **before** the destructive migration so the running edge function never sees a missing table.

1. Redeploy `chat-stream` and `generate-diary-entry` with the cleanup from §3.3 — `supabase functions deploy <name> --no-verify-jwt`. Run `scripts/health_check.ts` after the chat-stream redeploy (per CLAUDE.md rule "always run before deploying anything that touches `callLLMStructured`").
2. `00144_drop_feature_unlock_levels.sql` — `DROP TABLE public.feature_unlock_levels`.
3. `00145_deactivate_dead_styles.sql` — single transaction `UPDATE communication_styles SET is_active = false WHERE slug IN (...)`.
4. `00146_add_anime_genz_to_catalog.sql` — two `INSERT INTO rewards_catalog`. Idempotent via `ON CONFLICT (id) DO NOTHING`.
5. Regenerate `supabase/seed.sql` (or hand-edit) so the `DELETE … WHERE id NOT IN (…)` whitelist on the catalog includes `mode_anime` and `mode_gen_z`. Run `./scripts/deploy_remote.sh --seed-only`.

For each migration use the MCP `apply_migration` tool, not `supabase db push` — there is pre-existing remote migration filename drift (timestamps `20260426*` for what is locally `00130-00132`).

## 5. Tests

### 5.1 Unit (existing tests must keep passing)

- `chat_core.style.test.ts` — verifies tone/roleplay loading from `user_character_styles`. Should pass unchanged after `featureLevels` removal because it doesn't reference that field.
- `system_prompt_builder.test.ts` — never used `featureLevels`. No change needed.
- Any test that constructs a `PreparedChat` literal will need the `featureLevels: []` line removed.

### 5.2 Smoke (post-deploy, manual)

1. Send a chat message as a Lv 1 free user — succeeds.
2. Send a chat message as a Lv 30 free user — succeeds.
3. Send a chat message as a Plus user — succeeds.
4. User with `roleplay_id = vampire.id` continues to see Vampire styling applied (regression check on style loading path).
5. POST to `generate-diary-entry` with a user JWT — does not 500. Either generates a diary entry as before (no level gate) or no-ops cleanly.
6. `SELECT count(*) FROM rewards_catalog WHERE type='mode_unlock'` returns 10.
7. `SELECT slug FROM communication_styles WHERE is_active=true ORDER BY slug` returns exactly the §2.2 active whitelist plus `intellectual` and `mysterious`, and nothing else.

## 6. Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| chat-stream 500s after table drop because functions weren't redeployed | Low | Strict deploy order; smoke `health_check.ts` between steps |
| Legacy user has `tone_id` pointing to a deactivated style | Very low | `WHERE is_active = true` filter at `chat_core.ts:612` already handles unknown rows; user gets no-style (same as opting out) |
| `generate-diary-entry` invoked by some forgotten cron after diary lookup removal | Very low | Function still works without the level gate; no crash. Worst case: a diary entry gets generated for a user who shouldn't see one yet — irrelevant since the client doesn't render diaries currently |
| `intellectual`/`mysterious` accidentally deactivated | Low | Migration `WHERE` clause is an explicit whitelist of dead slugs; `intellectual`/`mysterious` are not in that list |
| `mode_anime`/`mode_gen_z` already exist in some env (e.g. partial manual seed) | Low | Insert with `ON CONFLICT (id) DO NOTHING` |

## 7. Out of Scope

- Server-side style enforcement / 403 path / refuse-and-warn responses.
- Renaming `mode_poetic` → `mode_poet` or `mode_royalty` → `mode_royal` in catalog. Catalog ids and payload mode_ids stay as today.
- Renaming display names "Poetic" → "Poet" or "Royalty" → "Royal" in `communication_styles.name`. Cosmetic, defer.
- Hard-deleting deactivated style rows. Defer indefinitely.
- Diary feature reactivation. Will be approached as a special-message surface when product re-prioritises it.
- Adding tones to `rewards_catalog`. Tones are basic delivery registers, always available, not rewards.

## 8. Files Touched

### Server (this repo)

- `supabase/functions/_shared/chat_core.ts` — drop `featureLevels` plumbing.
- `supabase/functions/_shared/xp_engine.ts` — drop `featureLevels` from `XpContext`, drop legacy `unlockedFeatures` computation, set `unlockedFeatures: []`.
- `supabase/functions/generate-diary-entry/index.ts` — drop `diaryUnlockLevel` lookup.
- `supabase/migrations/00144_drop_feature_unlock_levels.sql` — new.
- `supabase/migrations/00145_deactivate_dead_styles.sql` — new.
- `supabase/migrations/00146_add_anime_genz_to_catalog.sql` — new.
- `supabase/seed.sql` — regenerate (catalog whitelist must include the two new rows).

### Client (separate repo, separate handoff)

- Picker widget — read catalog, render lock/tier badges, tap-on-locked toast.
- Level-up event handler — render mode_unlock celebration if reward present.
