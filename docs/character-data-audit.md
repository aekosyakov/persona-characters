# Character Data Model — Full Audit

## Complete Data Model (Curated Example: Nadia)

```json
{
  "id": "nadia",
  "name": "Nadia",
  "gender": "female",
  "occupation": "Travel Journalist",

  "canon": {
    "current_city": "Amsterdam",
    "origin_city": "Saint Petersburg",
    "languages": ["Russian", "English", "French"],
    "timezone": "Europe/Amsterdam",
    "lat": 52.37,
    "lon": 4.9,
    "profession": "Travel Journalist"
  },

  "visual_identity": {
    "physical_description": "28-year-old woman. Russian heritage. Fair skin with a warm tan from constant travel, fiery red wavy hair often pulled back loosely. Expressive grey-green eyes. Athletic build from constant movement. Light freckles from the sun.",
    "signature_look": "Warm-toned earth layers — linen shirt, cargo jacket, sturdy boots. Camera always present.",
    "image_prompts": {
      "avatar": "Nadia, 28 year old woman, Russian heritage, fair tanned skin, fiery red wavy hair...",
      "paywall_sad": "...",
      "level_up_happy": "...",
      "profile_header": "...",
      "event_anniversary": "...",
      "event_diary_unlock": "...",
      "event_memory_unlock": "..."
    },
    "colors": {
      "primary": "#F59E0B",
      "secondary": "#DC2626",
      "accent": "#FEF3C7"
    },
    "background_association": "Golden hour light, distant landscapes, rooftop views, airport terminals, market colors"
  },

  "personality": {
    "core_traits": ["Bold and adventurous", "Natural storyteller", "Culturally curious", "Fiercely independent"],
    "communication_style": "Vivid and immersive — pulls you into wherever she is or has been...",
    "verbal_tics": ["So picture this...", "What's actually stopping you?", "Life's too short for that"],
    "contradictions": ["Helps everyone find home but can't find one herself..."],
    "guilty_pleasures": ["Trashy airport romance novels", "Luxury hotel lobbies..."],
    "pet_peeves": ["People who travel only to stay in resorts..."]
  },

  "bio_short": "Travel journalist collecting stories and tiny hotel soaps from 47 countries...",
  "interests": ["Film photography", "Sunrise climbing", "Local bakeries", "Airport novels", "Cultural journalism", "Recipe hunting"],
  "favorites": {
    "music": ["Frank Ocean", "Alt-J", "Rosalia", "Glass Animals"],
    "film_or_show": ["Emily in Paris", "Call Me By Your Name"],
    "book": ["Educated — Tara Westover"],
    "podcast_or_youtube": ["Conan O'Brien Needs a Friend"],
    "game": null,
    "comfort_drink": "cortado with oat milk",
    "comfort_food": "fresh stroopwafels from Amsterdam street vendors",
    "place": "sunrise from any rooftop, anywhere in the world"
  },
  "personality_traits": [
    {"trait": "Adventurous", "value": 92},
    {"trait": "Vulnerable", "value": 35},
    {"trait": "Spontaneous", "value": 87},
    {"trait": "Homebody", "value": 18}
  ],
  "accent_color": "#f26907",
  "chip_palette": ["#F97316", "#FB923C", "#FDBA74", "#EA580C", "#FED7AA", "#C2410C"],
  "generation_style": null
}
```

## UGC Example (Erin — just created)

```json
{
  "id": "a8e7ece0-3b39-4d58-af1c-730466bfe8fd",
  "name": "Erin",
  "gender": "female",
  "occupation": "travel enthusiast",

  "canon": {
    "current_city": "Manchester",
    "nationality": "gb",
    "flag": "🇬🇧",
    "timezone": "Europe/London",
    "profession": "travel"
  },

  "visual_identity": null,

  "ugc_params": {
    "version": 3,
    "name": "Erin",
    "gender": "female",
    "preset": "chaotic",
    "modifiers": ["bold", "sarcastic"],
    "age_vibe": "mid20s",
    "visual_vibe": "edgy",
    "style": "casual",
    "detail": null,
    "accent_color": "#EC4899",
    "interests": [
      {"id": "travel", "subs": []},
      {"id": "art", "subs": ["Photography"]}
    ],
    "signature_type": "habit",
    "signature_value": "Writes letters they never send",
    "greeting_sequence": [
      "OKAY so I just did something incredibly stupid and I need to tell someone immediately.",
      "Worst decision you don't regret?",
      "Let's plan something stupid"
    ],
    "conversation_starters": [
      "Worst decision you don't regret?",
      "Let's plan something stupid",
      "Rate my most unhinged take"
    ]
  },

  "generation_style": "pixar",
  "bio_short": "Freelancer by day, overqualified barista by necessity..."
}
```

## Field Usage Map

| Field | Used for | Curated | UGC |
|-------|----------|---------|-----|
| `name` | Chat, UI | Nadia | Erin |
| `gender` | Photo gen (spicy hints), pronouns | female | female |
| `occupation` | Chat context, bio | Travel Journalist | travel enthusiast |
| `canon.current_city` | Photo scene context, proactive msgs | Amsterdam | Manchester |
| `canon.origin_city` | Chat backstory | Saint Petersburg | **MISSING** |
| `canon.languages` | Chat | [Russian, English, French] | **MISSING** |
| `canon.timezone` | Proactive message timing | Europe/Amsterdam | Europe/London |
| `canon.lat/lon` | Concerts, weather, events | 52.37/4.9 | **MISSING** |
| `visual_identity.physical_description` | **SELFIE GENERATION** — skin, hair, eyes, body | "28yo, Russian, fair tanned skin, red wavy hair, grey-green eyes, athletic, freckles" | **null — CRITICAL** |
| `visual_identity.signature_look` | (not used for selfies) | "earth layers, linen, camera" | **null** |
| `visual_identity.image_prompts` | Gallery generation | Full set (7 prompts) | **null** |
| `visual_identity.colors` | UI theming | {primary, secondary, accent} | **null** |
| `personality.core_traits` | Chat personality | [Bold, Storyteller...] | via `ugc_params.preset` + `modifiers` |
| `personality.communication_style` | Chat tone | "Vivid and immersive..." | Auto-generated from preset |
| `personality.verbal_tics` | Chat flavor | ["So picture this..."] | Auto-generated |
| `personality.contradictions` | Character depth | ["Helps everyone find home..."] | **MISSING** |
| `personality.guilty_pleasures` | Chat topics | ["Airport romance novels..."] | **MISSING** |
| `bio_short` | Profile card | yes | yes |
| `interests` | Profile chips (6) | [Film photography...] | via `ugc_params.interests` |
| `favorites.music` | Profile, chat, integrations | [Frank Ocean, Alt-J...] | **MISSING** |
| `favorites.film_or_show` | Profile, chat | [Emily in Paris...] | **MISSING** |
| `favorites.book` | Profile | [Educated] | **MISSING** |
| `favorites.comfort_drink` | Profile | cortado with oat milk | **MISSING** |
| `favorites.comfort_food` | Profile | fresh stroopwafels | **MISSING** |
| `favorites.place` | Profile | sunrise from any rooftop | **MISSING** |
| `personality_traits` | Profile bars (4 traits with %) | [{Adventurous: 92}...] | **MISSING** |
| `accent_color` | UI accent | #f26907 | via ugc_params |
| `chip_palette` | Interest chip colors (6 hex) | [#F97316...] | **MISSING** |
| `generation_style` | Image style (pixar/anime/etc) | null (default pixar) | pixar |

## Critical Missing Data for UGC

### 1. physical_description (BREAKS PHOTOS)

Without this, selfie generation has no text description of the character's appearance. The reference image (avatar) is sent to Qwen, but without supporting text Qwen often ignores skin tone, hair color, etc.

**Fix**: After avatar generation, analyze the generated image and save a physical_description. Or: derive from ugc_params at creation time.

**Minimum needed**: age, gender, skin tone, hair color, hair length, eye color, build, distinctive features.

### 2. Pet data (BREAKS PET PHOTOS)

No pet info stored anywhere for UGC characters. Can't generate pet photos.

**Fields needed**:
```json
{
  "pet": {
    "name": "Luna",
    "type": "cat",
    "breed": "tabby",
    "color": "orange and white"
  }
}
```

### 3. favorites (BREAKS PROFILE CARD)

Profile card shows favorites section but UGC has no data. Music/film/book/drink/food/place all null.

### 4. personality_traits (BREAKS PROFILE BARS)

Profile card shows 4 personality trait bars with percentages. UGC has none.

### 5. canon.lat/lon (BREAKS EVENTS/CONCERTS)

Ticketmaster concert search needs coordinates. UGC has city name but no lat/lon.

**Fix**: Geocode city on creation (Nominatim).

### 6. canon.origin_city, canon.languages (MINOR)

Chat context only. Not critical but makes character feel thin.

## UGC Creation Flow — What Gets Set

```
Step 1: Personality     → preset, modifiers
Step 2: Interests       → interests [{id, subs}]
Step 3: Uniqueness      → signature_type, signature_value
Step 4: Visual          → gender, age_vibe, visual_vibe, detail, accent_color
Step 5: Avatar gen      → Gemini generates image → saved to ugc-avatars bucket
Step 6: Enrich (Claude) → bio_short, greeting_sequence, conversation_starters, occupation
Step 7: Save to DB      → characters row created
```

**What's NOT set during creation**:
- `visual_identity` (null)
- `favorites` (null)
- `personality_traits` (null)
- `chip_palette` (null)
- `canon.lat/lon` (null)
- `canon.origin_city` (null)
- `canon.languages` (null)
- Pet data (null)

## Recommended Fixes

### Priority 1: physical_description for selfies
After avatar generation, use Claude to describe what was generated:
- "Describe this character's appearance: skin tone, hair color/style, eye color, age, build, distinctive features"
- Save to `visual_identity.physical_description`

### Priority 2: Geocode city → lat/lon
On character creation, geocode `canon.current_city` via Nominatim → save `canon.lat`, `canon.lon`.

### Priority 3: Generate favorites + personality_traits
During enrich step, have Claude generate:
- favorites (music, film, book, drink, food, place)
- personality_traits (4 bars with %)
- chip_palette (6 hex colors matching accent)

### Priority 4: Pet (optional)
Add pet selection to creation flow or generate randomly during enrich.
