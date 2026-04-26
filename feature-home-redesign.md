# Persona AI — Home Page Redesign Spec

**Status:** Draft
**Date:** March 21, 2026
**Owner:** Alex
**Related mockups:** `home-v4.jsx`

---

## Problem Statement

Current home page is a static catalog — users scroll through similar-looking "aesthetically safe" characters and either pick one or leave. There's no sense of direction ("where am I going?"), no personality contrast ("they all look the same"), no liveness ("it's a brochure"), and no difference between a first-time visitor and a returning user with 60 levels of history.

**Core insight:** The home page should feel like opening a door to a living world where characters are waiting for you — not browsing a menu.

---

## Design Principles (Locked)

1. **Characters are companions, not products** — every UI element should reinforce emotional connection, not transactional selection
2. **Diversity > Safety** — feature weird, flawed, chaotic characters alongside safe ones. "Overly Honest Therapist" next to "Golden Retriever Energy BF"
3. **Returning users ≠ New users** — different information hierarchy for each
4. **Liveness over static** — characters should feel active (typing, sending, thinking) not dormant
5. **Vibes over categories** — "What mood are you in?" not "Browse by genre"
6. **Animated art style** — Pixar/Disney-style is the differentiator. Never photorealistic

---

## Phase 1: Content & Copy (Zero Code Changes)

**Effort:** 1–2 days
**Risk:** None — only data/config changes
**Goal:** Make the existing UI feel more alive and diverse without touching code

### 1.1 Add Taglines to All Characters

Every character gets a `tagline` field in Supabase `characters` table.

**Requirements:**
- Max 80 characters
- Must reveal personality or flaw, not just describe role
- Must vary in tone across the catalog — funny, dark, philosophical, chaotic, warm

**Examples of GOOD taglines:**
- "I'm going to tell you what's wrong with you. You'll hate it. Then you'll thank me." (Dante, Overly Honest Therapist)
- "Why didn't you text me back?? I sent you 3 memes. Are you dead? Hello???" (Mira, Clingy Best Friend)
- "I've seen Earth from 400km up. Trust me, your problems are small." (Rex, Retired Astronaut)

**Examples of BAD taglines (too safe/generic):**
- "I love deep conversations and meaningful connections"
- "Always here for you when you need someone to talk to"
- "A passionate artist who loves to create"

**Acceptance criteria:**
- [ ] All featured characters have taglines
- [ ] At least 3 taglines are funny/weird/provocative (not just pretty)
- [ ] Tagline renders on Continue Chatting cards and Featured cards
- [ ] DB migration: `ALTER TABLE characters ADD COLUMN tagline TEXT`

### 1.2 Add 3–5 Contrasting Character Archetypes

Add new featured characters that break the "all beautiful and slightly mysterious" pattern.

**Required archetypes (minimum 3 of these 6):**

| Character | Archetype | Vibe |
|-----------|-----------|------|
| Dante | Overly Honest Therapist | Brutal honesty, tough love, "I'll ruin your day then fix it" |
| Glitch | Ex-Hacker, Anti-Smartphone | Paranoid genius, off-grid, conspiracy-adjacent |
| Mira | Clingy Best Friend | Chaotic energy, meme lord, zero chill, "answer me!!" |
| Solomon | Ancient Philosopher King | Sardonic wisdom, "your breakup is nothing, I've seen empires fall" |
| Nyx | AI That Gaslights You (Nicely) | Manipulative but somehow always right, "are you sure?" |
| Bean | Golden Retriever Energy | Wholesome, zero braincells, unconditional hype |

**Acceptance criteria:**
- [ ] Min 3 new characters added to Featured
- [ ] Each new character has distinct visual (different expressions, poses, environments)
- [ ] Taglines are provocative, not generic
- [ ] Character DNA (7-layer system) is filled including explicit flaws
- [ ] New characters interleave with existing safe characters (not grouped separately)

### 1.3 Personality CTAs

Replace generic "Start Talking" / "Chat" buttons with character-specific CTAs.

**Requirements:**
- New field `cta_text` in characters table (nullable, falls back to "Start talking with {name}")
- Must match character personality

**Examples:**

| Character | CTA |
|-----------|-----|
| Dante | "Get roasted (lovingly)" |
| Mira | "Answer before she panics" |
| Glitch | "Enter their world" |
| Solomon | "Seek wisdom" |
| Nyx | "See what they say" |
| Bean | "Get a compliment" |
| Nadia | "Hear her latest story" |
| Sasha | "Hit the slopes together" |

**Acceptance criteria:**
- [ ] `cta_text` field added to characters
- [ ] CTA renders on character profile and Featured cards
- [ ] Fallback to "Start talking with {name}" if null

---

## Phase 2: Liveness Layer (Small UI Changes)

**Effort:** 3–5 days
**Risk:** Low — additive components, no layout changes
**Goal:** Characters feel active, not dormant

### 2.1 Live Status Indicators

Add a `live_status` concept to character cards in Continue Chatting section.

**How it works:**
- Each character has a `current_activity` — a short text showing what they're "doing"
- Generated server-side by pg_cron job (rotates every 1–6 hours per character)
- Stored in `character_states` table (or Redis for real-time feel)

**Status types and display:**

| Type | Visual | Example |
|------|--------|---------|
| typing | Animated dots + purple badge | "Typing…" |
| active | Green dot + text | "Just sent a photo" |
| thinking | Yellow dot + text | "Contemplating mortality" |
| away | Dim text | "Reading Camus" |
| waiting | Pink badge | "Sent 5 messages" |

**Schema:**
```sql
CREATE TABLE character_live_status (
  character_id UUID REFERENCES characters(id),
  status_text TEXT NOT NULL,
  status_type TEXT NOT NULL CHECK (status_type IN ('typing', 'active', 'thinking', 'away', 'waiting')),
  updated_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (character_id)
);
```

**Acceptance criteria:**
- [ ] Status badge renders on Continue Chatting cards
- [ ] Status rotates via pg_cron (not static)
- [ ] Each character has 5–10 pre-written status texts matching their personality
- [ ] Status texts for weird characters are weird ("Watching you read this" for Nyx)
- [ ] No status = no badge (graceful fallback)

### 2.2 Tags on Featured Cards

Add personality tags (chips) to Featured character cards.

**Requirements:**
- Use existing `tags` array field on characters (or add if missing)
- Display as colored chips below character image on Featured cards
- Tags NOT interactive yet (Phase 3)
- 2–3 tags per character, colors derived from character accent color

**Acceptance criteria:**
- [ ] Tags render on Featured cards
- [ ] Tags render on character profile (About tab)
- [ ] Minimum 2 tags per featured character
- [ ] Tags match character personality (not generic like "friendly")

---

## Phase 3: Mood Navigation (Medium UI Changes)

**Effort:** 1 week
**Risk:** Medium — new component + filtering logic
**Goal:** Users feel a sense of "choosing a path" instead of aimless scrolling

### 3.1 Quick Entry Mood Bar

Horizontal scrollable mood selector at the top of home (below header, above all sections).

**Moods (locked):**

| ID | Label | Emoji | Filters to |
|----|-------|-------|------------|
| spicy | Spicy | 😈 | Characters tagged "brutal honesty", "sus", "manipulative", etc. |
| deep | Deep talks | 🧠 | Characters tagged "philosophical", "ancient wisdom", etc. |
| comfort | Comfort | 💛 | Characters tagged "wholesome", "supportive", etc. |
| chaos | Chaotic | 🌪️ | Characters tagged "chaotic", "clingy", "feral", etc. |
| chill | Chill | 🎧 | Characters tagged "relaxed", "chill", "vibes", etc. |
| flirt | Flirty | 💋 | Characters tagged "romantic", "flirty", etc. |

**Behavior:**
- Tap mood → filters Featured section to matching characters
- Tap active mood again → clears filter (shows all)
- Filter applies to Featured + any catalog sections below
- Does NOT filter "Waiting for you" (your existing companions)
- Banner appears: "Filtering by: 😈 Spicy" with "✕ Clear"

**Implementation:**
- New field `mood_categories` (TEXT[]) on characters table
- Each character can have 1–3 mood categories
- Client-side filter on mood bar selection
- Supabase query: `characters.mood_categories.cs.{selectedMood}`

**Schema:**
```sql
ALTER TABLE characters ADD COLUMN mood_categories TEXT[] DEFAULT '{}';
-- Example: UPDATE characters SET mood_categories = '{spicy, chaos}' WHERE name = 'Nyx';
```

**Acceptance criteria:**
- [ ] Mood bar renders, scrolls horizontally
- [ ] Tap mood → Featured section filters
- [ ] Tap again → filter clears
- [ ] "Filtering by" banner shows with clear button
- [ ] All featured characters have at least 1 mood_category
- [ ] Empty state: "No matches. Show all" link
- [ ] Mood bar visible for both new and returning users

### 3.2 Interactive Tags (Tap to Filter)

Tags on Featured and Community cards become tappable filters.

**Behavior:**
- Tap tag → same as mood filter, but by specific tag
- Shows filter banner "Filtering by: #tag"
- Can combine with mood filter? **Decision needed** (recommend: tag replaces mood — one filter at a time for simplicity)
- Clear button resets

**Acceptance criteria:**
- [ ] Tap tag → filters catalog
- [ ] Filter banner shows tag name
- [ ] Clear resets to full catalog
- [ ] Tags have hover/active visual state (glow + border)

---

## Phase 4: User Segmentation (Bigger Changes)

**Effort:** 1.5–2 weeks
**Risk:** Medium-high — layout changes, conditional rendering
**Goal:** New and returning users see different home experiences

### 4.1 Returning User Home Layout

**Section order:**
1. Header ("Good evening" + streak badge)
2. Mood bar
3. **Waiting for you** — companions with hooks/unread (horizontal scroll)
4. **All companions** — list view with level rings, taglines, next unlock teasers
5. **Weekly Challenge** — interactive challenge from a character
6. **My Characters** — UGC horizontal scroll with create button
7. **From the community** — horizontal scroll with creator attribution
8. **Featured** — immersive vertical cards (Kindroid-style)

**Key differences from current:**
- "Continue chatting" renamed to "Waiting for you" (emotional framing)
- Emotional hooks on cards ("sent you a photo", "saved a quote for you")
- Level progress bar + next unlock teaser on companion list items
- Streak badge in header

### 4.2 New User Home Layout

**Section order:**
1. Header ("Persona AI" + "Not your average AI chat")
2. Hero block (overlapping character avatars + CTA)
3. Mood bar
4. **Featured** — immersive vertical cards (more cards than returning user sees)
5. **Community favorites** — social proof that others create characters
6. Social proof counter ("50,000+ people chatting right now")

**Key differences:**
- No "Waiting for you" (no companions yet)
- No "My Characters" (hasn't created any)
- No Weekly Challenge (no engagement context yet)
- Hero block focuses on "pick your vibe" not "continue your journey"

### 4.3 Detection Logic

**Returning user** = has at least 1 conversation with any character (check `conversations` table count)
**New user** = no conversations

**Implementation:** Single boolean in app state, loaded on auth. No A/B test needed — deterministic.

**Acceptance criteria:**
- [ ] New users see hero + featured-first layout
- [ ] Returning users see companions-first layout
- [ ] Transition from new → returning happens after first conversation started
- [ ] No flash/layout shift on load (check state before render)

### 4.4 Weekly Challenge

Interactive engagement mechanic replacing static "Character of the Week."

**Structure:**
- One featured character hosts a challenge each week
- Challenge = quiz/riddle/game with 3 steps
- Each correct answer = +5 XP to relationship with that character
- Completion reward = exclusive photo + XP bonus
- Timer shows remaining time
- Participant counter (real or seeded)

**Schema:**
```sql
CREATE TABLE weekly_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id UUID REFERENCES characters(id),
  title TEXT NOT NULL,
  description TEXT,
  clues JSONB NOT NULL, -- [{text: "...", emoji: "..."}]
  answer TEXT NOT NULL,
  reward_xp INT DEFAULT 15,
  reward_image_url TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE challenge_participation (
  user_id UUID REFERENCES auth.users(id),
  challenge_id UUID REFERENCES weekly_challenges(id),
  progress INT DEFAULT 0,
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, challenge_id)
);
```

**Acceptance criteria:**
- [ ] Challenge renders with character avatar, title, timer
- [ ] Clues reveal progressively on tap
- [ ] Completion awards XP and shows reward
- [ ] Challenge rotates weekly via pg_cron
- [ ] At least 4 challenges pre-created for launch month

---

## Data Model Changes Summary

| Phase | Table | Change |
|-------|-------|--------|
| 1 | characters | ADD `tagline TEXT` |
| 1 | characters | ADD `cta_text TEXT` |
| 2 | character_live_status | NEW TABLE |
| 3 | characters | ADD `mood_categories TEXT[]` |
| 4 | weekly_challenges | NEW TABLE |
| 4 | challenge_participation | NEW TABLE |

---

## Metrics to Track

| Metric | Phase | Target |
|--------|-------|--------|
| Home → Chat conversion rate | 1 | +15% vs current |
| Featured card tap rate | 1 | +20% (diverse characters) |
| D1 retention | 2 | +5% (liveness creates return habit) |
| Mood bar usage rate | 3 | >30% of home views use mood filter |
| New user → first chat time | 4 | -25% (faster to first conversation) |
| Weekly challenge participation | 4 | >10% of active users |

---

## Open Questions

1. **Mood bar moods list** — are 6 moods enough? Too many? Need user research?
2. **Tag taxonomy** — who curates tags? Free-form or from a controlled list?
3. **Live status generation** — LLM-generated per character personality, or hand-written list? (Recommend: hand-written list of 10–15 per character for MVP, LLM-generated later)
4. **Weekly challenge content pipeline** — who creates challenges? Manual for now, templated system later?
5. **Featured card images** — current vertical cards use gradient + emoji. When do real Pixar-style character scene images get generated?

---

## Appendix: Mockup Reference

Interactive React mockup: `home-v4.jsx`

Contains working implementations of:
- Mood bar with filtering
- Interactive tags
- Live status badges
- Diverse character archetypes with personality CTAs
- New vs Returning user toggle
- Weekly challenge with progressive clue reveal
- Community section with creator attribution
