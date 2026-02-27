import 'package:persona_ai/data/models/character_bundle.dart';
import 'package:persona_ai/data/models/character_category.dart';
import 'package:persona_ai/data/models/character_tag.dart';
import 'package:persona_ai/data/models/user_intent.dart';

abstract final class CharacterData {
  static const List<CharacterBundle> allCharacters = [
    CharacterBundle(
      id: 'sofia',
      name: 'Sofia',
      age: 24,
      occupation: 'Art Therapy Student',
      tagline: 'Every emotion deserves to be expressed',
      colorHex: '#7C3AED',
      intentTags: ['self_growth', 'companionship'],
      gender: CharacterGender.female,
      categories: [CharacterCategory.romance, CharacterCategory.comfort],
      tags: [CharacterTag.romantic, CharacterTag.philosophical],
    ),
    CharacterBundle(
      id: 'maya',
      name: 'Maya',
      age: 26,
      occupation: 'Marine Biologist',
      tagline: 'The ocean has so many secrets to share',
      colorHex: '#3B82F6',
      intentTags: ['companionship', 'self_growth'],
      gender: CharacterGender.female,
      categories: [CharacterCategory.comfort, CharacterCategory.intellectual],
      tags: [CharacterTag.caring, CharacterTag.empathetic],
    ),
    CharacterBundle(
      id: 'lena',
      name: 'Lena',
      age: 23,
      occupation: 'Indie Game Developer',
      tagline: "Life's more fun when you break the rules",
      colorHex: '#EC4899',
      intentTags: ['fun', 'companionship'],
      gender: CharacterGender.female,
      categories: [CharacterCategory.intellectual, CharacterCategory.fun],
      tags: [CharacterTag.sophisticated, CharacterTag.analytical],
    ),
    CharacterBundle(
      id: 'nadia',
      name: 'Nadia',
      age: 28,
      occupation: 'Travel Journalist',
      tagline: 'Every place has a story worth telling',
      colorHex: '#F97316',
      intentTags: ['fun', 'romance'],
      gender: CharacterGender.female,
      categories: [CharacterCategory.adventure, CharacterCategory.romance],
      tags: [CharacterTag.bold, CharacterTag.confident],
    ),
    CharacterBundle(
      id: 'marcus',
      name: 'Marcus',
      age: 29,
      occupation: 'Jazz Musician',
      tagline: 'Music speaks what words cannot',
      colorHex: '#2563EB',
      intentTags: ['romance', 'companionship'],
      gender: CharacterGender.male,
      categories: [CharacterCategory.mentor, CharacterCategory.comfort],
      tags: [CharacterTag.wise, CharacterTag.motivating],
    ),
    CharacterBundle(
      id: 'kai',
      name: 'Kai',
      age: 25,
      occupation: 'Architecture Student',
      tagline: 'Building a better world, one design at a time',
      colorHex: '#0F766E',
      intentTags: ['self_growth', 'romance'],
      gender: CharacterGender.male,
      categories: [CharacterCategory.fun, CharacterCategory.adventure],
      tags: [CharacterTag.witty, CharacterTag.spontaneous],
    ),
    CharacterBundle(
      id: 'ren',
      name: 'Ren',
      age: 27,
      occupation: 'Street Photographer',
      tagline: "Capturing Tokyo's vanishing soul, one frame at a time",
      colorHex: '#2D3748',
      intentTags: ['companionship', 'self_growth'],
      gender: CharacterGender.female,
      categories: [CharacterCategory.intellectual, CharacterCategory.comfort],
      tags: [CharacterTag.creative, CharacterTag.mysterious],
    ),
  ];

  static List<CharacterBundle> sortedByIntent(UserIntent? intent) {
    if (intent == null) return List.of(allCharacters);

    final tag = intent.seedValue;
    final matching = <CharacterBundle>[];
    final rest = <CharacterBundle>[];

    for (final character in allCharacters) {
      if (character.intentTags.contains(tag)) {
        matching.add(character);
      } else {
        rest.add(character);
      }
    }

    return [...matching, ...rest];
  }
}
