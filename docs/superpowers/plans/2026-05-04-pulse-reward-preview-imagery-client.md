# Pulse Reward Preview Imagery — Client Implementation Plan (Flutter / persona_ai)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Repo:** `../persona_ai` (Flutter), not this one. Plan paths are relative to that repo unless noted.

**Goal:** Surface the 24 hero preview images now served by `pulse` (`PulseFeedItem.preview_image_url`) inside the per-character progress popup — full-bleed 16:9 hero on the primary "next" reward card, in-thumb on the smaller upcoming and recently-unlocked rows, and graceful fallback to the existing icon-in-tinted-circle placeholder for drip/milestone rows and any catalog row that doesn't yet have a generated image.

**Architecture:**
- Single new field `previewImageUrl: String?` on `PulseFeedItem` (freezed).
- `PulsePlaceholder` becomes the universal "render whatever fits" widget: a `CachedNetworkImage` when `item.previewImageUrl != null`, falling back to today's icon-circle when null. Loading and error states fall back to the icon-circle too — no broken-image glyphs, no flicker.
- `_RewardHero` (the primary "next" card in `pulse_hero_cell.dart`) gets a second layout branch — full-bleed 16:9 top + content row below — used only when the catalog reward has a real image. Drip and milestone hero variants are unchanged.
- Smaller upcoming and recently-unlocked cells (`PulseLockedRewardCell`, `PulseRecentlyUnlockedCell`) keep their side-thumb 80×variable layout; the in-place `PulsePlaceholder` swap gives them the image for free.
- Pure-additive: a missing `preview_image_url` JSON key (older server, offline cache) parses to null and renders today's UI exactly.

**Tech Stack:**
- Flutter via FVM (`fvm flutter ...` always)
- BLoC + freezed + json_serializable + build_runner
- `cached_network_image: ^3.4.1` (already a dependency, used by `lib/core/widgets/character_avatar.dart`, `gallery_network_image.dart`, etc.)
- `flutter_test` for widget tests (existing pattern: `MaterialApp` with `AppLocalizations.localizationsDelegates`)

**Server contract:**
- Spec: `../persona-characters/docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md`
- Server plan: `../persona-characters/docs/superpowers/plans/2026-05-04-pulse-reward-preview-imagery.md`
- Server handoff: `../persona-characters/docs/pulse-reward-preview-handoff.md`
- 24 JPEGs live at `https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/{flavor_key}.jpg`. Stable URL per flavor_key — caches forever per-key.

---

## File Structure

**Modify:**

| Path | Change |
|---|---|
| `lib/data/models/pulse/pulse_response.dart` | Add `previewImageUrl: String?` field + `@JsonKey(name: 'preview_image_url')` |
| `lib/data/models/pulse/pulse_response.freezed.dart` | Auto-regen via build_runner |
| `lib/data/models/pulse/pulse_response.g.dart` | Auto-regen via build_runner |
| `lib/features/character_detail/widgets/pulse/pulse_placeholder.dart` | Render `CachedNetworkImage` when `item.previewImageUrl != null`; existing icon-circle becomes the loading + error + null fallback |
| `lib/features/character_detail/widgets/pulse/pulse_hero_cell.dart` | `_RewardHero` gains a second layout branch: full-bleed 16:9 top hero + content row below, used when `item.previewImageUrl != null` |

**Tests modify / add:**

| Path | Change |
|---|---|
| `test/data/repositories/pulse_repository_test.dart` | Add a case asserting `previewImageUrl` round-trips through fromJson/toJson and is null when omitted |
| `test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart` | Add a test that PulsePlaceholder shows the icon when `previewImageUrl` is null and shows a `CachedNetworkImage` when set |
| `test/features/character_detail/widgets/pulse_recently_unlocked_cell_test.dart` | Same check — null vs set |
| `test/features/character_detail/widgets/pulse_hero_cell_test.dart` | Add tests for both `_RewardHero` branches: side-thumb layout when null, full-bleed top when set |

**No changes required in:**
- BLoC (`lib/features/character_detail/bloc/`) — the model is its only Pulse coupling, and a nullable additive field doesn't change state shape
- `pulse_drip_credit_cell.dart`, `pulse_milestone_credit_cell.dart` (drip + milestone rows render text-with-icon by design — server returns `preview_image_url: null` for them)
- `pulse_preview_gradients.dart` — the per-id pastel gradient still serves as the dim 0.20-opacity background tint behind the image; keep it (it's the visual identity carrier when the real image fails to load and the placeholder shows)

---

## Task 1: Add `previewImageUrl` to `PulseFeedItem`

**Files:**
- Modify: `lib/data/models/pulse/pulse_response.dart`
- Modify (regen): `lib/data/models/pulse/pulse_response.freezed.dart`, `lib/data/models/pulse/pulse_response.g.dart`
- Test: `test/data/repositories/pulse_repository_test.dart`

- [ ] **Step 1: Confirm the current `PulseFeedItem` shape**

Run:
```bash
grep -n "PulseFeedItem\|preview_image_url" lib/data/models/pulse/pulse_response.dart
```

Expected: a single `@freezed abstract class PulseFeedItem` with fields `rewardId`, `level`, `category`, `type`, `state`, `title`, `description`, `tierRequired`, `bonus` — no `previewImageUrl`. If `previewImageUrl` is already present, skip to Task 2.

- [ ] **Step 2: Add a failing test for the new field**

Open `test/data/repositories/pulse_repository_test.dart`. Find an existing test that builds a JSON map for a feed item and round-trips it through `PulseFeedItem.fromJson`. Add the following at the end of the same `void main()` block (adapt to the file's existing import / helper style):

```dart
  test('PulseFeedItem.fromJson reads preview_image_url when present', () {
    final json = {
      'reward_id': 'pack_night',
      'level': 5,
      'category': 'photo',
      'type': 'photo_pack',
      'state': 'next',
      'title': 'Night Pack',
      'description': '',
      'tier_required': 'free',
      'bonus': null,
      'preview_image_url':
          'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/pack_night.jpg',
    };
    final item = PulseFeedItem.fromJson(json);
    expect(
      item.previewImageUrl,
      'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/pack_night.jpg',
    );
  });

  test('PulseFeedItem.fromJson tolerates missing preview_image_url (older server)', () {
    final json = {
      'reward_id': 'milestone_lv50',
      'level': 50,
      'category': 'photo',
      'type': 'milestone_credits',
      'state': 'next',
      'title': '+30 photo credits',
      'description': '',
      'tier_required': 'free',
      'bonus': null,
      // no preview_image_url
    };
    final item = PulseFeedItem.fromJson(json);
    expect(item.previewImageUrl, isNull);
  });
```

- [ ] **Step 3: Run the test, confirm it fails**

```bash
fvm flutter test test/data/repositories/pulse_repository_test.dart
```

Expected: failure on the line referencing `item.previewImageUrl` — "The getter 'previewImageUrl' isn't defined for the type 'PulseFeedItem'".

- [ ] **Step 4: Add the field to the freezed class**

In `lib/data/models/pulse/pulse_response.dart`, change the `PulseFeedItem` factory from:

```dart
  const factory PulseFeedItem({
    @JsonKey(name: 'reward_id') required String rewardId,
    required int level,
    @JsonKey(unknownEnumValue: PulseCategory.unknown)
    required PulseCategory category,
    @JsonKey(unknownEnumValue: PulseRewardType.unknown)
    required PulseRewardType type,
    @JsonKey(unknownEnumValue: PulseFeedState.unknown)
    required PulseFeedState state,
    required String title,
    required String description,
    @JsonKey(
      name: 'tier_required',
      fromJson: SubscriptionTier.fromString,
    )
    required SubscriptionTier tierRequired,
    @JsonKey(name: 'bonus') String? bonus,
  }) = _PulseFeedItem;
```

to:

```dart
  const factory PulseFeedItem({
    @JsonKey(name: 'reward_id') required String rewardId,
    required int level,
    @JsonKey(unknownEnumValue: PulseCategory.unknown)
    required PulseCategory category,
    @JsonKey(unknownEnumValue: PulseRewardType.unknown)
    required PulseRewardType type,
    @JsonKey(unknownEnumValue: PulseFeedState.unknown)
    required PulseFeedState state,
    required String title,
    required String description,
    @JsonKey(
      name: 'tier_required',
      fromJson: SubscriptionTier.fromString,
    )
    required SubscriptionTier tierRequired,
    @JsonKey(name: 'bonus') String? bonus,
    /// Per-flavor_key hero image hosted at
    /// character-images/_shared/reward_previews/{flavor_key}.jpg. Null for
    /// drip rows, milestone rows that didn't receive a preview, and any
    /// catalog row whose preview hasn't been generated yet. Renderers must
    /// degrade gracefully when null.
    @JsonKey(name: 'preview_image_url') String? previewImageUrl,
  }) = _PulseFeedItem;
```

- [ ] **Step 5: Regenerate freezed + json_serializable code**

```bash
fvm flutter pub run build_runner build --delete-conflicting-outputs
```

Expected: completes without errors; `pulse_response.freezed.dart` and `pulse_response.g.dart` are updated to include `previewImageUrl`.

- [ ] **Step 6: Run the test, confirm it passes**

```bash
fvm flutter test test/data/repositories/pulse_repository_test.dart
```

Expected: all tests pass, including the two new ones.

- [ ] **Step 7: Re-run analyzer to make sure nothing else broke**

```bash
fvm flutter analyze lib/ test/
```

Expected: no new errors. Pre-existing call sites that use named arguments in `PulseFeedItem(...)` constructors don't need updating because `previewImageUrl` is optional with no `@Default`.

- [ ] **Step 8: Commit**

```bash
git add lib/data/models/pulse/ test/data/repositories/pulse_repository_test.dart
git commit -m "pulse: add previewImageUrl to PulseFeedItem"
```

---

## Task 2: Render real image in `PulsePlaceholder` when URL is set

**Files:**
- Modify: `lib/features/character_detail/widgets/pulse/pulse_placeholder.dart`
- Test (modify): `test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart`

The current `PulsePlaceholder` always renders an icon-in-tinted-circle. A code comment in that file already says "swap the body for an `Image.network` with this widget as the loading/null fallback" — that's exactly what we do here, with `CachedNetworkImage` for caching and explicit fallback widgets.

- [ ] **Step 1: Add a failing widget test**

Open `test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart`. Add at the end of `void main()`:

```dart
  testWidgets('falls back to icon when previewImageUrl is null', (tester) async {
    await tester.pumpWidget(pump(const PulseFeedItem(
      rewardId: 'milestone_lv50',
      level: 50,
      category: PulseCategory.photo,
      type: PulseRewardType.milestoneCredits,
      state: PulseFeedState.next,
      title: '+30 photo credits',
      description: '',
      tierRequired: SubscriptionTier.free,
    )));
    expect(find.byType(CachedNetworkImage), findsNothing);
    // The fallback icon-circle must still render — see PulsePlaceholder._glyphFor.
    expect(find.byIcon(Icons.camera_alt_rounded), findsOneWidget);
  });

  testWidgets('renders CachedNetworkImage when previewImageUrl is set', (tester) async {
    await tester.pumpWidget(pump(const PulseFeedItem(
      rewardId: 'pack_night',
      level: 5,
      category: PulseCategory.photo,
      type: PulseRewardType.photoPack,
      state: PulseFeedState.next,
      title: 'Night Pack',
      description: '',
      tierRequired: SubscriptionTier.free,
      previewImageUrl:
          'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/pack_night.jpg',
    )));
    // CachedNetworkImage doesn't actually fetch in widget tests, but the
    // widget must be in the tree.
    expect(find.byType(CachedNetworkImage), findsOneWidget);
  });
```

Add this import at the top of the file:
```dart
import 'package:cached_network_image/cached_network_image.dart';
```

- [ ] **Step 2: Run the test, confirm both new cases fail**

```bash
fvm flutter test test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart
```

Expected: the second test fails — `findsOneWidget` finds `findsNothing` for `CachedNetworkImage`.

- [ ] **Step 3: Update `PulsePlaceholder` to render the image when URL is set**

Replace the entire body of `lib/features/character_detail/widgets/pulse/pulse_placeholder.dart` with:

```dart
import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import 'package:persona_ai/data/models/pulse/pulse_response.dart';
import 'package:persona_ai/features/character_detail/widgets/pulse/pulse_reward_feed_cell.dart';

/// Universal preview slot for a Pulse feed item.
///
/// When [PulseFeedItem.previewImageUrl] is non-null, renders a cached
/// network image that fills [diameter] with rounded corners. When null,
/// or while the image is loading or fails to load, falls back to the
/// icon-in-tinted-circle placeholder used pre-imagery — no broken-image
/// glyphs ever surface to the user. The icon glyph is chosen by the item's
/// reward type / category so drip and milestone rows still read as
/// "credits" rather than generic.
class PulsePlaceholder extends StatelessWidget {
  const PulsePlaceholder({super.key, required this.item, this.diameter = 44});

  final PulseFeedItem item;
  final double diameter;

  @override
  Widget build(BuildContext context) {
    final url = item.previewImageUrl;
    if (url == null || url.isEmpty) {
      return _IconCircle(item: item, diameter: diameter);
    }
    return Center(
      child: ClipRRect(
        borderRadius: BorderRadius.circular(diameter * 0.18),
        child: SizedBox(
          width: diameter,
          height: diameter,
          child: CachedNetworkImage(
            imageUrl: url,
            fit: BoxFit.cover,
            placeholder: (_, __) => _IconCircle(item: item, diameter: diameter),
            errorWidget: (_, __, ___) =>
                _IconCircle(item: item, diameter: diameter),
          ),
        ),
      ),
    );
  }
}

class _IconCircle extends StatelessWidget {
  const _IconCircle({required this.item, required this.diameter});
  final PulseFeedItem item;
  final double diameter;

  @override
  Widget build(BuildContext context) {
    final accent = pulseCategoryColor(item.category);
    return Center(
      child: Container(
        width: diameter,
        height: diameter,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: accent.withValues(alpha: 0.12),
          border: Border.all(color: accent.withValues(alpha: 0.30)),
        ),
        child: Icon(
          _glyphFor(item),
          size: diameter * 0.45,
          color: accent,
        ),
      ),
    );
  }

  IconData _glyphFor(PulseFeedItem item) {
    if (item.type == PulseRewardType.levelDrip ||
        item.type == PulseRewardType.milestoneCredits) {
      return Icons.camera_alt_rounded;
    }
    return switch (item.category) {
      PulseCategory.photo => Icons.photo_library_rounded,
      PulseCategory.voice => Icons.graphic_eq_rounded,
      PulseCategory.style => Icons.palette_rounded,
      PulseCategory.ritual => Icons.event_repeat_rounded,
      PulseCategory.unknown => Icons.card_giftcard_rounded,
    };
  }
}
```

This rewrite (a) extracts the icon-circle into a private `_IconCircle` so it can serve as both the null-URL render path and the placeholder/error widget, (b) wraps the image in a `ClipRRect` with a 18% corner radius so it visually echoes the round icon-circle, and (c) preserves the diameter contract — the slot is a square of `diameter × diameter`, same as before.

- [ ] **Step 4: Run the test, confirm it passes**

```bash
fvm flutter test test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart
```

Expected: all tests pass, including the two new ones.

- [ ] **Step 5: Mirror the same two tests in the recently-unlocked test file**

In `test/features/character_detail/widgets/pulse_recently_unlocked_cell_test.dart`, add equivalent tests using `PulseRecentlyUnlockedCell` (instantiate with `onAction: null`). Same two cases: null URL → icon found; set URL → `CachedNetworkImage` found.

```bash
fvm flutter test test/features/character_detail/widgets/pulse_recently_unlocked_cell_test.dart
```

Expected: pass.

- [ ] **Step 6: Run analyzer**

```bash
fvm flutter analyze lib/ test/
```

Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add lib/features/character_detail/widgets/pulse/pulse_placeholder.dart \
        test/features/character_detail/widgets/pulse_locked_reward_cell_test.dart \
        test/features/character_detail/widgets/pulse_recently_unlocked_cell_test.dart
git commit -m "pulse: render previewImageUrl via CachedNetworkImage with icon fallback"
```

---

## Task 3: Full-bleed top hero variant in `_RewardHero`

**Files:**
- Modify: `lib/features/character_detail/widgets/pulse/pulse_hero_cell.dart`
- Test (modify): `test/features/character_detail/widgets/pulse_hero_cell_test.dart`

Today `_RewardHero` always uses a side-thumb layout: 80px-wide left column with the placeholder, 132px tall card. With real preview imagery available, the spec calls for a full-bleed 16:9 hero on top of the card, with the existing header/title/description/bonus/XP-bar moving to a strip below the image.

We keep the side-thumb layout as the **fallback** when `previewImageUrl == null` (e.g. catalog row whose preview hasn't been generated yet, or a forward-looking flavor_key with no image). `_DripHero` and `_MilestoneHero` are unchanged — they don't have hero imagery by design.

- [ ] **Step 1: Add failing tests for both branches**

Open `test/features/character_detail/widgets/pulse_hero_cell_test.dart`. Add:

```dart
  testWidgets('_RewardHero with previewImageUrl renders full-bleed CachedNetworkImage', (tester) async {
    await tester.pumpWidget(_pump(const PulseFeedItem(
      rewardId: 'pack_night',
      level: 5,
      category: PulseCategory.photo,
      type: PulseRewardType.photoPack,
      state: PulseFeedState.next,
      title: 'Night Pack',
      description: 'neon streets',
      tierRequired: SubscriptionTier.free,
      previewImageUrl:
          'https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/pack_night.jpg',
    )));
    expect(find.byType(CachedNetworkImage), findsOneWidget);
    expect(find.text('Night Pack'), findsOneWidget);
    expect(find.text('neon streets'), findsOneWidget);
  });

  testWidgets('_RewardHero without previewImageUrl falls back to side-thumb layout', (tester) async {
    await tester.pumpWidget(_pump(const PulseFeedItem(
      rewardId: 'pack_unknown',
      level: 5,
      category: PulseCategory.photo,
      type: PulseRewardType.photoPack,
      state: PulseFeedState.next,
      title: 'Mystery Pack',
      description: 'no preview yet',
      tierRequired: SubscriptionTier.free,
    )));
    expect(find.byType(CachedNetworkImage), findsNothing);
    // The icon fallback inside PulsePlaceholder still renders.
    expect(find.byIcon(Icons.photo_library_rounded), findsOneWidget);
    expect(find.text('Mystery Pack'), findsOneWidget);
  });
```

If the test file doesn't already define a `_pump` helper, add at top of `void main()`:

```dart
  Widget _pump(PulseFeedItem item) => MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: PulseHeroCell(item: item, currentXp: null, maxXp: null),
        ),
      );
```

Add the import:
```dart
import 'package:cached_network_image/cached_network_image.dart';
```

- [ ] **Step 2: Run, confirm the first new test fails**

```bash
fvm flutter test test/features/character_detail/widgets/pulse_hero_cell_test.dart
```

Expected: the "renders full-bleed CachedNetworkImage" test fails because `_RewardHero` currently uses the side-thumb layout for both URL states (and the side-thumb path goes through `PulsePlaceholder`, which only renders `CachedNetworkImage` when the URL is set — so this test will fail with `findsNothing` on the image-mode side-thumb until we move to a real bleed layout).

(The "falls back to side-thumb" test should already pass once Task 2 has shipped, because the side-thumb path is what `_RewardHero` does today.)

- [ ] **Step 3: Refactor `_RewardHero` to switch layout based on `previewImageUrl`**

In `lib/features/character_detail/widgets/pulse/pulse_hero_cell.dart`, replace the `_RewardHero` class with a thin dispatcher that picks one of two layouts. Add the new bleed layout class right after it.

Replace the existing `_RewardHero` block with:

```dart
class _RewardHero extends StatelessWidget {
  const _RewardHero({
    required this.item,
    required this.currentXp,
    required this.maxXp,
  });

  final PulseFeedItem item;
  final int? currentXp;
  final int? maxXp;

  @override
  Widget build(BuildContext context) {
    final url = item.previewImageUrl;
    if (url != null && url.isNotEmpty) {
      return _BleedRewardHero(item: item, currentXp: currentXp, maxXp: maxXp);
    }
    return _SideThumbRewardHero(
      item: item, currentXp: currentXp, maxXp: maxXp,
    );
  }
}

/// Side-thumb fallback layout — identical to the pre-imagery card.
/// Used when the catalog row has no generated preview yet (UGC catalog
/// drift, forward-looking flavor_keys without an image).
class _SideThumbRewardHero extends StatelessWidget {
  const _SideThumbRewardHero({
    required this.item,
    required this.currentXp,
    required this.maxXp,
  });

  final PulseFeedItem item;
  final int? currentXp;
  final int? maxXp;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final accent = pulseCategoryColor(item.category);
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _emerald.withValues(alpha: 0.35), width: 1.5),
        boxShadow: [_cardShadow],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: Stack(
          children: [
            Positioned.fill(
              child: Opacity(
                opacity: 0.20,
                child: DecoratedBox(
                  decoration: BoxDecoration(gradient: pulsePreviewGradient(item)),
                ),
              ),
            ),
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    width: _previewWidth,
                    height: _heroHeight,
                    child: PulsePlaceholder(item: item, diameter: 52),
                  ),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(4, 14, 14, 14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _HeroHeader(
                                dot: accent,
                                label:
                                    '${l10n.pulseFeedNextLabel} · ${pulseCategoryLabel(context, item.category)}',
                              ),
                              const SizedBox(height: 4),
                              Text(
                                item.title,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.titleMedium?.copyWith(
                                  color: AppColors.textPrimary,
                                  fontWeight: FontWeight.w700,
                                  height: 1.15,
                                ),
                              ),
                              if (item.description.isNotEmpty)
                                Padding(
                                  padding: const EdgeInsets.only(top: 2),
                                  child: Text(
                                    item.description,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: theme.textTheme.bodySmall?.copyWith(
                                      color: AppColors.textTertiary,
                                      height: 1.35,
                                    ),
                                  ),
                                ),
                              if ((item.bonus ?? '').isNotEmpty) ...[
                                const SizedBox(height: 6),
                                PulseBonusBadge(text: item.bonus!),
                              ],
                            ],
                          ),
                          _HeroXpBar(
                            currentXp: currentXp,
                            maxXp: maxXp,
                            targetLevel: item.level,
                            barColor: _emerald,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Full-bleed top hero layout — used whenever the catalog row has a
/// generated preview. 16:9 image fills the top of the card; the existing
/// content row (header chip, title, description, optional bonus, XP bar)
/// sits in a column below.
class _BleedRewardHero extends StatelessWidget {
  const _BleedRewardHero({
    required this.item,
    required this.currentXp,
    required this.maxXp,
  });

  final PulseFeedItem item;
  final int? currentXp;
  final int? maxXp;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final accent = pulseCategoryColor(item.category);
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _emerald.withValues(alpha: 0.35), width: 1.5),
        boxShadow: [_cardShadow],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(17),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 16:9 hero image. AspectRatio guarantees consistent height
            // regardless of card width / device DPR.
            AspectRatio(
              aspectRatio: 16 / 9,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  // Pastel gradient stays as the under-layer so a load
                  // failure or slow network shows category colour, not a
                  // bare grey rectangle.
                  DecoratedBox(
                    decoration: BoxDecoration(gradient: pulsePreviewGradient(item)),
                  ),
                  CachedNetworkImage(
                    imageUrl: item.previewImageUrl!,
                    fit: BoxFit.cover,
                    fadeInDuration: const Duration(milliseconds: 180),
                    // No errorWidget — let the gradient under-layer show
                    // through if the image fails. No broken-image icon.
                    errorWidget: (_, __, ___) => const SizedBox.shrink(),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _HeroHeader(
                    dot: accent,
                    label:
                        '${l10n.pulseFeedNextLabel} · ${pulseCategoryLabel(context, item.category)}',
                  ),
                  const SizedBox(height: 4),
                  Text(
                    item.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.titleMedium?.copyWith(
                      color: AppColors.textPrimary,
                      fontWeight: FontWeight.w700,
                      height: 1.15,
                    ),
                  ),
                  if (item.description.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        item.description,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: AppColors.textTertiary,
                          height: 1.35,
                        ),
                      ),
                    ),
                  if ((item.bonus ?? '').isNotEmpty) ...[
                    const SizedBox(height: 8),
                    PulseBonusBadge(text: item.bonus!),
                  ],
                  const SizedBox(height: 10),
                  _HeroXpBar(
                    currentXp: currentXp,
                    maxXp: maxXp,
                    targetLevel: item.level,
                    barColor: _emerald,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
```

Add the import at the top of `pulse_hero_cell.dart` (with the other imports):

```dart
import 'package:cached_network_image/cached_network_image.dart';
```

- [ ] **Step 4: Run the hero tests, confirm both pass**

```bash
fvm flutter test test/features/character_detail/widgets/pulse_hero_cell_test.dart
```

Expected: all tests pass.

- [ ] **Step 5: Re-run the full Pulse test set + analyzer**

```bash
fvm flutter test test/features/character_detail/ test/data/repositories/pulse_repository_test.dart
fvm flutter analyze lib/ test/
```

Expected: green / no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/features/character_detail/widgets/pulse/pulse_hero_cell.dart \
        test/features/character_detail/widgets/pulse_hero_cell_test.dart
git commit -m "pulse: full-bleed top hero layout when previewImageUrl is set"
```

---

## Task 4: Manual smoke test against deployed pulse function

**Files:** none modified.

The unit + widget tests assert that *the right widget tree is produced*; they don't prove the URL actually loads on a device. This task does that.

- [ ] **Step 1: Run the dev flavour, navigate to a character popup**

```bash
fvm flutter run --dart-define-from-file=.env.development
```

Pick any character that has a level (any built-in works; you do not need a fresh account). Open the per-character progress popup → Pulse tab.

- [ ] **Step 2: Confirm the hero card shows a real 16:9 image**

The "next" reward at the top of "Что впереди" should display a Pixar-style scene image (latte morning, neon street, etc., depending on which flavor_key sits at your next level). The image fills the top of the card, with title/description/XP-bar below.

If the next reward is a `level_drip` or `milestone_credits`, the card shows the existing drip/milestone hero (no image) — this is correct, not a bug.

- [ ] **Step 3: Confirm upcoming and recently-unlocked rows show in-thumb images**

Scroll the upcoming list. Catalog rows (`photo_pack` / `mode_unlock` / `ritual_unlock`) show a small rounded thumbnail of the same scene image in the left slot. Drip rows (`level_drip`) keep the camera-icon placeholder. Recently-unlocked rows render the same way, with the green "TRY" CTA on the right.

- [ ] **Step 4: Confirm offline behaviour**

Toggle airplane mode on the device. Reopen the popup (or pull-to-refresh if the app caches). The hero card should:
- Show whatever image cache `cached_network_image` has on disk (most users will see images), OR
- Fall back to the gradient under-layer (the pastel category gradient) with the title row visible — no broken-image icon, no crash.

- [ ] **Step 5: Confirm UGC characters work too**

Open a user-created character's popup. Same images appear (UGC characters share the 24 generic previews — that's the whole UGC story).

- [ ] **Step 6: Capture before/after screenshots for product review**

Save side-by-side screenshots — old gradient-only card vs. new image-hero card. Drop in `epics/<feature-folder>/` or attach to whichever issue tracker the team uses.

No commit for this task.

---

## Acceptance gate

After all 4 tasks, verify:

- [ ] `PulseFeedItem.previewImageUrl` exists on the model; both fromJson cases pass (URL present + missing)
- [ ] `PulsePlaceholder` renders `CachedNetworkImage` when URL is set, icon-circle when null/loading/error
- [ ] `_RewardHero` shows a full-bleed 16:9 image on top of the card when `previewImageUrl != null`
- [ ] `_RewardHero` falls back to the existing side-thumb layout when null (forward-compat for un-generated keys)
- [ ] `_DripHero`, `_MilestoneHero` are unchanged
- [ ] All Pulse widget tests pass; analyzer is clean
- [ ] Manual smoke confirmed images render on device for catalog rewards, fallback works offline / on error, UGC characters share the previews

---

## Out of scope (V1)

- A11y / `Semantics` labels per image. Add when product ships an a11y pass for Pulse. The image is decorative-with-text-context (title is right next to it), so an empty Semantics label is the right interim default — but interim is not the same as designed; flag it.
- Animated previews (Lottie / video). Static JPEG only.
- Per-character preview override. The server contract has a slot for it (`character_rewards_flavor.flavor.preview_image_url`), but V1 ships the generic substrate only. When product calls for premium per-character imagery, the client change is zero — the server picks the override URL and we render it the same way.
- Locale-specific imagery. Same image for EN + RU.

---

## Notes for the engineer

- **Always `fvm flutter`**, never bare `flutter`. Same for `fvm dart`. Project uses FVM for Dart SDK pinning.
- **Build_runner pattern is `--delete-conflicting-outputs`.** That's the project standard; `pulse_response.freezed.dart` will get rebuilt from scratch. Don't hand-edit the generated files.
- **Don't restyle the side-thumb fallback.** It's there as forward-compat (a new `pack_*` flavor_key shipped before the image pipeline runs), and as offline-degradation. It should look identical to today's card so post-launch we can A/B between bleed and thumb if product wants to.
- **CachedNetworkImage default disk cache settings are fine.** Image URLs are stable per flavor_key — same URL forever — so the cache effectively never invalidates. If the server bumps an image (prompt tweak), it currently overwrites the same URL; clients won't re-fetch until cache TTL or manual cache clear. Acceptable trade-off; flag it the day product wants instant prompt-tweak rollouts.
- **No new dependency.** `cached_network_image: ^3.4.1` is already in `pubspec.yaml`. Don't add `flutter_cache_manager` or any other image lib — the widget already uses it transitively.
- **Tests run fast.** `fvm flutter test test/features/character_detail/ test/data/repositories/pulse_repository_test.dart` is the focused regression set for this work; the full `fvm flutter test` is fine but slower.
- **If a card looks wrong on a real device,** check the URL first: it should match `https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/<flavor_key>.jpg`. If the URL is wrong, the bug is server-side (the migration / pipeline) — not Flutter.
