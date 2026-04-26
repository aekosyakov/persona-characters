# Plan: Character System Overhaul

## Status: IN PROGRESS

## North Star

**The app = chat + photos + live context.** Everything else serves these three. No separate tabs for things that should happen inside the conversation.

Photos are the #1 engagement driver. Personality/voice is what makes chat worth returning to. Integrations provide live context that makes both better.

---

## Core Decisions

### 1. Unified Personality Types (6 types)
One system everywhere — creation, filters, badges, chat:
- **Supportive** — warm, gentle, encouraging
- **Intellectual** — contemplative, philosophical, nerdy
- **Mysterious** — artistic, storytelling, imagery
- **Chaotic** — energetic, mischievous, unpredictable
- **Provocative** — blunt, direct, sharp, challenging
- **Chill** — laid-back, minimal, vibes

### 2. Voice System
- **Curated characters**: fixed personality type + unique voice with concrete phrase examples (5-10 per character). Generic style picker BLOCKED (except premium voice packs).
- **UGC characters**: dynamic personality type, changeable in chat. Generic style examples used.
- **Premium voice packs** (Poet, Rapper, Anime, Lovecraftian, Gen Z, Film Noir, Royal Court): available as fun-layer for ALL characters (curated + UGC).

### 3. Flirty Mode Toggle — REMOVE from UI
- No more friend/flirt binary toggle
- Flirty is NOT a personality type — it's a base capability ALL characters have
- Every type flirts differently based on personality:
  - Provocative: "you think you can handle it? 😈" — challenges, teases
  - Chaotic: "OKAY FINE but if this leaks I'm blaming you 💀" — impulsive
  - Chill: "mmm sure... *sends* ...you're welcome 😌" — smooth
  - Intellectual: "anticipation is more powerful than the reveal... but fine"
  - Mysterious: "I shouldn't... *long pause* ...okay but only because it's you"
  - Supportive: "aww you want to see me? that's sweet 💛 here..."
- Character adapts to user's tone naturally — no toggle needed
- Each communication_block includes flirt-style examples alongside regular examples

### 4. Content Strategy — "Everything Happens in Chat"

#### KILL (separate UI, nobody uses)
| Feature | Current | Decision |
|---|---|---|
| **Diary tab** | AI-generated walls of text | REMOVE. Great writing but can't compete with photos. If diary returns — as visual "stories" (photo + short caption, like IG stories), not text walls |
| **Quests** | "Ask about pelmeni" (+5 XP) — homework, not gameplay | REMOVE current format. Quests should be photo-oriented if they return (see below) |
| **Milestones** | Already removed from UI | STAY REMOVED |

#### TRANSFORM (move from tabs into chat)
| Feature | Current | New |
|---|---|---|
| **Secrets** | Text in separate tab, gated by high levels (25-95) nobody reaches | Character reveals organically in chat when trust builds. No tab, no explicit level gate — personality system decides when |
| **Memories** | Separate tab showing what character remembers | Remove tab. Memory works invisibly — user discovers it when character references something from 2 weeks ago in conversation |

#### KEEP + DOUBLE DOWN
| Feature | Why |
|---|---|
| **Gallery/Stories** | Visual, browsable, unlock motivation |
| **Photo generation** | #1 engagement. Fast, cheap ($0.028), infinite variety |
| **Integration reactions** | Live context that makes chat feel alive — "ты третий час слушаешь Radiohead, всё ок?" |
| **Proactive messages** | Character writes first, pulls user back |

#### RETHINK: Levels & Photo Unlocks
Current problem: gallery photos unlock by level, but users can ask for ANY photo in chat regardless of level. Level-gated gallery feels pointless when chat generation is unlimited.

**Decision: A — Levels unlock new photo capabilities in chat**
- Lv 1: basic selfies, simple locations
- Higher levels unlock: new poses, exotic locations, outfit styles, art styles (anime, noir, watercolor), special scenes
- Photo popup picker grows as you level up — new categories/options appear
- Gallery stays as curated lookbook (pre-made high-quality images) — separate from dynamic generation
- This makes leveling feel rewarding AND ties directly to the #1 engagement feature

### 5. Profile Tabs Simplification
Current: Stories / Memories / Diary / Secrets (4 tabs)
Target: **Gallery** only (or Gallery + About with taste profile info)
- Secrets tab → removed (delivered in chat)
- Diary tab → removed (or becomes visual stories later)
- Memories tab → removed (works invisibly)

---

## Type Assignments (draft)

| Type | Characters |
|---|---|
| **Supportive** | Ivan, Jade, Mila, Leo, Tadashi, Ramon, Austin |
| **Intellectual** | Victor, Ren, Linh, Camille, Zion, Luna |
| **Mysterious** | Sofia, Carla, Marcus |
| **Chaotic** | Sasha, Yuki, Lena, Fiona, Yuna |
| **Provocative** | Raven, Liesel, Malika, Vesna, Meera, Petra, Nadia |
| **Chill** | Finn, Maya, Marko, Aria |

---

## Curated Character Review

For each character (batches of 5):
- [ ] Assign personality type (1 of 6)
- [ ] Write unique voice block with 5-10 example phrases in their actual voice
- [ ] Verify communication_block is specific, not generic
- [ ] Check gallery/images exist
- [ ] (Secrets stay in data files as character bible for the AI — just not as a user-facing tab)

### Characters Missing Core Data (9)
austin, barbora, carla, celia, lebo, linh, manon, suki — no milestones (ok since removed)
nathan — almost completely empty

---

## DB Changes Needed
- Add `personality_type` column to characters (enum: supportive, intellectual, mysterious, chaotic, provocative, chill)
- Update `mood_categories` → replace with personality_type
- Block generic style override for curated characters in chat_core.ts
- Hide flirty mode toggle in Flutter client
- Update voice_guides.ts to use personality_type directly

## Implementation Order
1. **Character review** — assign types, write unique voice blocks with examples
2. **DB migration** — personality_type column, data migration
3. **Backend** — chat_core.ts: block generic override for curated, secrets delivery in chat
4. **Flutter** — remove flirty toggle, remove Diary/Secrets/Memories tabs, simplify profile
5. **Flutter** — update style picker (curated: locked type + premium voices only; UGC: full picker)
6. **Flutter** — update Home/Explore filters to use personality_type
7. **Level system rethink** — what levels unlock (photo styles? presets? TBD)
