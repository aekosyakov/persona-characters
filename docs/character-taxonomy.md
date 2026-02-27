# Character Taxonomy

> Reference document for character categorization system
> Used by: Browse filters, Home recommendations, character cards, search
> Maintained separately from individual character profiles

---

## Concept: Two Layers

```text
USER-FACING (discovery)              INTERNAL (behavior)
─────────────────────               ─────────────────────
Categories (filter tabs)             Psychological DNA
Tags (on character cards)            ├── Temperament
Gender filter                        ├── Attachment style
                                     ├── Values hierarchy
                                     └── Cognitive dimensions
```

**Categories** = what the user sees in Browse filters and on cards. Simple, emotional, marketing-friendly.

**DNA** = what drives character behavior in chat. Complex, psychological, hidden from user.

Categories are a **curated projection** of DNA into user language. One character can have multiple categories. DNA is defined per character in their bundle.

---

## Categories

Categories serve as **filter tabs** in Browse and as **tags on character cards**. Each character has 1 primary category and 1-2 secondary tags.

### Primary Categories (Browse filter tabs)

These appear as horizontal scrollable chips at the top of Browse screen. "All" is always first.

| ID | Label (EN) | Label (RU) | Icon | Description |
| --- | --- | --- | --- | --- |
| `all` | All | Все | — | Shows all characters (default) |
| `romance` | Romance | Романтика | 💕 | Flirty, emotionally intimate, relationship-focused |
| `comfort` | Comfort | Поддержка | 🤗 | Warm, empathetic, emotionally supportive, listener |
| `intellectual` | Intellectual | Интеллект | 🧠 | Deep thinkers, philosophical, analytical conversations |
| `adventure` | Adventure | Приключения | ⚡ | Bold, spontaneous, exciting, action-oriented |
| `fun` | Fun | Веселье | 🎉 | Playful, humorous, lighthearted, entertaining |
| `mentor` | Mentor | Наставник | 🌟 | Wise, guiding, growth-oriented, motivating |

**7 categories including All.** Enough variety without overwhelming. Scrollable on phone, all visible on tablet.

### Why These Categories

| Category | User need it serves | Competitor validation |
| --- | --- | --- |
| Romance | #1 use case in AI companion apps | Replika, Chai, Character.AI all lead with this |
| Comfort | Emotional support is #2 use case | Replika's core positioning |
| Intellectual | Differentiator — most competitors are shallow | Character.AI has "philosopher" characters |
| Adventure | Roleplay/story-driven users | Character.AI, Chai popular use case |
| Fun | Casual users, low commitment entry | Universal across all competitors |
| Mentor | Self-growth intent (from our onboarding) | Unique positioning, maps to our intent system |

---

## Tags

Tags are **more specific labels** shown on character cards (1-2 per character). They're a subset of categories + personality descriptors.

### Tag Registry

| ID | Label (EN) | Label (RU) | Parent Category |
| --- | --- | --- | --- |
| `romantic` | Romantic | Романтичный | romance |
| `flirty` | Flirty | Игривый | romance |
| `passionate` | Passionate | Страстный | romance |
| `caring` | Caring | Заботливый | comfort |
| `empathetic` | Empathetic | Эмпатичный | comfort |
| `gentle` | Gentle | Нежный | comfort |
| `philosophical` | Philosophical | Философский | intellectual |
| `analytical` | Analytical | Аналитичный | intellectual |
| `creative` | Creative | Творческий | intellectual |
| `bold` | Bold | Дерзкий | adventure |
| `spontaneous` | Spontaneous | Спонтанный | adventure |
| `mysterious` | Mysterious | Загадочный | adventure |
| `playful` | Playful | Игривый | fun |
| `witty` | Witty | Остроумный | fun |
| `cheerful` | Cheerful | Жизнерадостный | fun |
| `wise` | Wise | Мудрый | mentor |
| `motivating` | Motivating | Мотивирующий | mentor |
| `patient` | Patient | Терпеливый | mentor |
| `sophisticated` | Sophisticated | Утончённый | — (cross-category) |
| `confident` | Confident | Уверенный | — (cross-category) |

**20 tags total.** Each character gets exactly 2 tags displayed on their card.

---

## Gender Filter

Separate from categories. Simple toggle in Browse:

| ID | Label (EN) | Label (RU) |
| --- | --- | --- |
| `all` | All | Все |
| `female` | Women | Женщины |
| `male` | Men | Мужчины |

Gender filter and category filter work **independently** (AND logic). User can filter "Romance + Women" or "Mentor + Men".

---

## Character → Category Mapping (MVP 6 Characters)

| Character | Gender | Primary Category | Tags | Intent Match |
| --- | --- | --- | --- | --- |
| **Sofia** | female | romance | `romantic`, `philosophical` | romance, selfGrowth |
| **Maya** | female | comfort | `caring`, `empathetic` | companionship |
| **Lena** | female | intellectual | `sophisticated`, `analytical` | selfGrowth |
| **Nadia** | female | adventure | `bold`, `confident` | fun |
| **Marcus** | male | mentor | `wise`, `motivating` | selfGrowth |
| **Kai** | male | fun | `witty`, `spontaneous` | fun, companionship |

### Intent → Category Mapping (for Home "Discover New" sorting)

When user selected intent during onboarding, Home shows characters sorted by relevance:

| UserIntent | Category priority (descending) |
| --- | --- |
| `companionship` | comfort → fun → romance → mentor → adventure → intellectual |
| `romance` | romance → comfort → adventure → fun → intellectual → mentor |
| `selfGrowth` | mentor → intellectual → comfort → romance → adventure → fun |
| `fun` | fun → adventure → romance → comfort → intellectual → mentor |

---

## Category → DNA Mapping (Reference)

How user-facing categories relate to internal psychological traits. This is informational — DNA is defined in character bundles, not derived from categories.

| Category | Typical DNA Traits |
| --- | --- |
| Romance | High emotional warmth, secure/anxious attachment, values intimacy, feeling-oriented |
| Comfort | High agreeableness, secure attachment, values harmony, empathic cognitive style |
| Intellectual | High openness, avoidant-leaning attachment, values truth/knowledge, thinking-oriented |
| Adventure | High extraversion, secure attachment, values autonomy/excitement, intuitive style |
| Fun | High extraversion + agreeableness, secure attachment, values pleasure, spontaneous style |
| Mentor | High conscientiousness + openness, secure attachment, values growth, structured thinking |

---

## profile.json Schema Update

Current:
```json
{
  "tags": ["romance", "intellectual"]
}
```

Updated:
```json
{
  "gender": "female",
  "primary_category": "romance",
  "tags": ["romantic", "philosophical"],
  "intent_match": ["romance", "selfGrowth"]
}
```

**Changes:**
- Added `gender` — for Browse gender filter
- Added `primary_category` — determines which Browse tab shows this character
- `tags` now uses IDs from Tag Registry (was freeform strings)
- Added `intent_match` — which UserIntents this character is relevant for (used in Home sorting)

---

## Dart Model

```dart
/// Primary categories for Browse filter tabs
enum CharacterCategory {
  romance,
  comfort,
  intellectual,
  adventure,
  fun,
  mentor;

  String get displayName => switch (this) {
    romance => 'Romance',
    comfort => 'Comfort',
    intellectual => 'Intellectual',
    adventure => 'Adventure',
    fun => 'Fun',
    mentor => 'Mentor',
  };

  String get emoji => switch (this) {
    romance => '💕',
    comfort => '🤗',
    intellectual => '🧠',
    adventure => '⚡',
    fun => '🎉',
    mentor => '🌟',
  };
}

/// Specific tags displayed on character cards
enum CharacterTag {
  // Romance
  romantic,
  flirty,
  passionate,
  // Comfort
  caring,
  empathetic,
  gentle,
  // Intellectual
  philosophical,
  analytical,
  creative,
  // Adventure
  bold,
  spontaneous,
  mysterious,
  // Fun
  playful,
  witty,
  cheerful,
  // Mentor
  wise,
  motivating,
  patient,
  // Cross-category
  sophisticated,
  confident;
}

/// Gender for Browse filter
enum CharacterGender {
  female,
  male;
}
```

---

## Where Categories Are Used

| Screen | How categories appear |
| --- | --- |
| **Onboarding Cards** | Tags shown on character card (under tagline) |
| **Home → Discover New** | Characters sorted by intent→category mapping |
| **Browse → Filter tabs** | Horizontal scrollable category chips |
| **Browse → Character cards** | 2 tag chips on each card |
| **Browse → Gender filter** | Toggle: All / Women / Men |
| **Character Profile** | Category badge + tags in header |
| **Search results** | Tags as filtering criteria |

---

## Scaling Strategy (Post-MVP)

**Adding new categories:** When we have 20+ characters, some categories might warrant splitting. E.g., "Intellectual" → "Philosopher" + "Scientist" + "Artist". Add new enum values, existing characters keep their categories.

**User-created characters (DNA):** When users create characters via DNA system, they select 1 primary category + 2 tags from the registry. DNA generates the behavior, but the user picks the discovery labels.

**Category weights:** Post-MVP, categories could have weights per character instead of binary. Sofia is 70% Romance, 20% Intellectual, 10% Comfort. This enables better recommendation algorithms.

---

## l10n Keys

All category and tag labels need l10n keys:

```text
category_all, category_romance, category_comfort, category_intellectual,
category_adventure, category_fun, category_mentor

tag_romantic, tag_flirty, tag_passionate, tag_caring, tag_empathetic,
tag_gentle, tag_philosophical, tag_analytical, tag_creative, tag_bold,
tag_spontaneous, tag_mysterious, tag_playful, tag_witty, tag_cheerful,
tag_wise, tag_motivating, tag_patient, tag_sophisticated, tag_confident

gender_all, gender_female, gender_male
```
