# Photo System — Client Guide

## What Changed (Server)

- Daily limits replaced with **monthly** limits
- Free tier: 10 photos/month (was 1 lifetime)
- Plus: 100 photos/month (was 3/day)
- Pro: 250 photos/month (was 10/day)
- New RPC: `get_monthly_image_usage` (returns count for current month)
- New RPC: `claim_monthly_image` (atomic claim, called by server during chat)
- New RPC: `claim_booster_image` (claims from purchased pack)
- Packs still work via `image_boosters` table (same as before)

---

## 1. Photo Quota Display

### Chat Header

Replace daily counter with monthly:

```
Old: "Photos: 3 remaining"  (daily)
New: "Photos: 87 / 100"     (monthly)
```

Query:

```dart
final usage = await supabase.rpc('get_monthly_image_usage', params: {'p_user_id': userId});
final limit = tierLimits[tier]; // {free: 10, plus: 100, unlimited: 250}
final remaining = max(0, limit - (usage ?? 0));

// Also check booster packs
final booster = await supabase
  .from('image_boosters')
  .select('remaining_count')
  .eq('user_id', userId)
  .gt('remaining_count', 0)
  .maybeSingle();

final totalRemaining = remaining + (booster?.remaining_count ?? 0);
```

### Display Format

```
Has quota:     "Photos: 87 / 100"
Low quota:     "Photos: 3 / 100"  (orange)
Zero quota:    "Photos: 0 / 100"  (red)
Has pack too:  "Photos: 0 / 100 + 15 bonus"
```

---

## 2. Photo Menu (NEW)

### Overview

Camera button in chat opens a menu with 4 categories.
User taps subcategory -> sends message + hidden `photo_request` metadata.
Server forces photo generation using `scene_hint`.

### Request Format

When user taps a subcategory, send to `chat-stream`:

```json
{
  "content": "есть фото с пляжа?",
  "character_id": "lena",
  "photo_request": {
    "category": "selfie",
    "subcategory": "selfie_beach",
    "scene_hint": "at the beach, ocean behind, sunny"
  }
}
```

- `content` — localized user message, shown in chat as user's bubble
- `photo_request` — hidden metadata, NOT shown to user. Server uses it to force photo generation

### Categories & Subcategories

All categories and subcategories are **hardcoded** in the client. See `docs/photo-menu-api.md` for the full list.

| Category | Icon | Tier | Count |
|----------|------|------|-------|
| Selfie | camera | all | 20 subcategories |
| Outfit | shirt | all | 12 subcategories |
| Location | pin | all | 10 subcategories |
| Spicy | lock | plus/pro | 8 subcategories |

### Menu UX

- Camera button next to text input (all tiers, NOT just paid)
- On tap: show bottom sheet with 4 category tabs
- Each category shows **5-6 random** subcategories (not all at once)
- Spicy tab: show lock icon for free users, tap -> paywall
- On subcategory tap: insert localized `user_message` into chat + attach `photo_request`

### Localization

All labels and messages in ARB files:

```arb
// app_en.arb
"photoMenu_selfie_beach_label": "Beach photo",
"photoMenu_selfie_beach_message": "Can I see a beach photo?",

// app_ru.arb
"photoMenu_selfie_beach_label": "Фото с пляжа",
"photoMenu_selfie_beach_message": "есть фото с пляжа?",
```

`scene_hint` is always in English (server-side, not shown to user).

---

## 3. Out of Photos Sheet

### When quota = 0 and user requests photo

Replace old daily sheet:

```
Old:
  "Out of photos for today"
  "Daily limit resets at midnight"

New:
  "Out of photos this month"
  "Get more photos:"
```

### Sheet Content

```
  camera icon

  Out of photos this month

  Buy a Photo Pack:

  [ 10 Photos    $0.99 ]
  [ 25 Photos    $X.XX ]
  [ 50 Photos    $X.XX ]
  [ 100 Photos   $X.XX ]
  [ Unlimited    $X.XX ]

  Or upgrade your plan for more monthly photos
  [ See Plans ]
```

### When to Show

| Trigger | Action |
|---------|--------|
| User sends text asking for photo, quota=0 | Server returns no image, show sheet |
| User taps photo menu subcategory, quota=0 | Show sheet BEFORE sending message |
| `image_quota_remaining` in SSE `done` event = 0 | Update header counter |

**Check quota client-side before sending photo_request.** Don't waste a message.

---

## 4. Photo Packs (IAP)

### Products

| Product ID | Name | Photos | Price |
|------------|------|--------|-------|
| `photo_pack_10` | 10 Photos | 10 | $0.99 |
| `photo_pack_25` | 25 Photos | 25 | TBD |
| `photo_pack_50` | 50 Photos | 50 | TBD |
| `photo_pack_100` | 100 Photos | 100 | TBD |
| `photo_pack_unlimited` | Unlimited Photos | unlimited | TBD |

### Purchase Flow

1. User taps pack in sheet
2. IAP purchase via App Store / Google Play
3. On success, insert into `image_boosters`:

```dart
await supabase.from('image_boosters').insert({
  'user_id': userId,
  'booster_type': 'count',       // or 'time' for unlimited
  'remaining_count': packSize,   // 10, 25, 50, 100 (null for unlimited)
  'expires_at': null,            // null for count packs, timestamp for unlimited
  'iap_transaction_id': transactionId,
  'pack_type': 'photo_pack_10',  // product ID
});
```

For **unlimited** pack:
```dart
await supabase.from('image_boosters').insert({
  'user_id': userId,
  'booster_type': 'time',
  'remaining_count': null,
  'expires_at': DateTime.now().add(Duration(days: 1)).toIso8601String(), // or 7 days
  'iap_transaction_id': transactionId,
  'pack_type': 'photo_pack_unlimited',
});
```

### Pack Balance Display

Show in Settings and optionally in chat header:

```dart
final boosters = await supabase
  .from('image_boosters')
  .select('remaining_count, expires_at')
  .eq('user_id', userId)
  .or('remaining_count.gt.0,expires_at.gt.${DateTime.now().toIso8601String()}');

final packPhotos = boosters
  .where((b) => b['remaining_count'] != null)
  .fold<int>(0, (sum, b) => sum + (b['remaining_count'] as int));

final hasUnlimited = boosters.any((b) =>
  b['remaining_count'] == null &&
  DateTime.parse(b['expires_at']).isAfter(DateTime.now()));
```

---

## 5. Paywall Updates

### Subscription Tiers Display

```
Persona+ ($14.99/mo):
  - 50 messages / day
  - 100 photos / month        <-- was "3 photos / day"
  - All catalog characters
  - Create up to 5 characters
  - ...

Persona Pro ($29.99/mo):
  - Unlimited messages
  - 250 photos / month        <-- was "10 photos / day"
  - No watermark on photos
  - Create up to 20 characters
  - ...
```

---

## 6. SSE Response Fields (Reference)

The `done` event from `chat-stream` includes:

```json
{
  "type": "done",
  "image_generating": true,
  "image_quota_remaining": 87,
  "image_quota_limit": 100,
  ...
}
```

Then if image is generating:

```json
{"type": "image_ready", "image_url": "...", "generation_id": "..."}
```

or:

```json
{"type": "image_error", "error": "Image generation failed"}
```

`image_quota_remaining` and `image_quota_limit` are now **monthly** values.
Use these to update the header counter after each message.

---

## 7. Settings Page

```
SUBSCRIPTION
  Current plan: Persona+ ($14.99/mo)
  [Upgrade to Pro]

PHOTOS
  Monthly quota: 87 / 100 remaining
  Pack balance: 15 bonus photos
  [Buy Photo Pack]

  [Manage subscription] -> App Store
```

---

## Implementation Checklist

- [ ] Photo menu bottom sheet (4 categories, random subcategories)
- [ ] Send `photo_request` in chat-stream request body
- [ ] Monthly quota counter in chat header (replace daily)
- [ ] "Out of photos this month" sheet (replace daily)
- [ ] Photo pack IAP products (10, 25, 50, 100, unlimited)
- [ ] Insert `image_boosters` row on purchase
- [ ] Paywall text: "X photos / month" (not day)
- [ ] Settings: monthly quota + pack balance display
- [ ] Localize all photo menu labels/messages (ARB files)
- [ ] Check quota client-side before sending photo_request
- [ ] Spicy category: lock for free, paywall on tap
