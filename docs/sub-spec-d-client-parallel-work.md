# Sub-spec D — Client Parallel Work

**Status:** server design approved 2026-05-02. Server implementation has not started. Client work below is **independent of the server side** and can land in parallel.
**Spec:** `docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md`
**Source:** Photo Scene Packs + Rituals V1 Spec (shared 2026-05-02 by user) — § 1-11

5 tasks here. None blocked by server. Client and server converge when server lands its migrations + flavor seeding.

---

## TL;DR — priority order

| # | Task | Effort | Notes |
|---|---|---|---|
| 1 | Hardcoded chip catalog refactor — add per-chip metadata (packId/unlockLevel/visibility/requires/modeAffinity) to all ~77 chips | M (~1 day) | Foundation for everything else |
| 2 | Hardcoded `MODE_METADATA` constant for 10 modes | S (~2-3 hrs) | Used by Mode unlock card |
| 3 | Photo menu UI: filter by user level + platform + canon; "Next unlock" card; active mode banner; spicy hidden on mobile | M-L (~1-1.5 days) | Uses Task 1 |
| 4 | Pulse Scene Pack + Mode unlock cards (poll existing `user_level_up_events` stream) | M (~1 day) | Uses Task 1 + Task 2 |
| 5 | Slug renames in `photo_request` payload: `mood_lonely → mood_lonely_hours`, `outfit_office → outfit_work`, `place_cafe → place_cafe_nearby` | XS (~30 min) | Server accepts both via alias shim during transition |

---

## Task 1 — Chip catalog metadata

Extend the local Flutter chip catalog (likely `photo_menu.dart` or wherever chips live) with V1 metadata. Keep server's `_shared/photo_menu.ts` as the source of truth; client structure mirrors it.

### Per-chip shape

```dart
class PhotoSubcategory {
  final String id;
  final String emoji;
  final String label;
  final String userMessage;
  final PhotoType photoType;     // selfie | scene

  // V1 metadata:
  final PackId packId;
  final int unlockLevel;
  final ChipCategory category;   // selfie | outfit | place | mood | spicy
  final ChipVisibility visibility;
  final ChipAvailability availability; // base | level | plus | pro | contextual
  final ChipRequires? requires;
  final List<String>? modeAffinity;
  final List<PackId>? secondaryPackIds;
}

enum PackId {
  base, night, weather, style, cozy, date,
  vibe, real, active, dailyLife, party, cinematic,
}

class ChipVisibility {
  final Visibility mobile;       // visible | hidden
  final Visibility? web;
}

class ChipRequires {
  final bool? petInCanon;
  final bool? cityKnown;
  final String? integration;     // 'music' | 'tv_shows' | 'ticketmaster'
}
```

### 12 Scene Packs

```dart
class ScenePack {
  final PackId id;
  final String name;             // "Night Pack" — universal default
  final String nameRu;
  final String icon;
  final int unlockLevel;
}

const SCENE_PACKS = [
  ScenePack(id: base,       name: 'Base',            unlockLevel: 1,  icon: '🌟'),
  ScenePack(id: night,      name: 'Night Pack',      unlockLevel: 5,  icon: '🌙'),
  ScenePack(id: weather,    name: 'Weather Pack',    unlockLevel: 10, icon: '🌧'),
  ScenePack(id: style,      name: 'Style Pack',      unlockLevel: 13, icon: '🖤'),
  ScenePack(id: cozy,       name: 'Cozy Pack',       unlockLevel: 16, icon: '🛋'),
  ScenePack(id: date,       name: 'Date Pack',       unlockLevel: 19, icon: '🌹'),
  ScenePack(id: vibe,       name: 'Vibe Pack',       unlockLevel: 22, icon: '⚡'),
  ScenePack(id: real,       name: 'Real Pack',       unlockLevel: 25, icon: '💫'),
  ScenePack(id: active,     name: 'Active Pack',     unlockLevel: 28, icon: '🏃'),
  ScenePack(id: dailyLife,  name: 'Daily Life Pack', unlockLevel: 32, icon: '📍'),
  ScenePack(id: party,      name: 'Party Pack',      unlockLevel: 36, icon: '🎉'),
  ScenePack(id: cinematic,  name: 'Cinematic Pack',  unlockLevel: 40, icon: '🎬'),
];
```

### Chip-to-pack mapping

Full list in source spec § 6.2-6.13. Highlights:

- **Lv 1 Base (~16):** selfie_mirror, selfie_woke_up, selfie_cafe, selfie_car, selfie_cozy_home; outfit_today, outfit_casual, outfit_cozy, outfit_home; place_room, place_desk, place_window, place_favorite; mood_cute, mood_bored, mood_soft
- **Lv 5 Night (5):** selfie_night_out, selfie_late_night, place_street_night, mood_cant_sleep, mood_lonely_hours
- **Lv 10 Weather (4):** selfie_rain, selfie_golden_hour, selfie_windy, mood_rainy
- **Lv 13 Style (6):** outfit_streetwear, outfit_all_black, outfit_oversized, outfit_vintage, outfit_minimal, outfit_work
- **Lv 16 Cozy (5):** selfie_in_bed, place_cozy_corner, place_bed, place_living_room, mood_low_energy
- **Lv 19 Date (4):** outfit_date_night, outfit_elegant, selfie_before_going_out, mood_romantic
- **Lv 22 Vibe (5):** mood_main_character, mood_chaotic, mood_silly, mood_confident, mood_attention
- **Lv 25 Real (5):** selfie_no_makeup, selfie_messy_hair, selfie_tired, mood_melancholy, mood_lonely_hours `(secondaryPackIds: [real])`
- **Lv 28 Active (5):** selfie_after_gym, outfit_sporty, selfie_walk, place_park, selfie_pet `(requires.petInCanon: true)`
- **Lv 32 Daily Life (7):** place_balcony `(requires.cityKnown: true)`, place_cafe_nearby, place_train, place_workspace, place_kitchen, place_living_room (already in Cozy via secondary), place_mirror
- **Lv 36 Party (4):** selfie_concert, outfit_party, outfit_suit, outfit_dress
- **Lv 40 Cinematic (5):** outfit_summer, outfit_winter, selfie_haircut, selfie_pet (already in Active)

### Spicy on mobile

All 10 spicy chips: `visibility: ChipVisibility(mobile: hidden)`. Three spicy chips deleted entirely (semantically covered elsewhere): `spicy_before_bed` → already covered by `mood_cant_sleep`; `spicy_in_bed` → use `selfie_in_bed`; `spicy_soft` → use `mood_soft`.

Removed spicy chips from V1 catalog: `spicy_teasing`, `spicy_swimwear`, `spicy_beach`, `spicy_spa`, `spicy_eyes_only`, `spicy_shower`, `spicy_towel` — keep them in catalog with `visibility.mobile = hidden` so web can use them later.

### New chip

`mood_confident` is new (Vibe Pack, Lv 22) — replaces `mood_hot` framing. Remove `mood_hot` entirely.

---

## Task 2 — `MODE_METADATA` constant

Hardcode 10 modes in client. Server will have an identical structure — sync via release process.

```dart
class ModeMetadata {
  final String slug;
  final String displayName;
  final String icon;
  final ModeCardBullets cardBullets;
  // Note: visual_patch lives only on the server (used in image gen prompt).
  // Client only needs displayName + icon + card_bullets for the unlock card.
}

class ModeCardBullets {
  final String voice;     // "voice gets darker"
  final String photos;    // "photos get gothic night styling"
  final String ui;        // "chat gets crimson/violet accents"
}

const MODE_METADATA = {
  'vampire': ModeMetadata(
    slug: 'vampire',
    displayName: 'Vampire Mode',
    icon: '🧛',
    cardBullets: ModeCardBullets(
      voice: 'voice gets darker',
      photos: 'photos get gothic night styling',
      ui: 'chat gets crimson/violet accents',
    ),
  ),
  // 9 more: noir, samurai, nerd, poetic, rockstar, royalty, astrology, anime, gen_z
};
```

10 modes: `vampire, noir, samurai, nerd, poetic, rockstar, royalty, astrology, anime, gen_z`. Tones (`flirty`, `sarcastic`, `chill`, `natural`) — no entries (tones don't change visuals).

The 3 bullets per mode are universal (not per-character). Don't pull from server per request — they're constants.

---

## Task 3 — Photo menu UI

Filter chips by user level + platform + character canon. Render available chips first; one compact "Next unlock" card; active mode banner.

### Filter logic

```dart
List<PhotoSubcategory> getUnlockedChipsFor(
  ChatContext ctx,                 // userLevel, platform (ios/android/web), characterCanon, cityKnown, integrations, subscriptionTier
) {
  return ALL_CHIPS.where((chip) {
    if (ctx.platform != Platform.web && chip.visibility.mobile == hidden) return false;
    if (ctx.userLevel < chip.unlockLevel) return false;
    if (chip.requires?.petInCanon == true && ctx.characterCanon.pet == null) return false;
    if (chip.requires?.cityKnown == true && !ctx.cityKnown) return false;
    if (chip.requires?.integration != null && !ctx.integrations.contains(chip.requires.integration)) return false;
    if (chip.availability == plus && ctx.subscriptionTier == free) return false;
    if (chip.availability == pro && ctx.subscriptionTier != pro) return false;
    return true;
  }).toList();
}
```

### Sort order inside each category (per source spec § 4.3)

1. Newly unlocked (within last N days)
2. Frequently used by this user
3. Base/common
4. Remaining unlocked

For high-level users with everything unlocked: show Favorites → Recently used → Mode specials → All categories.

### "Next unlock" card

Don't show a wall of locked chips. Show one compact card:

```
Next photo upgrade
🌙 Night Pack · Lv 5
Ночная прогулка, позднее селфи, не спится
[Open Pulse]
```

Computed from `getNextUnlockingPack(userLevel)` — first SCENE_PACK with `unlockLevel > userLevel`.

### Active mode banner

If `user_character_styles.roleplay_id` is set (persona has an active mode), show lightweight banner near top:

```
🧛 Vampire Mode active
Photos get gothic night styling
[Change] [Off]
```

Or compact: `Mode: Vampire`. Don't let it dominate.

### Spicy hidden on mobile

Don't render the spicy category at all on mobile. No "locked" tile, no "premium" tile, no "coming soon" — it's simply not part of the mobile menu in V1.

---

## Task 4 — Pulse Scene Pack + Mode unlock cards

Existing `user_level_up_events` stream is already in production (sub-spec A). Client polls after each chat-stream response.

### Scene Pack unlock card

Triggered when an event row contains `reward_ids: ['pack_<id>']`.

Render data:
- Pack name + icon: from `SCENE_PACKS[pack_id]` (Task 1 const) — universal default
- Per-character override (optional): `character_rewards_flavor.flavor.title` for `flavor_key = 'pack_<id>'` — when present, use instead of universal name
- Preview chip names: client computes from local catalog — `getChipsForPack(pack_id).take(4).map(c => c.label).join(' · ')`
- CTA: `[Open photo menu]` → opens photo sheet with the new pack's chips highlighted

```
JUST UNLOCKED · Lv 5

🌙 Night Pack
(or "Kreuzberg Hours" if Lena per-character override exists)

New photo requests:
Ночная прогулка · Позднее селфи · Ночная улица · Не спится

[Open photo menu]
```

### Mode unlock card

Triggered when an event row contains `reward_ids: ['mode_<id>']`.

Render data:
- Mode name + icon: `MODE_METADATA[mode_id]` (Task 2 const)
- 3 bullets: `MODE_METADATA[mode_id].cardBullets` (universal)
- Optional per-character voice intro overlay: `character_rewards_flavor.flavor.character_voice_intro` for `flavor_key = 'mode_<id>'`
- CTA: `[Try Vampire Mode]` → applies mode to `user_character_styles.roleplay_id`

```
JUST UNLOCKED · Lv 18

🧛 Vampire Mode

Changes:
• voice gets darker
• photos get gothic night styling
• chat gets crimson/violet accents

[Try Vampire Mode]
```

### After rendering

Always call `mark_level_up_event_notified` RPC. Existing flow from sub-spec A handoff — no changes.

### Photo credits milestone events

When event has `reward_ids: ['milestone_lv25']` or `['milestone_lv50']` → render as **toast**, not card. Body: `"+15 photo credits"` / `"+30 photo credits"`. Auto-dismiss; not in chat history. Don't open Pulse on tap.

---

## Task 5 — Slug renames in `photo_request` payload

Server accepts both old and new slug for ~30 days post-deploy via `SLUG_ALIASES` shim. After 30 days, alias is dropped — client must be on new names by then.

| Old slug | New slug |
|---|---|
| `mood_lonely` | `mood_lonely_hours` |
| `outfit_office` | `outfit_work` |
| `place_cafe` | `place_cafe_nearby` |

Update wherever the client sends `photo_request.subcategory` / `photo_request.subcategory_id`. Audit for hardcoded old slugs in test fixtures, deeplinks, push notification templates.

---

## What NOT to build on client

These wait for server:

- **Per-character chip flavor** (`character_photo_chip_flavor` table): Don't try to localize chip labels per character on the client. Server will provide overridden `label`, `user_message`, and `scene_hints` for ~21 chips × 32 curated characters. Until server lands, use universal labels from Task 1 catalog.
- **Per-character pack title overrides:** Will arrive in `character_rewards_flavor.flavor.title`. Render the universal `SCENE_PACKS[id].name` as fallback when override is missing.
- **Per-character mode photo nudges (`mode_photo_addon`):** Server-only — affects image gen prompt composition. No client code needed.
- **UGC character flavor:** UGC chars use universal labels in V1. Don't build a generation pipeline on client.
- **Server validation duplicate:** Client gates locked chips in UI (Task 3 filter) — don't also try to enforce. Server is defense-in-depth, not the gate.

---

## Verification when server lands

After server-side ships:

1. Catalog read: `SELECT id FROM rewards_catalog WHERE type = 'photo_pack' ORDER BY level` → 12 rows matching SCENE_PACKS const.
2. Pack title override: open chat with Lena, cross Lv 5 → unlock card shows Lena-specific Kreuzberg-themed pack title (not generic "Night Pack").
3. Chip override: as Lena at Lv 5+, tap `selfie_late_night` → label shows Lena-specific override (e.g. "ночной коммит"); resulting photo shows Berlin/Kreuzberg vibe.
4. UGC character: same chip → universal label, universal photo aesthetic.
5. Mode unlock card: cross Lv 18 → card shows 3 bullets from MODE_METADATA + character_voice_intro from flavor.

If any verification fails, the bug is most likely:
- Missing per-char flavor row (server seeding gap → file bug against server)
- Stale client catalog (Task 1 const out of sync with server's `_shared/photo_menu.ts`)
- Wrong slug in `photo_request` (Task 5 not landed)
