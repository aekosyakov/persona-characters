# Photo Monetization — Server Plan v2

> Survival + Validation. Hard paywall + controlled demo.
> Cost per free user: $0.24 one-time. Not $4.78/month.

---

## Strategy Change: Demo, Not Freemium

Free tier is NOT ongoing free usage. It's a **15-message demo** with 1 photo.
After that — hard paywall. Pay or leave.

---

## Server Limits

```typescript
// Messages
export const MESSAGE_LIMITS: Record<string, number> = {
  free: 15,     // TOTAL, not per day. One-time demo.
  plus: 100,    // per day
  unlimited: 200, // per day (Pro)
};

// Photos
export const IMAGE_LIMITS: Record<string, number> = {
  free: 1,      // TOTAL. One wow-photo during demo.
  plus: 5,      // per day
  unlimited: 10, // per day (Pro)
};
```

### Key change: Free messages = TOTAL, not daily

Current `claim_daily_message` RPC resets daily. Need new behavior:
- Free tier: count TOTAL messages ever sent (not daily reset)
- Plus/Pro: keep daily reset as-is

---

## Migration: `00113_hard_paywall.sql`

```sql
-- Track total messages for free tier (demo mode)
-- Existing daily_message_usage resets daily — need lifetime counter
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS total_messages_sent INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS demo_photo_sent BOOLEAN DEFAULT FALSE;

-- Free tier message limit check
CREATE OR REPLACE FUNCTION check_free_message_limit(p_user_id UUID, p_limit INT)
RETURNS BOOLEAN AS $$
DECLARE
  v_total INT;
  v_tier TEXT;
BEGIN
  SELECT subscription_tier, total_messages_sent
  INTO v_tier, v_total
  FROM profiles WHERE id = p_user_id;

  -- Paid tiers use daily limits (existing behavior)
  IF v_tier != 'free' THEN RETURN TRUE; END IF;

  -- Free tier: check lifetime total
  IF v_total >= p_limit THEN RETURN FALSE; END IF;

  -- Increment
  UPDATE profiles SET total_messages_sent = total_messages_sent + 1
  WHERE id = p_user_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

---

## Changes to `chat_core.ts`

### 1. Message limit — free = total, not daily

In `prepareChat()`, replace daily limit check for free tier:

```typescript
if (tier === "free") {
  // Demo mode: 15 messages TOTAL, not per day
  const { data: canSend } = await supabase.rpc("check_free_message_limit", {
    p_user_id: req.userId,
    p_limit: 15,
  });
  if (!canSend) {
    throw new ChatCoreError(403, {
      error: "demo_limit",
      message: "Demo ended. Subscribe to continue.",
      total_sent: 15,
    });
  }
} else {
  // Plus/Pro: daily limit (existing behavior)
  const { data: claimed } = await supabase.rpc("claim_daily_message", { ... });
}
```

### 2. Photo limit — free = 1 total

```typescript
if (tier === "free") {
  // Check if demo photo already sent
  const { data: profile } = await supabase
    .from("profiles")
    .select("demo_photo_sent")
    .eq("id", req.userId)
    .single();

  if (profile?.demo_photo_sent) {
    imageQuotaRemaining = 0; // No more photos in demo
  } else {
    imageQuotaRemaining = 1;
  }
}
```

After free user's first photo generated:
```typescript
await supabase.from("profiles")
  .update({ demo_photo_sent: true })
  .eq("id", userId);
```

### 3. Demo photo trigger

At ~message 5, character automatically sends a WOW photo.
In system prompt for free tier, add:

```
## Demo Photo (FREE USER — message ~5)
If this is around the 5th message in your conversation, send an impressive photo
that showcases what you can do. Pick the most visually striking option:
- A beautiful view from your window
- Your pet doing something adorable
- You in an amazing setting

This is the user's ONLY free photo — make it count.
Use {{photo: type | vivid description}} or {{selfie: vivid description}}.
```

### 4. Paywall response

When free user hits limit, return structured error:

```typescript
// In ChatCoreError response:
{
  error: "demo_limit",
  type: "messages" | "photos",
  total_sent: 15,
  paywall: {
    plus_price: "$19.99/mo",
    pro_price: "$49.99/mo",
    plus_features: ["100 messages/day", "5 photos/day", "All characters"],
    pro_features: ["200 messages/day", "10 photos/day", "Voice & calls"],
  }
}
```

Client renders paywall sheet from this data.

---

## Photo Packs (count-based boosters)

Already implemented in migration 00112. Server support ready:
- `image_boosters.remaining_count` column exists
- `claim_pack_photo()` RPC exists
- `chat_core.ts` checks count-based boosters

### Pack definitions (for client IAP):

| Pack ID | Photos | Price |
|---|---|---|
| `photo_pack_10` | 10 | $2.99 |
| `photo_pack_30` | 30 | $6.99 |

### Purchase flow (server side):

```
1. Client completes IAP → sends receipt to server
2. Server validates receipt → creates image_booster:
   INSERT INTO image_boosters (user_id, remaining_count, pack_type)
   VALUES (userId, 10, 'photo_pack_10');
3. Next photo request → claim_pack_photo() deducts from count
```

---

## Photo Analytics

Already deployed (migration 00112):
- `photo_generation_log` table — every generation logged
- `photo_type`, `trigger`, `tier`, `quota_remaining`
- `get_photo_stats()` RPC for dashboard

---

## Share Metadata

Already deployed. Every photo message includes:

```json
{
  "share_data": {
    "character_id": "lena",
    "tagline": "sent me this today",
    "cta": "Create your own AI friend",
    "app_url": "https://persona.ai"
  },
  "watermark": true
}
```

`watermark: true` for free tier, `false` for paid.

---

## Proactive Messages — Free Tier

Free users (demo) should NOT get proactive messages.
- They have 15 messages total — don't waste them on bot-initiated messages
- Proactive only for Plus/Pro

In `scheduled-messages/index.ts`, add tier check:
```typescript
if ((profile.subscription_tier ?? "free") === "free") {
  continue; // No proactive for demo users
}
```

---

## Implementation Priority

| # | Task | Effort |
|---|---|---|
| 1 | Migration 00113: total_messages_sent, demo_photo_sent | 30 min |
| 2 | chat_core.ts: free = total limit, not daily | 1 hour |
| 3 | chat_core.ts: demo photo trigger at msg ~5 | 30 min |
| 4 | chat_core.ts: structured paywall error response | 30 min |
| 5 | scheduled-messages: skip free tier | 10 min |
| 6 | Update IMAGE_LIMITS and MESSAGE_LIMITS | 10 min |

---

## Safety Math

| Scenario | Cost |
|---|---|
| 1,000 demo users (15 msgs + 1 photo each) | **$240** |
| 5,000 demo users | **$1,200** |
| 8,000 demo users (budget limit) | **$1,920** |
| 10,000 demo users | $2,400 ⚠️ |

**Safe up to ~8,000 demo users on $2K budget with zero conversion.**

With 3% conversion at 1,000 users:
- 30 Plus × $19.99 = $600 revenue
- 30 × $13.12 cost = $394
- 970 demo × $0.24 = $233
- **Net: -$27 (break-even)**
