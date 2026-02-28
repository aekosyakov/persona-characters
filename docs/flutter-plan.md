# Secrets System — Flutter Plan (`persona_ai` repo)

## Context

Backend tables (`character_secrets` + `secret_unlocks`) deployed first. This plan adds the Flutter UI to display, track, and interact with secrets in the character detail screen.

Secret #1 (L25) free; #2-8 premium. One content set per character, not per relationship type.

---

## Step 1: Model

**File**: `lib/data/models/secret_unlock.dart` (NEW)

```dart
@JsonSerializable()
class SecretUnlock {
  final String id;
  final String characterId;     // @JsonKey(name: 'character_id')
  final int secretNumber;       // @JsonKey(name: 'secret_number')
  final int unlockLevel;        // @JsonKey(name: 'unlock_level')
  final String depthLabel;      // @JsonKey(name: 'depth_label')
  final String content;
  final String? unlockedAt;     // @JsonKey(name: 'unlocked_at') — null = locked
  final bool? delivered;
  final bool? viewed;
}
```

Pattern: `DiaryEntry` (`lib/data/models/diary_entry.dart`). Run `build_runner` after.

---

## Step 2: Repository

**File**: `lib/data/repositories/secret_repository.dart` (NEW)

Pattern: `DiaryRepository` (`lib/data/repositories/diary_repository.dart`).

1. **`fetchSecrets(characterId)`**: Two queries — all 8 from `character_secrets` + user's `secret_unlocks` → merge by `secret_number` into `List<SecretUnlock>`.
2. **`markViewed(characterId, secretNumber)`**: UPDATE `secret_unlocks SET viewed=true`.

---

## Step 3: BLoC Integration

- `lib/features/character_detail/bloc/character_detail_state.dart` — add `secrets: List<SecretUnlock>`, `secretsLoading: bool`
- `lib/features/character_detail/bloc/character_detail_event.dart` — add `secretsRequested`, `secretViewed(secretNumber)`
- `lib/features/character_detail/bloc/character_detail_bloc.dart`:
  - Add `SecretRepository` injection (same as `DiaryRepository`)
  - `_onLoaded`: lazy-load trigger `add(secretsRequested())`
  - `_onSecretsRequested`: fetch + emit
  - `_onSecretViewed`: call `markViewed`, update local state

Mirrors diary loading exactly.

---

## Step 4: Widget

**File**: `lib/features/character_detail/widgets/character_detail_secrets.dart` (NEW)

Pattern: `CharacterDetailDiary` (`lib/features/character_detail/widgets/character_detail_diary.dart`).

- Header: "{Name}'s Secrets" with unlocked/total count
- 8 vertical cards:
  - **Unlocked**: number badge (accent) + depth label + content (italic) + "NEW" pill if unviewed
  - **Locked (level)**: lock icon + "Unlocks at Level N"
  - **Locked (premium)**: lock icon + "Premium only"
- Tap unlocked → `onSecretViewed` callback → marks viewed

Position: after Diary, before Gallery.

---

## Step 5: Screen Integration

**File**: `lib/features/character_detail/view/character_detail_screen.dart`

1. Import `SecretRepository`, create in `BlocProvider`
2. Insert `CharacterDetailSecrets` between Diary and Gallery sections
3. Pass state fields + callbacks

---

## Step 6: Localization

**Files**: `lib/l10n/app_en.arb` + `lib/l10n/app_ru.arb`

- `characterSecrets`: "{name}'s Secrets" / "Секреты {name}"
- `secretLevelLocked`: "Unlocks at Level {level}" / "Откроется на уровне {level}"
- `secretPremiumLocked`: "Premium only" / "Только Premium"

Run `fvm flutter gen-l10n` after.

---

## Files

| File | Change |
|------|--------|
| `lib/data/models/secret_unlock.dart` | **NEW** — model |
| `lib/data/repositories/secret_repository.dart` | **NEW** — fetch + markViewed |
| `lib/features/character_detail/bloc/character_detail_state.dart` | Add fields |
| `lib/features/character_detail/bloc/character_detail_event.dart` | Add events |
| `lib/features/character_detail/bloc/character_detail_bloc.dart` | Add repo + handlers |
| `lib/features/character_detail/widgets/character_detail_secrets.dart` | **NEW** — widget |
| `lib/features/character_detail/view/character_detail_screen.dart` | Insert section |
| `lib/l10n/app_en.arb` | 3 keys |
| `lib/l10n/app_ru.arb` | 3 keys |

## Execution & Verification

1. Model → `build_runner`
2. Repository
3. L10n → `fvm flutter gen-l10n`
4. Widget
5. BLoC (state, event, bloc)
6. Screen integration
7. `fvm flutter analyze` + `fvm flutter test`
8. Test: character detail shows 8 cards, all locked → set level 25 → #1 unlocks → tap → NEW disappears
