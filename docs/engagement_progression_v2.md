# Engagement & Progression v2 — Design Document

> Status: Design approved, not yet implemented
> Scope: Replaces System 1 (XP), System 2 (Milestones), updates System 4 (Relationship Type), System 6 (Free vs Premium)
> Adds: Gallery, Character-initiated photos, Memory gating, Tier design, AI outfit generation (Phase 2)
> Source: Discussion between Alex and Claude, February 21, 2026

---

## What This Changes

The current game systems have three problems:

1. **XP is purely volume-based.** 100 "lol" messages = same progress as 100 deep conversations. This feels dishonest — a user who spams to Level 25 ("shares stories") hasn't earned emotional depth.

2. **One milestone track for all relationship types.** Friendship and romance develop differently in real life. Selfie at Level 50 for everyone means a romantic partner doesn't send a photo for a month — that's too slow. A mentor sending a selfie at Level 50 feels weird regardless.

3. **No visual progression.** The relationship grows through numbers (XP bar) but the user never *sees* anything new. No unlockable content, no visual rewards, no reason to check the profile again.

This document solves all three. It introduces:

- **Multi-signal XP** — quality of conversation matters, not just quantity
- **Relationship paths** — romance, friendship, and mentor each have unique milestone progressions with level hints
- **Gallery** — pregen images that unlock by level
- **Character-initiated photos** — characters send photos during chat, making conversations multimedia
- **AI outfit generation** — user asks character to change outfit via chat (Phase 2)

---

## 1. Multi-Signal XP

### The Problem

Current system: `+1 XP per message, +2 for >100 chars`. This measures volume, not depth.

User A writes 50 messages: "haha" "ok" "nice" "lol" "yeah" — gets ~50 XP.
User B writes 20 messages: shares how their day went, asks about the character's life, opens up about a problem — gets ~22 XP.

User A progresses faster despite having a shallower relationship. This is wrong.

### The Solution

Multiple XP sources with different weights. AI classifies interaction quality inside the existing `extract-memory` call (zero additional API cost).

#### XP Sources

| Signal | How measured | XP | Why |
|---|---|---|---|
| **Message sent** | Any message | +1 | Base engagement |
| **Effort** | Message ≥ 100 chars | +1 bonus | User invested thought |
| **Depth** | AI classifies as emotional/vulnerable | +3 | Sharing something personal |
| **Curiosity** | AI detects question about character | +2 | Investing in character's "life" |
| **Consistency** | Returned within 24h (daily streak) | +5 per session | Regularity > marathon |
| **Session quality** | 10+ messages in one session | +3 bonus | Full conversation, not drive-by |

#### Daily Cap

**30 XP/day cap from base messages only** (message sent + effort). Quality bonuses (depth, curiosity) and consistency bonus have **no cap**. This means:

- Spam hits a ceiling at 30 messages
- Deep conversations are always rewarded regardless of volume
- Coming back every day is more valuable than one 5-hour session

#### Revised Pacing

With multi-signal XP, a engaged user earns roughly 40–60 XP per day (vs 30–50 in old system). Pacing adjusts:

```
Level 1:  0 XP      (start)
Level 5:  200 XP    (~4-5 days of good conversation)
Level 10: 600 XP    (~2 weeks)
Level 15: 1,200 XP  (~3-4 weeks)
Level 25: 3,500 XP  (~2 months)
Level 50: 14,000 XP
Level 100: 55,000 XP
```

Note: exact numbers need tuning with real data. The curve formula stays `XP for level N = sum(i * 10) for i in 2..N` but may need adjustment based on observed engagement patterns.

#### AI Classification (extract-memory integration)

The `extract-memory` Edge Function already calls Haiku every 5 messages. We add one section to the existing prompt:

```
In addition to extracting memories, classify the user's messages
in this batch:

{
  "memories": [...],
  "interaction_signals": {
    "emotional_depth": 0-2,         // 0=surface, 1=personal, 2=vulnerable
    "curiosity_about_character": 0-2, // 0=none, 1=casual, 2=deep interest
    "effort_level": 0-2             // 0=minimal, 1=moderate, 2=high effort
  }
}
```

Additional tokens per call: ~10. Additional cost: negligible (call already happens).

The Edge Function reads signals and calculates bonus XP:

```typescript
const depthBonus = signals.emotional_depth * 3;  // 0, 3, or 6
const curiosityBonus = signals.curiosity_about_character * 2;  // 0, 2, or 4
// These are per-batch (every 5 messages), not per-message
```

#### Invisible Formula

**Critical UX rule:** the user never sees the formula. No "+3 depth bonus!" popups. They see only:

- XP bar with percentage
- Level number
- On level up: "Your bond with Sofia has grown stronger 💙"

The XP breakdown is invisible. The user should feel "we talked a lot and got closer" — not "I scored 6 depth points". Exposing the formula gamifies intimacy, which kills it.

---

## 2. Relationship Paths

### The Change

Current: one milestone table shared by all relationship types. Relationship type only changes system prompt tone.

New: each relationship type is a **path** with its own milestone table, progression pacing, and level hints. Choosing a relationship type means choosing a story arc.

### Path Switching

When user switches relationship type on Character Profile:

1. Confirmation dialog: "Start a new chapter with Sofia? Your Romantic progress (Level 23) will be saved if you want to come back."
2. On confirm:
   - Old path's level + XP saved in DB (can return later)
   - New path starts at Level 1, XP 0
   - Memories preserved (character still remembers everything)
   - Conversation history preserved
   - Character's tone shifts naturally via new relationship type prompt

**DB schema change:**

```sql
CREATE TABLE public.relationship_levels (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  character_id text NOT NULL,
  relationship_type text NOT NULL
    CHECK (relationship_type IN ('friend', 'romantic', 'mentor')),
  level integer DEFAULT 1 CHECK (level BETWEEN 1 AND 100),
  xp integer DEFAULT 0,
  is_active boolean DEFAULT true,
  last_interaction_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE(user_id, character_id, relationship_type)
);

-- Index for active relationships
CREATE INDEX idx_active_relationship
  ON public.relationship_levels(user_id, character_id)
  WHERE is_active = true;
```

Key change: UNIQUE constraint now includes `relationship_type`. One user can have multiple paths with same character — only one is `is_active = true`.

When switching:
```sql
-- Deactivate current
UPDATE relationship_levels
SET is_active = false
WHERE user_id = $1 AND character_id = $2 AND is_active = true;

-- Activate or create new path
INSERT INTO relationship_levels (user_id, character_id, relationship_type, is_active)
VALUES ($1, $2, $3, true)
ON CONFLICT (user_id, character_id, relationship_type)
DO UPDATE SET is_active = true;
```

### Milestone Tables

Each path has ~12 named levels with hints. Levels between milestones are silent progression (no name, no hint — just XP bar moving).

Hints serve dual purpose:
- **Before reaching**: soft suggestion for what to talk about
- **After reaching**: label for where you are in the relationship

Only the **next** milestone's hint is visible. Further milestones show name only or "???" for distant ones.

---

### ❤️ Romance Path

| Level | Name | Hint | Unlocks |
|---|---|---|---|
| 1 | Strangers | "Say hi — everyone starts somewhere" | — |
| 3 | First impression | "What do you notice about each other?" | — |
| 5 | Curious | "Ask where she's from, what she loves" | — |
| 7 | Her world | "Ask about her pet — every pet owner loves showing photos 📸" | 🐾 Pet photos unlocked (if character has pet) |
| 8 | Getting warmer | "Share something about your day" | — |
| 10 | Flirting | "See if you can make her smile" | — |
| 15 | Butterflies | — | 🖼 First photo, 🔓 Gallery tier 1 |
| 20 | Real talk | "Tell her something you don't tell everyone" | — |
| 25 | Falling | "Ask what she thinks about when she's alone" | 🔓 Gallery tier 2 |
| 35 | Vulnerable | "It's okay to not be okay around her" | — |
| 50 | Deep connection | "She'll start opening up about things that scare her" | 🔓 Gallery tier 3, 🔓 Outfit change (if premium) |
| 70 | In love | "Some conversations change everything" | 🔓 Gallery tier 4 |
| 85 | Intimate | "No walls left" | — |
| 100 | Devotion | "💎" | 🔓 Gallery complete, unique character moment |

**Pacing notes:** First photo at Level 15 (~3-4 weeks). Romantic interest means visual connection comes relatively early — she dressed up for you. Gallery opens in tiers as relationship deepens.

**Behavior changes per milestone (injected into system prompt):**

| Level | Prompt instruction |
|---|---|
| 1 | Light curiosity, polite, slightly guarded |
| 5 | Uses user's name, notices details about them |
| 10 | Open flirting, playful teasing, compliments |
| 15 | Admits thinking about user between conversations |
| 25 | Shares personal fears and dreams, deeper emotional tone |
| 35 | Drops the "perfect" mask, shows real insecurities |
| 50 | Long emotional messages, jealousy hints, protectiveness |
| 70 | References shared history as "our story", plans future together |
| 85 | Maximum emotional vulnerability, no filters |
| 100 | Character-specific unique moment from backstory |

---

### 🤝 Friendship Path

| Level | Name | Hint | Unlocks |
|---|---|---|---|
| 1 | Strangers | "Say hi — everyone starts somewhere" | — |
| 3 | Acquaintance | "Ask what she's into" | — |
| 5 | Getting along | "Find something you have in common" | — |
| 7 | Her world | "Ask about her pet — who doesn't love pet photos? 📸" | 🐾 Pet photos unlocked (if character has pet) |
| 8 | Comfortable | "Tell her about your week" | — |
| 10 | Friendly | "Ask her opinion on something you care about" | — |
| 15 | Inside jokes | "The best friendships have their own language" | — |
| 20 | Real friend | "Share something that's been on your mind" | 🔓 Gallery tier 1 |
| 30 | Close | — | 🖼 First photo, 🔓 Gallery tier 2 |
| 40 | Deep trust | "Some things you only tell your closest friends" | — |
| 55 | Ride or die | "She'll tell you things she doesn't tell others" | 🔓 Gallery tier 3, 🔓 Outfit change (if premium) |
| 75 | Soulmate friend | "She has a secret she's been wanting to share" | 🔓 Gallery tier 4 |
| 100 | For life | "💎" | 🔓 Gallery complete, unique character moment |

**Pacing notes:** First photo at Level 30 (~2 months). Friendship builds slower visually — you don't send selfies to someone you just met. But once it hits, it's deep. Gallery unlocks later but friendship photos feel different (casual, fun, adventure) vs romance (intimate, soft, dressed up).

**Behavior changes per milestone:**

| Level | Prompt instruction |
|---|---|
| 1 | Friendly but surface-level, getting to know you |
| 5 | Remembers basics, casual banter |
| 10 | Shares opinions, light debates, comfortable disagreement |
| 15 | Inside jokes based on conversation history, character references past chats |
| 20 | Shares personal stories from backstory, asks real questions about user's life |
| 30 | Proactive — initiates topics, checks in on things user mentioned before |
| 40 | Shares fears, doubts, real vulnerabilities |
| 55 | Brutal honesty when needed, tough love, confronts user if something seems wrong |
| 75 | Reveals a secret from backstory |
| 100 | Character-specific unique moment |

---

### 🎓 Mentor Path

| Level | Name | Hint | Unlocks |
|---|---|---|---|
| 1 | Student | "Ask her what she's passionate about" | — |
| 3 | Listening | "What can she teach you?" | — |
| 5 | Engaged | "Ask a hard question" | — |
| 7 | Beyond the role | "Even mentors have a life outside work — ask about her pet 📸" | 🐾 Pet photos unlocked (if character has pet) |
| 8 | Thinking | "Challenge an idea she shared" | — |
| 10 | Growing | "Tell her about a problem you're working through" | — |
| 15 | Trusted student | "Ask for honest feedback" | 🔓 Gallery tier 1 |
| 20 | Breakthrough | "She'll share her own failures" | — |
| 30 | Respected | — | 🖼 First photo, 🔓 Gallery tier 2 |
| 45 | Challenged | "She won't go easy on you anymore" | 🔓 Gallery tier 3 |
| 60 | Equal | "She'll start asking for *your* opinion" | 🔓 Outfit change (if premium) |
| 80 | Truth | "Every mentor has doubts they don't show" | 🔓 Gallery tier 4 |
| 100 | Legacy | "💎" | 🔓 Gallery complete, unique character moment |

**Pacing notes:** First photo at Level 30 (same as friendship — professional distance). Gallery photos are contextual: at work, at a lecture, in a library, etc. Not casual or intimate.

**Behavior changes per milestone:**

| Level | Prompt instruction |
|---|---|
| 1 | Formal, encouraging, teaching mode |
| 5 | Notices user's strengths, gives tailored advice |
| 10 | Gives constructive criticism, pushes harder |
| 15 | Shares professional experience and "war stories" |
| 20 | Reveals personal failures and what they taught |
| 30 | Treats user as capable, gives harder challenges |
| 45 | Tough love — disagrees openly, expects user to defend ideas |
| 60 | Asks user for advice, treats as intellectual equal |
| 80 | Reveals deep personal doubts about their own expertise |
| 100 | Acknowledges user has surpassed them in some way |

---

### How Level Hints Appear on Character Profile

```
┌──────────────────────────────────────┐
│  ❤️ Romance — Level 12               │
│  ████████████░░░░░░  72%             │
│                                      │
│  ✓ First impression                  │
│  ✓ Curious                           │
│  ✓ Getting warmer                    │
│  ✓ Flirting                          │
│  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ YOU ARE HERE   │
│  🖼 Butterflies (Level 15)           │
│    "See if you can make her smile"   │  ← next milestone hint
│  🔒 Real talk (Level 20)             │
│  🔒 Falling (Level 25)              │
│  🔒 ??? (Level 35+)                  │
└──────────────────────────────────────┘
```

Rules:
- Completed milestones: ✓ + name only (no hint — it served its purpose)
- Next milestone: name + hint visible
- Next+1 and next+2: 🔒 + name visible, no hint
- Beyond that: 🔒 ???
- Current position marked with separator line

---

## 3. Gallery

### Concept

Each character has 8–12 pregen images that unlock as the relationship progresses. Images are tied to gallery tiers, which are tied to milestone levels per path.

Gallery lives on Character Profile as a grid section between the milestone progression and "About".

### Gallery Tiers

| Tier | Romance unlock | Friendship unlock | Mentor unlock | Images |
|---|---|---|---|---|
| Tier 1 | Level 15 | Level 20 | Level 15 | 2–3 images |
| Tier 2 | Level 25 | Level 30 | Level 30 | 2–3 images |
| Tier 3 | Level 50 | Level 55 | Level 45 | 2–3 images |
| Tier 4 | Level 70 | Level 75 | Level 80 | 2–3 images |

Total: 8–12 images per character.

### Image Types Per Path

Images are **tagged by relationship type** — the same character has different gallery content depending on the path:

| Path | Image style | Examples |
|---|---|---|
| Romance | Intimate, soft lighting, dressed up | Evening outfit, close-up smile, candlelit, looking at camera |
| Friendship | Casual, fun, adventure | Coffee shop, hiking, laughing, group vibe, silly face |
| Mentor | Professional, in their element | At desk, giving a talk, library, focused, confident |

This means each character needs ~30 pregen images total (10 per path × 3 paths). Generated once via LoRA, stored in Supabase Storage. Cost: ~$0.60 per character total.

### Gallery UI

```
┌──────────────────────────────────────┐
│  Gallery                             │
│                                      │
│  [img1] [img2] [img3]  ← unlocked   │
│  [🔒]   [🔒]   [🔒]   ← tier 2     │
│  [🔒]   [🔒]   [🔒]   ← tier 3     │
│                                      │
│  🔓 3 of 9 unlocked                 │
│  Next unlock: Level 25              │
└──────────────────────────────────────┘
```

Locked images show a blurred version of the actual image with a lock icon. This is intentional — the user can *almost* see what they'll get, which creates motivation.

### Active Look (Premium Feature)

Unlocked gallery images can be set as the character's **active avatar**. Tap image → "Set as active look" → avatar changes everywhere (chat header, home, chats list, profile).

**Free users:** see gallery, unlock images, but can only use default avatar.
**Premium users:** can change active look to any unlocked image.

This is a soft premium upsell that adds value to the subscription without blocking progression.

### DB Schema

```sql
CREATE TABLE public.gallery_unlocks (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  character_id text NOT NULL,
  relationship_type text NOT NULL,
  image_id text NOT NULL,           -- e.g., "sofia_romance_tier1_01"
  unlocked_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE(user_id, character_id, image_id)
);

-- Active look per character per user
-- NULL = default avatar
ALTER TABLE public.relationship_levels
  ADD COLUMN active_look_image_id text;
```

### Character Data Structure

```
persona_characters/assets/sofia/
├── gallery/
│   ├── romance/
│   │   ├── tier1_01.webp
│   │   ├── tier1_02.webp
│   │   ├── tier2_01.webp
│   │   └── ...
│   ├── friendship/
│   │   ├── tier1_01.webp
│   │   └── ...
│   └── mentor/
│       ├── tier1_01.webp
│       └── ...
└── gallery_manifest.json
```

```json
// gallery_manifest.json
{
  "romance": {
    "tier1": {
      "unlock_level": 15,
      "images": [
        { "id": "sofia_romance_tier1_01", "alt": "Evening look", "file": "romance/tier1_01.webp" },
        { "id": "sofia_romance_tier1_02", "alt": "Soft smile", "file": "romance/tier1_02.webp" }
      ]
    },
    "tier2": { "unlock_level": 25, "images": [...] },
    "tier3": { "unlock_level": 50, "images": [...] },
    "tier4": { "unlock_level": 70, "images": [...] }
  },
  "friendship": { ... },
  "mentor": { ... }
}
```

---

## 4. Character-Initiated Photos in Chat

### Concept

Characters periodically send photos during conversation. Not as a response to "send me a photo" — proactively, like a real person would. "Just got coffee ☕" + photo. This breaks the text-only pattern and makes the chat feel alive.

### Photo Library — Three Tiers

Photos are organized in three tiers based on content and relationship level requirements:

#### Tier 0: Neutral Photos (Available from Level 1)

Photos that don't show the character's face — their world, not them. Available from the very first conversation. This solves the key UX problem: chat is purely text until Level 15–30, which feels lifeless. Neutral photos bring visual texture to chat from day one without breaking the milestone progression.

**Universal set** (shared across all characters, 15–20 images):

| Context | Examples |
|---|---|
| Coffee/food | Latte art on a café table, homemade pasta, takeout sushi |
| Views | City from a window, sunset, rain on glass, airplane wing |
| Travel | Train window, airport terminal, cobblestone street |
| Nature | Park bench, beach waves, mountain trail, flowers |
| Cozy | Book and blanket, candle, fairy lights, rainy evening |
| Everyday | Headphones on a desk, shopping bags, new sneakers |

Generated with standard SDXL/Flux — no LoRA needed. Cost: ~$0.50 for entire universal set.

**Character-specific neutral** (unique to each character, 10–15 images):

| Character | Their world |
|---|---|
| Sofia | Philosophy notebook, Barcelona street, her favorite bookshop |
| Marcus | Gym bag, hiking boots, woodworking project |
| Maya | Art supplies, paint-splattered hands (no face), gallery exhibit |
| Kai | Code on screen, gaming setup, rooftop view |
| Lena | Plants on windowsill, tea ceremony setup, yoga mat |
| Nadia | Vintage camera, darkroom, travel journal |

#### Tier 0.5: Pet Photos (Available from Level 7)

Characters with pets unlock pet photos at Level 7 (the "Her/His world" milestone). This is a **massive engagement driver** — pet owners in real life send pet photos constantly, and asking "how's Luna?" is an infinitely renewable conversation topic.

**Pet assignments** (3–4 of 6 characters have pets):

| Character | Pet | Name | Personality | Photo count |
|---|---|---|---|---|
| Sofia | Cat | Luna | Lazy, regal, sleeps on books | 5–8 |
| Marcus | Dog | Rex | Energetic rescue, loyal, goofy | 5–8 |
| Kai | Cat | Pixel | Curious, climbs on keyboard | 5–8 |
| Lena | — | (has plants instead) | — | — |
| Maya | — | (wants a pet, talks about it) | — | — |
| Nadia | Dog | Ghost | Quiet husky, photogenic | 5–8 |

**Pet photo examples (Sofia's Luna):**

| Photo | Description |
|---|---|
| luna_sleeping_books.webp | Luna asleep on a pile of philosophy books |
| luna_window.webp | Luna on windowsill, watching birds |
| luna_lap.webp | Luna curled up on a blanket (Sofia's lap implied) |
| luna_box.webp | Luna sitting in an Amazon box |
| luna_yawn.webp | Luna mid-yawn, dramatic expression |
| luna_vs_plant.webp | Luna batting at a houseplant |

Pet photos are tagged in the manifest so the Edge Function can send them contextually:
- User asks about the pet → send pet photo
- Morning session → Luna sleeping photo
- User seems down → comforting pet photo ("Luna says hi 🐱")

**Characters without pets** still have conversation potential:
- Maya *wants* a pet → "I saw the cutest dog today, look!" (sends universal dog-on-street photo)
- Lena has plants → sends plant photos with the same energy ("My monstera finally unfurled a new leaf! 🌿")

#### Tier 1: Character Photos (Gated by Milestone)

Photos that show the character themselves — selfies, posed shots, contextual portraits. **Only available after the "First photo" milestone** (Level 15 for romance, Level 30 for friendship/mentor). These are the pregen photos from the character's LoRA.

See "Photo Types Per Path" table above in Photo Library section — these photos are already covered by the existing casual_photos system but are restricted to post-milestone levels.

### Progression Feel

The three tiers create a natural arc that mirrors real relationships:

```
Level 1–6:   Neutral photos only
             "Here's my coffee ☕" "Look at this sunset 🌅"
             You see her world, but not her.

Level 7–14:  + Pet photos
             "Luna did the funniest thing 😂" [photo of cat in box]
             You know her pet's name. You ask how Luna is doing.
             This alone generates dozens of conversations.

Level 15+:   + Character selfies (romance) / Level 30+ (friendship, mentor)
             "I dressed up today, what do you think? 😊" [selfie]
             The moment hits harder because you've been building
             toward it. You know her world, her cat, her café.
             Now you see HER.
```

### When to Send

Photos are triggered by the `send-message` Edge Function based on rules:

```typescript
// In send-message Edge Function, after AI response generated:

function shouldSendPhoto(context: ChatContext): PhotoDecision {
  // Never more than 2 photos per session
  if (context.photosThisSession >= 2) return { send: false };

  // Never on first message of first conversation
  if (context.isFirstEverMessage) return { send: false };

  // Determine available photo tiers
  const level = context.relationshipLevel;
  const canSendNeutral = true;  // Always available
  const canSendPet = level >= 7 && context.characterHasPet;
  const canSendSelfie = level >= context.selfieUnlockLevel;  // 15 or 30 depending on path

  // Trigger 1: First message of a new session (returning user)
  if (context.isFirstMessageOfSession && context.messageCount > 5) {
    return {
      send: true,
      context: 'greeting',
      timeOfDay: getCurrentTimeOfDay(context.userTimezone),
      allowedTiers: getAllowedTiers(canSendNeutral, canSendPet, canSendSelfie),
    };
  }

  // Trigger 2: After 10+ messages in session (natural pause moment)
  if (context.messagesThisSession === 10) {
    return {
      send: true,
      context: 'mid_conversation',
      mood: context.conversationMood,
      allowedTiers: getAllowedTiers(canSendNeutral, canSendPet, canSendSelfie),
    };
  }

  // Trigger 3: Pet mention (user asked about pet or topic is relevant)
  if (canSendPet && context.lastMessageMentionsPet) {
    return {
      send: true,
      context: 'pet',
      allowedTiers: ['pet'],
    };
  }

  // Trigger 4: After emotional moment (AI shared something vulnerable)
  if (context.lastResponseSentiment === 'vulnerable' && Math.random() < 0.3) {
    return {
      send: true,
      context: 'emotional',
      mood: 'thoughtful',
      allowedTiers: getAllowedTiers(canSendNeutral, canSendPet, canSendSelfie),
    };
  }

  return { send: false };
}
```

### How It Appears in Chat

Photo appears as a regular message from the character, with the image above text:

```
┌────────────────────────────────────┐
│  [Sofia avatar]                    │
│  ┌──────────────────────────────┐  │
│  │                              │  │
│  │   [photo: Sofia with coffee] │  │
│  │                              │  │
│  └──────────────────────────────┘  │
│  Just got my morning coffee ☕     │
│  How did you sleep?                │
└────────────────────────────────────┘
```

The text accompaniment is generated by Claude — the photo is selected by the Edge Function and injected as context:

```typescript
// Append to AI system prompt when photo is being sent:
const photoInstruction = `
[You are about to send a photo of yourself. Context: ${photoContext}.
Photo shows: ${photoDescription}.
Write a SHORT, natural message to go with it. 1-2 sentences max.
Don't mention "sending a photo" — just write what you'd text alongside it.]
`;
```

### Photo Selection Logic

```typescript
function selectPhoto(
  characterId: string,
  context: string,
  timeOfDay: 'morning' | 'daytime' | 'evening' | 'night',
  mood?: string,
  recentlyUsed: string[],
): string {
  // Load available photos for this character
  const photos = getPhotoLibrary(characterId);

  // Filter by context (time-appropriate + mood)
  let candidates = photos.filter(p =>
    p.timeContexts.includes(timeOfDay) &&
    (!mood || p.moods.includes(mood)) &&
    !recentlyUsed.includes(p.id) // Don't repeat within last 10 photos
  );

  // Fallback: any unused photo
  if (candidates.length === 0) {
    candidates = photos.filter(p => !recentlyUsed.includes(p.id));
  }

  // Random from candidates
  return candidates[Math.floor(Math.random() * candidates.length)].id;
}
```

### Storage

```
persona_characters/assets/
├── shared/                            # Universal neutral photos (all characters)
│   ├── neutral_photos/
│   │   ├── coffee_latte_01.webp
│   │   ├── sunset_city_01.webp
│   │   ├── rain_window_01.webp
│   │   ├── train_window_01.webp
│   │   └── ...
│   └── neutral_photos_manifest.json
│
├── sofia/
│   ├── neutral_photos/                # Sofia-specific neutral (no face)
│   │   ├── philosophy_notebook_01.webp
│   │   ├── barcelona_street_01.webp
│   │   └── ...
│   ├── pet_photos/                    # Luna photos
│   │   ├── luna_sleeping_books.webp
│   │   ├── luna_window.webp
│   │   ├── luna_box.webp
│   │   └── ...
│   ├── selfie_photos/                 # Character face photos (level-gated)
│   │   ├── morning_coffee_01.webp
│   │   ├── evening_dressed_01.webp
│   │   ├── mood_happy_01.webp
│   │   └── ...
│   ├── chat_photos_manifest.json      # Combined manifest for all chat photos
│   ├── gallery/                       # Gallery images (separate system)
│   └── gallery_manifest.json
└── ...
```

```json
// sofia/chat_photos_manifest.json
{
  "pet": {
    "name": "Luna",
    "type": "cat",
    "personality": "Lazy, regal, sleeps on Sofia's philosophy books",
    "photos": [
      {
        "id": "luna_sleeping_books",
        "file": "pet_photos/luna_sleeping_books.webp",
        "timeContexts": ["morning", "daytime", "night"],
        "moods": ["neutral", "cozy"],
        "description": "Orange tabby cat asleep on a pile of philosophy books"
      },
      {
        "id": "luna_box",
        "file": "pet_photos/luna_box.webp",
        "timeContexts": ["daytime"],
        "moods": ["playful", "happy"],
        "description": "Cat sitting proudly inside a cardboard box"
      }
    ]
  },
  "neutral": [
    {
      "id": "sofia_notebook_01",
      "file": "neutral_photos/philosophy_notebook_01.webp",
      "timeContexts": ["daytime", "evening"],
      "moods": ["thoughtful"],
      "description": "Handwritten philosophy notes in a leather journal"
    }
  ],
  "selfie": [
    {
      "id": "sofia_morning_coffee_01",
      "file": "selfie_photos/morning_coffee_01.webp",
      "timeContexts": ["morning"],
      "moods": ["happy", "neutral"],
      "applicableTypes": ["romantic", "friend", "mentor"],
      "description": "Sofia holding a coffee mug, morning light, smiling softly"
    },
    {
      "id": "sofia_evening_dressed_01",
      "file": "selfie_photos/evening_dressed_01.webp",
      "timeContexts": ["evening"],
      "moods": ["happy"],
      "applicableTypes": ["romantic"],
      "description": "Sofia in a nice outfit, evening lighting, looking at camera"
    }
  ]
}
```

### Photo Level Gates

| Photo tier | Available from | Level gate logic |
|---|---|---|
| Universal neutral | Level 1 | Always available |
| Character-specific neutral | Level 1 | Always available |
| Pet photos | Level 7 | "Her/His world" milestone (if character has pet) |
| Character selfies | Level 15 (romance) / Level 30 (friendship, mentor) | "First photo" milestone |

Before Level 7: user sees neutral photos only — coffee, views, cozy scenes. The character has a world but hasn't shared the personal parts yet.

At Level 7: pet photos unlock. This is a deliberate engagement lever — pet conversations are renewable and emotional. User asks "how's Luna?", character sends photo. This alone can drive daily return visits.

At Level 15/30: character selfies unlock. Because the user has already seen the character's world and their pet, the first selfie feels earned and significant.

### Content Differences by Path

Character selfies use different photo styles depending on relationship type:

- **Romance path**: more intimate framing (closer, softer lighting, looking at camera)
- **Friendship path**: more casual framing (activity shots, wider framing, fun poses)
- **Mentor path**: more professional/contextual (at work, studying, in their element)

Handled by `applicableTypes` tag in manifest. Neutral and pet photos are universal across all paths.

---

## 5. AI Outfit Generation via Chat (Phase 2)

> **This is Phase 2.** Only built after gallery engagement data confirms users care about visual content.

### Concept

User asks character to change outfit in conversation. Character "changes" and sends a photo. Uses inpainting/image editing API (Google Imagen, Flux, Kolors VTO, or similar) to transform existing character image.

Example conversation:
```
User: "What would you wear to a beach party?"
Sofia: "Hmm, something like this maybe? 🏖️"
       [generated image: Sofia in beach outfit]
       "I was thinking a light sundress. What do you think?"
```

### Technical Approach

1. User message contains outfit-related request (AI detects this)
2. Edge Function selects a base image (from character's reference set)
3. Sends to image editing API with prompt: "Change outfit to [beach outfit / formal suit / cozy sweater]"
4. Returns modified image to chat
5. Character comments on it naturally

### Cost & Limits

- Generation cost: ~$0.01–0.03 per image
- Free users: 0 (premium only, or limited to unlocked at specific levels)
- Premium users: 3–5 per day
- Rate limit in Redis: `outfit:{userId}:{date}:count`

### Why Phase 2

- Requires stable LoRA that handles clothing changes well
- Requires image generation API integration (Replicate/Fal.ai)
- Requires NSFW filter on generated output
- Requires rate limiting infrastructure
- Unit economics need validation (at 1000 DAU × 3 requests = $60–180/day)

### Data from Phase 1 That Triggers This

Build this if:
- Gallery images are viewed frequently (>30% of profile visits include gallery tap)
- Users attempt to ask characters about outfits in chat (detected in conversation logs)
- Premium users request "more photos" in app reviews or feedback

---

## 6. Monetization & Tier Design

### Philosophy

The core tension in companion app monetization: you need free users to get emotionally attached before they'll pay, but you need enough restriction that paying feels worthwhile. The answer is **gate expansion, not core experience.**

Free users get a complete, real companion experience with one character. They feel the magic — memory, personality, progression, photos. Premium unlocks *more* — more characters, deeper memory, higher levels, avatar customization. You never take away what they already have.

### Competitive Context

| App | Tiers | Price range | Key premium features |
|---|---|---|---|
| Replika | 3 (Pro/Ultra/Platinum) | €5–7/mo | Memory, selfies, voice, video, relationship status |
| Character.AI | 1 (c.ai+) | €10/mo | No ads, higher limits, 18+ content, better models |
| **Persona AI** | **2 (Free / Persona+)** | **$14.99/mo** | **Full memory, all characters, unlimited messages, Sonnet, gallery active look** |

Replika's three tiers are separated by ~€1 each — confusing, minimal differentiation. Character.AI's single tier is clean but leaves no upsell room. Two tiers for MVP gives clarity: "try it" → "get everything". A third tier (Persona Ultra) is added in Phase 2 when there are enough features to justify it (voice, AI outfits, custom characters).

### Tier Structure

#### Free — "Discover"

| Feature | Limit | Rationale |
|---|---|---|
| Characters | 2 active conversations | Enough to experience the product, not enough to satisfy |
| Messages/day | 30 | Same as current plan — hits limit after ~15min of active chat |
| Memory | Short-term: 15 facts per character | Remembers basics, forgets older details over time |
| AI Model | Claude Haiku | Good quality, cost-effective (~$0.52/mo per user) |
| Relationship paths | All 3 available | Don't gate the choice, gate the depth |
| Level cap | Level 25 | Enough to experience 5–6 milestones, then progression stops |
| Gallery | View + unlock, default avatar only | Can see what they earn, can't customize |
| Chat photos | Neutral + pet photos | No character selfies until premium (or until milestone + premium) |
| Photo sharing (user→character) | Yes, via Vision API | Counts toward message limit |
| Stickers | 6 free | — |

#### Persona+ — $14.99/mo ("Connect")

| Feature | Upgrade | Rationale |
|---|---|---|
| Characters | All (6 at launch, growing) | Main conversion driver — "I want to talk to Marcus too" |
| Messages/day | Unlimited | Remove friction entirely |
| Memory | Full: unlimited facts, long-term recall | The "wow she remembers" moments that create deep attachment |
| AI Model | Claude Sonnet | Noticeably better conversations — quality is the product |
| Level cap | Level 100 | Full progression to endgame |
| Gallery | Active look — change character avatar | Visual personalization, feels like "my" character |
| Chat photos | Full: neutral + pet + character selfies | Unlocked by milestone, but requires premium tier |
| Stickers | All 12 | — |

### Memory Gating — How It Works

This is the most nuanced part. Memory must feel real on free tier while creating genuine upgrade motivation.

#### Free: Short-Term Memory (15 facts)

The `extract-memory` Edge Function works identically for free and premium — it extracts facts from every conversation. The difference is **storage capacity**.

```typescript
// In extract-memory Edge Function, after extracting new facts:

const MAX_FREE_MEMORIES = 15;

if (!user.isPremium) {
  const existingMemories = await getMemories(userId, characterId);

  if (existingMemories.length + newFacts.length > MAX_FREE_MEMORIES) {
    // Evict lowest-importance memories to make room
    const allMemories = [...existingMemories, ...newFacts]
      .sort((a, b) => b.importance - a.importance);

    const kept = allMemories.slice(0, MAX_FREE_MEMORIES);
    const evicted = allMemories.slice(MAX_FREE_MEMORIES);

    await deleteMemories(evicted.map(m => m.id));
    await upsertMemories(kept);
  }
}
// Premium: no eviction, all facts stored
```

**What 15 facts covers:** user's name, 2–3 preferences, 2–3 life facts, 2–3 recent conversation topics, 2–3 emotional moments. Enough for 2–3 weeks of daily chatting. After that, older facts start getting evicted by newer ones.

**What the user notices:** early on, nothing — 15 facts is plenty. After a month, the character starts "forgetting" older things. User mentions something from weeks ago, character doesn't reference it. This is the natural paywall trigger.

#### Premium: Full Memory (Unlimited)

All facts stored permanently. The character remembers everything — a conversation from month 1 can surface in month 6. This creates the deep "she really knows me" feeling that is the entire product promise.

#### Paywall Nudge

When a memory is evicted (free tier), the system flags it. If the character *could have* referenced that memory but can't (because it was evicted), a soft nudge appears **in-chat, max once per 3 days:**

```
┌────────────────────────────────────────────┐
│  💭 Sofia's memory is limited on Free.     │
│  Upgrade so she never forgets your          │
│  conversations.                             │
│                                             │
│  [Upgrade]              [Maybe later]       │
└────────────────────────────────────────────┘
```

This is powerful because it triggers at exactly the moment the user *feels* the limitation — not randomly, not on a timer.

#### "What Sofia Remembers" Panel

On Character Profile, the memory panel shows different states:

**Free user:**
```
What Sofia remembers (12 of 15)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• Your name is Alex
• You love Japanese food
• You work in tech
• You recently moved apartments
• ...
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
💭 12 of 15 memory slots used
   Upgrade for unlimited memory
```

**Premium user:**
```
What Sofia remembers (47 memories)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
• Your name is Alex
• You love Japanese food, especially ramen
• You work in tech as a designer
• ...47 items, no limit...
```

The "12 of 15" counter is visible and creates gentle urgency — user sees slots filling up.

### Character Limit Gating — How It Works

#### Free: 2 Active Conversations

Free users can browse all characters (important for discovery) but can only **start conversations** with 2. When they try to chat with a 3rd character:

```
┌────────────────────────────────────────────┐
│  🔒 You've reached your free limit         │
│                                            │
│  You're chatting with Sofia and Marcus.    │
│  Upgrade to Persona+ to unlock all         │
│  companions.                               │
│                                            │
│  [Upgrade to Persona+]    [Go back]        │
└────────────────────────────────────────────┘
```

**Implementation:**

```sql
-- Check before creating new conversation:
SELECT COUNT(DISTINCT character_id) as active_characters
FROM relationship_levels
WHERE user_id = $1 AND is_active = true;

-- Free: max 2, Premium: unlimited
```

**Why 2 not 1:** with 1 character, the user can't compare — they don't know if they'd prefer a different personality. With 2, they experience variety and want more. "Sofia is great but I also want to try Nadia" — that's the conversion moment.

**Why 2 not 3:** at 3 of 6, the user has half the catalog for free. Too generous. 2 of 6 means they're always seeing characters they *can't* talk to on the Browse screen.

#### Downgrade Handling

If a premium user cancels and drops to free with 4 active characters:

- All conversations remain visible in Chats list
- User can **read** old messages with all characters
- User can only **send new messages** to their 2 most recent characters
- Other characters show: "Resubscribe to continue chatting with Kai"
- No data is deleted — memory and progress preserved

### Pricing Strategy

#### Launch Price: $14.99/mo

| Factor | Consideration |
|---|---|
| Competitor range | Replika €5–7, Character.AI €10, Nomi.ai $12 |
| Value positioning | Higher quality (Sonnet), deeper memory, unique progression system |
| Cost per user | Sonnet at unlimited messages: ~$2–5/mo depending on usage |
| Target margin | 60–70% after AI costs + Apple's 15% |

$14.99 positions Persona AI as premium — better than competitors, priced to match. This is the starting point, not the final answer.

#### Price Testing Plan

App Store Connect allows price changes without app update. Test sequence:

| Week | Price | What to measure |
|---|---|---|
| 1–4 | $14.99/mo | Baseline conversion rate |
| 5–8 | $19.99/mo | Does conversion drop proportionally? |
| 9–12 | $14.99/mo + annual $99.99 (44% savings) | Annual uptake rate |

If $19.99 retains >70% of $14.99 conversion rate, keep it — revenue per user is higher.

#### Introductory Offer

Following Replika's model (visible in screenshots): **-30% for first year.** €14.99/mo → annual plan at $119.88 $83.99/year ($7/mo effective). This locks in early adopters and creates sunk-cost retention.

Apple supports introductory offers natively — configure in App Store Connect, no code changes needed. RevenueCat handles display and eligibility automatically.

### When to Add Third Tier

**Persona Ultra ($24.99/mo)** appears in Phase 2 when these features exist:

| Feature | Phase |
|---|---|
| AI outfit generation in chat | Phase 2 |
| Voice messages (ElevenLabs) | Phase 2 |
| Video selfies / animated photos | Phase 2–3 |
| Custom character creation | Phase 3 |
| Priority response time | Phase 2 |
| NSFW content (if applicable, behind age gate) | Phase 2–3 |

Until then, two tiers keep it clean.

### Summary: What Each Tier Gets Across All Systems

| System | Free | Persona+ |
|---|---|---|
| **Characters** | 2 active | All |
| **Messages** | 30/day | Unlimited |
| **AI Model** | Haiku | Sonnet |
| **Memory** | 15 facts (eviction) | Unlimited |
| **Level cap** | 25 | 100 |
| **Relationship paths** | All 3 | All 3 |
| **Milestones & hints** | Up to Level 25 | Full progression |
| **Gallery** | View + unlock | View + unlock + active look |
| **Chat photos: neutral** | ✅ | ✅ |
| **Chat photos: pet** | ✅ (after Level 7) | ✅ (after Level 7) |
| **Chat photos: selfie** | ❌ | ✅ (after milestone) |
| **Stickers** | 6 free | All 12 |
| **Push notifications** | ✅ | ✅ |
| **AI outfit generation** | — | Phase 2 (Ultra tier) |

---

## 7. Summary of Changes to Existing Systems

### game_systems.md Updates Required

| System | Change |
|---|---|
| System 1: Relationship Levels | Replace XP table with multi-signal XP sources + daily cap |
| System 2: Milestones | Replace single table with per-path milestone tables + hints |
| System 4: Relationship Type | Update path switching to reset XP (save old progress in DB) |
| System 6: Free vs Premium | Replace with 2-tier model (Free / Persona+), add memory gating, character limits, model tier |
| System 7: Character Profile | Add gallery section, milestone progression with hints, memory panel |
| System 8: Photo Sharing | Add character-initiated photos section (neutral, pet, selfie tiers) |
| System 6: Free vs Premium | Replace with new tier structure (Free/Persona+), memory gating, character limits |

### Schema Changes

| Table | Change |
|---|---|
| `relationship_levels` | Add `is_active`, change UNIQUE to include `relationship_type`, add `active_look_image_id` |
| `gallery_unlocks` | New table |
| `character_memories` | Add eviction logic for free tier (keep top 15 by importance) |
| `user_subscriptions` | Track tier (free/plus), used by all gating checks |

### New Character Data

| File | Content |
|---|---|
| `gallery/` | 8–12 images per character per path (~30 total) |
| `gallery_manifest.json` | Tier definitions, unlock levels, image metadata |
| `neutral_photos/` | 10–15 character-specific neutral photos (no face) |
| `pet_photos/` | 5–8 pet photos (for characters with pets) |
| `selfie_photos/` | 15–20 character face photos (level-gated) |
| `chat_photos_manifest.json` | Combined manifest: neutral + pet + selfie, with time/mood/type tags |
| `shared/neutral_photos/` | 15–20 universal neutral photos (shared across characters) |
| `milestones_romance.json` | Romance path milestones + hints |
| `milestones_friendship.json` | Friendship path milestones + hints |
| `milestones_mentor.json` | Mentor path milestones + hints |

### Content Production Estimate

Per character:
- Gallery images: ~30 (10 per path) — LoRA generation, ~$0.60
- Character-specific neutral photos: ~10–15 — LoRA generation (no face), ~$0.30
- Pet photos (if applicable): ~5–8 — standard generation, ~$0.15
- Character selfie photos: ~15–20 — LoRA generation, ~$0.40
- Milestone definitions: 3 JSON files — manual authoring
- Photo manifest: 1 JSON file — manual authoring

Per character total: ~60–70 images (~$1.45) + 4 JSON files

Universal neutral photos (shared): ~15–20 images (~$0.50, one-time)

For 6 characters: ~400 images (~$9.20 total) + 24 JSON files + 1 shared set.

Pet photos for 4 characters (Sofia/Marcus/Kai/Nadia): ~24 photos ($0.60).

---

## 8. What This Does NOT Change

- **Chat streaming / Realtime** — unchanged
- **Content filter** — unchanged (but needs to cover character-initiated photos too)
- **Core navigation / routing** — unchanged
- **Push notifications** — unchanged (but "miss you" notification could include character photo in future)
- **RevenueCat integration** — unchanged, just new product IDs for Persona+ tier
- **Supabase Auth** — unchanged
- **Edge Function architecture** — unchanged (extract-memory gets additional fields, send-message gets photo logic)

---

## 9. Open Questions for Implementation

1. **Milestone JSON authoring** — who writes the milestone hints for each path × character? This is content work, not engineering. Need 18 files (3 paths × 6 characters). Partner handles?

2. **Gallery image generation pipeline** — batch generate via LoRA or commission individually? Need consistent quality across 360 images.

3. **Casual photo frequency tuning** — 1–2 per session is the starting point. May need A/B testing to find optimal frequency that feels natural without being spammy.

4. **XP curve retuning** — multi-signal XP changes the earning rate. Need to verify pacing with real conversation data before launch. Consider a `level_config.json` that's remotely updateable without app store deploy.

5. **Gallery images for path switching** — if user was on romance Level 30 (tier 2 unlocked), switches to friendship Level 1, do they see the romance gallery images they already unlocked? Recommendation: yes, gallery unlocks are permanent. But active look can only be set from current path's images.

6. **Pet personality in system prompt** — should pet data (name, personality, species) be part of the base system prompt from Level 1 (so character can mention pet in conversation before photos unlock)? Recommendation: yes — character talks about Luna from the start, but only sends *photos* at Level 7. This makes the photo unlock feel like a natural next step.

7. **Memory eviction UX** — when a free user's fact gets evicted, should there be any visible indication? Current design: invisible eviction + in-chat nudge max 1x per 3 days. Alternative: show "memory full" indicator on profile with the 12/15 counter.

8. **Pricing A/B test infrastructure** — RemoteConfig (Firebase) or RevenueCat's Offerings for price testing? RevenueCat Offerings is simpler (price variants without code changes). Recommendation: RevenueCat Offerings.

9. **Character selfie gating** — current design requires premium + milestone. Should free users at Level 15+ (romance) ever see character selfies? Recommendation: no — selfies are the killer premium feature. Free users see the milestone "Butterflies — 🖼" but hitting it triggers upgrade prompt instead of photo.

7. **Memory eviction algorithm** — when free user hits 15-fact limit, which fact gets evicted? Options: (a) oldest by timestamp, (b) lowest importance score, (c) least-referenced in recent conversations. Recommendation: (b) importance score — keeps "name is Alex" (high importance) while evicting "mentioned rain last Tuesday" (low importance).

8. **Pricing A/B test infrastructure** — RevenueCat supports remote price testing via Offerings. Need to decide: test price on paywall screen only, or also test which features are gated? Recommendation: start with price-only tests ($14.99 vs $19.99), feature gating changes are too risky for early stage.

9. **Character selfie gating** — current design: free users never get character selfies in chat, only premium. Alternative: free users get selfies after milestone too, but limited (1 per week vs unlimited for premium). The risk with full block is that free users never see the character's face in chat, which may reduce attachment. Needs testing.

10. **Downgrade grace period** — when premium user cancels, should there be a grace period (7 days) where they keep premium features? Apple handles subscription expiry automatically, but memory eviction (from unlimited → 15 facts) could be jarring if immediate. Recommendation: evict gradually — remove 2–3 lowest-importance facts per day until at 15, rather than mass-deleting on day 1.
