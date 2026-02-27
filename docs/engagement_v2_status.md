# Engagement & Progression v2 — Implementation Status

> Last updated: 2026-02-22
> Source design doc: `docs/engagement_progression_v2.md`

---

## Summary

| System | Backend | Flutter | Overall |
|---|---|---|---|
| **Multi-Signal XP** | Done | Done (level_cap handled) | **95%** |
| **Relationship Paths** | Done | Done | **95%** |
| **Gallery** | Done | Missing active look UI, no image assets | 60% |
| **Character-Initiated Photos** | Not done | Not done | 0% |
| **Memory Gating UI** | Done | Done (nudge, capacity indicator, upgrade button) | **90%** |
| **Character Limit UI** | Done | Done (403 handling, paywall dialog) | **80%** |
| **Tier Design (2-tier)** | Still 3-tier | Still 3-tier | 30% |
| **Per-Path Milestones** | Done | Done (behavior injection fixed) | **95%** |

---

## 1. Multi-Signal XP — 95%

### Done

- `extract-memories/index.ts`: Extracts `interaction_signals` (emotional_depth, curiosity_about_character, effort_level) in same Haiku call
- `award_signal_xp()` RPC (migration 00009): Applies bonus XP for depth × 3 + curiosity × 2, no daily cap
- `chat-stream/index.ts`: Base XP daily cap (30/day via `claim_base_xp` RPC), consistency bonus (+5 on return within 24h), session quality bonus (+3 at 10 messages)
- `claim_base_xp()` RPC (migration 00010): Atomic daily base XP cap enforcement
- XP formula is invisible to user (correct per design)
- **[Batch 2]** `ChatBloc` reads `level_cap` from done event, `ChatState` stores it
- **[Batch 2]** `UpgradeDialog.levelCap()` factory shows upgrade prompt when level cap hit

### Remaining (minor)

- No level cap warning on character profile page (only triggers via chat)

---

## 2. Relationship Paths — 95%

### Done

- Migration 00008: Per-path UNIQUE constraint (user_id, character_id, relationship_type), `is_active` column, partial index for one active per pair
- `switch_relationship_type()` RPC: Deactivates old path, activates/creates new
- `CharacterDetailTypeSelector` widget: 3-path selector with saved progress display
- `CharacterDetailBloc._onRelationshipTypeChangeConfirmed()`: Calls RPC, reloads all paths
- Confirmation dialog with "progress will be saved" messaging
- `PathProgress` model with relationshipType + isActive
- `loadAllPaths()` repository method

### Remaining (minor polish)

- No visual indicator of total time invested per path

---

## 3. Gallery — 60%

### Done

- Migration 00008: `gallery_manifest jsonb` column on characters table
- Migration 00009: `gallery_unlocks` table with RLS, `active_look_image_id` on relationship_levels
- `CharacterGallery` model: All 6 characters × 3 paths × 4 tiers, with image metadata
- `CharacterDetailGallery` widget: 6-image preview grid, lock icons, "Lv XX" on locked images
- Unlock level display, "X of Y unlocked" counter
- **[Batch 4]** Gallery manifest jsonb keys fixed to match `relationship_type` values

### Remaining

- **No actual gallery image files** — Metadata defined but no images generated (requires LoRA pipeline)
- **No "Set as active look" UI** — `active_look_image_id` column exists but no tap-to-set flow
- **Premium gating on active look** — Free users can view/unlock but only premium can change avatar. No enforcement.

---

## 4. Character-Initiated Photos in Chat — 0%

The entire photo-in-chat system is unimplemented. Blocked on image asset generation.

### Not started

- Photo manifests, selection logic, tier gating, system prompt injection
- Flutter photo bubble (image message type in chat UI)
- Photo tracking (session counter, dedup)
- All photo assets (neutral, pet, selfie)

### Dependency

- Requires image generation (LoRA for character photos, SDXL/Flux for neutral/pet)
- This is the biggest remaining feature gap

---

## 5. Memory Gating UI — 90%

### Done

- Backend: `extract-memories` caps free at 15, premium at 200, evicts by lowest importance
- `CharacterDetailMemoryPreview` widget: Shows "X of 15" for free, "X memories" for premium
- Memory panel on profile with limited preview (3 items)
- **[Batch 3]** `chat-stream` done event includes `memory_count`, `memory_cap`, `memory_nudge`
- **[Batch 3]** `last_memory_nudge_at` column on `relationship_levels` (migration 00011) — 3-day cooldown per character
- **[Batch 3]** `UpgradeDialog.memoryFull()` factory with l10n strings (EN + RU)
- **[Batch 3]** Chat screen shows memory nudge dialog when `showMemoryNudge` is true
- **[Batch 3]** Profile memory counter turns red with warning icon at capacity (free users)
- **[Batch 3]** Memory sheet "Upgrade" button wired to `UpgradeDialog.memoryFull()`

### Remaining (nice-to-have)

- No eviction event logging (nudge works via count, not eviction events)

---

## 6. Character Limit UI — 80%

### Done

- Backend: `chat-stream/index.ts` checks `FREE_CHARACTER_LIMIT = 2`, returns 403 with `{ error: "character_limit", limit: 2, tier }`
- **[Batch 2]** `ChatStreamService` parses 403 `character_limit` → `ChatStreamCharacterLimit` event
- **[Batch 2]** `ChatBloc` handles `ChatStreamCharacterLimit` → sets `showCharacterLimit` flag
- **[Batch 2]** `UpgradeDialog.characterLimit()` factory with l10n strings
- **[Batch 2]** Chat screen shows character limit dialog and dispatches `characterLimitDismissed`

### Remaining

- **No browse screen pre-check** — User can tap a 3rd character, start typing, then get error. Should show paywall proactively.
- **No downgrade handling** — Premium user cancels with 4 active characters: should restrict to 2 most recent.

---

## 7. Tier Design — 30%

### Current state

Code has 3 tiers: `free`, `plus`, `unlimited`. Design doc specifies 2 tiers: Free and Persona+ ($14.99/mo).

### What exists

- `SubscriptionTier` enum: free, plus, unlimited
- DB CHECK constraint: `subscription_tier IN ('free', 'plus', 'unlimited')`
- Edge Functions treat `plus` and `unlimited` identically (both use Sonnet, both get full memory)
- Only difference: `unlimited` has `Infinity` message limit vs `plus` has 100

### Remaining

- No Persona+ branding, paywall screen, pricing display
- No RevenueCat product IDs
- No feature comparison table UI
- Decision: keep 3-tier in code but market as 2? (deferred)

---

## 8. Per-Path Milestones — 95%

### Done

- `CharacterMilestones.all`: All 6 characters × 3 paths × ~13 milestones with level, name, hint, unlocks
- Character profile displays milestones per active path
- "YOU ARE HERE" separator, next milestone hint visible, distant milestones show "???"
- Seed data has `behavior` field on all 234 milestones (6 chars × 3 paths × ~13 levels)
- `chat-stream/index.ts` injects behavior instructions into system prompt
- **[Batch 4]** Fixed jsonb key mismatch: `"romance"`→`"romantic"`, `"friendship"`→`"friend"` (migration 00012) — behavior injection now works for all 3 paths

### Remaining (minor)

- Some milestone hints reuse similar phrasing across characters

---

## Remaining Work (Priority Order)

### Small polish

1. Level cap warning on character profile page
2. Browse screen character limit pre-check
3. Downgrade handling (restrict to 2 most recent active characters)

### Blocked / Deferred

- **Character-Initiated Photos** (0%) — blocked on image asset generation
- **Gallery images** — blocked on LoRA pipeline
- **Active look UI** — blocked on gallery images
- **Tier simplification** — product decision needed
- **Paywall screen + RevenueCat** — product/design decision needed
