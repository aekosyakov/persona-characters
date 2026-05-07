# Полный список наград Lv 1 → Lv 50

**Источник:** живой `rewards_catalog` на проде (`pgzailvadrtccrtnlspm`) + drip-правило из `_shared/credits_drip.ts` + xp_engine логика «нет каталожной награды → drip кредиты».

**Дата снимка:** 2026-05-04

Объединяет два механизма:
1. **Catalog rewards** — строки в `rewards_catalog` (photo_pack, mode_unlock, milestone_credits)
2. **Drip credits** — синтезируется на лету: каждый «пустой» уровень даёт 1/2/3 photo credits в зависимости от диапазона:
   - Lv 1-15 → +1 credit
   - Lv 16-30 → +2 credits
   - Lv 31-50 → +3 credits

Если на уровне есть catalog reward (кроме `milestone_credits`), drip **не начисляется** — каталожная награда сама и есть celebration.

---

## Free tier (большинство пользователей)

| Lv | Reward | Тип | Что получает | Источник |
|---:|---|---|---|---|
| 1 | Base Pack | photo_pack | стартовый пак фото | catalog |
| 2 | — | drip | +1 photo credit | drip |
| 3 | — | drip | +1 photo credit | drip |
| 4 | — | drip | +1 photo credit | drip |
| 5 | Night Pack | photo_pack | ночной пак | catalog |
| 6 | Poetic Mode | mode_unlock | поэтичный режим речи | catalog |
| 7 | — | drip | +1 photo credit | drip |
| 8 | — | drip | +1 photo credit | drip |
| 9 | — | drip | +1 photo credit | drip |
| 10 | Weather Pack | photo_pack | пак с погодой | catalog |
| 11 | Nerd Mode | mode_unlock | задротский режим | catalog |
| 12 | — | drip | +1 photo credit | drip |
| 13 | Style Pack | photo_pack | стилевой пак | catalog |
| 14 | — | drip | +1 photo credit | drip |
| 15 | — | drip | +1 photo credit | drip |
| 16 | Cozy Pack | photo_pack | уютный пак | catalog |
| 17 | — | drip | **+2 photo credits** ← перешли в band 16-30 | drip |
| 18 | Vampire Mode | mode_unlock | вампирский режим | catalog |
| 19 | Date Pack | photo_pack | свидание | catalog |
| 20 | — | drip | +2 photo credits | drip |
| 21 | — | drip | +2 photo credits | drip |
| 22 | Vibe Pack | photo_pack | вайбовый пак | catalog |
| 23 | — | drip | +2 photo credits | drip |
| 24 | — | drip | +2 photo credits | drip |
| 25 | Real Pack + **+15 photo credits** | photo_pack + milestone | реальный пак И milestone-бонус | catalog (оба) |
| 26 | — | drip | +2 photo credits | drip |
| 27 | — | drip | +2 photo credits | drip |
| 28 | Noir Mode + Active Pack | mode_unlock + photo_pack | нуар + активный пак | catalog (оба) |
| 29 | — | drip | +2 photo credits | drip |
| 30 | — | drip | +2 photo credits | drip |
| 31 | — | drip | **+3 photo credits** ← перешли в band 31-50 | drip |
| 32 | Daily Life Pack | photo_pack | повседневный пак | catalog |
| 33 | — | drip | +3 photo credits | drip |
| 34 | — | drip | +3 photo credits | drip |
| 35 | — | drip | +3 photo credits | drip |
| 36 | Party Pack | photo_pack | вечериночный пак | catalog |
| 37 | — | drip | +3 photo credits | drip |
| 38 | Samurai Mode | mode_unlock | самурайский режим | catalog |
| 39 | — | drip | +3 photo credits | drip |
| 40 | Cinematic Pack | photo_pack | кинематографичный пак | catalog |
| 41 | — | drip | +3 photo credits | drip |
| 42 | — | drip | +3 photo credits | drip |
| 43 | — | drip | +3 photo credits | drip |
| 44 | — | drip | +3 photo credits | drip |
| 45 | — | drip | +3 photo credits | drip |
| 46 | — | drip | +3 photo credits | drip |
| 47 | — | drip | +3 photo credits | drip |
| 48 | — | drip | +3 photo credits | drip |
| 49 | — | drip | +3 photo credits | drip |
| 50 | **+30 photo credits** | milestone | milestone-бонус | catalog |

---

## Tier-locked награды (только Lv 1, тиражируются с подпиской)

| Lv | Reward | Тип | Тир | Когда юзер видит |
|---:|---|---|---|---|
| 1 | Rockstar Mode | mode_unlock | **Plus** | сразу при апгрейде на Plus |
| 1 | Royalty Mode | mode_unlock | **Plus** | сразу при апгрейде на Plus |
| 1 | Astrology Mode | mode_unlock | **Pro** | сразу при апгрейде на Pro |

Эти три награды — единственные tier-gated на текущий момент. Все остальные free.

---

## Итог: сколько кредитов получит пользователь к Lv 50

### Free tier 1 → 50

**Drip (по эмпирическим уровням):**
- Lv 1-15: 9 пустых уровней × 1 = **9 credits**
- Lv 16-30: 9 пустых уровней × 2 = **18 credits**
- Lv 31-50: 15 пустых уровней × 3 = **45 credits**
- **Drip итого: 72 credits**

**Milestones:**
- Lv 25: +15 credits
- Lv 50: +30 credits
- **Milestones итого: 45 credits**

**ИТОГО Free tier 1 → 50: 117 photo credits.**

### Plus / Pro tier

Drip и milestones считаются одинаково для всех тиров (xp_engine не делает tier-checks на drip), поэтому Plus и Pro получают те же **117 кредитов** + дополнительно monthly grant из платной подписки + 2-3 unlocks модов на Lv 1.

---

## Что сейчас НЕ ИСПОЛЬЗУЕТСЯ (для справки)

В каталоге раньше были, сейчас удалены:
- `feature_photos_unlock` (Lv 5) — удалена в коммите `7c8a58b` (2026-05-04). Photos и так не были level-gated на функциональном уровне; запись в каталоге была чисто косметической.

---

## Reference

| Концепт | Файл |
|---|---|
| Источник catalog rewards | `characters/_shared/rewards_catalog.json` |
| Drip-правило | `supabase/functions/_shared/credits_drip.ts` |
| Drip-интеграция в level-up | `supabase/functions/_shared/xp_engine.ts:271-300` |
| Drip-сурфейс в Pulse feed | `supabase/functions/_shared/pulse.ts:fetchFeed` |
| Спец photo credits | `docs/superpowers/specs/2026-05-02-photo-credits-design.md` § 7 |
| Продуктовая Библия | `docs/persona-overview-v2.md` § 7 |
