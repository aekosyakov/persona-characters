# Reward Cadence Redesign — Design Spec

**Date:** 2026-05-16
**Status:** Approved — ready for implementation plan
**Scope:** `supabase/functions/_shared/progression/{intellectual,mysterious,provocative,supportive}.json`

## Problem

The current level progression has uneven gaps between unlock rewards. Worst offenders today:

| Personality | Largest gap | Where | Why it hurts |
|---|---|---|---|
| intellectual | 10 levels | Lv 18 → Lv 28 | User grinds 10 levels with only `milestone_lv20` between unlocks |
| supportive | 10 levels | Lv 18 → Lv 28 | Same |
| provocative | 7 levels | Lv 34 → Lv 41 | Late-game dead zone |
| mysterious | 6 levels | Lv 11 → Lv 17, Lv 18 → Lv 24 | Mid-game flat |

After the 2026-05-15 ritual cleanup, three `ritual_unlock` rewards were removed from every personality, deepening the gaps further.

## Goal

A graduated reward cadence:
- **Lv 1 – Lv 30**: every 2-3 levels something fires (pack/mode/milestone).
- **Lv 31 – Lv 50**: gaps grow — first 4, then 5, then 6 — preserving late-game "ascending" feel.
- Milestone credit drops at Lv 10/20/30/40/50 count as reward beats in this cadence.
- No new content — pure level-shuffle of today's inventory.

## Cadence Rule

For any two adjacent reward beats `A < B` of any kind (pack_unlock OR mode_unlock OR milestone_credits):
- If `B ≤ 30`: `B − A ≤ 3`
- If `B > 30`: `B − A ≤ 6`

Tight adjacency (`B − A = 1`) is permitted at decade boundaries (Lv 10/20/30/40/50) so a pack/mode can fire on Lv 9 / 11 / 29 / 39 etc. immediately before or after the milestone — reading as a "double drop" celebration rather than a violation.

## Inventory Per Personality

| Personality | Photo packs | Modes | Milestones | Total reward beats |
|---|---|---|---|---|
| intellectual | 9 | 5 | 5 | 19 |
| mysterious | 9 | 5 | 5 | 19 |
| provocative | 10 | 5 | 5 | 20 |
| supportive | 9 | 5 | 5 | 19 |

Milestone payouts unchanged: Lv 10 → 5 credits, Lv 20 → 10, Lv 30 → 15, Lv 40 → 20, Lv 50 → 25.

## Per-Personality Layout

### intellectual

| Lv | Reward | Type | Gap |
|---|---|---|---|
| 1 | `pack_base` | photo_pack | — |
| 3 | `pack_library` | photo_pack | 2 |
| 5 | `pack_weather` | photo_pack | 2 |
| 7 | `pack_studio` | photo_pack | 2 |
| 9 | `mode_nerd` | mode_unlock | 2 |
| 10 | `milestone_lv10` | milestone_credits | 1 |
| 12 | `pack_food` | photo_pack | 2 |
| 14 | `mode_poetic` | mode_unlock | 2 |
| 17 | `pack_active` | photo_pack | 3 |
| 20 | `milestone_lv20` | milestone_credits | 3 |
| 23 | `pack_real` | photo_pack | 3 |
| 26 | `mode_mentor` | mode_unlock | 3 |
| 29 | `pack_daily_life` | photo_pack | 3 |
| 30 | `milestone_lv30` | milestone_credits | 1 |
| 34 | `mode_samurai` | mode_unlock | 4 |
| 39 | `pack_cinematic` | photo_pack | 5 |
| 40 | `milestone_lv40` | milestone_credits | 1 |
| 45 | `mode_astrology` | mode_unlock | 5 |
| 50 | `milestone_lv50` | milestone_credits | 5 |

### mysterious

| Lv | Reward | Type | Gap |
|---|---|---|---|
| 1 | `pack_base` | photo_pack | — |
| 3 | `pack_night` | photo_pack | 2 |
| 5 | `pack_weather` | photo_pack | 2 |
| 7 | `pack_midnight` | photo_pack | 2 |
| 9 | `mode_poetic` | mode_unlock | 2 |
| 10 | `milestone_lv10` | milestone_credits | 1 |
| 12 | `pack_vibe` | photo_pack | 2 |
| 14 | `mode_vampire` | mode_unlock | 2 |
| 17 | `pack_real` | photo_pack | 3 |
| 20 | `milestone_lv20` | milestone_credits | 3 |
| 23 | `mode_noir` | mode_unlock | 3 |
| 26 | `pack_daily_life` | photo_pack | 3 |
| 29 | `pack_after_dark` | photo_pack | 3 |
| 30 | `milestone_lv30` | milestone_credits | 1 |
| 34 | `mode_samurai` | mode_unlock | 4 |
| 39 | `pack_cinematic` | photo_pack | 5 |
| 40 | `milestone_lv40` | milestone_credits | 1 |
| 45 | `mode_astrology` | mode_unlock | 5 |
| 50 | `milestone_lv50` | milestone_credits | 5 |

### provocative

| Lv | Reward | Type | Gap |
|---|---|---|---|
| 1 | `pack_base` | photo_pack | — |
| 3 | `pack_night` | photo_pack | 2 |
| 5 | `pack_style` | photo_pack | 2 |
| 7 | `pack_date` | photo_pack | 2 |
| 9 | `mode_charmer` | mode_unlock | 2 |
| 10 | `milestone_lv10` | milestone_credits | 1 |
| 12 | `pack_vibe` | photo_pack | 2 |
| 14 | `mode_vampire` | mode_unlock | 2 |
| 16 | `pack_active` | photo_pack | 2 |
| 19 | `pack_real` | photo_pack | 3 |
| 20 | `milestone_lv20` | milestone_credits | 1 |
| 23 | `mode_anime` | mode_unlock | 3 |
| 26 | `pack_after_dark` | photo_pack | 3 |
| 29 | `mode_rockstar` | mode_unlock | 3 |
| 30 | `milestone_lv30` | milestone_credits | 1 |
| 34 | `pack_party` | photo_pack | 4 |
| 39 | `pack_cinematic` | photo_pack | 5 |
| 40 | `milestone_lv40` | milestone_credits | 1 |
| 45 | `mode_royalty` | mode_unlock | 5 |
| 50 | `milestone_lv50` | milestone_credits | 5 |

### supportive

| Lv | Reward | Type | Gap |
|---|---|---|---|
| 1 | `pack_base` | photo_pack | — |
| 3 | `pack_cozy` | photo_pack | 2 |
| 5 | `pack_weather` | photo_pack | 2 |
| 7 | `pack_date` | photo_pack | 2 |
| 9 | `mode_therapist` | mode_unlock | 2 |
| 10 | `milestone_lv10` | milestone_credits | 1 |
| 12 | `pack_food` | photo_pack | 2 |
| 14 | `mode_poetic` | mode_unlock | 2 |
| 17 | `pack_active` | photo_pack | 3 |
| 20 | `milestone_lv20` | milestone_credits | 3 |
| 23 | `pack_real` | photo_pack | 3 |
| 26 | `mode_anime` | mode_unlock | 3 |
| 29 | `pack_daily_life` | photo_pack | 3 |
| 30 | `milestone_lv30` | milestone_credits | 1 |
| 34 | `mode_mentor` | mode_unlock | 4 |
| 39 | `pack_cinematic` | photo_pack | 5 |
| 40 | `milestone_lv40` | milestone_credits | 1 |
| 45 | `mode_royalty` | mode_unlock | 5 |
| 50 | `milestone_lv50` | milestone_credits | 5 |

## Acceptance Criteria

1. Each personality JSON contains exactly the level → reward mapping above.
2. `payload`, `tier_required`, `accent_color`, `flavor_key`, `preview_image_url` fields preserved for every reward (only the `level` field changes for shuffled rewards).
3. Running `getProgressionCatalog(personality)` returns rewards in ascending level order.
4. `progression/index.test.ts` passes — no orphan packs, no orphan modes, no duplicate levels within a personality.
5. For each adjacent pair of rewards `(A, B)` in a personality: `B.level − A.level ≤ 3` if `B.level ≤ 30`, else `≤ 6`.
6. Pulse "Что впереди" surfaces rewards in the new order. No client change needed.

## Non-Goals

- Migrating data on the remote DB. No DB tables store level positions — they come live from the JSONs at edge-function boot.
- Renaming any reward id, payload, or flavor_key — that would invalidate per-character flavor rows.
- Touching milestone payouts (5/10/15/20/25 credits).
- Touching `daily_look` ritual (separate, default-enabled at Lv 3 via `RITUAL_LEVEL_FALLBACK`).
- Touching the paused rituals (`weekly_playlist`/`friday_watchlist`/`city_radar` stay `shipped: false`).
- Cross-borrowing packs/modes across personalities — strictly using each personality's existing inventory.

## Implementation Notes

- Single PR: 4 JSON files edited, one cadence-rule test added.
- Cadence test should iterate every personality and assert the rule programmatically.
- After deploy, eyeball Pulse "Что впереди" on a test account to confirm new ordering.

## Risks

- **Users mid-progression**: someone currently at Lv 18 with no `pack_studio` claimed would, under new placement, find `pack_studio` already in their "past unlocks" if their level (18) > Lv 7. The level-up celebration card won't re-fire for it. Acceptable — the user only ever sees their current state, and pack_studio is content they retroactively own.
- **Pulse ordering**: Pulse "Что впереди" feed orders by level — moving rewards earlier means they appear sooner in the feed for low-level users. Desired effect.
- **Mid-PR test failures**: `progression/index.test.ts` currently asserts no duplicate levels within a personality. New layout uses Lv 10/20/30/40 for both a milestone and a same-level unlock in tight-neighbor mode? No — pack at Lv 9 / 11 / 29 / 39 lands one level off the milestone. No duplicate levels.

## Rollback

Single `git revert` of the JSON edit commit. No data migration to undo.
