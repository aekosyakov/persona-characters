# Content Proactive Messages — Implementation Plan

## Context

Proactive messages currently are "social" — check-ins, memories, curiosity questions. Characters never bring anything *useful*. Users with all integrations connected (Music, YouTube, Calendar, Twitch, TV, Steam) never receive playlists, fun facts, TV digests, or live alerts. This makes integrations feel passive.

**Goal:** Characters proactively bring value — playlists, fun facts, TV digests, Twitch alerts, week previews. These SUPPLEMENT existing social messages (not replace).

**Budget change:** 0-2/day → 0-4/day (max 2 social + max 2 content).

---

## Phase 1: Infrastructure (M)

Split budget system, register new types, update safety caps.

### Migration `00114_content_proactive.sql`
- Add to `daily_proactive_plan`: `content_budget INT DEFAULT 0`, `content_send_times TIMESTAMPTZ[] DEFAULT '{}'`, `content_sent_count INT DEFAULT 0`
- Add to `proactive_message_log`: `message_category TEXT DEFAULT 'social' CHECK (IN ('social','content'))`
- Create `content_delivery_log(user_id, content_type, dedup_key, delivered_at)` — fine-grained content dedup
- Widen integration_type constraint: add 9 new types

### Config (`_shared/config.ts`)
- `CONTENT_DAILY_LIMIT: 1` (start conservative, raise to 2 later)
- `CONTENT_MIN_GAP_MS: 2h` (between content messages)
- `COMBINED_MIN_GAP_MS: 1h` (between any proactive)
- `CONTENT_MAX_TOKENS: 400`
- `CONTENT_ENABLED: true` (kill switch)
- Update `DAILY_LIMIT: 8`, `WEEKLY_LIMIT: 56`

### Daily Plan (`_shared/daily_plan.ts`)
- Add `rollContentBudget()` — separate engagement tiers for content
- Add `pickContentSendTimes()` — spaced from social times
- Update `isTimeToSend()` and `markSent()` to accept `category` param
- Content budget = 0 if user has no content-eligible integrations

### Proactive Resolver (`_shared/proactive_resolver.ts`)
- Add `resolveContentProactive()` — rate limits for content category
- Content always from primary character (no secondary)
- Log with `message_category: 'content'`

### New file: `_shared/content_triggers.ts`
```typescript
export interface ContentSignal {
  contentType: string;
  integrationType: string;
  priority: 3 | 4;
  hint: string;          // prompt for Claude
  dataKey: string;       // dedup key
  maxWords: number;      // 60-150 (longer than social's 25)
  maxTokens: number;     // 300-600
  requiresTrackTags: boolean;
}
export function buildContentQueue(input): ContentSignal[];
```

### New file: `_shared/content_prompts.ts`
- Content-specific Claude prompt builder
- No 25-word limit, uses signal.maxWords
- Formatting instructions for playlists ({{track:}} tags), digests (bullets)
- Different anti-repetition rules

### Scheduled Messages (`scheduled-messages/index.ts`)
- After social processing block, add content processing block
- Fetch Twitch + Steam contexts (currently not fetched in cron)
- Content generation → post-process track tags → store → push

---

## Phase 2: Music Content (L)

### Weekly Playlist
- **Trigger:** Monday, 8-12 local, has top_artists (≥3)
- **Dedup:** 1x/week (`playlist:week:YYYY-WNN`)
- **Output:** 5-8 tracks with {{track:Song - Artist}}, fun title
- **Priority:** P3
- **Max words:** 150, max tokens: 600

### Artist Fun Fact
- **Trigger:** is_playing=true, fresh <2h, now_playing exists
- **Dedup:** same artist 1x/7 days, max 1/day
- **Output:** Surprising fact about artist/song. Entertainment, not journalism.
- **Priority:** P4
- **Max words:** 60, max tokens: 300

### Late Night DJ
- **Trigger:** is_playing=true, hour 0-5
- **Dedup:** 1x/week
- **Output:** 5-6 atmospheric night tracks with {{track:}} tags
- **Priority:** P4
- **Quiet hours exception:** Must bypass 23-08 block (user demonstrably awake)
- **Max words:** 120, max tokens: 500

---

## Phase 3: TV Content (M)

### TV Weekly Digest
- **Trigger:** Sunday, 17-21 local, has shows with episodes this week
- **Dedup:** 1x/week (`tv_digest:week:YYYY-WNN`)
- **Output:** Shows with new episodes grouped by day, character's excitement
- **Priority:** P3
- **Max words:** 100, max tokens: 400
- **New helper:** `getUpcomingWeekEpisodes()` in tvmaze_context.ts

### Catch-up Nudge
- **Trigger:** User ≥3 episodes behind on a show
- **Dedup:** same show 1x/14 days
- **Output:** Gentle nudge without spoilers
- **Priority:** P4
- **Max words:** 40, max tokens: 200
- **New helper:** `calculateEpisodesBehind()` in tvmaze_context.ts

---

## Phase 4: Cross-Integration Content (L)

### Twitch Live Alert
- **Trigger:** Followed streamer live, game matches topGames or Steam games
- **Dedup:** same streamer 1x/24h, max 2 Twitch/day
- **Output:** Brief mention of who's live and what
- **Priority:** P3
- **Max words:** 40, max tokens: 200

### Free Evening Suggestion
- **Trigger:** calendar freeEveningToday=true, 15-18 local, cross-ref hit:
  - New TV episode + free evening → suggest show
  - No music today + has top_artists → suggest playlist
  - Twitch streamer live → suggest watching
- **Dedup:** max 2x/week
- **Priority:** P3
- **Max words:** 60, max tokens: 300

### Week Preview
- **Trigger:** Sunday, 17-21 local, calendar enabled
- **Dedup:** 1x/week
- **Output:** Next week summary — busy/light days, suggest hobby time
- **Priority:** P3
- **Max words:** 80, max tokens: 400
- **Requires:** Extend calendar fetch to 7 days (currently today+tomorrow)
- **New function:** `getCalendarWeekContext()` in google_calendar.ts

---

## Phase 5: Enhanced Prompts (S)

### YouTube Deep Dive (enhanced)
- Existing `youtube_topic` asks questions → new `youtube_deep_dive` shares facts
- Uses content budget, not social
- Character shares a specific fact as own discovery
- Max 1/day, 7-day cooldown per topic

---

## Dependency Graph

```
Phase 1 (Infrastructure)
  ├── Phase 2 (Music) ──┐
  ├── Phase 3 (TV) ─────┼── Phase 5 (Enhanced Prompts)
  └── Phase 4 (Cross) ──┘
```
Phases 2 & 3 can run in parallel.

## Key Files to Modify

| File | Changes |
|---|---|
| `_shared/config.ts` | Content limits, kill switch |
| `_shared/daily_plan.ts` | Content budget, send times |
| `_shared/proactive_resolver.ts` | Content rate limits |
| `scheduled-messages/index.ts` | Content processing block, fetch Twitch/Steam |
| `_shared/content_triggers.ts` | **NEW** — content signal queue |
| `_shared/content_prompts.ts` | **NEW** — content prompt builder |
| `_shared/tvmaze_context.ts` | Episode behind calc, weekly episodes |
| `_shared/google_calendar.ts` | Week-range fetch (Phase 4) |
| Migration `00114` | **NEW** — schema changes |

## Rollout Strategy

1. Deploy with `CONTENT_DAILY_LIMIT: 1` — one content message max per day
2. Monitor for 3-5 days — check quality, engagement, no spam complaints
3. Raise to `CONTENT_DAILY_LIMIT: 2`
4. Add new content types in phases

## Verification

After each phase:
1. Check `content_delivery_log` for new entries
2. Check `proactive_message_log` with `message_category = 'content'`
3. Read actual messages in `messages` table — verify quality
4. Confirm social messages still work (regression)
5. Check combined gap respected (no message clusters)
