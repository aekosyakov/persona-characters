# Persona AI — Final Pricing & Limits (Deployed)

> Last updated: 2026-04-04

---

## Subscription Tiers

| | Free (Demo) | Plus (Decoy) | Pro (Target) ⭐ |
|---|---|---|---|
| **Price** | $0 | **$14.99/mo** | **$29.99/mo** |
| Messages | 30 TOTAL | 50/day | **Unlimited** |
| Photos | 1 TOTAL | 3/day | **10/day** |
| Chat with catalog chars | All | All | All |
| Create UGC characters | 1 (local only) | 5 (can publish) | **20** (can publish) |
| Watermark on photos | Yes | Yes | **No** |
| Voice & Calls | — | — | **✅** |
| Exclusive scenes | — | — | **✅** |
| Integrations | — | Basic | **All** |
| Proactive messages | — | ✅ | **✅** |

## Photo Packs (one-time, on top of subscription)

| Pack | Photos | Price |
|---|---|---|
| 10 Photos | 10 | $2.99 |
| 30 Photos | 30 | $6.99 |

## Annual Pricing

| Plan | Monthly | Annual | Savings |
|---|---|---|---|
| Plus | $14.99/mo | $99.99/yr ($8.33/mo) | 44% off |
| Pro | $29.99/mo | $199.99/yr ($16.67/mo) | 44% off |

---

## Server Limits (deployed in code)

```
chat_core.ts:
  MESSAGE_LIMITS = { free: 30, plus: 50, unlimited: 999999 }
  IMAGE_LIMITS   = { free: 1, plus: 3, unlimited: 10 }

generate-character/index.ts:
  UGC_LIMITS     = { free: 1, plus: 5, unlimited: 20 }
```

- Free messages = TOTAL lifetime (not daily reset)
- Free photos = TOTAL lifetime (1 demo photo)
- Free users: no character limit for chatting, only for UGC creation
- Free users: no proactive messages
- Demo photo auto-triggers at message 4-8

---

## What Client Needs to Update

### 1. Paywall/Offer Text (CRITICAL)

Current text shows old prices ($9.99/$19.99) and old limits (100 msgs, 10 photos).

**New Plus ($14.99/mo):**
```
Persona+                    $14.99/mo
✓ 50 messages / day
✓ 3 photos / day
✓ All catalog characters
✓ Create up to 5 characters
✓ Publish your characters
✓ All integrations
```

**New Pro ($29.99/mo) — mark as "Best choice":**
```
Persona Pro ⭐              $29.99/mo
✓ Unlimited messages
✓ 10 photos / day
✓ No watermark
✓ Create up to 20 characters
✓ Voice & Calls
✓ Exclusive scenes
✓ Priority new features
```

### 2. App Store / Google Play Products

Update IAP product prices:
- `persona_plus_monthly`: $9.99 → **$14.99**
- `persona_pro_monthly`: $19.99 → **$29.99**
- `persona_plus_yearly`: new, **$99.99/yr**
- `persona_pro_yearly`: new, **$199.99/yr**

### 3. Demo Countdown

Change from 15 to **30 messages**:
```dart
final remaining = 30 - totalMessagesSent;
```

### 4. Photo Limits Display

- Plus: show "X/3 photos today"
- Pro: show "X/10 photos today" (unchanged)
- Free: show "1 photo included" or nothing if used

### 5. Character Creation Gate

- Free: allow creation flow but block at "1 character created" limit
- Plus: allow up to 5, show publish button
- Pro: allow up to 20, show publish button
- Show "Upgrade to create more" when limit hit

### 6. Remove Old Character Chat Limit

Old behavior: free users limited to 3 characters for chatting.
**New: no limit.** Free users can chat with any catalog character.
Remove `character_limit` error handling if still present.

### 7. Hard Paywall (already implemented)

Server returns `demo_limit` error at message 30 (was 15).
Non-dismissible paywall with new prices and features.
```
