# Persona AI — UGC Characters & Community Feature Spec

> **Status:** Architecture Review Complete  
> **Date:** March 2026  
> **Scope:** UGC character creation, community feed, follow system, moderation  
> **Stack:** Flutter (BLoC) + Supabase + Claude API + Gemini API

---

## Table of Contents

1. [Product Decisions](#1-product-decisions)
2. [Database Schema](#2-database-schema)
3. [Edge Functions](#3-edge-functions)
4. [Flutter Architecture](#4-flutter-architecture)
5. [Moderation System](#5-moderation-system)
6. [Migration Plan](#6-migration-plan)
7. [Implementation Phases](#7-implementation-phases)
8. [Tier Limits](#8-tier-limits)
9. [Cost Model](#9-cost-model)

---

## 1. Product Decisions

### Onboarding
- First screen: **hybrid choice** — "Choose a character" OR "Create your own"
- **"Choose" branch:** 2 steps — vibe selector → one matched character → chat
- **"Create" branch:** 5-step wizard — Style → Appearance → Personality → Name → Generating

### Character Creation Wizard (5 steps)
| Step | Content |
|------|---------|
| 1. Style | Grid of 8–12 visual styles with examples (Pixar, Anime, Semi-realistic, Game character, Soft illustration, Chibi, Watercolor, Pixel art, Gothic, Cyberpunk, Fantasy, Minimalist) |
| 2. Appearance | Gender, hair color/length, skin tone, eye color — all structured selects |
| 3. Personality | Traits multiselect (~20 tags), Interests multiselect (categories), Communication tone slider |
| 4. Name | Free text with sync moderation |
| 5. Generating | Realtime avatar grid (8 variants, progressive load) |

### Personality — structured only, no free text
- **Traits:** ~20 tags (Witty, Caring, Mysterious, Bold, Playful, Intellectual, Sarcastic, Warm, Adventurous, Creative…)
- **Interests:** multiselect categories (Music, Gaming, Fitness, Art, Travel, Food, Books, Film, Tech, Sport…)
- **Tone:** slider (Formal ↔ Casual) + slider (Serious ↔ Playful)

### Catalog Structure
- Browse tabs: **Featured** (curated 16) and **Community** (UGC public)
- Home: personal hub + **Trending widget** (horizontal scroll, top 10 weekly)
- No mixed catalog

### UGC Visibility
- New characters: **private by default**
- Explicit **"Make Public"** button in character settings
- Public eligibility: account age ≥ 7 days OR ≥ 50 messages sent
- Once public: auto-moderation runs before appearing in Community tab

### Social Layer
- **Follow model:** users follow characters (not other users)
- **Global community feed** sorted by `popularity_score`
- No bidirectional "friends" — follow only
- Minimal creator profile: username + avatar + public characters + followers count

### Character Deletion / Orphaned
- When creator deletes account: `creator_id → SET NULL`, `is_orphaned = true`
- Orphaned characters stay public as "Community character" (no author shown)
- All existing user relationships with that character preserved

### AI Profile for UGC
- Same engine as curated characters
- At creation time: one Claude call generates full profile (backstory, milestones, taste_profile, opening_line, system_prompt_core)
- Cost: ~$0.05 one-time per character

---

## 2. Database Schema

### 2.1 Migrations (numbered sequentially after existing 80)

#### 00081 — UGC columns on `characters`

```sql
ALTER TABLE characters 
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'curated' 
    CHECK (source IN ('curated', 'ugc')),
  ADD COLUMN IF NOT EXISTS creator_id UUID 
    REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_orphaned BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS moderation_status TEXT DEFAULT 'approved'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected', 'flagged')),
  ADD COLUMN IF NOT EXISTS popularity_score FLOAT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS followers_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS publish_eligible_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS generation_style TEXT,
  ADD COLUMN IF NOT EXISTS ugc_params JSONB;
-- All nullable or with DEFAULT — safe for existing 16 curated rows
```

#### 00082 — `character_generation_jobs`

```sql
CREATE TABLE character_generation_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  style TEXT NOT NULL,
  params JSONB NOT NULL,        -- {traits, interests, tone, name, appearance}
  status TEXT DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  results JSONB DEFAULT '[]',   -- [{variant_index, image_url, selected}]
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  completed_at TIMESTAMPTZ
);

ALTER TABLE character_generation_jobs ENABLE ROW LEVEL SECURITY;
```

#### 00083 — `character_follows` + trigger

```sql
CREATE TABLE character_follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  character_id UUID REFERENCES characters(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, character_id)
);

ALTER TABLE character_follows ENABLE ROW LEVEL SECURITY;

-- Sync denormalized counter
CREATE OR REPLACE FUNCTION sync_followers_count()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE characters SET followers_count = followers_count + 1
    WHERE id = NEW.character_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE characters SET followers_count = GREATEST(followers_count - 1, 0)
    WHERE id = OLD.character_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_sync_followers_count
AFTER INSERT OR DELETE ON character_follows
FOR EACH ROW EXECUTE FUNCTION sync_followers_count();
```

#### 00084 — Popularity score triggers + cron

```sql
-- Increment on new message to a character
CREATE OR REPLACE FUNCTION increment_character_popularity()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  UPDATE characters
  SET popularity_score = popularity_score + 0.1
  WHERE id = NEW.character_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_popularity_on_message
AFTER INSERT ON messages
FOR EACH ROW EXECUTE FUNCTION increment_character_popularity();

-- Hourly time decay (requires pg_cron extension)
SELECT cron.schedule(
  'popularity-decay-hourly',
  '0 * * * *',
  $$UPDATE characters
    SET popularity_score = popularity_score * 0.97
    WHERE source = 'ugc' AND is_public = true$$
);

-- Daily recalibration at 03:00 UTC
SELECT cron.schedule(
  'popularity-recalibrate-daily',
  '0 3 * * *',
  $$UPDATE characters c
    SET popularity_score = (
      SELECT COALESCE(COUNT(m.id) * 0.1, 0) + COALESCE(f.follow_score, 0)
      FROM messages m
      LEFT JOIN (
        SELECT character_id, COUNT(*) * 2.0 AS follow_score
        FROM character_follows
        GROUP BY character_id
      ) f ON f.character_id = c.id
      WHERE m.character_id = c.id
        AND m.created_at > NOW() - INTERVAL '7 days'
    )
    WHERE source = 'ugc'$$
);
```

#### 00085 — Indexes + RLS

```sql
-- Partial indexes (only UGC rows — much smaller, faster)
CREATE INDEX idx_characters_community_feed
  ON characters(is_public, moderation_status, popularity_score DESC)
  WHERE source = 'ugc';

CREATE INDEX idx_characters_creator
  ON characters(creator_id)
  WHERE source = 'ugc';

CREATE INDEX idx_characters_trending
  ON characters(popularity_score DESC)
  WHERE is_public = true AND moderation_status = 'approved';

-- Follow check: O(1) — UNIQUE index doubles as constraint
CREATE UNIQUE INDEX idx_follows_user_character
  ON character_follows(user_id, character_id);

-- Active generation jobs
CREATE INDEX idx_jobs_user_status
  ON character_generation_jobs(user_id, status)
  WHERE status IN ('pending', 'processing');

-- RLS: characters
CREATE POLICY "characters_select" ON characters FOR SELECT USING (
  source = 'curated'
  OR (source = 'ugc' AND is_public = true AND moderation_status = 'approved')
  OR (source = 'ugc' AND creator_id = auth.uid())
);

CREATE POLICY "characters_insert" ON characters FOR INSERT WITH CHECK (
  source = 'ugc' AND creator_id = auth.uid()
);

CREATE POLICY "characters_update" ON characters FOR UPDATE
  USING (source = 'ugc' AND creator_id = auth.uid())
  WITH CHECK (source = 'ugc' AND creator_id = auth.uid());

-- RLS: follows
CREATE POLICY "follows_select" ON character_follows
  FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "follows_insert" ON character_follows
  FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "follows_delete" ON character_follows
  FOR DELETE USING (user_id = auth.uid());

-- RLS: jobs
CREATE POLICY "jobs_select" ON character_generation_jobs
  FOR SELECT USING (user_id = auth.uid());
```

### 2.2 Convenience View

```sql
CREATE VIEW public_characters AS
  SELECT * FROM characters
  WHERE source = 'curated'
     OR (source = 'ugc' AND is_public = true AND moderation_status = 'approved');
```

---

## 3. Edge Functions

Four new functions added to existing 14.

```
supabase/functions/
  generate-character/         ← orchestrates full UGC creation
  generate-character-avatar/  ← image generation (heavy, isolated timeout)
  moderate-content/           ← name + profile + avatar checks
  community-feed/             ← paginated feed with popularity sorting
```

### 3.1 `generate-character`

**Responsibility:** Validate inputs → run Claude to generate full profile → create character row → trigger avatar generation job.

**Flow:**
1. Receive `{style, traits, interests, tone, name, appearance, userId}`
2. Call `moderate-content` synchronously for name check
3. Call Claude (claude-sonnet-4-20250514) for full profile JSON
4. Validate response with Zod schema (retry max 2×, fallback to minimal profile)
5. Insert into `characters` table with `moderation_status = 'pending'`
6. Insert into `character_generation_jobs` with `status = 'pending'`
7. Call `generate-character-avatar` (fire-and-forget, no await)
8. Return `{characterId, jobId}` to client

**Claude prompt contract:**

```typescript
const profileSchema = z.object({
  bio_short: z.string().max(300),
  backstory: z.string().max(2000),
  personality_traits: z.array(z.object({
    name: z.string(),
    value: z.number().min(0).max(100)
  })).length(4),
  milestones: z.object({
    friendship: z.array(z.any()),
    flirt: z.array(z.any())
  }),
  opening_line: z.string().max(200),
  system_prompt_core: z.string().max(500),
  interests: z.array(z.string()).max(6),
  favorites: z.record(z.string()),
  accent_color: z.string().regex(/^#[0-9A-F]{6}$/i),
  chip_palette: z.array(z.string()).length(6)
});
```

**Fallback profile** (if Claude fails twice): constructed directly from user's tag selections. Character still works, just less rich.

### 3.2 `generate-character-avatar`

**Responsibility:** Generate 8 avatar variants via Gemini, upload to Storage, update job results progressively via Realtime.

**Flow:**
1. Receive `{jobId, characterId, style, appearance, name}`
2. Update job `status = 'processing'`
3. Run 8 parallel Gemini requests (Promise.allSettled — partial failures OK)
4. For each successful result:
   - Upload image to `ugc-avatars/{characterId}/{variant}.webp`
   - Append to job `results` JSONB array
   - Supabase Realtime broadcasts change automatically
5. Run Vision API moderation on each image (parallel)
6. Filter out flagged images (they simply don't appear in grid)
7. Update job `status = 'completed'` (or `'failed'` if 0 variants survived)

**Timeout:** Supabase Edge Function limit is 150s. 8 parallel Gemini requests should complete in 20–40s. Add explicit 90s timeout per request.

**Storage structure:**
```
ugc-avatars/
  {characterId}/
    variant_0.webp
    variant_1.webp
    ...
    selected.webp    ← copied when user picks one
```

### 3.3 `moderate-content`

**Responsibility:** Multi-layer content safety checks.

**Layer 1 — Name (sync, instant):**
```typescript
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, '')  // remove special chars
    .replace(/1/g, 'i').replace(/3/g, 'e')
    .replace(/0/g, 'o').replace(/4/g, 'a')  // leet-speak
    .replace(/\s+/g, ' ');
}

const isBanned = BANNED_NAMES_SET.has(normalizeName(name));
// BANNED_NAMES: ~500 entries — historical villains, living politicians,
// celebrities, extremist figures. Stored as Set for O(1) lookup.
```

**Layer 2 — Profile context (Claude, only if Layer 1 passes):**
```typescript
// Called at: Make Public trigger
const prompt = `
Is this AI companion character profile safe for a general audience app?
Name: ${name}
Traits: ${traits.join(', ')}
Interests: ${interests.join(', ')}
Answer ONLY as JSON: {"safe": boolean, "reason": string | null}
Block if: real living person, historical villain, dangerous ideology, slur.
Allow if: fictional, original, even if unusual name or dark personality.`;
```

**Layer 3 — Avatar (Vision API, async parallel with generation):**
- AWS Rekognition or Google Vision SafeSearch
- Block: explicit content, real celebrities (face recognition), violence
- Flagged variants silently excluded from grid (not shown to user)

**Layer 4 — Reports:**
```sql
CREATE TABLE content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID REFERENCES auth.users(id),
  character_id UUID REFERENCES characters(id),
  reason TEXT CHECK (reason IN ('inappropriate', 'real_person', 'hate_speech', 'spam', 'other')),
  details TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolution TEXT
);
```
≥3 reports → auto-flag character (`moderation_status = 'flagged'`, removed from Community feed).

### 3.4 `community-feed`

**Responsibility:** Paginated community feed with sorting and follow filtering.

```typescript
// Request: { cursor?, limit = 20, filter: 'trending' | 'new' | 'followed', style? }
// Response: { characters: Character[], nextCursor: string | null }

const query = supabase
  .from('public_characters')  // uses the VIEW
  .select(`
    id, name, age, country_flag, generation_style,
    bio_short, interests, accent_color,
    followers_count, popularity_score,
    creator:creator_id(username, avatar_url)
  `)
  .eq('source', 'ugc')
  .order(filter === 'new' ? 'created_at' : 'popularity_score', { ascending: false })
  .limit(limit);
```

---

## 4. Flutter Architecture

### 4.1 State Management

Project uses **BLoC**. All new features follow existing BLoC pattern — no second state management introduced.

**New BLoCs:**

```
lib/features/character_creation/
  bloc/
    character_creation_bloc.dart
    character_creation_event.dart
    character_creation_state.dart      ← freezed
  screens/
    character_creation_wizard.dart     ← PageView wrapper
    steps/
      style_selection_step.dart
      appearance_step.dart
      personality_step.dart
      name_step.dart
      generating_step.dart

lib/features/community/
  bloc/
    community_feed_bloc.dart
    community_feed_event.dart
    community_feed_state.dart
  screens/
    community_feed_screen.dart
    creator_profile_screen.dart

lib/features/onboarding/
  bloc/
    onboarding_bloc.dart               ← extend existing if present
  screens/
    onboarding_choice_screen.dart      ← new first screen
```

### 4.2 CharacterCreationBloc — State

```dart
@freezed
class CharacterCreationState with _$CharacterCreationState {
  const factory CharacterCreationState({
    @Default(0) int currentStep,           // 0-4
    String? selectedStyle,
    @Default({}) Map<String, dynamic> appearance,
    @Default([]) List<String> selectedTraits,
    @Default([]) List<String> selectedInterests,
    @Default(0.5) double formalityTone,
    @Default(0.5) double seriousnessTone,
    String? name,
    String? nameError,                     // moderation feedback
    String? generationJobId,
    @Default([]) List<GeneratedAvatar> avatarVariants,
    @Default(0) int avatarsReady,          // for "3/8" counter
    GeneratedAvatar? selectedAvatar,
    @Default(CharacterCreationStatus.idle) CharacterCreationStatus status,
    String? errorMessage,
  }) = _CharacterCreationState;
}

enum CharacterCreationStatus {
  idle, validatingName, generatingProfile,
  generatingAvatars, awaitingAvatarSelection, saving, done, error
}
```

### 4.3 CharacterCreationWizard — PageView

```dart
class CharacterCreationWizard extends StatefulWidget {
  // entry: 'onboarding' | 'profile' — determines back navigation behaviour
  final String entry;
}

// Key implementation notes:
// - PageController with NeverScrollableScrollPhysics (nav only via BLoC events)
// - PopScope: show "Abandon creation?" dialog if currentStep > 0
// - Progress indicator: LinearProgressIndicator(value: currentStep / 4)
// - Step 5 (generating): subscribes to Supabase Realtime job channel
```

### 4.4 Avatar Grid — Generating Step

```dart
// StreamProvider listens to Realtime updates on character_generation_jobs
// UI: 2×4 GridView

GridView.builder(
  itemCount: 8,
  itemBuilder: (context, index) {
    final avatar = state.avatarVariants.elementAtOrNull(index);
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 400),
      child: avatar != null
        ? AvatarCard(
            key: ValueKey(avatar.imageUrl),
            avatar: avatar,
            isSelected: avatar == state.selectedAvatar,
            onTap: () => context.read<CharacterCreationBloc>()
              .add(AvatarSelected(avatar)),
          )
        : const AvatarSkeleton(key: ValueKey('skeleton')),
    );
  },
)

// Counter widget above grid:
Text('${state.avatarsReady} / 8 ready',
  style: Theme.of(context).textTheme.labelMedium)
```

### 4.5 Navigation (GoRouter)

Add to existing router (or migrate Navigator pushNamed):

```dart
// New routes to add
GoRoute(
  path: '/onboarding/choice',
  builder: (_, __) => const OnboardingChoiceScreen(),
),
GoRoute(
  path: '/character/create',
  builder: (_, state) => CharacterCreationWizard(
    entry: state.uri.queryParameters['entry'] ?? 'profile',
  ),
),
GoRoute(
  path: '/browse/community',
  builder: (_, __) => const CommunityFeedScreen(),
),
GoRoute(
  path: '/creator/:userId',
  builder: (_, state) => CreatorProfileScreen(
    userId: state.pathParameters['userId']!,
  ),
),
```

### 4.6 Browse Screen — Two Tabs

```dart
// Extend existing BrowseScreen with TabBar
TabBar(
  tabs: [
    Tab(text: 'Featured'),   // existing curated catalog
    Tab(text: 'Community'),  // new UGC feed
  ],
)
// Featured tab: existing implementation, unchanged
// Community tab: CommunityFeedScreen with filter chips (Trending / New / Followed)
```

---

## 5. Moderation System

### Decision Tree

```
User submits name
    │
    ▼
Layer 1: Normalize + Banlist check (instant, client + server)
    │ PASS                    │ FAIL
    ▼                         ▼
Continue wizard           Show error inline
                          "This name isn't allowed"
                          
User submits "Make Public"
    │
    ▼
Layer 2: Claude context check (~1s)
    │ PASS                    │ FAIL
    ▼                         ▼
Queue for Layer 3         Show reason, stay private
    │
    ▼
Layer 3: Vision API on avatar (async, ~2s)
    │ PASS                    │ FAIL
    ▼                         ▼
moderation_status          moderation_status
= 'approved'               = 'rejected'
Character appears          User notified
in Community feed          
```

### New Account Delay

```sql
-- publish_eligible_at is set at account creation time
-- Edge function checks before allowing Make Public:
SELECT 
  created_at + INTERVAL '7 days' <= NOW() AS age_eligible,
  (SELECT COUNT(*) FROM messages WHERE user_id = $1) >= 50 AS activity_eligible
FROM auth.users WHERE id = $1;
-- Either condition passing allows publication
```

### Banlist Maintenance

- Stored in `supabase/functions/_shared/banned_names.ts` (exported Set)
- ~500 initial entries: WWII figures, living heads of state, known extremists, major celebrities
- Review quarterly or after abuse reports spike
- Normalization handles: case, leet-speak, extra spaces, punctuation

---

## 6. Migration Plan

**Rule:** All migrations are idempotent (`IF NOT EXISTS`, `OR REPLACE`). Safe to run multiple times.

```
00081_ugc_characters_columns.sql      ALTER TABLE characters (new columns)
00082_character_generation_jobs.sql   New table + RLS
00083_character_follows.sql           New table + trigger + RLS  
00084_popularity_score.sql            Triggers + pg_cron schedules
00085_ugc_indexes_and_rls.sql         All indexes + characters RLS policies
```

**Deploy command (existing pattern):**
```bash
./scripts/deploy_remote.sh   # runs all pending migrations + seed
```

**Rollback plan per migration:**
- 00081: columns are additive, safe to leave if rollback needed (no data loss)
- 00082–00083: `DROP TABLE IF EXISTS` + `DROP FUNCTION IF EXISTS`
- 00084: `SELECT cron.unschedule('popularity-decay-hourly')` etc.
- 00085: `DROP INDEX IF EXISTS` + `DROP POLICY IF EXISTS`

---

## 7. Implementation Phases

### Phase 1 — Backend foundation (Week 1–2)
- [ ] Migrations 00081–00085
- [ ] Edge function: `moderate-content` (banlist + Claude layer)
- [ ] Edge function: `generate-character` (Claude profile + Zod validation)
- [ ] Unit tests: moderation normalization, Zod schema validation
- [ ] Integration test: full character creation via curl/Postman
- **Gate:** Character created via API with full AI profile

### Phase 2 — Avatar generation (Week 3)
- [ ] Edge function: `generate-character-avatar` (Gemini + Vision moderation)
- [ ] Supabase Storage bucket `ugc-avatars` with public read policy
- [ ] Realtime job status updates
- [ ] Test: 8 variants generated, progressive Realtime updates visible
- **Gate:** Full backend pipeline: params → profile → 8 avatars

### Phase 3 — Flutter wizard (Week 4–5)
- [ ] `CharacterCreationBloc` + freezed state
- [ ] `CharacterCreationWizard` (PageView, 5 steps)
- [ ] Realtime subscription → skeleton grid → avatar cards
- [ ] Onboarding choice screen (new first screen)
- [ ] `PopScope` abandon dialog
- **Gate:** User can create character end-to-end in app

### Phase 4 — Community (Week 6)
- [ ] Edge function: `community-feed`
- [ ] Follow system UI (follow button, followers count)
- [ ] Browse → Featured/Community tab split
- [ ] Trending widget on Home screen
- [ ] Make Public flow with `publish_eligible_at` check
- **Gate:** Public characters appear in Community tab

### Phase 5 — Creator profile + polish (Week 7)
- [ ] Creator profile screen (username, avatar, public characters, followers)
- [ ] Content reporting UI + `content_reports` table
- [ ] Character management screen (edit, delete, toggle public/private)
- [ ] Daily recalibration cron verification
- **Gate:** Full UGC lifecycle complete

---

## 8. Tier Limits

| Feature | Free | Persona+ | Persona Pro |
|---------|------|----------|-------------|
| Custom characters | 3 | 10 | 25 |
| Onboarding regenerations | 3 (always free) | Unlimited | Unlimited |
| Post-onboarding regenerations | 0 | Unlimited | Unlimited |
| Public characters | 1 | 5 | 25 |
| Access to Community feed | ✓ | ✓ | ✓ |
| Follow characters | ✓ | ✓ | ✓ |

**Onboarding regeneration is always free** (first 3 regen attempts) regardless of tier, to not create friction at the critical first-experience moment.

---

## 9. Cost Model

### Per new user in onboarding (worst case)
| Item | Cost |
|------|------|
| 8 Gemini avatar generations | ~$0.08–0.24 |
| Claude AI profile generation | ~$0.05 |
| Vision API moderation (8 images) | ~$0.02 |
| 3 regenerations (free tier) | ~$0.24–0.72 |
| **Total worst case** | **~$0.40–1.00** |

### Ongoing per character per month (active)
| Item | Cost |
|------|------|
| Storage (5 images × 500KB) | ~$0.00004 |
| Popularity score cron (negligible) | ~$0.00 |

### Moderation cost per Make Public
| Item | Cost |
|------|------|
| Claude context check | ~$0.001 |
| Vision API (1 avatar) | ~$0.0025 |
| **Total** | **~$0.003** |

**Abuse protection:** Rate limit `generate-character-avatar` to 5 calls per user per day via `character_generation_jobs` count check. This caps abuse cost at ~$5/user/day before manual review kicks in.

---

## Appendix: New Files Checklist

### Supabase migrations
```
supabase/migrations/00081_ugc_characters_columns.sql
supabase/migrations/00082_character_generation_jobs.sql
supabase/migrations/00083_character_follows.sql
supabase/migrations/00084_popularity_score.sql
supabase/migrations/00085_ugc_indexes_and_rls.sql
```

### Edge functions
```
supabase/functions/generate-character/index.ts
supabase/functions/generate-character-avatar/index.ts
supabase/functions/moderate-content/index.ts
supabase/functions/community-feed/index.ts
supabase/functions/_shared/banned_names.ts
supabase/functions/_shared/profile_schema.ts    ← Zod schema (shared)
```

### Flutter
```
lib/features/character_creation/
  bloc/character_creation_bloc.dart
  bloc/character_creation_event.dart
  bloc/character_creation_state.dart
  screens/character_creation_wizard.dart
  screens/steps/style_selection_step.dart
  screens/steps/appearance_step.dart
  screens/steps/personality_step.dart
  screens/steps/name_step.dart
  screens/steps/generating_step.dart
  widgets/avatar_card.dart
  widgets/avatar_skeleton.dart
  widgets/style_grid.dart
  widgets/trait_chip.dart

lib/features/community/
  bloc/community_feed_bloc.dart
  bloc/community_feed_event.dart
  bloc/community_feed_state.dart
  screens/community_feed_screen.dart
  screens/creator_profile_screen.dart
  widgets/community_character_card.dart
  widgets/follow_button.dart

lib/features/onboarding/
  screens/onboarding_choice_screen.dart   ← new first screen
```

---

*Next step: Code Quality review — BLoC patterns, DRY analysis, error handling, edge cases.*
