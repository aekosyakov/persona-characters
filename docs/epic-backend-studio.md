# Epic: Backend + Persona Studio — Catalog Strategy

**Source:** [system-catalog-strategy.md](./system-catalog-strategy.md)
**Owner:** Claude (Studio), Team (DB/Edge Functions)

---

## Phase 1 — Launch-critical

### 1.1 Migrate categories from profession-based to vibe-based
- Replace current categories (arts, adventure, tech, flirt) with vibe-based: **featured, new, flirt, deep, warm**
- Update `characters/_shared/categories.json`
- Update all 24 character `profile.json` files — each character gets 2-3 vibe categories
- Update `generate_seed_sql.py` if it references old category IDs
- Migration: ensure `category` column on `characters` table accepts new values
- Regenerate `seed.sql`

### 1.3 Add character_drops tables
```sql
CREATE TABLE character_drops (name, theme, dropped_at, new_badge_until);
CREATE TABLE character_drop_members (drop_id, character_id);
```
- Seed existing 24 characters as "Launch" drop
- Pipeline/Studio: ability to create new drops (name, theme, select characters)
- `new_badge_until = dropped_at + 14 days`

### 1.9 Studio: Delete characters and hide from feed
- **Delete fully**: remove directory, character_order.json entry, DB + Storage
- **Hide from feed**: `"hidden": true` in profile.json, `visible = false` in DB
- Add `visible BOOLEAN DEFAULT true` column to characters table
- Confirmation dialog for both actions

### 1.10 Studio: Assign vibe categories + manage character order
- UI to tag each character with 2-3 vibe categories
- Featured = editorial pick (manual), New = automatic (drop date)
- Drag-and-drop or manual ordering within categories
- Character of the Week selector
- Updates profile.json + character_order.json, regenerates seed.sql

---

## Phase 2 — Week 2

### 1.4 Add character_impressions table
```sql
CREATE TABLE character_impressions (user_id, character_id, source, created_at);
CREATE INDEX idx_impressions_char_month ON character_impressions(character_id, created_at);
```
- RPC/endpoint for client to batch-insert impression events

### 1.5 Create character_engagement materialized view
- Aggregates: total_views, total_starts, start_rate, active_7d, avg_level, primary_count, avg_messages_per_user, avg_days_active
- pg_cron job to refresh daily
- **Blocked by:** 1.4

### 1.7 Studio: Save concept variations as favorites
- Heart/star toggle on concept cards in saved_concepts JSON
- `"favorited": true` field persisted in saved_concepts file
- "Generate all favorites" button runs pipeline for each
- Favorited count badge

### 1.8 Studio: Inline editing of concept variation fields
- Editable fields: name, profession, hair/eye color, age, personality traits, tagline
- Changes persist to saved_concepts JSON file
- Click-to-edit UX on concept cards

### 1.11 Studio: Analytics dashboard (Phase 1)
- Overview cards: characters live, total starts (30d), avg start rate, avg level
- Character list with health signals (star/green/yellow/red)
- Per-character funnel: impressions > starts > D7
- Sort by: performance, name, newest
- Data source: character_engagement materialized view
- **Blocked by:** 1.4, 1.5

---

## Phase 3 — Month 1+

### 1.2 Add character_traits table + seed traits
```sql
CREATE TABLE character_traits (character_id, trait_name, trait_value, UNIQUE(character_id, trait_name));
```
- Extract structured traits from character DNA: has_pet, has_flaw, humor_level, visual_warmth, etc.
- Trait correlation analysis query (weekly)
- Surface top positive/negative correlations in Studio

### 1.6 Add conversation_summaries table + batch generation
```sql
CREATE TABLE conversation_summaries (character_id, user_id, total_messages, days_active, topics, notable_moments, churn_reason);
```
- Weekly batch edge function: find new conversations, summarize with Claude, store
- Surface in Studio as conversation samples per character
