import React, { useState } from 'react';

const COLORS = {
  bg: '#0d0d1a',
  card: 'rgba(255,255,255,0.04)',
  cardBorder: 'rgba(255,255,255,0.08)',
  cardExpanded: 'rgba(180,120,255,0.06)',
  cardExpandedBorder: 'rgba(180,120,255,0.4)',
  cardLocked: 'rgba(255,255,255,0.02)',
  cardSub: 'rgba(255,180,50,0.04)',
  cardSubBorder: 'rgba(255,180,50,0.3)',
  purple: '#b388ff',
  purpleDim: '#7c4dff',
  text: '#e0e0e0',
  textDim: '#888',
  textMuted: '#666',
  green: '#7ddb7d',
  gold: '#ffb432',
  pink: '#ff5078',
  chipSelfie: { bg: 'rgba(200,120,180,0.15)', border: 'rgba(200,120,180,0.25)', text: '#e8a0d0' },
  chipOutfit: { bg: 'rgba(160,120,220,0.15)', border: 'rgba(160,120,220,0.25)', text: '#c8a0f0' },
  chipPlace: { bg: 'rgba(80,160,200,0.15)', border: 'rgba(80,160,200,0.25)', text: '#80c8e8' },
  chipMood: { bg: 'rgba(200,160,60,0.15)', border: 'rgba(200,160,60,0.25)', text: '#e8c860' },
  chipSpicy: { bg: 'rgba(220,80,80,0.15)', border: 'rgba(220,80,80,0.25)', text: '#f0a0a0' },
};

const CHIP_COLORS = {
  selfie: COLORS.chipSelfie,
  outfit: COLORS.chipOutfit,
  place: COLORS.chipPlace,
  mood: COLORS.chipMood,
  spicy: COLORS.chipSpicy,
};

const USER_LEVEL = 14;
const USER_XP = 220;
const NEXT_LEVEL_XP = 350;
const IS_PLUS = true;

const PACKS = [
  {
    id: 'base', name: 'Base', emoji: '📸', level: 1, tier: 'base',
    meta: '16 photos',
    chips: [
      { emoji: '🪞', label: 'Mirror selfie', type: 'selfie' },
      { emoji: '😴', label: 'Just woke up', type: 'selfie' },
      { emoji: '☕', label: 'At a cafe', type: 'selfie' },
      { emoji: '🚗', label: 'In the car', type: 'selfie' },
      { emoji: '🏠', label: 'Cozy at home', type: 'selfie' },
      { emoji: '👀', label: "Today's outfit", type: 'outfit' },
      { emoji: '👕', label: 'Casual look', type: 'outfit' },
      { emoji: '🧸', label: 'Cozy look', type: 'outfit' },
      { emoji: '🛋', label: 'Home outfit', type: 'outfit' },
      { emoji: '🏠', label: 'My room', type: 'place' },
      { emoji: '💻', label: 'My desk', type: 'place' },
      { emoji: '🌇', label: 'Window view', type: 'place' },
      { emoji: '💛', label: 'Fav spot', type: 'place' },
      { emoji: '🥰', label: 'Feeling cute', type: 'mood' },
      { emoji: '😐', label: 'Bored', type: 'mood' },
      { emoji: '🕊', label: 'Soft mood', type: 'mood' },
    ],
  },
  {
    id: 'night', name: 'Night Pack', emoji: '🌙', level: 5, tier: 'xp',
    meta: '4 photos',
    chips: [
      { emoji: '🌙', label: 'Night out', type: 'selfie' },
      { emoji: '🌃', label: 'Late night selfie', type: 'selfie' },
      { emoji: '🌃', label: 'Street at night', type: 'place' },
      { emoji: '🌙', label: "Can't sleep", type: 'mood' },
    ],
  },
  {
    id: 'weather', name: 'Weather Pack', emoji: '🌧', level: 10, tier: 'xp',
    meta: '4 photos',
    chips: [
      { emoji: '🌧', label: 'In the rain', type: 'selfie' },
      { emoji: '🌅', label: 'Golden hour', type: 'selfie' },
      { emoji: '💨', label: 'Windy day', type: 'selfie' },
      { emoji: '🌧', label: 'Rainy mood', type: 'mood' },
    ],
  },
  {
    id: 'style', name: 'Style Pack', emoji: '🖤', level: 13, tier: 'xp', isNew: true,
    meta: '5 photos',
    chips: [
      { emoji: '👟', label: 'Streetwear fit', type: 'outfit' },
      { emoji: '🖤', label: 'All black fit', type: 'outfit' },
      { emoji: '🧥', label: 'Oversized look', type: 'outfit' },
      { emoji: '🎩', label: 'Vintage look', type: 'outfit' },
      { emoji: '◻️', label: 'Minimal look', type: 'outfit' },
    ],
  },
  {
    id: 'cozy', name: 'Cozy Pack', emoji: '🛋', level: 16, tier: 'xp',
    meta: '4 photos',
    chips: [
      { emoji: '🛏', label: 'In bed', type: 'selfie' },
      { emoji: '🛋', label: 'Cozy corner', type: 'place' },
      { emoji: '🛏', label: 'My bed', type: 'place' },
      { emoji: '🔋', label: 'Low energy', type: 'mood' },
    ],
  },
  {
    id: 'date', name: 'Date Pack', emoji: '🌹', level: 19, tier: 'xp',
    meta: '4 photos • per-character',
    chips: [
      { emoji: '🌹', label: 'Date night look', type: 'outfit' },
      { emoji: '🎀', label: 'Elegant look', type: 'outfit' },
      { emoji: '🚪', label: 'Before going out', type: 'selfie' },
      { emoji: '💕', label: 'Romantic mood', type: 'mood' },
    ],
  },
  {
    id: 'vibe', name: 'Vibe Pack', emoji: '⚡', level: 22, tier: 'xp',
    meta: '5 photos',
    chips: [
      { emoji: '🎬', label: 'Main character', type: 'mood' },
      { emoji: '🌀', label: 'Chaotic mood', type: 'mood' },
      { emoji: '🤪', label: 'Silly mood', type: 'mood' },
      { emoji: '🔥', label: 'Feeling hot', type: 'mood' },
      { emoji: '👉', label: 'Need attention', type: 'mood' },
    ],
  },
  {
    id: 'real', name: 'Real Pack', emoji: '💫', level: 25, tier: 'xp',
    meta: '5 photos • per-character',
    chips: [
      { emoji: '✨', label: 'No makeup', type: 'selfie' },
      { emoji: '💇', label: 'Messy hair', type: 'selfie' },
      { emoji: '😩', label: 'Tired face', type: 'selfie' },
      { emoji: '🌌', label: 'Lonely hours', type: 'mood' },
      { emoji: '🎭', label: 'Melancholy', type: 'mood' },
    ],
  },
  {
    id: 'active', name: 'Active Pack', emoji: '🏃', level: 28, tier: 'xp',
    meta: '4 photos',
    chips: [
      { emoji: '🏋️', label: 'After gym', type: 'selfie' },
      { emoji: '🏃', label: 'Sporty fit', type: 'outfit' },
      { emoji: '🚶', label: 'On a walk', type: 'selfie' },
      { emoji: '🌳', label: 'At the park', type: 'place' },
    ],
  },
  {
    id: 'daily', name: 'Daily Life Pack', emoji: '📍', level: 32, tier: 'xp',
    meta: '7 photos',
    chips: [
      { emoji: '🌆', label: 'Balcony view', type: 'place' },
      { emoji: '☕', label: 'Nearby cafe', type: 'place' },
      { emoji: '🚂', label: 'On the train', type: 'place' },
      { emoji: '🎨', label: 'My workspace', type: 'place' },
      { emoji: '🍳', label: 'In the kitchen', type: 'place' },
      { emoji: '🏡', label: 'Living room', type: 'place' },
      { emoji: '🪞', label: 'Bathroom mirror', type: 'place' },
    ],
  },
  {
    id: 'party', name: 'Party Pack', emoji: '🎉', level: 36, tier: 'xp',
    meta: '4 photos',
    chips: [
      { emoji: '🎵', label: 'At a concert', type: 'selfie' },
      { emoji: '🎉', label: 'Party look', type: 'outfit' },
      { emoji: '🤵', label: 'In a suit', type: 'outfit' },
      { emoji: '👗', label: 'In a dress', type: 'outfit' },
    ],
  },
  {
    id: 'cinematic', name: 'Cinematic Pack', emoji: '🎬', level: 40, tier: 'xp',
    meta: 'Photo Pair + 4 scenes • per-character',
    chips: [
      { emoji: '🎬', label: 'Photo Pair x2', type: 'selfie' },
      { emoji: '☀️', label: 'Summer outfit', type: 'outfit' },
      { emoji: '🧣', label: 'Winter outfit', type: 'outfit' },
      { emoji: '💈', label: 'Fresh haircut', type: 'selfie' },
      { emoji: '🐾', label: 'With pet', type: 'selfie' },
    ],
  },
];

const PREMIUM_PACKS = [
  {
    id: 'spicy', name: 'Spicy Pack', emoji: '🔒', level: 1, tier: 'plus',
    meta: '10 photos • Plus',
    chips: [
      { emoji: '🌙', label: 'Before bed', type: 'spicy' },
      { emoji: '🛏', label: 'In bed', type: 'spicy' },
      { emoji: '🕊', label: 'Soft spicy', type: 'spicy' },
      { emoji: '🚿', label: 'After shower', type: 'spicy' },
      { emoji: '🛁', label: 'In a towel', type: 'spicy', minLevel: 10 },
      { emoji: '😏', label: 'A little teasing', type: 'spicy', minLevel: 10 },
      { emoji: '🩱', label: 'Swimwear', type: 'spicy' },
      { emoji: '🏖', label: 'Beach look', type: 'spicy' },
      { emoji: '♨️', label: 'Spa mood', type: 'spicy' },
      { emoji: '🔐', label: 'Eyes only', type: 'spicy', minLevel: 10 },
    ],
  },
  {
    id: 'travel', name: 'Travel Pack', emoji: '🌍', level: 1, tier: 'plus',
    meta: '5 photos • Plus',
    chips: [
      { emoji: '✈️', label: 'At the airport', type: 'selfie' },
      { emoji: '🏨', label: 'Hotel room', type: 'selfie' },
      { emoji: '🌆', label: 'Rooftop view', type: 'selfie' },
      { emoji: '🏖', label: 'Beach sunset', type: 'place' },
      { emoji: '🧭', label: 'Adventure mood', type: 'mood' },
    ],
  },
];

// ─── Components ───

function Chip({ emoji, label, type, locked }) {
  const colors = CHIP_COLORS[type] || CHIP_COLORS.selfie;
  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      padding: '8px 14px', borderRadius: 20, fontSize: 13,
      background: colors.bg, border: `1px solid ${colors.border}`, color: colors.text,
      opacity: locked ? 0.3 : 1,
      cursor: locked ? 'default' : 'pointer',
    }}>
      <span style={{ fontSize: 14 }}>{emoji}</span>
      {label}
    </div>
  );
}

function Badge({ type, text }) {
  const styles = {
    unlocked: { bg: 'rgba(100,220,100,0.15)', color: COLORS.green },
    locked: { bg: 'rgba(255,255,255,0.08)', color: COLORS.textDim },
    plus: { bg: 'rgba(255,180,50,0.15)', color: COLORS.gold },
    new: { bg: 'rgba(255,80,120,0.15)', color: COLORS.pink },
  };
  const s = styles[type];
  return (
    <span style={{
      fontSize: 11, padding: '4px 10px', borderRadius: 8,
      fontWeight: 600, background: s.bg, color: s.color,
    }}>
      {text}
    </span>
  );
}

function PackCard({ pack, isUnlocked, isPremium, isPlus }) {
  const [expanded, setExpanded] = useState(pack.id === 'base');
  const locked = !isUnlocked && !isPremium;
  const showPremiumLock = isPremium && !isPlus;
  const levelsAway = pack.level - USER_LEVEL;

  const borderColor = expanded ? COLORS.cardExpandedBorder
    : isPremium ? COLORS.cardSubBorder
    : isUnlocked ? 'rgba(180,120,255,0.2)'
    : 'rgba(255,255,255,0.04)';

  const bgColor = expanded ? COLORS.cardExpanded
    : isPremium ? COLORS.cardSub
    : COLORS.card;

  return (
    <div
      onClick={() => !locked && !showPremiumLock && setExpanded(!expanded)}
      style={{
        background: bgColor,
        border: `1px solid ${borderColor}`,
        borderRadius: 16, padding: 16, cursor: locked ? 'default' : 'pointer',
        opacity: locked ? 0.45 : 1,
        transition: 'all 0.2s',
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            fontSize: 28, width: 44, height: 44, display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            background: 'rgba(255,255,255,0.06)', borderRadius: 12,
          }}>
            {pack.emoji}
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{pack.name}</div>
            <div style={{ fontSize: 12, color: COLORS.textDim }}>
              {locked ? `${pack.meta} • ${levelsAway} levels away` : pack.meta}
            </div>
          </div>
        </div>

        {pack.isNew ? <Badge type="new" text="New!" /> :
         isPremium ? <Badge type="plus" text="Plus" /> :
         locked ? <Badge type="locked" text={`Lvl ${pack.level}`} /> :
         pack.id !== 'base' ? <Badge type="unlocked" text="Unlocked" /> :
         <span style={{ color: '#555', fontSize: 18, transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>&#x276F;</span>
        }
      </div>

      {/* Chips */}
      {expanded && (
        <div style={{
          display: 'flex', flexWrap: 'wrap', gap: 8,
          marginTop: 14, paddingTop: 14,
          borderTop: '1px solid rgba(255,255,255,0.06)',
        }}>
          {pack.chips.map((chip, i) => (
            <Chip
              key={i}
              emoji={chip.emoji}
              label={chip.label}
              type={chip.type}
              locked={chip.minLevel && USER_LEVEL < chip.minLevel}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main ───

export default function PhotoPacksMockup() {
  const unlockedPacks = PACKS.filter(p => USER_LEVEL >= p.level);
  const lockedPacks = PACKS.filter(p => USER_LEVEL < p.level);
  const nextPack = lockedPacks[0];
  const justUnlocked = unlockedPacks[unlockedPacks.length - 1];

  return (
    <div style={{ background: COLORS.bg, color: COLORS.text, minHeight: '100vh', maxWidth: 390, margin: '0 auto', fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif', paddingBottom: 40 }}>

      {/* Header */}
      <div style={{ padding: '16px 20px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', position: 'sticky', top: 0, background: COLORS.bg, zIndex: 10 }}>
        <h1 style={{ fontSize: 20, fontWeight: 600 }}>Photos</h1>
        <span style={{ fontSize: 24, color: '#666', cursor: 'pointer' }}>&times;</span>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', margin: '16px 20px 0', background: 'rgba(255,255,255,0.06)', borderRadius: 12, padding: 3 }}>
        <div style={{ flex: 1, textAlign: 'center', padding: 10, borderRadius: 10, fontSize: 14, fontWeight: 500, background: 'rgba(180,120,255,0.3)', color: '#d4a0ff' }}>Request</div>
        <div style={{ flex: 1, textAlign: 'center', padding: 10, borderRadius: 10, fontSize: 14, fontWeight: 500, color: '#888' }}>Received</div>
      </div>

      {/* Progress */}
      <div style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 12, color: COLORS.purple, fontWeight: 600 }}>Lvl {USER_LEVEL}</span>
        <div style={{ flex: 1, height: 6, background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}>
          <div style={{ height: '100%', background: `linear-gradient(90deg, ${COLORS.purpleDim}, ${COLORS.purple})`, borderRadius: 3, width: `${(USER_XP / NEXT_LEVEL_XP) * 100}%` }} />
        </div>
        <span style={{ fontSize: 12, color: COLORS.textDim, whiteSpace: 'nowrap' }}>{USER_XP}/{NEXT_LEVEL_XP}</span>
      </div>
      {nextPack && (
        <div style={{ fontSize: 12, color: COLORS.purple, padding: '0 20px 16px' }}>
          Next: {nextPack.name} at Lvl {nextPack.level} &nbsp;({nextPack.level - USER_LEVEL} levels away)
        </div>
      )}

      {/* Celebration */}
      {justUnlocked && justUnlocked.isNew && (
        <div style={{
          margin: '0 16px 10px', padding: '14px 16px',
          background: 'linear-gradient(135deg, rgba(180,120,255,0.15), rgba(255,120,200,0.1))',
          border: '1px solid rgba(180,120,255,0.3)', borderRadius: 14,
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          <span style={{ fontSize: 32 }}>🎉</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#d4a0ff' }}>{justUnlocked.name} unlocked!</div>
            <div style={{ fontSize: 12, color: '#aaa', marginTop: 2 }}>{justUnlocked.chips.length} new photo styles — tap to explore</div>
          </div>
        </div>
      )}

      {/* Unlocked packs */}
      <div style={{ padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ padding: '12px 4px 4px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1.5, color: COLORS.textMuted }}>Your Packs</div>
        {unlockedPacks.map(pack => (
          <PackCard key={pack.id} pack={pack} isUnlocked={true} />
        ))}

        {/* Locked packs */}
        <div style={{ padding: '12px 4px 4px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1.5, color: COLORS.textMuted }}>Locked</div>
        {lockedPacks.map(pack => (
          <PackCard key={pack.id} pack={pack} isUnlocked={false} />
        ))}

        {/* Premium packs */}
        <div style={{ padding: '12px 4px 4px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1.5, color: COLORS.textMuted }}>Premium</div>
        {PREMIUM_PACKS.map(pack => (
          <PackCard key={pack.id} pack={pack} isPremium={true} isPlus={IS_PLUS} />
        ))}
      </div>
    </div>
  );
}
