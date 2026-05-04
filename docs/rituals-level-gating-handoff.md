# Rituals — Level Gating Handoff

**Status:** server-side shipped. Migration 00156 applied; 4 catalog rows live; pulse / cron-rituals / rituals / chat-stream redeployed. **Flutter side has work to do** — see § 6.

**Date:** 2026-05-04
**Predecessors:** sub-spec H (`docs/superpowers/specs/2026-05-03-rituals-design.md`), reward catalog v1 (00138), pulse drip surface (commit `ff9dd1a`).

---

## 1. What changed (one paragraph)

The 4 rituals (Daily Look, Weekly Playlist, Friday Watchlist, City Radar) used to auto-activate on the user's primary character regardless of relationship level. Now each ritual has an `unlock_level` and behaves like other catalog rewards: cron-rituals refuses to fire it until the user crosses the threshold; the rituals GET endpoint returns a new computed state `"locked_level"` with a `requirement_label` of `"Reach Lv N"`; the Pulse "Что впереди" feed and the level-up celebration card both surface the upcoming unlock alongside photo packs and modes. No data migration; existing user_character_rituals rows keep working — the gate is computed at read time.

---

## 2. The unlock map

Slotted into previously empty drip-only levels in the first 20-level band:

| Lv | Ritual | Why this level |
|---:|---|---|
| 3 | 📸 **Daily Look** | First ritual — no integration required, grounds the daily-photo loop early |
| 8 | 🎧 **Weekly Playlist** | After 2 catalog rewards (Night Pack, Poetic Mode) — gives a reason to connect Music |
| 14 | 📺 **Friday Watchlist** | Mid-band — TV integration prompt comes after enough engagement |
| 20 | 🎟️ **City Radar** | Late-band — needs Ticketmaster + city; rewards heavier setup with the most complex ritual |

Drip math impact: 4 levels (Lv 3, 8, 14, 20) flip from drip → catalog. Total earned credits 1→50 (free): **117 → 113** (−4). Negligible vs. the gain of named rewards on those levels.

---

## 3. Catalog rows (live on remote)

```
id                         | level | tier  | category | type           | payload
ritual_daily_look          |     3 | free  | ritual   | ritual_unlock  | {"ritual_id":"daily_look"}
ritual_weekly_playlist     |     8 | free  | ritual   | ritual_unlock  | {"ritual_id":"weekly_playlist"}
ritual_friday_watchlist    |    14 | free  | ritual   | ritual_unlock  | {"ritual_id":"friday_watchlist"}
ritual_city_radar          |    20 | free  | ritual   | ritual_unlock  | {"ritual_id":"city_radar"}
```

Source of truth: `characters/_shared/rewards_catalog.json` (lines after `milestone_lv50`). Remote sync via direct INSERT…ON CONFLICT DO UPDATE through MCP; future re-seeds via `scripts/deploy_remote.sh --seed-only` will preserve them (the regenerated `seed.sql` whitelist already includes the 4 ids).

---

## 4. Migration 00156 (CHECK constraint relax)

```sql
ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_type_check;
ALTER TABLE public.rewards_catalog
  ADD  CONSTRAINT rewards_catalog_type_check
  CHECK (type IN (
    'mode_unlock', 'photo_pack', 'milestone_credits',
    'feature_unlock', 'ritual_unlock'
  ));

ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_category_check;
ALTER TABLE public.rewards_catalog
  ADD  CONSTRAINT rewards_catalog_category_check
  CHECK (category IN ('photo', 'voice', 'style', 'ritual'));
```

Pure additive — old row writes still pass.

---

## 5. Code surface

| File | Change |
|---|---|
| `supabase/migrations/00156_rewards_catalog_ritual_unlock.sql` | new — relaxes both CHECKs |
| `characters/_shared/rewards_catalog.json` | +4 rows |
| `supabase/seed.sql` | regenerated |
| `supabase/functions/_shared/rituals.ts` | added `unlock_level: number` to `RitualDefinition`; added `'locked_level'` to computed `RitualState` (not stored); set unlock_level for all 4 rituals (3 / 8 / 14 / 20) |
| `supabase/functions/_shared/rewards_catalog.ts` | extended `RewardType` and `Category` unions |
| `supabase/functions/_shared/level_up_cards.ts` | extended `CatalogRow.type` union; classifier groups `ritual_unlock` into `scenePackRewards` (single celebration card per level alongside `photo_pack`/`feature_unlock`) |
| `supabase/functions/_shared/pulse.ts` | extended `RewardType`/`RewardCategory`; `flavorDescription` reads `character_voice_intro` for ritual_unlock; `DEFAULT_TITLES` defaults for the 4 ritual flavor_keys |
| `supabase/functions/cron-rituals/index.ts` | imports `RITUAL_DEFINITIONS`; loads `relationship_levels.level` per candidate; skips dispatch if `userLevel < def.unlock_level` (no ritual_run row, just `stats[ritual].skipped++`) |
| `supabase/functions/rituals/index.ts` | parallel-fetches `relationship_levels.level`; computes `state="locked_level"` when `userLevel < def.unlock_level`, overriding any stored state; `requirementLabel` returns `"Reach Lv N"` for that case |

Functions redeployed with `--no-verify-jwt`: `pulse`, `cron-rituals`, `rituals`, `chat-stream`.

---

## 6. Flutter work needed

The Pulse "Что впереди" feed renders ritual entries automatically — `type` is opaque metadata client-side, the title (`"Daily Look"`, `"Weekly Playlist"`, …) and category (`'ritual'`) come straight from the server. **No client work for Pulse.**

The **rituals settings screen** (Insights tab → Rituals) needs one update:

- **New state to handle:** `state: "locked_level"`
- **Server-supplied label:** `requirement_label: "Reach Lv N"` (already populated)
- **Rendering:** lock icon + "Reach Lv N" subtitle + disabled toggle; mirrors the `"needs_integration"` and `"needs_city"` empty-state pattern that's already in the screen.
- **CTA:** `null` (server returns null cta for locked_level — same as not_implemented_yet); the user's path forward is "keep chatting to level up", which is implicit.

The Flutter agent can grep for `RitualState` enum and add the new variant — Dart code-gen + l10n entry for "Reach Lv {level}" / "Достигни Lv {level}".

---

## 7. Test cases for staging

```sql
-- A) catalog rows live
SELECT id, level FROM public.rewards_catalog WHERE type='ritual_unlock' ORDER BY level;
-- expect 4 rows: ritual_daily_look(3), ritual_weekly_playlist(8), ritual_friday_watchlist(14), ritual_city_radar(20)
```

```bash
# B) rituals GET endpoint returns 'locked_level' for low-level user
# (substitute USER_JWT for a user at relationship_level < 3)
curl -X GET "$SUPABASE_URL/functions/v1/rituals?character_id=lena" \
  -H "Authorization: Bearer $USER_JWT" \
  | jq '.rituals[] | {id, state, requirement_label}'
# expect daily_look state="locked_level", requirement_label="Reach Lv 3"
```

```bash
# C) Pulse feed surfaces the upcoming ritual unlocks
curl -X POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena"}' \
  | jq '.feed[] | select(.type=="ritual_unlock") | {level, title}'
# expect 4 entries (or fewer if user level >= some thresholds)
```

```sql
-- D) cron-rituals skip telemetry: scan recent ritual_runs for the gating-skipped reason.
-- Currently we increment stats in-memory and don't write a ritual_run row when level-gated
-- (silent skip, by design). To verify the gate works, look at delivered/skipped counts in
-- cron logs after a tick — locked_level users should not appear in delivered for daily_look.
```

---

## 8. Why this is safe

- **Additive at the data layer.** Two CHECK relaxations + 4 rows. Old code paths intact.
- **No breaking change to `user_character_rituals` semantics.** The stored `state` enum is unchanged; `'locked_level'` is computed at GET time only. Existing rows survive.
- **Cron silently skips locked rituals.** No `ritual_run` rows written for locked_level skips, so we don't pollute the dedup table or the delivered/skipped/failed counters.
- **TypeScript exhaustiveness.** All switches over `RewardType` / `CatalogRow.type` have new arms; the build (`deno test`) passed pre-commit.
- **Forward-compat.** Adding more rituals later is a one-line catalog row + RitualDefinition entry. The pattern doesn't need to be re-litigated.

---

## 9. Reference paths

| Concept | File |
|---|---|
| Source-of-truth catalog JSON | `characters/_shared/rewards_catalog.json` |
| Rituals static catalog | `supabase/functions/_shared/rituals.ts` |
| Cron dispatcher | `supabase/functions/cron-rituals/index.ts` |
| Rituals GET endpoint | `supabase/functions/rituals/index.ts` |
| Rituals emitters | `supabase/functions/_shared/ritual_emit.ts` |
| Reward catalog schema | `supabase/migrations/00138_reward_catalog_schema.sql` |
| This migration | `supabase/migrations/00156_rewards_catalog_ritual_unlock.sql` |
| Pulse feed | `supabase/functions/_shared/pulse.ts` |
| Level-up classifier | `supabase/functions/_shared/level_up_cards.ts` |
| Spec — rituals | `docs/superpowers/specs/2026-05-03-rituals-design.md` |
| Spec — reward catalog | `docs/superpowers/specs/2026-05-02-reward-catalog-design.md` |
| Product bible | `docs/persona-overview-v2.md` § 5 (Modes/Rituals), § 7 (Photo credits) |
| Predecessor handoff | `docs/rewards-progression-Lv1-50.md` (full progression table) |
