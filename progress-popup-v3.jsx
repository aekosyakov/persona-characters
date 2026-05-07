import React, { useState } from 'react';
import {
  X, Music2, Tv, Twitch, Youtube, Ticket,
  Flame, Brain, Camera, Calendar, Sparkles,
  Star, ChevronRight, MessageCircle, Lock,
  Pin, Palette, Heart, Image as ImageIcon,
  Zap, Plus, Check, Gift, ArrowRight,
  Archive, AlertCircle
} from 'lucide-react';

// ═══════════════════════════════════════════════════════════════
// CONFIG (matches memory-system-v1-spec.md)
// ═══════════════════════════════════════════════════════════════

const TIER = 'free'; // 'free' | 'plus' | 'pro' — change to see different pin limits
const PINNED_LIMITS = { free: 3, plus: 10, pro: 30 };
const TOTAL_CAP = 50;

const character = {
  name: 'Lena',
  level: 12,
  xp: 131,
  xpMax: 230,
  streak: 3,
  daysTogether: 30,
  isPrimary: true,
  styleTone: 'Sarcastic',
  styleRoleplay: 'Nerd',
};

// ═══════════════════════════════════════════════════════════════
// MEMORY DATA — split into active / archived, with timestamps
// ═══════════════════════════════════════════════════════════════

const memoryStats = {
  activeTotal: 38,
  cap: TOTAL_CAP,
  archived: 4,
  pinned: 2,
  pinnedMax: PINNED_LIMITS[TIER],
};

// All shown memories live in "active" (archived_at IS NULL)
// Each has: type, content, ageBucket, usedFor, pinned

const memoryFacts = [
  {
    text: 'Тебя зовут Alex',
    age: 'a while back',
    usedIn: ['active messages'],
    pinned: true
  },
  {
    text: 'Кота зовут Pixel',
    age: '2 weeks ago',
    usedIn: ['photo prompts'],
    pinned: false
  },
  {
    text: 'Живёшь в Utrecht',
    age: 'last month',
    usedIn: ['event picks', 'photos'],
    pinned: false
  },
  {
    text: 'Делаешь игру Echoes полностью соло',
    age: '2 weeks ago',
    usedIn: ['active messages', 'callbacks'],
    pinned: true
  },
];

const memoryTaste = [
  {
    text: 'Любишь Chrono Trigger / OST Yasunori Mitsuda',
    age: 'last week',
    usedIn: ['playlists', 'photos']
  },
  {
    text: 'Музыка помогает кодить',
    age: 'yesterday',
    usedIn: ['playlists']
  },
  {
    text: 'Заходят melancholic / cozy vibes',
    age: 'today',
    usedIn: ['photo prompts', 'playlists']
  },
];

const memoryRituals = [
  {
    text: 'Ночные разговоры (после 23:00)',
    age: 'today',
    usedIn: ['active messages']
  },
  {
    text: '«покажи ещё» после хороших фото',
    age: 'last week',
    usedIn: ['photo flow']
  },
];

const archivedMemories = [
  {
    text: 'Был уставший после релиза какого-то билда',
    age: '2 months ago',
    archivedReason: 'auto-archived'
  },
  {
    text: 'Жаловался на state management в Flutter',
    age: 'a while back',
    archivedReason: 'auto-archived'
  },
];

// ═══════════════════════════════════════════════════════════════
// REWARDS DATA (12 V1 rewards, unchanged from V2 + cleaned)
// ═══════════════════════════════════════════════════════════════

// Category meta — used for color/icon on each reward cell (dot indicator)
const categoryMeta = {
  photo: { label: 'Фото',  accent: 'pink',   color: 'bg-pink-400'   },
  taste: { label: 'Вкус',  accent: 'sky',    color: 'bg-sky-400'    },
  style: { label: 'Стиль', accent: 'purple', color: 'bg-purple-400' },
  bond:  { label: 'Связь', accent: 'rose',   color: 'bg-rose-400'   },
};

// Single flat list of all rewards, sorted by level ASC.
// In Pulse we only show: just_unlocked + future (locked/next).
// Used/old unlocks (status: 'unlocked' that are not the current level) live in their own surface later.
const allRewards = [
  { lv: 5,  cat: 'photo', title: 'Selfies Pack',         flavor: 'mirror, just woke up, late selfie' },
  { lv: 7,  cat: 'taste', title: 'Playlist Cards',       flavor: '5-track playlists' },
  { lv: 8,  cat: 'photo', title: 'Street Style',         flavor: 'neon street, coding hoodie, Berlin' },
  { lv: 8,  cat: 'bond',  title: 'Pin Important Memory', flavor: '3 pinned slots' },
  { lv: 10, cat: 'style', title: 'Avatar Ring Upgrade',  flavor: 'glitch pink ring' },
  { lv: 12, cat: 'photo', title: 'Window View',          flavor: 'just unlocked' },          // current
  { lv: 14, cat: 'taste', title: '10-track Playlists',   flavor: 'mood-driven, deeper' },
  { lv: 15, cat: 'photo', title: 'Street Style II',      flavor: 'rainy night, golden hour' },
  { lv: 18, cat: 'taste', title: 'Watchlist Cards',      flavor: 'sci-fi, drama picks' },
  { lv: 18, cat: 'bond',  title: 'Primary Messages+',    flavor: '1-2x/day check-ins', primary: true },
  { lv: 20, cat: 'style', title: 'Custom Bubble Color',  flavor: 'tint chat to her vibe' },
  { lv: 25, cat: 'bond',  title: 'Moments Recap',        flavor: 'monthly summary' },
];

// === Daily moment from Lena ("Lena's take") ===
// Generated once per day from her memories about the user.
// Types: callback_joke / memory_check_in / discussion_bait / light_tease.
// Set to null to see empty state (no memories yet, or fresh account).
const dailyMoment = {
  type: 'memory_check_in',
  text: 'ты говорил что Pixel опять разбил кружку. как он сегодня — всё ещё лазает по столу или хоть час сидит спокойно? я не доверяю этому коту, если честно',
  time: 'утром',
};

// ═══════════════════════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════════════════════

export default function ProgressPopup() {
  const [tab, setTab] = useState('pulse');

  return (
    <div
      className="min-h-screen text-white antialiased"
      style={{
        backgroundColor: '#0a0a1a',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
      }}
    >
      <StatusBar />
      <ChatHeader />
      <DragHandle />
      <Tabs tab={tab} setTab={setTab} />

      <div className="px-4 pb-20">
        {tab === 'pulse' && <PulseTab />}
        {tab === 'memory' && <MemoryTab />}
        {tab === 'insights' && <InsightsTab />}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// HEADER COMPONENTS (unchanged)
// ═══════════════════════════════════════════════════════════════

function StatusBar() {
  return (
    <div className="h-12 px-7 flex items-center justify-between text-sm pt-2">
      <span className="font-medium">00:52</span>
      <div className="flex items-center gap-1.5 text-xs opacity-80">
        <span>5G</span>
        <div className="w-6 h-3 border border-white/40 rounded-sm relative p-0.5">
          <div className="w-1/4 h-full bg-red-500 rounded-sm" />
        </div>
      </div>
    </div>
  );
}

function ChatHeader() {
  return (
    <div className="px-4 pt-3 pb-2">
      <div className="flex items-center gap-3">
        <div className="relative w-14 h-14 flex-shrink-0">
          <ProgressRing level={character.level} xp={character.xp} xpMax={character.xpMax} />
          {character.isPrimary && (
            <div
              className="absolute -bottom-0.5 -right-0.5 w-4 h-4 bg-amber-500 rounded-full border-2 flex items-center justify-center z-10"
              style={{ borderColor: '#0a0a1a' }}
            >
              <Star className="w-2 h-2 text-white fill-white" strokeWidth={2} />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xl font-semibold tracking-tight">{character.name}</span>
            <span className="text-xs text-zinc-500">
              Lv {character.level} · {character.styleTone} · {character.styleRoleplay}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[12px] text-zinc-500 mt-0.5">
            <span>🔥 <span className="text-orange-400">{character.streak}</span></span>
            <span className="text-zinc-700">·</span>
            <span>🧠 <span className="text-blue-300">{memoryStats.activeTotal}</span></span>
            <span className="text-zinc-700">·</span>
            <span>💞 <span className="text-pink-300">{character.daysTogether}d</span></span>
          </div>
        </div>

        <X className="w-6 h-6 text-zinc-600 flex-shrink-0" strokeWidth={1.5} />
      </div>
    </div>
  );
}

function ProgressRing({ level, xp, xpMax }) {
  const progress = (xp / xpMax) * 100;
  const circumference = 2 * Math.PI * 26;
  const offset = circumference - (progress / 100) * circumference;

  return (
    <div className="relative w-14 h-14">
      <svg className="absolute inset-0 -rotate-90" viewBox="0 0 56 56">
        <circle cx="28" cy="28" r="26" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="2" />
        <circle
          cx="28" cy="28" r="26" fill="none"
          stroke="url(#ringGrad)" strokeWidth="2.5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f472b6" />
            <stop offset="100%" stopColor="#a78bfa" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-1 rounded-full overflow-hidden">
        <div className="w-full h-full bg-gradient-to-br from-pink-300 via-rose-400 to-purple-500" />
      </div>
    </div>
  );
}

function DragHandle() {
  return (
    <div className="flex justify-center py-3">
      <div className="w-10 h-1 rounded-full bg-zinc-700/60" />
    </div>
  );
}

function Tabs({ tab, setTab }) {
  const tabs = [
    { id: 'pulse', label: 'Pulse' },
    { id: 'memory', label: 'Memory' },
    { id: 'insights', label: 'Insights' },
  ];

  return (
    <div className="px-4 mb-5">
      <div className="bg-zinc-900/60 rounded-2xl p-1 flex gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-3 rounded-xl text-base font-medium transition-colors ${
              tab === t.id ? 'text-amber-400' : 'text-zinc-500'
            }`}
            style={tab === t.id ? { backgroundColor: 'rgba(120, 70, 20, 0.4)' } : {}}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// PULSE TAB — what's happening NOW + progression as single feed
// Order: Pulse block → Reward feed (just_unlocked → future, level ASC)
// ═══════════════════════════════════════════════════════════════

function PulseTab() {
  // Build feed: current level reward (just_unlocked) + everything above
  const currentLv = character.level;
  const futureRewards = allRewards
    .filter((r) => r.lv >= currentLv)
    .sort((a, b) => a.lv - b.lv);

  // Find next future reward (first with lv > currentLv)
  const nextRewardIdx = futureRewards.findIndex((r) => r.lv > currentLv);

  // Build cells with cellType
  const cells = futureRewards.map((r, i) => {
    let cellType;
    if (r.lv === currentLv) cellType = 'just_unlocked';
    else if (i === nextRewardIdx) cellType = 'next';
    else cellType = 'locked';
    return { ...r, cellType };
  });

  return (
    <div className="space-y-6">
      {/* 1. Lena's take — at the top, sets the mood */}
      <PulseBlock />

      {/* 2. Reward feed — single chronological list */}
      <section className="space-y-2">
        <div className="flex items-center gap-2 px-1 mb-3">
          <Gift className="w-3 h-3 text-amber-400" strokeWidth={2.5} />
          <span className="text-[11px] uppercase tracking-[0.18em] text-amber-400/90 font-medium">
            Что впереди
          </span>
        </div>

        <div className="space-y-2">
          {cells.map((cell) => (
            <RewardCell key={`${cell.lv}-${cell.title}`} cell={cell} />
          ))}
        </div>
      </section>

      {/* 3. Activity summary — quiet at the bottom */}
      <ActivitySummary />
    </div>
  );
}

function ActivitySummary() {
  return (
    <section>
      <div className="flex items-center gap-2 px-1 mb-2">
        <span className="text-[11px] uppercase tracking-[0.18em] text-zinc-500 font-medium">
          Эта неделя
        </span>
      </div>
      <div className="rounded-2xl bg-zinc-900/30 border border-zinc-800/40 p-3.5 space-y-2 text-[12.5px]">
        <ActivityRow icon={Brain} color="text-blue-400" label="+3 memories" hint="last on Mon" />
        <ActivityRow icon={Camera} color="text-pink-400" label="12 photos" hint="" />
        <ActivityRow icon={Music2} color="text-emerald-400" label="2 playlists" hint="" />
      </div>
    </section>
  );
}

// ═══════════════════════════════════════════════════════════════
// REWARD CELL — single component, renders different layouts by cellType
// ═══════════════════════════════════════════════════════════════

function RewardCell({ cell }) {
  const meta = categoryMeta[cell.cat];

  if (cell.cellType === 'just_unlocked') {
    return <JustUnlockedCell cell={cell} meta={meta} />;
  }
  if (cell.cellType === 'next') {
    return <NextRewardCell cell={cell} meta={meta} />;
  }
  return <LockedRewardCell cell={cell} meta={meta} />;
}

function JustUnlockedCell({ cell, meta }) {
  return (
    <div className="rounded-2xl border border-amber-900/40 p-4 relative overflow-hidden" style={{ backgroundColor: 'rgba(60, 35, 10, 0.4)' }}>
      <div className="absolute -top-12 -right-12 w-40 h-40 bg-amber-500/15 rounded-full blur-3xl pointer-events-none" />

      <div className="relative">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-3.5 h-3.5 text-amber-400" strokeWidth={2.5} />
          <span className="text-[10px] uppercase tracking-[0.18em] text-amber-400 font-semibold">
            Just unlocked
          </span>
          <span className="text-zinc-700 text-xs">·</span>
          <span className="text-[10px] text-zinc-500">Lv {cell.lv}</span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${meta.color}`} />
            <span className="text-[10px] text-zinc-500">{meta.label}</span>
          </span>
        </div>

        <div className="text-[18px] font-semibold tracking-tight mb-1">{cell.title}</div>
        <div className="text-[12px] text-zinc-500">{cell.flavor}</div>

        <button className="mt-3.5 w-full py-2.5 rounded-xl bg-amber-500 text-zinc-950 font-medium text-[13px] flex items-center justify-center gap-1.5">
          <Zap className="w-3.5 h-3.5" strokeWidth={2.5} />
          Try in chat
        </button>
      </div>
    </div>
  );
}

function NextRewardCell({ cell, meta }) {
  const xpLeft = character.xpMax - character.xp;
  const progressPct = (character.xp / character.xpMax) * 100;

  return (
    <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/60 p-4 relative">
      <div className="flex items-center gap-2 mb-2">
        <span className={`w-1.5 h-1.5 rounded-full ${meta.color}`} />
        <span className="text-[10px] uppercase tracking-[0.18em] text-zinc-400 font-medium">
          Next · Lv {cell.lv} · {meta.label}
        </span>
      </div>

      <div className="text-[16px] font-medium text-zinc-100 mb-0.5">{cell.title}</div>
      <div className="text-[12px] text-zinc-500 mb-3">{cell.flavor}</div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-zinc-600">{character.xp} / {character.xpMax} XP</span>
          <span className="text-amber-400/90">{xpLeft} XP to go</span>
        </div>
        <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-400 to-orange-400 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function LockedRewardCell({ cell, meta }) {
  return (
    <div className="rounded-2xl bg-zinc-900/20 border border-zinc-800/40 p-3 flex items-center gap-3">
      <div className="w-6 h-6 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center flex-shrink-0">
        <Lock className="w-3 h-3 text-zinc-600" strokeWidth={2} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${meta.color} flex-shrink-0`} />
          <span className="text-[13.5px] text-zinc-400 truncate">{cell.title}</span>
          {cell.primary && (
            <span className="text-[9px] uppercase tracking-wider text-amber-500/80 px-1.5 py-0.5 rounded bg-amber-950/30 border border-amber-900/40 flex-shrink-0">
              Primary
            </span>
          )}
        </div>
        <div className="text-[11px] text-zinc-600 truncate">Lv {cell.lv} · {cell.flavor}</div>
      </div>
    </div>
  );
}

function PulseBlock() {
  // No daily moment? Don't render the bubble at all (empty state).
  if (!dailyMoment) return null;
  return <DailyMomentBubble moment={dailyMoment} />;
}

function DailyMomentBubble({ moment }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section>
      {/* Label */}
      <div className="flex items-center gap-1.5 mb-2 px-1">
        <span className="text-[11px] uppercase tracking-[0.18em] text-pink-400/90 font-medium">
          Lena's take
        </span>
        <span className="text-zinc-700 text-[10px]">·</span>
        <span className="text-[10px] text-zinc-600 normal-case tracking-normal">{moment.time}</span>
      </div>

      {/* Bubble + avatar */}
      <div className="flex items-start gap-2.5">
        <div className="w-9 h-9 rounded-full overflow-hidden flex-shrink-0 bg-gradient-to-br from-pink-300 via-rose-400 to-purple-500" />

        <div className="flex-1 rounded-2xl rounded-tl-md bg-pink-950/30 border border-pink-900/30 px-3.5 py-2.5">
          <p
            className={`text-[13.5px] leading-relaxed text-zinc-100 ${
              expanded ? '' : 'line-clamp-3'
            }`}
          >
            {moment.text}
          </p>
          <button
            onClick={() => setExpanded(!expanded)}
            className="mt-1.5 text-[12px] text-pink-400 hover:text-pink-300"
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        </div>
      </div>
    </section>
  );
}

function ActivityRow({ icon: Icon, color, label, hint }) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon className={`w-4 h-4 ${color}`} strokeWidth={2} />
      <span className="text-zinc-300">{label}</span>
      {hint && <span className="ml-auto text-[11px] text-zinc-600">{hint}</span>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// MEMORY TAB — with limits, archive, pin slots
// ═══════════════════════════════════════════════════════════════

function MemoryTab() {
  return (
    <div className="space-y-6">
      {/* Top stats — shows real limits */}
      <MemoryDashboard />

      {/* Pinned section — emphasizes scarcity */}
      <PinnedSection />

      {/* Categories */}
      <MemorySection
        icon={Brain}
        accent="blue"
        label="Facts"
        subtitle="Stable knowledge"
        items={memoryFacts}
      />

      <MemorySection
        icon={Heart}
        accent="purple"
        label="Taste"
        subtitle="What hits"
        items={memoryTaste}
      />

      <MemorySection
        icon={Sparkles}
        accent="rose"
        label="Rituals"
        subtitle="Patterns"
        items={memoryRituals}
      />

      {/* Archive — folded by default */}
      <ArchiveSection />

      <div className="text-[11px] text-zinc-600 leading-relaxed text-center pt-2 px-4">
        Lena помнит до 50 важных вещей. Pin защищает от забывания.
      </div>
    </div>
  );
}

function MemoryDashboard() {
  const usagePct = (memoryStats.activeTotal / memoryStats.cap) * 100;
  const pinnedPct = (memoryStats.pinned / memoryStats.pinnedMax) * 100;

  return (
    <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/60 p-4 space-y-4">
      {/* Memory usage */}
      <div>
        <div className="flex items-baseline justify-between mb-2">
          <div className="flex items-center gap-2">
            <Brain className="w-3.5 h-3.5 text-blue-400" strokeWidth={2.5} />
            <span className="text-[12px] uppercase tracking-[0.15em] text-zinc-400 font-medium">Active memory</span>
          </div>
          <div className="text-[13px]">
            <span className="text-blue-300 font-semibold">{memoryStats.activeTotal}</span>
            <span className="text-zinc-600"> / {memoryStats.cap}</span>
          </div>
        </div>
        <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
          <div className="h-full bg-blue-400 rounded-full" style={{ width: `${usagePct}%` }} />
        </div>
        {memoryStats.archived > 0 && (
          <div className="mt-2 text-[11px] text-zinc-500 flex items-center gap-1.5">
            <Archive className="w-3 h-3" strokeWidth={2} />
            <span>+ {memoryStats.archived} в архиве</span>
          </div>
        )}
      </div>

      {/* Pinned slots */}
      <div className="pt-3 border-t border-zinc-800/60">
        <div className="flex items-baseline justify-between mb-2">
          <div className="flex items-center gap-2">
            <Pin className="w-3.5 h-3.5 text-amber-400" strokeWidth={2.5} />
            <span className="text-[12px] uppercase tracking-[0.15em] text-zinc-400 font-medium">Pinned slots</span>
            {TIER === 'free' && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-500 uppercase tracking-wider">Free</span>
            )}
            {TIER === 'plus' && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950/40 border border-amber-900/40 text-amber-400 uppercase tracking-wider">Plus</span>
            )}
            {TIER === 'pro' && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-950/40 border border-purple-900/40 text-purple-400 uppercase tracking-wider">Pro</span>
            )}
          </div>
          <div className="text-[13px]">
            <span className="text-amber-400 font-semibold">{memoryStats.pinned}</span>
            <span className="text-zinc-600"> / {memoryStats.pinnedMax}</span>
          </div>
        </div>
        <div className="flex gap-1">
          {Array.from({ length: Math.min(memoryStats.pinnedMax, 10) }).map((_, i) => (
            <div
              key={i}
              className={`flex-1 h-1.5 rounded-full ${
                i < memoryStats.pinned
                  ? 'bg-amber-400'
                  : 'bg-zinc-800'
              }`}
            />
          ))}
          {memoryStats.pinnedMax > 10 && (
            <span className="text-[10px] text-zinc-600 ml-1">+{memoryStats.pinnedMax - 10}</span>
          )}
        </div>
        {TIER === 'free' && memoryStats.pinned >= memoryStats.pinnedMax - 1 && (
          <button className="mt-2.5 text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1">
            <Plus className="w-3 h-3" />
            Plus → 10 slots, Pro → 30 slots
          </button>
        )}
      </div>
    </div>
  );
}

function PinnedSection() {
  const pinned = [
    ...memoryFacts.filter(f => f.pinned),
  ];
  if (pinned.length === 0) return null;

  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2 px-1">
        <Pin className="w-3 h-3 text-amber-400 fill-amber-400" strokeWidth={2.5} />
        <span className="text-[11px] uppercase tracking-[0.18em] text-amber-400 font-medium">Pinned</span>
        <span className="text-zinc-600 text-xs">{pinned.length}/{memoryStats.pinnedMax}</span>
      </div>
      <div className="space-y-2">
        {pinned.map((m, i) => (
          <MemoryItem key={i} item={m} accentColor="amber" />
        ))}
      </div>
    </section>
  );
}

function MemorySection({ icon: Icon, accent, label, subtitle, items }) {
  // Only show non-pinned in regular sections (pinned shown above)
  const displayItems = items.filter(item => !item.pinned);
  if (displayItems.length === 0) return null;

  const accents = {
    blue:   { text: 'text-blue-300' },
    purple: { text: 'text-purple-300' },
    rose:   { text: 'text-rose-300' },
  };
  const a = accents[accent];

  return (
    <section>
      <div className="flex items-baseline gap-2 mb-2.5 px-1">
        <Icon className={`w-3.5 h-3.5 ${a.text} self-center`} strokeWidth={2} />
        <span className={`text-[11px] uppercase tracking-[0.18em] font-medium ${a.text}`}>{label}</span>
        <span className="text-zinc-600 text-xs">{displayItems.length}</span>
        <span className="text-[11px] text-zinc-600 ml-auto">{subtitle}</span>
      </div>
      <div className="space-y-2">
        {displayItems.map((item, i) => (
          <MemoryItem key={i} item={item} accentColor={accent} />
        ))}
      </div>
    </section>
  );
}

function MemoryItem({ item, accentColor }) {
  const colors = {
    amber:  'bg-amber-950/30 border-amber-900/40 text-amber-300',
    blue:   'bg-blue-950/30 border-blue-900/40 text-blue-300',
    purple: 'bg-purple-950/30 border-purple-900/40 text-purple-300',
    rose:   'bg-rose-950/30 border-rose-900/40 text-rose-300',
  };

  return (
    <div className="rounded-2xl bg-zinc-900/30 border border-zinc-800/60 p-3.5">
      <div className="flex items-start gap-2.5">
        {item.pinned && (
          <Pin className="w-3 h-3 text-amber-400 fill-amber-400 flex-shrink-0 mt-1" strokeWidth={2.5} />
        )}
        <p className="text-[13.5px] text-zinc-200 leading-relaxed flex-1">{item.text}</p>
        <span className="text-[10px] text-zinc-600 flex-shrink-0 mt-0.5 uppercase tracking-wider">
          {item.age}
        </span>
      </div>

      {item.usedIn && item.usedIn.length > 0 && (
        <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] uppercase tracking-wider text-zinc-600">Used for:</span>
          {item.usedIn.map((u, i) => (
            <span key={i} className={`text-[10px] px-1.5 py-0.5 rounded border ${colors[accentColor]}`}>
              {u}
            </span>
          ))}
        </div>
      )}

      {!item.pinned && (
        <button className="mt-2.5 text-[10px] text-zinc-500 hover:text-amber-400 flex items-center gap-1 uppercase tracking-wider">
          <Pin className="w-2.5 h-2.5" strokeWidth={2.5} />
          Pin
        </button>
      )}
    </div>
  );
}

function ArchiveSection() {
  const [open, setOpen] = useState(false);

  return (
    <section>
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center gap-2 px-1 py-2 text-left"
      >
        <Archive className="w-3 h-3 text-zinc-600" strokeWidth={2} />
        <span className="text-[11px] uppercase tracking-[0.18em] text-zinc-600 font-medium">
          Archived
        </span>
        <span className="text-zinc-700 text-xs">{archivedMemories.length}</span>
        <ChevronRight
          className={`w-3 h-3 text-zinc-700 ml-auto transition-transform ${open ? 'rotate-90' : ''}`}
          strokeWidth={2}
        />
      </button>

      {open && (
        <div className="space-y-2 mt-2 opacity-70">
          {archivedMemories.map((item, i) => (
            <div key={i} className="rounded-2xl bg-zinc-900/20 border border-zinc-800/30 p-3.5">
              <div className="flex items-start gap-2.5">
                <p className="text-[13.5px] text-zinc-400 leading-relaxed flex-1 italic">{item.text}</p>
                <span className="text-[10px] text-zinc-600 flex-shrink-0 mt-0.5 uppercase tracking-wider">
                  {item.age}
                </span>
              </div>
              <div className="mt-2.5 flex items-center justify-between">
                <span className="text-[10px] text-zinc-600 uppercase tracking-wider">
                  {item.archivedReason}
                </span>
                <button className="text-[10px] text-zinc-500 hover:text-amber-400 flex items-center gap-1 uppercase tracking-wider">
                  <Pin className="w-2.5 h-2.5" strokeWidth={2.5} />
                  Restore
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ═══════════════════════════════════════════════════════════════
// INSIGHTS TAB — placeholder (next iteration)
// ═══════════════════════════════════════════════════════════════

function InsightsTab() {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-zinc-900/30 border border-zinc-800/60 p-6 text-center space-y-3">
        <Sparkles className="w-8 h-8 text-amber-400/60 mx-auto" strokeWidth={1.5} />
        <div>
          <h3 className="text-[15px] font-medium text-zinc-200 mb-1">Лена заметила</h3>
          <p className="text-[12px] text-zinc-500 leading-relaxed">
            Скоро здесь появятся паттерны которые Лена видит<br/>
            в твоих фото, музыке, сериалах и общении.
          </p>
        </div>
      </div>

      {/* Preview — what insights might look like */}
      <div className="space-y-2 opacity-50">
        <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-600 font-medium px-1">
          Превью (V1.5)
        </div>
        <InsightPreview
          icon="🌃"
          title="Night city is your thing"
          summary="Ты чаще просишь фото с ночным городом и уличным стилем."
          based={['18 photo requests', '4 More clicks']}
        />
      </div>
    </div>
  );
}

function InsightPreview({ icon, title, summary, based }) {
  return (
    <div className="rounded-2xl bg-zinc-900/30 border border-zinc-800/40 p-3.5 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <span className="text-xl flex-shrink-0">{icon}</span>
        <div className="flex-1">
          <div className="text-[14px] font-medium text-zinc-300">{title}</div>
          <p className="text-[12px] text-zinc-500 mt-0.5 leading-relaxed">{summary}</p>
        </div>
      </div>
      <div className="text-[10px] text-zinc-600 flex items-center gap-1.5 flex-wrap">
        <span className="uppercase tracking-wider">Based on:</span>
        {based.map((b, i) => (
          <span key={i}>{b}{i < based.length - 1 ? ' ·' : ''}</span>
        ))}
      </div>
    </div>
  );
}
