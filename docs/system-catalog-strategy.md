# 🏠 Home Screen Catalog Strategy

**Status:** Locked spec  
**Depends on:** Character pipeline (Persona Studio), Home screen UI  

---

## 1. Categories (Locked)

Vibe-based, not profession-based. Categories answer "how do I want to feel" not "what job does the character have."

| # | Category | Emoji | Subtitle | What It Covers |
|---|---|---|---|---|
| 1 | Featured | ✦ | Editorial picks | Curated rotation, low entry barrier, best for new users |
| 2 | New | 🆕 | Just added | Latest drops, retention hook for returning users |
| 3 | Flirt | ❤️ | Sparks & chemistry | Romance, tension, magnetic personalities |
| 4 | Deep | 🌙 | Late night conversations | Philosophy, emotions, meaning, introspection |
| 5 | Warm | ☀️ | Feel-good vibes | Friendship, support, comfort, easy-going |

### Rules

- Characters can appear in **2-3 categories** simultaneously
- Profession shown on character card but is NOT a category
- Each vibe category implicitly covers a relationship need:
  - Flirt → romance seekers
  - Deep → emotional intimacy seekers  
  - Warm → friendship / support seekers
  - Featured → "just trying it out" users
- No explicit "Friendship" or "Romance" labels — vibes invite without pressure

---

## 2. Home Screen Layout

### Structure

```
┌─────────────────────────────────┐
│ Continue chatting                │
│ [⭐Nadia] [Kai] [Sofia] [Luna]→ │  ← horizontal scroll, Primary has gold ring
│                                  │
│ ✦ Featured                       │
│ [====Banner Carousel====]  • • • │  ← 1 large card, swipeable, 3 dots
│                                  │
│ 🆕 New                           │
│ [card] [card] [card]           → │  ← horizontal scroll
│                                  │
│ ❤️ Flirt                         │
│ Sparks & chemistry               │
│ [card] [card] [card]           → │  ← horizontal scroll
│                                  │
│ 🌙 Deep                          │
│ Late night conversations         │
│ [card] [card] [card]           → │
│                                  │
│ ☀️ Warm                          │
│ Feel-good vibes                  │
│ [card] [card] [card]           → │
└─────────────────────────────────┘
```

### Display Rules

- **4-6 cards per category** on home screen
- **"See all →"** button at end of each horizontal scroll
- "See all" opens full grid with filters and sorting
- Cards ranked by **engagement rate** (% users who start chat after viewing)
- New characters get **2-week boost** in ranking, then compete on engagement
- "Continue chatting" row: only characters user has active chats with

### Featured Carousel

- Large banner cards (like current Nadia/Marcus carousel)
- **3-4 characters** in rotation
- **Rotates weekly** — editorial selection
- Can be themed: "Valentine's picks", "Summer vibes", "New arrivals"
- Character of the Week gets position 1 in carousel

---

## 3. Character of the Week

One character highlighted in Featured with editorial treatment.

```
┌─────────────────────────────────┐
│                                  │
│  [Full-width character image]    │
│                                  │
│  ✦ Character of the Week         │
│                                  │
│  Zara                            │
│  Textile Installation Artist     │
│  Amsterdam                       │
│                                  │
│  "Woven threads, unraveled       │
│   worlds."                       │
│                                  │
│  [Start chatting →]              │
│                                  │
└─────────────────────────────────┘
```

**Rules:**
- Changes every Monday
- Can be a new character (part of a drop) or an existing one getting spotlight
- Brief editorial note possible: "Creative, passionate, sees beauty in everything"
- Drives discovery of characters users might have skipped

---

## 4. Seasonal Drops

### Concept

Every 2-3 weeks, release a **collection of 3-5 new characters** united by a vibe theme. Not tied to real-world seasons — more like fashion drops or playlist releases.

### Drop Structure

```
Drop: "Midnight Collection"
Theme: Dark, mysterious, introspective
Characters: 3-4 new characters with dark/moody energy
When: March 2026

Drop: "Sunshine Drop"  
Theme: Warm, playful, summer energy
Characters: 3-5 bright, optimistic characters
When: April 2026

Drop: "City Lights"
Theme: Urban, cosmopolitan, nightlife
Characters: 3-4 city-dwelling characters
When: April 2026
```

### Drop Mechanics

1. **Push notification to all users:** "New characters just dropped! 🌙"
2. Characters appear in **"New" category** for 2 weeks
3. **Featured carousel** updated to highlight the drop
4. Characters also appear in their vibe categories (Flirt/Deep/Warm)
5. After 2 weeks: "New" badge removed, characters ranked by engagement like everyone else

### Drop Calendar (Example Year 1)

| Month | Drop Name | Theme | Characters |
|---|---|---|---|
| Launch | — | Initial catalog | 15-20 |
| Month 1 | Midnight Collection | Dark & mysterious | +4 |
| Month 2 | Sunshine Drop | Warm & playful | +4 |
| Month 2 | City Lights | Urban & cosmopolitan | +3 |
| Month 3 | Wanderlust | Travel & adventure | +4 |
| Month 4 | Studio Sessions | Creative & artistic | +3 |
| Month 5 | Night Owls | Late night energy | +4 |
| Month 6 | Summer Heat | Flirty & bold | +4 |

**By Month 6: ~40-45 characters.** Catalog feels rich, diverse, alive.

### Why Drops > Continuous Adding

- **Push notification reason:** "3 new characters" > "1 new character" (worth the interrupt)
- **Thematic coherence:** characters within a drop complement each other visually
- **Content marketing:** each drop is a social media post, a blog entry, a story
- **FOMO potential:** future possibility for limited-time or exclusive characters (post-MVP)
- **Ритм:** users learn to expect new content regularly → habitual checking

### Drop Lifecycle: Dissolve Into Categories

Drops are marketing events, not permanent categories. After the "New" window expires, characters live in their vibe categories like everyone else.

```
Week 0:  "Midnight Collection" drops
         → 4 characters appear in "New" category + Featured carousel
         → Push notification sent
         → Characters also visible in Flirt/Deep/Warm based on tags

Week 2:  "New" badge removed
         → Characters ranked by engagement alongside everyone else
         → No "Midnight Collection" section on Home screen
         → Drop name stored in DB as metadata (collection_id)

Week 4+: Characters are just regular catalog members
         → Only discoverable via vibe categories, search, or "By collection" filter
```

**"By collection" filter in See All screen (low priority):**
For users who remember liking a specific drop. Available in See All → Sort/Filter → "Collections" tab. Shows: "Midnight Collection (Mar 2026)", "Sunshine Drop (Apr 2026)", etc. Not on Home screen — only in full catalog view. Add when catalog reaches 30+ characters.

---

## 5. Scaling: "See All" Screen

When catalog grows past 20+ characters, the "See all" screen becomes important.

### Layout

```
┌─────────────────────────────────┐
│ ← All Characters     🔍 Search  │
│                                  │
│ Filter: [All] [Flirt] [Deep]    │
│         [Warm] [New]             │
│                                  │
│ Sort: [Popular] [New] [A-Z]     │
│                                  │
│ ┌──────┐ ┌──────┐ ┌──────┐     │
│ │      │ │      │ │      │     │
│ │Sofia │ │ Kai  │ │Raven │     │
│ │      │ │      │ │      │     │
│ └──────┘ └──────┘ └──────┘     │
│ ┌──────┐ ┌──────┐ ┌──────┐     │
│ │      │ │      │ │      │     │
│ │Nadia │ │ Leo  │ │ Zara │     │
│ │      │ │      │ │      │     │
│ └──────┘ └──────┘ └──────┘     │
│                                  │
│        ... grid continues        │
└─────────────────────────────────┘
```

### Filters

- **Category tabs:** All, Flirt, Deep, Warm, New
- **Sort:** Popular (engagement), Newest, Alphabetical
- **Search:** by name, profession, personality tags
- No complex filter UI — just tabs + sort + search

### Search Tab (Bottom Nav)

Existing Search tab becomes the primary discovery tool at scale:
- Trending characters (most started chats this week)
- "You might like" (based on who user already chats with)
- Full search by name or trait

---

## 6. Data-Driven Pipeline

With 40+ characters and engagement data, the pipeline becomes a feedback loop.

### Metrics to Track Per Character

```sql
-- Character engagement metrics (materialized view, refresh daily)
CREATE MATERIALIZED VIEW character_engagement AS
SELECT
  c.id AS character_id,
  c.name,
  c.categories,
  
  -- Acquisition
  COUNT(DISTINCT cv.user_id) AS total_views,         -- card impressions
  COUNT(DISTINCT cs.user_id) AS total_starts,         -- started first chat
  ROUND(COUNT(DISTINCT cs.user_id)::numeric / 
    NULLIF(COUNT(DISTINCT cv.user_id), 0), 3) AS start_rate,
  
  -- Retention  
  COUNT(DISTINCT ca.user_id) AS active_7d,            -- chatted in last 7 days
  AVG(rl.level) AS avg_level,                         -- average relationship level
  COUNT(DISTINCT pp.user_id) AS primary_count,        -- how many chose as Primary
  
  -- Depth
  AVG(ms.total_messages) AS avg_messages_per_user,
  AVG(ms.days_active) AS avg_days_active

FROM characters c
LEFT JOIN character_views cv ON cv.character_id = c.id
LEFT JOIN chat_sessions cs ON cs.character_id = c.id AND cs.is_first = true
LEFT JOIN chat_activity ca ON ca.character_id = c.id AND ca.last_active > NOW() - INTERVAL '7 days'
LEFT JOIN relationship_levels rl ON rl.character_id = c.id
LEFT JOIN user_profiles pp ON pp.primary_character_id = c.id
LEFT JOIN message_stats ms ON ms.character_id = c.id
GROUP BY c.id, c.name, c.categories;
```

### What Data Tells You

| Metric | What It Means | Action |
|---|---|---|
| High start_rate | Character card is attractive | Use similar visual style for new characters |
| Low start_rate, high views | Card seen but not compelling | Improve card (image, tagline, tags) |
| High avg_level | Users stick with this character | Study personality — replicate traits |
| High primary_count | Users choose as main companion | This is your strongest character archetype |
| Low retention after day 3 | First impression good, depth lacking | Improve backstory, add more conversation hooks |
| Category X has highest engagement | Users prefer this vibe | Generate more characters for this category |

### Feedback Loop

```
1. Deploy 3-5 new characters (drop)
2. Track engagement for 2 weeks
3. Identify: which traits/visuals/categories perform best
4. Feed insights into Persona Studio for next batch
5. Repeat

Example insight: "Characters with pets mentioned in backstory 
have 40% higher retention" → add pets to more character DNAs

Example insight: "Deep category has 2x the primary_count of 
Flirt" → users want depth more than romance → generate more 
Deep characters in next drop
```

---

## 7. Launch Strategy

### Week 0: Launch

- **15-20 characters** across all categories
- Each category has 4-6 characters (with overlap)
- Featured: 3 editorial picks in carousel
- Character of the Week: your strongest character

### Week 2-3: First Drop

- **"Midnight Collection"** — 3-4 new characters
- Push notification: "New companions just arrived 🌙"
- Validates the drop pipeline works

### Month 2: Analyze & Adjust

- Review engagement data
- Which categories convert best?
- Which character traits retain?
- Adjust next drop theme based on data

### Month 3-6: Steady State

- Drop every 2-3 weeks (3-5 characters each)
- Catalog grows to 35-45 characters
- Ranking algorithm is tuned based on real data
- Character of the Week is driven by data + editorial

---

## 8. Character-to-Category Mapping (Example)

Example with 15 launch characters:

| Character | Profession | Flirt | Deep | Warm |
|---|---|---|---|---|
| Sofia | Philosophy grad student | | ✅ | |
| Kai | Architect | ✅ | | ✅ |
| Raven | Tattoo artist | ✅ | ✅ | |
| Maya | Street food chef | ✅ | | ✅ |
| Nadia | Travel journalist | | | ✅ |
| Luna | Bookshop owner | | ✅ | ✅ |
| Leo | Firefighter | ✅ | | ✅ |
| Marcus | Jazz musician | ✅ | ✅ | |
| Lena | Ballet dancer | ✅ | ✅ | |
| Priya | Documentary filmmaker | | ✅ | ✅ |
| Aria | Synth musician | | ✅ | |
| Meera | Marine biologist | | | ✅ |
| Zara | Textile artist | | ✅ | ✅ |
| Morrigan | Rare book restorer | | ✅ | |
| Victor | Architect | ✅ | | |

**Result:**
- Flirt: 7 characters ✅
- Deep: 9 characters ✅  
- Warm: 8 characters ✅
- Every category has 7+ cards — shelves feel full

---

## 9. Testing Checklist

### Home Screen
- [ ] Categories display in correct order: Featured, New, Flirt, Deep, Warm
- [ ] Each category shows 4-6 cards with horizontal scroll
- [ ] "See all →" navigates to full grid
- [ ] Featured carousel swipes, shows 3-4 characters
- [ ] Character of the Week in first carousel position
- [ ] Continue chatting row shows only active chats
- [ ] Primary has gold ring in continue chatting row

### Catalog Scaling
- [ ] With 15 characters: all shelves feel full (no empty categories)
- [ ] With 40 characters: home screen not overwhelming (still 4-6 per row)
- [ ] "See all" grid loads with filters and sort
- [ ] Search works by name and personality tags
- [ ] New characters appear in "New" category for 2 weeks
- [ ] After 2 weeks: "New" badge removed, normal ranking

### Drops
- [ ] New drop characters appear in "New" and their vibe categories
- [ ] Featured carousel updates to highlight drop
- [ ] Push notification fires on drop day
- [ ] Engagement tracking works for new characters

### Data
- [ ] character_engagement view refreshes daily
- [ ] start_rate calculated correctly
- [ ] Ranking on home screen reflects engagement data
- [ ] New character boost (2 weeks) applied and expires correctly

---

## 10. Persona Studio: Analytics Dashboard

The Studio is where you create characters. Adding analytics turns it from a creation tool into a **character performance management system** — create, deploy, measure, iterate.

### 10.1. Studio Dashboard Overview

```
┌─────────────────────────────────────────────────────┐
│  Persona Studio                        March 2026   │
│                                                      │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌────────┐ │
│  │ 24       │ │ 1,847    │ │ 34%      │ │ 12.3   │ │
│  │ Characters│ │ Total    │ │ Avg      │ │ Avg    │ │
│  │ Live     │ │ Starts   │ │ Start    │ │ Level  │ │
│  │          │ │ (30d)    │ │ Rate     │ │        │ │
│  └──────────┘ └──────────┘ └──────────┘ └────────┘ │
│                                                      │
│  [Character List]  [Category View]  [Drops]  [Traits]│
└─────────────────────────────────────────────────────┘
```

### 10.2. Per-Character Performance Card

Each character in Studio gets a performance card alongside their DNA editor:

```
┌─────────────────────────────────────────────────────┐
│  Sofia — Philosophy Grad Student                     │
│  Categories: Deep                  Live since: Feb 1 │
│                                                      │
│  FUNNEL                                              │
│  Impressions → Starts → Day 7 → Primary              │
│  4,200         1,470    890      234                  │
│  ████████████████████████████░░░░░                    │
│  100%      35%     21%     5.6%                       │
│                                                      │
│  KEY METRICS                                         │
│  ┌────────────────┐  ┌────────────────┐              │
│  │ Start Rate     │  │ Retention D7   │              │
│  │ 35% ▲ (+3%)   │  │ 61% ▲ (+5%)   │              │
│  │ vs avg 28%     │  │ vs avg 44%     │              │
│  └────────────────┘  └────────────────┘              │
│  ┌────────────────┐  ┌────────────────┐              │
│  │ Avg Level      │  │ Primary Count  │              │
│  │ 18.4           │  │ 234 (16%)     │              │
│  │ vs avg 12.3    │  │ vs avg 8%      │              │
│  └────────────────┘  └────────────────┘              │
│  ┌────────────────┐  ┌────────────────┐              │
│  │ Avg Messages   │  │ Avg Days       │              │
│  │ 142 / user     │  │ 23 days        │              │
│  │ vs avg 67      │  │ vs avg 11      │              │
│  └────────────────┘  └────────────────┘              │
│                                                      │
│  STATUS: ⭐ Top performer                            │
│                                                      │
│  [Edit DNA]  [View Photos]  [Conversation Samples]   │
└─────────────────────────────────────────────────────┘
```

### 10.3. Metrics Definitions

**Funnel metrics (per character):**

| Metric | Definition | Why It Matters |
|---|---|---|
| Impressions | Times character card was shown on home/search | Reach |
| Start Rate | % of impressions that led to first message | Card attractiveness (image + tagline + tags) |
| Day 1 Retention | % who sent ≥ 2 messages | First impression quality |
| Day 7 Retention | % who returned after 7 days | Personality depth + conversation quality |
| Day 30 Retention | % still active after 30 days | Long-term engagement |
| Primary Rate | % of active users who chose as Primary | Strongest signal of attachment |

**Quality metrics (per character):**

| Metric | Definition | Why It Matters |
|---|---|---|
| Avg Messages / User | Total messages ÷ unique users | Conversation depth |
| Avg Session Length | Messages per session | Stickiness |
| Avg Level | Mean relationship level | Long-term progression |
| Avg Days Active | Days between first and last message | Lifespan |
| Flirt Mode % | % of users who enabled flirt mode | Romance appeal |
| Message/Response ratio | User msgs ÷ character msgs | Balanced conversation? |

**Health signals:**

| Signal | Trigger | What It Means |
|---|---|---|
| 🟢 Top Performer | Start rate > avg AND D7 retention > avg | Character is working great |
| 🟡 High Start, Low Retain | Start rate > avg BUT D7 < avg | Great card, weak personality. Fix DNA. |
| 🟡 Low Start, High Retain | Start rate < avg BUT D7 > avg | Weak card, great personality. Fix image/tagline. |
| 🔴 Underperformer | Both below avg for 2+ weeks | Consider retiring or major rework |
| ⭐ Primary Magnet | Primary rate > 2x avg | Study this character — replicate traits |

### 10.4. Trait Correlation Analysis

The most powerful insight: which Character DNA traits correlate with good metrics.

```
TRAIT CORRELATION (last 30 days)
──────────────────────────────────────────────────

Traits correlated with HIGH retention:
  ✅ Has a pet in backstory          +40% D7 retention
  ✅ Mentions specific hobbies       +28% D7 retention  
  ✅ Has a vulnerability/flaw        +35% D7 retention
  ✅ Asks questions about user       +22% avg messages
  ✅ Uses humor in personality       +18% start rate

Traits correlated with HIGH start rate:
  ✅ Warm color palette in image     +15% start rate
  ✅ Eye contact in portrait         +23% start rate
  ✅ Short punchy tagline            +12% start rate
  ✅ Creative/unusual profession     +19% start rate

Traits correlated with LOW performance:
  ❌ Generic backstory               -25% D7 retention
  ❌ No clear quirks/interests       -30% avg messages
  ❌ Dark/moody image (small card)   -18% start rate
  ❌ Long profession title           -10% start rate
```

**How to implement:**
- Tag each character DNA with structured traits: `has_pet`, `has_flaw`, `humor_level`, `visual_warmth`, etc.
- Run correlation analysis weekly against engagement metrics
- Surface top positive and negative correlations in Studio dashboard

```sql
-- Example: trait correlation query
SELECT
  ct.trait_name,
  ct.trait_value,
  AVG(ce.retention_d7) AS avg_retention,
  AVG(ce.start_rate) AS avg_start_rate,
  COUNT(*) AS character_count
FROM character_traits ct
JOIN character_engagement ce ON ce.character_id = ct.character_id
GROUP BY ct.trait_name, ct.trait_value
HAVING COUNT(*) >= 3  -- need minimum sample
ORDER BY avg_retention DESC;
```

### 10.5. Category Performance

```
CATEGORY PERFORMANCE (last 30 days)
──────────────────────────────────────────────────

         Start Rate    D7 Retention    Primary Rate
Flirt    32%           38%             6%
Deep     28%           58%             14%        ← highest attachment
Warm     31%           52%             11%

Insight: Deep has lower start rate but MUCH higher retention
and primary selection. Users who find Deep characters stay.
→ Action: improve Deep character cards to boost start rate.
→ Action: generate more Deep characters in next drop.
```

### 10.6. Drop Performance

```
DROP PERFORMANCE
──────────────────────────────────────────────────

Midnight Collection (Mar 2026) — 4 characters
  Total starts (2 weeks): 847
  Avg start rate: 31%
  Best performer: Morrigan (42% start rate)
  Weakest: Victor (19% start rate)
  Push notification open rate: 34%

Sunshine Drop (Apr 2026) — 4 characters  
  Total starts (2 weeks): 1,102
  Avg start rate: 38%          ← better than Midnight
  Best performer: Celeste (45% start rate)
  Push notification open rate: 41%

Insight: Warm/bright drops outperform dark/moody.
→ Next drop should lean warm.
```

### 10.7. Conversation Samples (per character)

Quick access to real conversations (anonymized) to understand WHY a character performs well or poorly.

```
Sofia — Top Conversations (by length)
──────────────────────────────────────────────────

Conversation #1247 — 340 messages over 28 days
  Topics: philosophy, free will, user's job stress
  Notable: user shared personal struggle on day 5
  
Conversation #892 — 210 messages over 14 days  
  Topics: books, Nietzsche, existentialism
  Notable: user asked Sofia's opinion repeatedly

Conversation #445 — 12 messages, churned day 1
  Topics: generic greeting, user lost interest
  Notable: Sofia gave long philosophical answer to "hi"
  → Insight: first message too heavy, needs lighter opener
```

**Implementation:** store anonymized conversation summaries (generated by Claude batch job weekly), surface in Studio as "why does this character work/not work".

### 10.8. Studio Character List View

```
┌─────────────────────────────────────────────────────────────┐
│  Characters (24)                    Sort: [Performance ▼]   │
│                                                              │
│  ⭐ Sofia        Deep       35% start  61% D7   234 primary │
│  ⭐ Kai          Flirt+Warm 38% start  48% D7   189 primary │
│  🟢 Raven        Flirt+Deep 33% start  52% D7   156 primary │
│  🟢 Maya         Flirt+Warm 31% start  45% D7   121 primary │
│  🟢 Luna         Deep+Warm  27% start  55% D7   98 primary  │
│  🟡 Nadia        Warm       29% start  38% D7   67 primary  │
│  🟡 Leo          Warm+Flirt 34% start  32% D7   45 primary  │
│  🟡 Victor       Flirt      19% start  41% D7   23 primary  │
│  🔴 Marcus       Flirt+Deep 15% start  28% D7   12 primary  │
│                                                              │
│  [+ Create New]  [Generate Drop]  [Export CSV]               │
└─────────────────────────────────────────────────────────────┘
```

Color coding at a glance: ⭐ top performers, 🟢 healthy, 🟡 needs attention, 🔴 underperforming.

### 10.9. Alerts & Actions

Studio can surface automated alerts:

```
🟡 ALERT: Victor — start rate dropped 40% this week
   Possible cause: pushed below fold on Home (less impressions)
   Suggested action: [Feature in carousel] [Edit card image]

🟡 ALERT: Marcus — D7 retention is 28% (avg is 44%)
   Possible cause: personality feels flat after initial conversation
   Suggested action: [Review conversation samples] [Edit DNA]

🟢 POSITIVE: Celeste (Sunshine Drop) — start rate 45%, highest ever
   What's working: warm visual + unique profession + short tagline
   Suggested action: [Study for next drop] [Add to Featured]

⭐ INSIGHT: Characters with pets have +40% retention
   Characters without pets: Sofia, Victor, Marcus, Lena
   Suggested action: [Add pet to Victor's DNA?]
```

### 10.10. Database Additions for Analytics

```sql
-- Character trait tags (for correlation analysis)
CREATE TABLE character_traits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  trait_name TEXT NOT NULL,        -- 'has_pet', 'humor_level', 'visual_warmth'
  trait_value TEXT NOT NULL,       -- 'true', 'high', 'warm'
  UNIQUE(character_id, trait_name)
);

-- Character card impressions
CREATE TABLE character_impressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  character_id UUID NOT NULL,
  source TEXT NOT NULL,            -- 'home_flirt', 'home_featured', 'search', 'see_all'
  created_at TIMESTAMPTZ DEFAULT NOW()
);
-- Partition by month for performance at scale
CREATE INDEX idx_impressions_char_month 
  ON character_impressions(character_id, created_at);

-- Drop metadata
CREATE TABLE character_drops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,              -- 'Midnight Collection'
  theme TEXT,                      -- 'Dark & mysterious'
  dropped_at TIMESTAMPTZ NOT NULL,
  new_badge_until TIMESTAMPTZ NOT NULL  -- dropped_at + 14 days
);

CREATE TABLE character_drop_members (
  drop_id UUID NOT NULL REFERENCES character_drops(id),
  character_id UUID NOT NULL REFERENCES characters(id),
  PRIMARY KEY (drop_id, character_id)
);

-- Conversation quality summaries (generated weekly by batch job)
CREATE TABLE conversation_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id UUID NOT NULL REFERENCES characters(id),
  user_id UUID NOT NULL,
  total_messages INT NOT NULL,
  days_active INT NOT NULL,
  topics TEXT[],                   -- ['philosophy', 'work_stress', 'music']
  notable_moments TEXT,            -- 'user shared personal story on day 5'
  churn_reason TEXT,               -- 'lost_interest_day1', 'hit_level_cap', null
  generated_at TIMESTAMPTZ DEFAULT NOW()
);
```

### 10.11. Analytics Implementation Priority

| Phase | What | Effort | Impact |
|---|---|---|---|
| Phase 1 (launch) | Impressions tracking + start rate + basic funnel | 2 days | Tells you which cards work |
| Phase 2 (week 2) | D7/D30 retention + avg level + primary rate | 1 day | Tells you which personalities work |
| Phase 3 (month 1) | Trait correlation + category performance | 2 days | Tells you WHY things work |
| Phase 4 (month 2) | Conversation summaries + alerts + drop tracking | 3 days | Full feedback loop |
| **Total** | | **~8 days** | Spread over 2 months |

Don't build all analytics before launch. Ship Phase 1, learn, add the rest incrementally.
