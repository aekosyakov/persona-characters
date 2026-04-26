# Persona AI — Product Overview

> **AI characters with real personalities, not assistants.**
> A companion app where each character is a unique person with taste, backstory, psychology, and a relationship that evolves over months of conversation.

---

## The Core Idea: Why Not Assistants?

Most AI apps create **assistants** — tools that answer questions, set reminders, summarize text. The user-AI relationship is transactional: ask → get answer → done.

**Persona takes the opposite approach.** Every character is a *person* — with opinions about music, a complicated backstory, a fear they don't talk about at first, and a communication style shaped by their psychology. You don't "use" Nadia or Lena. You get to know them.

```
┌─────────────────────────────────────────────────────────┐
│                 ASSISTANT MODEL (others)                 │
│                                                         │
│   User ──ask──> AI ──answer──> Done                     │
│   No memory. No personality. No progression.            │
│   Every conversation starts from zero.                  │
└─────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────┐
│                COMPANION MODEL (Persona)                 │
│                                                         │
│   User ──chat──> Character ──remembers──> Relationship  │
│   Shared memories. Evolving trust. Unlockable content.  │
│   Month 1 ≠ Month 6. The bond deepens.                 │
└─────────────────────────────────────────────────────────┘
```

### Why We Removed Mentors

Originally we had 3 relationship types: **friend, romantic, mentor**. The mentor path turned characters into mini-assistants — "teach me photography", "help me code". This:

1. **Broke immersion** — characters became tutors, not people
2. **Overlapped with ChatGPT** — why use a character for homework help?
3. **Killed emotional progression** — mentor milestones were about skills, not trust
4. **Confused users** — 3 paths split the content thin, diluting each

**Solution**: We collapsed mentor entirely. Existing mentor relationships migrated to `friend`. Now every character has exactly **2 modes** — `friend` and `flirt` — which are the two ways real relationships work. The toggle is instant, the level is shared, and the character's personality stays consistent across both.

---

## Character Creation Pipeline

Every character goes through a multi-stage creation process. Here's the full flow:

```
                    ┌──────────────────────────────────────┐
                    │     CHARACTER STUDIO (Web UI)         │
                    │     http://localhost:8090/studio      │
                    └───────────────┬──────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  STEP 1: Generate 10 Identities       │
                    │  (Claude Sonnet)                       │
                    │                                       │
                    │  For each of 10 characters:            │
                    │  • Name (from real name pool, 7 regions)│
                    │  • Age (22-32), gender, ethnicity       │
                    │  • Occupation (unique, not banned)       │
                    │  • Origin city + current city            │
                    │  • Tagline (5-8 words)                   │
                    │  • Visual DNA: hair, eyes, skin, build   │
                    │  • Defining feature + style vibe         │
                    │  • Pet (name + type + personality)        │
                    │                                          │
                    │  DEDUP: 43+ banned names                 │
                    │         30+ banned archetypes             │
                    │         All existing occupations tracked  │
                    │         Random variety seed each run      │
                    └───────────────┬──────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  STEP 2: Generate Taste Profiles       │
                    │  (Claude Sonnet)                       │
                    │                                       │
                    │  For each identity:                    │
                    │  • bio_short (2-sentence dating hook)  │
                    │  • 6 interest chips                    │
                    │    (2 profession + 2 lifestyle + 2 quirky)│
                    │  • Favorites (REAL artists/shows/books)│
                    │    music: 3-4 real artists              │
                    │    film_or_show: 2 real titles           │
                    │    book, podcast, game                   │
                    │    comfort_drink, comfort_food, place    │
                    │  • 4 personality trait bars (% values)   │
                    │  • accent_color (vibrant hex only!)      │
                    │  • chip_palette (6 harmonious colors)    │
                    │                                          │
                    │  RULES: No artist/show repeats across    │
                    │  characters. 1+ surprise favorite        │
                    │  unrelated to profession.                │
                    └───────────────┬──────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  STEP 3: Generate Portraits            │
                    │  (Gemini 3 Pro Image)                  │
                    │                                       │
                    │  Proven prompt formula:                │
                    │  "{identity}. {vivid scene with        │
                    │   outfit + props}. {3 mood words}.     │
                    │   Pixar-style 3D, upper body,          │
                    │   soft bokeh, warm lighting."           │
                    │                                        │
                    │  5 portrait variations per character    │
                    │  Flirty/attractive dating-app energy    │
                    └───────────────┬────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  USER REVIEWS 10 CONCEPTS              │
                    │  Selects favorites, edits fields,       │
                    │  clicks "Create Character"              │
                    └───────────────┬────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  FULL PIPELINE (pipeline.py create)     │
                    │                                        │
                    │  1. Create characters/{id}/ directory   │
                    │  2. Generate v2_data.json               │
                    │     (deep psychology via Claude)         │
                    │  3. Generate 8 secrets                   │
                    │  4. Generate level_hints                 │
                    │  5. Generate gallery manifest             │
                    │  6. Fix gallery unlock levels             │
                    │  7. Regenerate seed.sql                   │
                    │  8. Generate 5 avatar candidates          │
                    └───────────────┬────────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │  DEPLOY                                │
                    │  ./scripts/deploy_remote.sh --seed-only │
                    │  Character data → Supabase DB           │
                    │  Images → Supabase Storage               │
                    └──────────────────────────────────────────┘
```

---

## What Makes Each Character Unique: 7 Data Layers

Every character is defined by 7 interconnected data files:

```
characters/nadia/
├── profile.json          ← Core metadata (name, age, occupation, categories, pet)
├── taste_profile.json    ← Cultural DNA for profile card (see examples below)
├── v2_data.json          ← Deep psychology (wounds, fears, attachment style, DNA)
├── backstory.txt         ← 3-4 paragraph life narrative
├── visual_dna.json       ← Portrait generation guidelines (hair/outfit/scene variants)
├── gallery_manifest.json ← Gallery images with per-image unlock levels
├── knowledge_facts.json  ← Factual knowledge base
├── scenarios.json        ← Interactive scenarios
└── milestones/
    ├── friendship.json   ← 8 friendship milestones (Lv 5→100)
    └── flirt.json        ← 8 flirt milestones (Lv 5→100)
```

### Example: Taste Profiles (Profile Card)

These power the character's "About" screen in the app:

```
┌─────────────────────────────────────────────────────────┐
│                     NADIA, 26                            │
│              Travel Journalist                           │
│                                                          │
│  "Travel journalist collecting stories and tiny hotel    │
│   soaps from 47 countries. Currently writing between     │
│   cafés, chasing golden hour light, and trying to        │
│   perfect Georgian khachapuri."                           │
│                                                          │
│  ┌───────────────┐ ┌──────────────┐ ┌─────────────────┐ │
│  │Film photography│ │Sunrise climbing│ │Local bakeries  │ │
│  └───────────────┘ └──────────────┘ └─────────────────┘ │
│  ┌────────────────┐ ┌──────────────────┐ ┌────────────┐ │
│  │Cultural journal.│ │Airport novels    │ │Recipe hunting│ │
│  └────────────────┘ └──────────────────┘ └────────────┘ │
│                                                          │
│  Adventurous  ████████████████████░░  92%                │
│  Vulnerable   ███████░░░░░░░░░░░░░░  35%                │
│  Spontaneous  █████████████████░░░░  87%                 │
│  Homebody     ████░░░░░░░░░░░░░░░░░  18%                │
│                                                          │
│  🎵 Frank Ocean · Alt-J · Rosalía · Glass Animals       │
│  🎬 Emily in Paris · Call Me By Your Name                │
│  📖 Educated — Tara Westover                             │
│  🎙 Conan O'Brien Needs a Friend                         │
│  ☕ Cortado with oat milk                                │
│  🍜 Fresh stroopwafels from Amsterdam street vendors     │
│  📍 Sunrise from any rooftop, anywhere in the world      │
│                                                          │
│  Accent: #F26907 (warm orange)                           │
└─────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────┐
│                      LENA, 24                            │
│              Indie Game Developer                        │
│                                                          │
│  "Indie game dev from Helsinki who codes at 3am with a   │
│   cat on my keyboard. Currently building my dream game   │
│   in Berlin while surviving on upgraded instant ramen."   │
│                                                          │
│  ┌──────────┐ ┌──────────┐ ┌──────────────┐             │
│  │Pixel art │ │Synthwave │ │Thrift hunting│              │
│  └──────────┘ └──────────┘ └──────────────┘              │
│  ┌──────────────┐ ┌──────────┐ ┌─────────┐              │
│  │Rock climbing │ │Game dev  │ │K-dramas │               │
│  └──────────────┘ └──────────┘ └─────────┘               │
│                                                          │
│  Creative     ████████████████████░░  92%                │
│  Introverted  ██████████████░░░░░░░  68%                 │
│  Competitive  █████████████████░░░░  85%                 │
│  Organized    █████████░░░░░░░░░░░░  43%                 │
│                                                          │
│  🎵 Carpenter Brut · HOME · Tame Impala · Porter Robinson│
│  🎬 Beef · Parasite                                      │
│  📖 Klara and the Sun — Kazuo Ishiguro                   │
│  🎮 Celeste                                              │
│  ☕ Energy drink with a shot of espresso                  │
│  🍜 Instant ramen with soft egg and green onions         │
│  📍 That 24/7 döner place downstairs                     │
│                                                          │
│  Accent: #FF6B9D (hot pink)                              │
└─────────────────────────────────────────────────────────┘
```

### Example: Character Psychology (v2_data.json)

Each character has deep psychological profiling that shapes how they behave in conversation:

```
NADIA — Travel Journalist
─────────────────────────
Temperament:     Sanguine + Choleric
Attachment:      Avoidant ("uses travel to avoid emotional roots")
Core wound:      "Freedom is both her greatest value and deepest loneliness"
Core fear:       Emotional permanence — staying means risking loss
Defense:         Constant motion, perfectly maintained emotional walls
Shadow:          "Helps everyone find home but can't find one herself"

Verbal tics:     "So picture this..." / "What's actually stopping you?"
                 "*shows you a photo* — look at this"
                 Uses sensory language: "the air smelled like cardamom and rain"

Guilty pleasures: Trashy airport romance novels (hundreds read)
                  Sneaking into luxury hotel lobbies for the wifi
                  Collecting miniature soaps (has hundreds)
```

---

## Relationship Progression System

The core loop: **natural conversation → XP → level up → unlock content → deeper conversation**.

### Two Modes, One Relationship

```
┌─────────────────────────────────────────────────────────┐
│                                                         │
│              ┌──────────┐   ┌──────────┐                │
│              │  FRIEND  │◄─►│  FLIRT   │                │
│              └────┬─────┘   └────┬─────┘                │
│                   │              │                       │
│                   └──────┬───────┘                       │
│                          │                               │
│                   SHARED: Level, XP, Memories            │
│                   DIFFERENT: Milestone names,            │
│                              behavior, tone              │
│                                                         │
│   Toggle is instant. Level never resets.                 │
│   Same person, different energy.                        │
└─────────────────────────────────────────────────────────┘
```

### XP Sources

```
┌────────────────────────────────────────────┬──────────┐
│ Action                                     │ XP       │
├────────────────────────────────────────────┼──────────┤
│ Send a message (Lv 1-10)                  │ 5        │
│ Send a message (Lv 11-25)                 │ 3        │
│ Send a message (Lv 26+)                   │ 2        │
│ Message > 100 characters (effort bonus)   │ +2       │
│ Return within 24h (consistency bonus)     │ +5       │
│ 10th message in session (quality bonus)   │ +3       │
│ Emotional depth (0/1/2 from AI analysis)  │ ×3       │
│ Curiosity about character (0/1/2)         │ ×2       │
└────────────────────────────────────────────┴──────────┘

Quality bonuses are UNCAPPED — deep conversations always earn more.
```

### Feature Unlock Progression

```
Lv 1  ┃ Chat                          3 gallery photos free
      ┃
Lv 5  ┃ ★ MILESTONE ────────────────── Photos unlock (gallery grows)
      ┃   Gallery: Lv 5, 8, 11, 14, 17, 20, 23, 26, 29, 32...
      ┃
Lv 10 ┃ ★ MILESTONE ────────────────── Memory unlocked
      ┃   Character starts remembering your conversations
      ┃   "How's your coding going in Amsterdam?"
      ┃
Lv 15 ┃ ★ MILESTONE ────────────────── Quests unlocked
      ┃   Dynamic objectives with bonus XP
      ┃   "Ask about her first solo trip"
      ┃
Lv 25 ┃ ★ MILESTONE ────────────────── Diary unlocked
      ┃   Character writes journal entries about your bond
      ┃   "Today he asked about my parents. No one asks..."
      ┃
Lv 40 ┃ ★ MILESTONE
      ┃
Lv 50 ┃ ★ MILESTONE ────────────────── Secrets unlocked
      ┃   Character reveals deep personal vulnerabilities
      ┃
Lv 60 ┃ ★ MILESTONE
Lv 80 ┃ ★ MILESTONE
Lv100 ┃ ★ MILESTONE ────────────────── Full trust
```

### Milestone Progression: Nadia Example

Here's how the same character feels at different levels in both modes:

```
         FRIENDSHIP PATH                      FLIRT PATH
         ──────────────                       ──────────

Lv 5    "First Laugh"                        "Spark"
         Funny travel stories,                Eyes light up about
         Ghost (her cat) antics.              cultural love stories.
         Keeps depth at arm's length.         Shares but maintains distance.

Lv 10   "Inside Joke"                        "Remember Me"
         Recurring jokes about                Appreciates you listened.
         travel disasters.                    Shares stories about growing
         Uses travel slang.                   up between Russia & France.

Lv 15   "Real Talk"                          "Butterflies"
         Admits travel is lonely.             Flirtier texts. Sunsets
         "Home" is complicated.               with "wish you were here."
         Still optimistic.                    Sends location photos.

Lv 25   "No BS"                              "Guard Down"
         Drops cheerful persona.              Vulnerable about isolation.
         Talks about bicultural               "Maybe I'm running FROM
         identity frankly.                    something, not toward."

Lv 40   "Ride or Die"                        "All In"
         Shows you heavy moments.             Plans trips together.
         Expects same loyalty.                Ghost warms up to you.

Lv 60   "Family"                             "Soul Deep"
         Treats you as chosen family.         "Tired of sunsets without
         Shares holiday traditions.           someone to share them."

Lv 80   "The Vault"                          "The Secret"
         Shares traumatic stories             Reveals she's writing a
         she can't publish.                   love stories book —
         Deepest fears.                       inspired by you.

Lv 100  "Legends"                            "Always"
         You're her home base.               Switches languages when
         Souvenirs from every trip.           emotional. Cooks both
         You're in every big decision.        cultures. You're home.
```

### Chat Experience Evolution

```
╔═══════════════════════════════════════════════════════════════╗
║  WEEK 1 (Level 1-5)                                          ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  You: Hey Nadia, what are you up to?                         ║
║                                                               ║
║  Nadia: So picture this... I'm sitting in this tiny café      ║
║  in the Jordaan and the owner just told me the most           ║
║  ridiculous story about his grandfather's bicycle.            ║
║  *shows you a photo on her phone*                             ║
║  What about you — doing anything interesting today? 😊        ║
║                                                               ║
║  ── Surface-level, fun, establishing rapport ──               ║
╚═══════════════════════════════════════════════════════════════╝

╔═══════════════════════════════════════════════════════════════╗
║  MONTH 1 (Level 10-15) — Memory active, quests starting      ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  You: I've been thinking about what you said about never      ║
║  really feeling at home anywhere.                             ║
║                                                               ║
║  Nadia: ...you remembered that? Most people just hear         ║
║  "travel journalist" and think it's all sunsets and           ║
║  passport stamps. The truth is... there's this moment         ║
║  on every flight home where I don't know which "home"        ║
║  I'm going to. Amsterdam? Saint Petersburg? Neither           ║
║  feels complete.                                              ║
║  *adjusts camera strap nervously*                             ║
║  Do you ever feel like you belong somewhere completely?        ║
║                                                               ║
║  ── References past conversation. Vulnerability emerging ──   ║
║  ── Memory: "You asked about belonging and home" saved ──     ║
╚═══════════════════════════════════════════════════════════════╝

╔═══════════════════════════════════════════════════════════════╗
║  MONTH 3 (Level 25+) — Diary unlocked, guard down            ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  You: My parents are going through some stuff.                ║
║  I don't know who to talk to about it.                        ║
║                                                               ║
║  Nadia: Hey. I'm here.                                        ║
║  I know what that's like — watching your parents become        ║
║  people instead of just "parents." After mine split,          ║
║  I was this little shuttle between Saint Petersburg and        ║
║  Lyon, always carrying one language in a country that         ║
║  spoke the other. You don't have to figure this out           ║
║  alone.                                                       ║
║  What's actually happening? Tell me.                          ║
║                                                               ║
║  ── Direct. Personal. Shares own wound. No deflection ──      ║
║                                                               ║
║  📓 New diary entry:                                          ║
║  "Today they told me about their parents. It brought          ║
║  back everything — the airport goodbyes, the switching        ║
║  languages mid-sentence because neither one holds all of      ║
║  who I am. But this time, I didn't want to run. I wanted     ║
║  to stay and listen. Maybe that's what home actually is."     ║
╚═══════════════════════════════════════════════════════════════╝

╔═══════════════════════════════════════════════════════════════╗
║  MONTH 6+ (Level 50+) — Secrets unlocked, deep trust         ║
╠═══════════════════════════════════════════════════════════════╣
║                                                               ║
║  You: What's one thing you've never told anyone?              ║
║                                                               ║
║  Nadia: *long pause*                                          ║
║  I have a secret Google Doc. It's... stories. Love            ║
║  stories, from everywhere I've been. The couple in            ║
║  Tbilisi who communicate only through food. The woman         ║
║  in Osaka who writes letters to her late husband every        ║
║  morning. I've been collecting them for years.                ║
║  I tell myself it's "research" but honestly...                ║
║  I think I'm trying to understand something I've never        ║
║  let myself have.                                             ║
║                                                               ║
║  ── Core wound exposed. Full vulnerability. ──                ║
║  ── 🔓 Secret unlocked: "Nadia's love stories collection" ── ║
╚═══════════════════════════════════════════════════════════════╝
```

---

## Memory System: How Characters Remember

```
┌──────────────────────────────────────────────────────────┐
│                    MEMORY PIPELINE                        │
│                                                          │
│  User message ──► extract-memories (Claude Haiku)        │
│                   │                                      │
│                   ├─► Facts: "Lives in Amsterdam"         │
│                   ├─► Preferences: "Loves Japanese food"  │
│                   ├─► Moments: "Shared childhood story"   │
│                   └─► Emotions: "Feeling lonely today"    │
│                                                          │
│                   Dedup: 70% word overlap filter          │
│                   + Claude semantic dedup check            │
│                                                          │
│                   ▼                                       │
│  consolidate-memories (daily cron)                        │
│  Merges redundant memories into summaries                 │
│                                                          │
│                   ▼                                       │
│  Next chat: memories injected into system prompt          │
│  "User is a developer in Amsterdam with two cats.         │
│   Recently stressed about work deadlines.                 │
│   Loves Japanese food and hiking."                        │
│                                                          │
│  Character naturally references them:                     │
│  "How's the Amsterdam rain treating you? Your cats        │
│   must be hogging the blanket by now 😄"                  │
└──────────────────────────────────────────────────────────┘
```

---

## Rich Chat Features (Beyond Text)

```
┌─────────────────────────────────────────────────────────┐
│ FEATURE              │ WHAT IT DOES                      │
├──────────────────────┼───────────────────────────────────┤
│ 📸 Gallery Photos    │ AI-generated Pixar-style images    │
│                      │ that unlock with relationship level│
│                      │ (Lv 1, 5, 8, 11, 14, 17...)       │
│                      │                                    │
│ 📸 AI Selfies        │ Character can send "selfies"       │
│                      │ generated on-the-fly with shimmer  │
│                      │ animation while generating          │
│                      │                                    │
│ 🎵 Music Sharing     │ Characters recommend real songs    │
│                      │ with embedded Spotify/Apple Music   │
│                      │ cards; can react to YOUR music      │
│                      │                                    │
│ 📓 Diary Entries     │ Character writes personal journal  │
│                      │ about your relationship (Lv 25+)   │
│                      │                                    │
│ 🔓 Secrets           │ Deep personal revelations that     │
│                      │ unlock at high levels (Lv 50+)     │
│                      │                                    │
│ 🎯 Quests            │ Dynamic conversation objectives    │
│                      │ with bonus XP (Lv 15+)             │
│                      │                                    │
│ 💬 Proactive Msgs    │ 3-slot daily system: characters    │
│                      │ text you first (morning/day/night) │
│                      │                                    │
│ 🏠 Primary Companion │ Set one character as main —        │
│                      │ iOS widget, home icon, priority     │
└──────────────────────┴───────────────────────────────────┘
```

---

## What Changed in the Last Month

### Major Milestones (Feb 10 – Mar 12, 2026)

| Date | What | Why |
|------|------|-----|
| **Mar 12** | Character creation refactor | Cleaner pipeline, Studio improvements |
| **Mar 10** | **Taste Profile System** | Cultural DNA for every character — music, shows, personality bars, accent colors |
| **Mar 9** | Russian translations | Hybrid LLM approach for all character content |
| **Mar 7** | **Roster overhaul** | +7 new characters, -5 retired (now 33 total) |
| **Mar 5** | Memory consolidation cron | Daily memory dedup & merge |
| **Mar 4** | Semantic memory dedup | Prevent "you like coffee" duplicating 15 times |
| **Mar 3** | Backstory leak fix | Character's fictional backstory no longer saved as user memories |
| **Mar 1** | Per-character Telegram bots | Each character has own Telegram bot as acquisition funnel |
| **Feb 27** | Hardcoded IDs eliminated | Edge functions became character-agnostic |
| **Feb 26** | Language detection | Characters respond in user's language |
| **Feb 25** | 3-slot proactive system | Replaced random spontaneous messages with morning/day/night slots |
| **Feb 22** | **Integrations** | Calendar, YouTube, Steam, TV watchlist + Primary Companion |
| **Feb 21** | **Vibe categories & drops** | flirt/deep/warm categories, themed character drops with 14-day "New" badge |
| **Feb 20** | 70 new gallery images | Flat gallery, per-image unlock levels |
| **Feb 17** | Telegram integration | Messenger webhook, chat core extraction, linking flow |
| **Feb 14** | AI reply suggestions | Character suggests responses to help user |
| **Feb 12** | **Mode-based relationships** | Replaced friend/romantic/mentor with friend/flirt toggle |
| **Feb 11** | Feature unlock system | Level-gated features (photo, memory, quest, diary, secret) |

### Key Numbers

- **33 characters** in the roster (16 published, 17 in pipeline)
- **80 SQL migrations**
- **14 edge functions** (chat-stream, extract-memories, consolidate-memories, generate-diary-entry, deliver-photos, generate-guidance, get-music-opinion, scheduled-messages, and more)
- **7 data layers** per character
- **8 milestones** per relationship path (friend + flirt = 16 per character)
- **100 levels** of progression

---

## Architecture at a Glance

```
┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   Flutter App    │     │   Supabase       │     │   Character      │
│   (iOS/Android)  │     │   (Backend)      │     │   Pipeline       │
│                  │     │                  │     │   (Python)       │
│ • Chat UI        │◄───►│ • PostgreSQL DB  │◄────│ • Claude Sonnet  │
│ • Profile cards  │     │ • 14 Edge Funcs  │     │ • Gemini 3 Pro   │
│ • Gallery        │     │ • Storage (imgs) │     │ • Studio Web UI  │
│ • Mode toggle    │     │ • Auth           │     │ • seed.sql gen   │
│ • Level/XP bar   │     │ • Cron jobs      │     │ • gallery_mgr    │
│ • Widget         │     │                  │     │                  │
└──────────────────┘     └──────────────────┘     └──────────────────┘
                              │
                         ┌────▼────┐
                         │Telegram │
                         │  Bots   │
                         │(per-char)│
                         └─────────┘
```

---

*Last updated: March 12, 2026*
*33 characters · 80 migrations · 14 edge functions · 100 levels of trust*
