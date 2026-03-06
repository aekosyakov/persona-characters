# Epic: Flutter Client — Home Screen Catalog UI

**Source:** [system-catalog-strategy.md](./system-catalog-strategy.md)
**Owner:** Flutter team

---

## Phase 1 — Launch-critical

### 2.1 Home screen: Replace grid with category rows layout
- Replace current layout with horizontal-scroll category rows:
  - Continue chatting (active chats only)
  - Featured (banner carousel)
  - New (horizontal scroll)
  - Flirt — "Sparks & chemistry" (horizontal scroll)
  - Deep — "Late night conversations" (horizontal scroll)
  - Warm — "Feel-good vibes" (horizontal scroll)
- 4-6 cards per category, "See all" button at end
- Cards ranked by engagement rate (API-driven)
- New characters get 2-week boost in ranking
- **Blocked by:** Backend 1.1 (vibe categories)

### 2.2 Featured carousel + Character of the Week
- Large banner cards, swipeable, 3-4 characters
- Character of the Week in position 1:
  - Full-width image, badge, name/profession/location/quote
  - "Start chatting" CTA
- Dots indicator for carousel

### 2.3 "Continue chatting" row with Primary indicator
- Top of home screen, horizontal scroll of avatar circles
- Only characters with active chats
- Primary character has gold ring/border
- Tap navigates to chat
- Hidden if no active chats

---

## Phase 2 — Week 2

### 2.4 "See All" grid screen with filters and sort
- Opens from "See all" on any category row
- Filter tabs: All, Flirt, Deep, Warm, New
- Sort: Popular, Newest, A-Z
- Search by name and personality tags
- 3-column grid
- Pre-selected filter matches source row

### 2.5 Character card impression tracking
- Fire impression when card visible for 1+ seconds
- Source tags: home_flirt, home_deep, home_warm, home_featured, home_new, search, see_all
- Batch send to backend every 30s or on app background
- Deduplicate: 1 impression per character per session per source
- **Blocked by:** Backend 1.4 (impressions table)

### 2.6 "New" badge on character cards
- Show "NEW" badge on cards where `new_badge_until > now()`
- Works on home screen and "See All" grid
- Auto-disappears after drop window (server-driven timestamp)
- **Blocked by:** Backend 1.3 (drops table)

### 2.7 Drop notification support
- Push notification on new drop: "New characters just dropped!"
- Deep link opens home screen scrolled to "New" row
- Featured carousel auto-updated with drop characters
- **Blocked by:** Backend 1.3 (drops table)

---

## Phase 3 — Month 1+

### 2.8 Search tab improvements
- Trending characters (most started chats this week)
- "You might like" section (based on existing chats, similar categories)
- Full search by name or trait
- Results as character cards (same component as home screen)
- Implement when catalog reaches 20+
