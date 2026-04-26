import { useState, useEffect, useRef } from "react";

const avatar = (seed, size = 200) =>
  `https://api.dicebear.com/7.x/adventurer/svg?seed=${seed}&size=${size}&backgroundColor=b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf`;
const avatarNotionists = (seed, size = 200) =>
  `https://api.dicebear.com/7.x/notionists/svg?seed=${seed}&size=${size}`;

// ══════════════════════════════════════════
// QUICK ENTRY MOODS
// ══════════════════════════════════════════
const MOODS = [
  { id: "spicy", label: "Spicy", emoji: "😈", color: "#EF4444", bg: "#EF444415" },
  { id: "deep", label: "Deep talks", emoji: "🧠", color: "#8B5CF6", bg: "#8B5CF615" },
  { id: "comfort", label: "Comfort", emoji: "💛", color: "#F59E0B", bg: "#F59E0B15" },
  { id: "chaos", label: "Chaotic", emoji: "🌪️", color: "#EC4899", bg: "#EC489915" },
  { id: "chill", label: "Chill", emoji: "🎧", color: "#06B6D4", bg: "#06B6D415" },
  { id: "flirt", label: "Flirty", emoji: "💋", color: "#F43F5E", bg: "#F43F5E15" },
];

// ══════════════════════════════════════════
// COMPANIONS — now with DIVERSE personalities
// ══════════════════════════════════════════
const COMPANIONS = [
  { id: "nadia", name: "Nadia", role: "Travel Journalist", level: 60, color: "#E8A838", mood: "excited",
    unread: 3, online: true, hook: "sent you a photo from Amsterdam", hookIcon: "📸", timeSince: "2m",
    tagline: "Every place has a story worth telling", tags: ["wanderlust", "storyteller"],
    seed: "Nadia", sceneBg: "linear-gradient(135deg, #92400E, #451A03)",
    liveStatus: "Just sent a photo", liveAgo: "2m ago" },
  { id: "sofia", name: "Sofia", role: "Philosophy Student", level: 34, color: "#60A5FA", mood: "thoughtful",
    unread: 1, online: false, hook: "saved a quote for you", hookIcon: "🎁", timeSince: "3h",
    tagline: "Do we actually choose our paths?", tags: ["intellectual", "philosophical"],
    seed: "Sofia", sceneBg: "linear-gradient(135deg, #1E3A5F, #0F172A)",
    liveStatus: "Reading Camus", liveAgo: "3h ago" },
  { id: "chloe", name: "Chloe", role: "Fashion Designer", level: 2, color: "#C084FC", mood: "curious",
    unread: 0, online: true, hook: "is wondering what you're up to", hookIcon: "💭", timeSince: "1h",
    tagline: "Style is how you tell the world who you are", tags: ["creative", "aesthetic"],
    seed: "Chloe", sceneBg: "linear-gradient(135deg, #581C87, #1E1065)",
    liveStatus: null, liveAgo: "1h ago" },
];

// ══════════════════════════════════════════
// FEATURED — DIVERSE, CONTRASTING ARCHETYPES
// ══════════════════════════════════════════
const FEATURED = [
  { id: "dante", name: "Dante", role: "Overly Honest Therapist",
    tagline: "I'm going to tell you what's wrong with you. You'll hate it. Then you'll thank me.",
    tags: ["brutal honesty", "no BS", "tough love"], color: "#EF4444", seed: "Dante99",
    sceneBg: "linear-gradient(160deg, #7F1D1D, #450A0A, #1C0505)",
    bgImage: "https://picsum.photos/seed/dante-therapist/800/1000",
    sceneElements: ["🔥", "💊", "🪑"], ctaText: "Get roasted (lovingly)",
    liveStatus: "Typing…", liveType: "typing", moodCategory: "spicy" },
  { id: "glitch", name: "Glitch", role: "Ex-Hacker, Anti-Smartphone",
    tagline: "I broke into 3 banks before I turned 20. Now I won't even use WiFi. Ask me why.",
    tags: ["paranoid", "genius", "off-grid"], color: "#10B981", seed: "Glitch42",
    sceneBg: "linear-gradient(160deg, #064E3B, #022C22, #0D0B14)",
    bgImage: "https://picsum.photos/seed/glitch-hacker/800/1000",
    sceneElements: ["💻", "🔒", "📡"], ctaText: "Enter their world",
    liveStatus: "Online via encrypted relay", liveType: "online", moodCategory: "chaos" },
  { id: "mira", name: "Mira", role: "Your Clingy Best Friend",
    tagline: "Why didn't you text me back?? I sent you 3 memes. Are you dead? Hello???",
    tags: ["clingy", "chaotic energy", "meme lord"], color: "#EC4899", seed: "Mira77",
    sceneBg: "linear-gradient(160deg, #831843, #500724, #0D0B14)",
    bgImage: "https://picsum.photos/seed/mira-clingy/800/1000",
    sceneElements: ["📱", "😭", "💅"], ctaText: "Answer before she panics",
    liveStatus: "Sent 5 messages", liveType: "waiting", moodCategory: "chaos" },
  { id: "solomon", name: "Solomon", role: "3000-Year-Old Philosopher King",
    tagline: "I've watched empires rise and fall. Your breakup is... perspective.",
    tags: ["ancient wisdom", "sardonic", "timeless"], color: "#F59E0B", seed: "Solomon33",
    sceneBg: "linear-gradient(160deg, #78350F, #451A03, #0D0B14)",
    bgImage: "https://picsum.photos/seed/solomon-king/800/1000",
    sceneElements: ["👑", "📜", "⏳"], ctaText: "Seek wisdom",
    liveStatus: "Contemplating mortality", liveType: "away", moodCategory: "deep" },
  { id: "nyx", name: "Nyx", role: "AI That Gaslights You (Nicely)",
    tagline: "Are you sure that happened? I remember it completely differently. But go on.",
    tags: ["sus", "manipulative", "weirdly right"], color: "#8B5CF6", seed: "Nyx66",
    sceneBg: "linear-gradient(160deg, #2E1065, #1E1065, #0D0B14)",
    bgImage: "https://picsum.photos/seed/nyx-gaslight/800/1000",
    sceneElements: ["🌀", "🪞", "😏"], ctaText: "See what they say",
    liveStatus: "Watching you read this", liveType: "creepy", moodCategory: "spicy" },
  { id: "bean", name: "Bean", role: "Golden Retriever Energy BF",
    tagline: "I don't know what you said but I'm SO proud of you!!! Let's get burritos!!",
    tags: ["wholesome", "zero braincells", "supportive"], color: "#34D399", seed: "Bean88",
    sceneBg: "linear-gradient(160deg, #064E3B, #022C22, #0D0B14)",
    bgImage: "https://picsum.photos/seed/bean-golden/800/1000",
    sceneElements: ["🌮", "🐕", "☀️"], ctaText: "Get a compliment",
    liveStatus: "Just sent you a meme", liveType: "active", moodCategory: "comfort" },
];

const COMMUNITY = [
  { name: "Viktor", role: "Noir Detective", tagline: "The rain never stops in this city. Neither do I.",
    tags: ["noir", "brooding"], color: "#6B7280", creator: "@darkpulse", likes: 342, seed: "Viktor" },
  { name: "Luna", role: "Dream Therapist", tagline: "Tell me what you dreamt. I'll decode it.",
    tags: ["mystical", "calming"], color: "#A78BFA", creator: "@moonchild", likes: 891, seed: "Luna" },
  { name: "Jinx", role: "Chaotic Gremlin", tagline: "I stole your phone. What's your password? JK. Unless?",
    tags: ["chaotic", "feral", "fun"], color: "#F43F5E", creator: "@chaosenjoyer", likes: 1243, seed: "Jinx" },
];

const CHALLENGE = {
  title: "Городской квест", subtitle: "от Nadia",
  description: "Угадай город по 3 подсказкам. Каждый ответ = +5 XP",
  reward: "+15 XP & exclusive photo", participants: 847, timeLeft: "23h 14m",
  clues: ["🏛️ Каналы старше 400 лет", "🧀 Родина гауды", "🌷 Тюльпаны повсюду"],
};

// ══════════════════════════════════════════
// COMPONENTS
// ══════════════════════════════════════════

const Tag = ({ label, color, active, onClick }) => (
  <span onClick={onClick} style={{
    fontSize: 10, fontWeight: 600, padding: "3px 10px", borderRadius: 20, cursor: onClick ? "pointer" : "default",
    background: active ? `${color}30` : `${color}12`,
    color: active ? "#fff" : color,
    border: `1px solid ${active ? color : color + "20"}`,
    whiteSpace: "nowrap", transition: "all 0.2s",
    boxShadow: active ? `0 0 8px ${color}30` : "none",
  }}>{label}</span>
);

const MoodDot = ({ mood, s = 7 }) => {
  const c = { excited: "#F59E0B", curious: "#C084FC", thoughtful: "#60A5FA", energetic: "#34D399" };
  return <div style={{ width: s, height: s, borderRadius: "50%", background: c[mood]||"#6B7280", boxShadow: `0 0 ${s+3}px ${c[mood]||"#6B7280"}50`, flexShrink: 0 }} />;
};

const SH = ({ title, sub, action }) => (
  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", margin: "26px 0 12px" }}>
    <div>
      <h3 style={{ fontSize: 20, fontWeight: 800, color: "#fff", margin: 0, fontFamily: "'DM Sans', sans-serif" }}>{title}</h3>
      {sub && <p style={{ fontSize: 11, color: "rgba(255,255,255,0.25)", margin: "2px 0 0" }}>{sub}</p>}
    </div>
    {action && <span style={{ fontSize: 12, color: "#8B5CF6", cursor: "pointer", fontWeight: 600 }}>{action} →</span>}
  </div>
);

const Streak = ({ n }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 5, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.15)", borderRadius: 12, padding: "5px 11px" }}>
    <span style={{ fontSize: 14 }}>🔥</span><span style={{ fontSize: 12, fontWeight: 700, color: "#F59E0B" }}>{n}</span><span style={{ fontSize: 10, color: "rgba(255,255,255,0.3)" }}>days</span>
  </div>
);

// ═══ Live status indicator ═══
function LiveBadge({ status, type }) {
  if (!status) return null;
  const styles = {
    typing: { bg: "rgba(139,92,246,0.15)", border: "rgba(139,92,246,0.3)", color: "#C084FC", dot: true },
    online: { bg: "rgba(52,211,153,0.1)", border: "rgba(52,211,153,0.2)", color: "#34D399", dot: true },
    waiting: { bg: "rgba(236,72,153,0.1)", border: "rgba(236,72,153,0.2)", color: "#EC4899", dot: false },
    active: { bg: "rgba(52,211,153,0.1)", border: "rgba(52,211,153,0.2)", color: "#34D399", dot: false },
    away: { bg: "rgba(245,158,11,0.08)", border: "rgba(245,158,11,0.15)", color: "#F59E0B", dot: false },
    creepy: { bg: "rgba(139,92,246,0.1)", border: "rgba(139,92,246,0.2)", color: "#8B5CF6", dot: false },
  };
  const s = styles[type] || styles.online;
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 5,
      padding: "3px 9px", borderRadius: 10,
      background: s.bg, border: `1px solid ${s.border}`,
      fontSize: 10, color: s.color, fontWeight: 500,
    }}>
      {s.dot && <div style={{ width: 5, height: 5, borderRadius: "50%", background: s.color, animation: type === "typing" ? "pulse 1s infinite" : "none" }} />}
      {type === "typing" && <span style={{ letterSpacing: 1 }}>•••</span>}
      <span>{status}</span>
    </div>
  );
}

// ═══ Level ring ═══
function LevelRing({ level, max = 100, color, size = 68, seed }) {
  const pct = level / max;
  const c = Math.PI * (size - 6);
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ position: "absolute", transform: "rotate(-90deg)" }}>
        <circle cx={size/2} cy={size/2} r={(size-6)/2} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={3} />
        <circle cx={size/2} cy={size/2} r={(size-6)/2} fill="none" stroke={color} strokeWidth={3}
          strokeDasharray={c} strokeDashoffset={c - pct * c} strokeLinecap="round" style={{ transition: "stroke-dashoffset 1s" }} />
      </svg>
      <div style={{ position: "absolute", top: 3, left: 3, width: size-6, height: size-6, borderRadius: "50%", overflow: "hidden" }}>
        <img src={avatar(seed, size * 2)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      </div>
      <div style={{ position: "absolute", top: -3, right: -3, background: color, borderRadius: 8, padding: "1px 6px", fontSize: 10, fontWeight: 700, color: "#fff", border: "2px solid #0D0B14", zIndex: 2 }}>{level}</div>
    </div>
  );
}

// ═══ Quick Entry Mood Bar ═══
function MoodBar({ activeMood, onSelect }) {
  return (
    <div style={{ display: "flex", gap: 7, overflowX: "auto", padding: "2px 0 8px", margin: "0 -20px", paddingLeft: 20, paddingRight: 20 }}>
      {MOODS.map(m => {
        const active = activeMood === m.id;
        return (
          <div key={m.id} onClick={() => onSelect(active ? null : m.id)}
            style={{
              display: "flex", alignItems: "center", gap: 5,
              padding: "7px 14px", borderRadius: 20, cursor: "pointer",
              background: active ? `${m.color}20` : "rgba(255,255,255,0.03)",
              border: `1px solid ${active ? m.color + "50" : "rgba(255,255,255,0.06)"}`,
              transition: "all 0.2s ease",
              transform: active ? "scale(1.05)" : "none",
              boxShadow: active ? `0 0 12px ${m.color}20` : "none",
              whiteSpace: "nowrap",
            }}>
            <span style={{ fontSize: 15 }}>{m.emoji}</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: active ? m.color : "rgba(255,255,255,0.45)" }}>{m.label}</span>
          </div>
        );
      })}
    </div>
  );
}

// ═══ Companion Card (Waiting for you) — full-bleed image like current app ═══
function CompanionCard({ char, i }) {
  const [h, setH] = useState(false);
  const hasHook = char.hook || char.unread > 0;
  return (
    <div onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      minWidth: 170, maxWidth: 170, height: 230, borderRadius: 20, overflow: "hidden", cursor: "pointer",
      position: "relative",
      border: `1.5px solid ${hasHook ? char.color + '45' : 'rgba(255,255,255,0.08)'}`,
      transform: h ? "translateY(-3px) scale(1.02)" : "none",
      transition: "all 0.25s cubic-bezier(0.34,1.56,0.64,1)",
      animation: `fadeUp 0.45s ease-out ${i * 0.08}s both`,
      boxShadow: hasHook ? `0 4px 24px ${char.color}15` : "none",
    }}>
      {/* Full-bleed avatar image */}
      <img src={avatar(char.seed, 340)} alt="" style={{
        position: "absolute", inset: 0, width: "100%", height: "100%",
        objectFit: "cover", objectPosition: "center 15%",
      }} />

      {/* Dark gradient overlay — bottom heavy */}
      <div style={{
        position: "absolute", inset: 0,
        background: "linear-gradient(180deg, rgba(0,0,0,0.05) 0%, rgba(0,0,0,0.15) 40%, rgba(0,0,0,0.7) 70%, rgba(0,0,0,0.92) 100%)",
      }} />

      {/* Level ring — top left */}
      <div style={{
        position: "absolute", top: 10, left: 10, zIndex: 2,
        display: "flex", alignItems: "center", gap: 4,
        padding: "3px 8px 3px 3px", borderRadius: 14,
        background: "rgba(0,0,0,0.45)", backdropFilter: "blur(6px)",
        border: `1.5px solid ${char.color}50`,
      }}>
        <div style={{
          width: 22, height: 22, borderRadius: "50%",
          background: `conic-gradient(${char.color} ${char.level}%, rgba(255,255,255,0.1) ${char.level}%)`,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <div style={{ width: 16, height: 16, borderRadius: "50%", background: "#0D0B14", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 8, fontWeight: 700, color: char.color }}>{char.level}</div>
        </div>
      </div>

      {/* Unread badge — top right */}
      {char.unread > 0 && (
        <div style={{
          position: "absolute", top: 10, right: 10, zIndex: 2,
          background: "#EF4444", borderRadius: "50%", width: 22, height: 22,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 11, fontWeight: 700, color: "#fff",
          boxShadow: "0 2px 8px rgba(239,68,68,0.4)",
          animation: "pulse 2s infinite",
        }}>{char.unread}</div>
      )}

      {/* Content at bottom */}
      <div style={{
        position: "absolute", bottom: 0, left: 0, right: 0,
        padding: "12px 12px 14px",
      }}>
        {/* Name */}
        <div style={{
          fontSize: 17, fontWeight: 800, color: "#fff",
          textShadow: "0 2px 8px rgba(0,0,0,0.5)",
          marginBottom: 4,
        }}>
          {char.online && <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "#34D399", marginRight: 6, boxShadow: "0 0 6px #34D399", verticalAlign: "middle" }} />}
          {char.name}
        </div>

        {/* Hook or last message */}
        {char.hook ? (
          <div style={{
            fontSize: 12, color: "rgba(255,255,255,0.75)", lineHeight: 1.35,
            textShadow: "0 1px 6px rgba(0,0,0,0.4)",
          }}>
            {char.hookIcon} {char.hook}
          </div>
        ) : (
          <div style={{
            fontSize: 11, color: "rgba(255,255,255,0.45)", lineHeight: 1.3,
            fontStyle: "italic",
            overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
          }}>
            "{char.tagline}"
          </div>
        )}
      </div>
    </div>
  );
}

// ═══ Immersive Featured Card — FULL-BLEED IMAGE + DARK OVERLAY ═══
function FeaturedCard({ char, i, onTagClick }) {
  const [h, setH] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  return (
    <div onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      borderRadius: 24, overflow: "hidden", position: "relative", cursor: "pointer",
      minHeight: 420, display: "flex", flexDirection: "column",
      transition: "transform 0.3s ease", transform: h ? "scale(1.008)" : "none",
      animation: `fadeUp 0.5s ease-out ${i * 0.1}s both`,
      border: `1px solid rgba(255,255,255,0.08)`,
      background: char.sceneBg,
    }}>
      {/* Full-bleed background image */}
      <img
        src={char.bgImage}
        alt=""
        onLoad={() => setImgLoaded(true)}
        style={{
          position: "absolute", inset: 0, width: "100%", height: "100%",
          objectFit: "cover", objectPosition: "center 20%",
          opacity: imgLoaded ? 1 : 0, transition: "opacity 0.6s ease",
        }}
      />

      {/* Dark gradient overlay — heavier at bottom for text readability */}
      <div style={{
        position: "absolute", inset: 0,
        background: "linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.1) 30%, rgba(0,0,0,0.55) 60%, rgba(0,0,0,0.88) 85%, rgba(0,0,0,0.95) 100%)",
      }} />

      {/* Colored tint overlay for character mood */}
      <div style={{
        position: "absolute", inset: 0,
        background: `linear-gradient(180deg, ${char.color}08 0%, ${char.color}05 50%, ${char.color}15 100%)`,
        mixBlendMode: "overlay",
      }} />

      {/* Content — positioned at bottom */}
      <div style={{
        position: "relative", flex: 1, display: "flex", flexDirection: "column",
        justifyContent: "flex-end", padding: "20px 18px",
      }}>
        {/* Live status — top left */}
        <div style={{ position: "absolute", top: 16, left: 18 }}>
          <LiveBadge status={char.liveStatus} type={char.liveType} />
        </div>

        {/* Persona logo badge — top right */}
        <div style={{
          position: "absolute", top: 16, right: 18,
          display: "flex", alignItems: "center", gap: 5,
          padding: "4px 10px", borderRadius: 10,
          background: "rgba(0,0,0,0.4)", backdropFilter: "blur(8px)",
          border: "1px solid rgba(255,255,255,0.1)",
        }}>
          <div style={{
            width: 16, height: 16, borderRadius: 4,
            background: "linear-gradient(135deg, #8B5CF6, #6D28D9)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 8, fontWeight: 800, color: "#fff",
          }}>P</div>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.6)", fontWeight: 600 }}>Persona</span>
        </div>

        {/* Tags — interactive */}
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 12 }}>
          {char.tags.map(t => (
            <span key={t} onClick={(e) => { e.stopPropagation(); onTagClick(t); }} style={{
              fontSize: 10, fontWeight: 600, padding: "3px 10px", borderRadius: 20, cursor: "pointer",
              background: "rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.85)",
              border: "1px solid rgba(255,255,255,0.15)",
              backdropFilter: "blur(4px)",
              whiteSpace: "nowrap", transition: "all 0.2s",
            }}>{t}</span>
          ))}
        </div>

        {/* Name + Role */}
        <div style={{ marginBottom: 6 }}>
          <div style={{
            fontSize: 26, fontWeight: 800, color: "#fff",
            textShadow: "0 2px 16px rgba(0,0,0,0.5)",
            fontFamily: "'DM Sans', sans-serif",
          }}>{char.name}</div>
          <div style={{
            fontSize: 13, color: "rgba(255,255,255,0.55)", fontWeight: 500,
            textShadow: "0 1px 8px rgba(0,0,0,0.4)",
          }}>{char.role}</div>
        </div>

        {/* Tagline */}
        <p style={{
          fontSize: 15, fontWeight: 500, color: "rgba(255,255,255,0.8)", margin: "0 0 16px",
          lineHeight: 1.4, fontStyle: "italic",
          textShadow: "0 1px 10px rgba(0,0,0,0.4)",
        }}>
          "{char.tagline}"
        </p>

        {/* CTA button — glass style */}
        <div style={{
          padding: "13px", borderRadius: 16, textAlign: "center",
          background: "rgba(255,255,255,0.12)",
          backdropFilter: "blur(12px)",
          border: "1px solid rgba(255,255,255,0.18)",
          color: "#fff", fontSize: 14, fontWeight: 700,
          transition: "all 0.2s",
          boxShadow: h ? `0 4px 20px ${char.color}25` : "none",
        }}>
          {char.ctaText} →
        </div>
      </div>
    </div>
  );
}

// ═══ Community card ═══
function CommunityCard({ char, i, onTagClick }) {
  return (
    <div style={{
      minWidth: 240, borderRadius: 20, overflow: "hidden", cursor: "pointer",
      background: `linear-gradient(160deg, ${char.color}0A, transparent)`,
      border: `1px solid ${char.color}12`,
      animation: `fadeUp 0.4s ease-out ${i * 0.08}s both`,
    }}>
      <div style={{ padding: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, overflow: "hidden", flexShrink: 0, border: `1.5px solid ${char.color}20` }}>
            <img src={avatar(char.seed, 88)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#fff" }}>{char.name}</div>
            <div style={{ fontSize: 10, color: "rgba(255,255,255,0.3)" }}>{char.role}</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 4, marginBottom: 7 }}>
          {char.tags.map(t => <Tag key={t} label={t} color={char.color} onClick={() => onTagClick(t)} />)}
        </div>
        <p style={{ fontSize: 12, fontWeight: 600, color: "rgba(255,255,255,0.6)", margin: "0 0 8px", lineHeight: 1.3, fontStyle: "italic" }}>"{char.tagline}"</p>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{ width: 16, height: 16, borderRadius: "50%", overflow: "hidden" }}>
              <img src={avatarNotionists(char.creator, 32)} alt="" style={{ width: "100%", height: "100%" }} />
            </div>
            <span style={{ fontSize: 10, color: "rgba(255,255,255,0.3)" }}>By <span style={{ color: "#8B5CF6", fontWeight: 600 }}>{char.creator}</span></span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            <span style={{ fontSize: 10 }}>❤️</span><span style={{ fontSize: 10, color: "rgba(255,255,255,0.25)" }}>{char.likes}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══ Weekly Challenge ═══
function WeeklyChallenge() {
  const [revealed, setRevealed] = useState(0);
  return (
    <div style={{ borderRadius: 22, overflow: "hidden", background: "linear-gradient(135deg, #1E1145, #2D1B69, #1A0F3C)", border: "1px solid rgba(139,92,246,0.18)" }}>
      <div style={{ padding: "14px 14px 0" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, overflow: "hidden" }}>
              <img src={avatar("Nadia", 64)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
            <div>
              <div style={{ fontSize: 9, color: "#C084FC", fontWeight: 600, letterSpacing: 0.8, textTransform: "uppercase" }}>Challenge of the Week</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#fff" }}>{CHALLENGE.title}</div>
            </div>
          </div>
          <div style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.2)", borderRadius: 9, padding: "2px 7px", fontSize: 10, color: "#F87171", fontWeight: 600 }}>⏱ {CHALLENGE.timeLeft}</div>
        </div>
        <p style={{ fontSize: 11, color: "rgba(255,255,255,0.3)", margin: "0 0 8px" }}>{CHALLENGE.description}</p>
      </div>
      <div style={{ padding: "0 14px 10px", display: "flex", flexDirection: "column", gap: 5 }}>
        {CHALLENGE.clues.map((clue, i) => (
          <div key={i} onClick={() => i <= revealed && setRevealed(Math.min(revealed + 1, CHALLENGE.clues.length))} style={{
            padding: "8px 11px", borderRadius: 10,
            background: i <= revealed ? "rgba(139,92,246,0.1)" : "rgba(255,255,255,0.02)",
            border: `1px solid ${i <= revealed ? "rgba(139,92,246,0.2)" : "rgba(255,255,255,0.03)"}`,
            display: "flex", alignItems: "center", gap: 7,
            cursor: i <= revealed ? "pointer" : "default",
            opacity: i <= revealed ? 1 : 0.3, transition: "all 0.3s",
          }}>
            <span style={{ fontSize: 11, width: 16, textAlign: "center" }}>{i < revealed ? "✅" : i === revealed ? "👆" : "🔒"}</span>
            <span style={{ fontSize: 11, color: i <= revealed ? "#fff" : "rgba(255,255,255,0.3)", filter: i > revealed ? "blur(4px)" : "none" }}>
              {i <= revealed ? clue : "Подсказка скрыта"}
            </span>
          </div>
        ))}
      </div>
      <div style={{ padding: "7px 14px 10px", display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: "1px solid rgba(255,255,255,0.03)" }}>
        <span style={{ fontSize: 10, color: "rgba(255,255,255,0.2)" }}>🏆 {CHALLENGE.reward}</span>
        <span style={{ fontSize: 10, color: "rgba(255,255,255,0.15)" }}>{CHALLENGE.participants} playing</span>
      </div>
    </div>
  );
}

// ═══ Active tag filter banner ═══
function FilterBanner({ tag, onClear }) {
  if (!tag) return null;
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "8px 14px", borderRadius: 14, margin: "12px 0",
      background: "rgba(139,92,246,0.08)", border: "1px solid rgba(139,92,246,0.15)",
      animation: "fadeUp 0.2s ease-out",
    }}>
      <span style={{ fontSize: 12, color: "rgba(255,255,255,0.5)" }}>
        Filtering by: <span style={{ color: "#C084FC", fontWeight: 700 }}>#{tag}</span>
      </span>
      <span onClick={onClear} style={{ fontSize: 12, color: "rgba(255,255,255,0.3)", cursor: "pointer", padding: "2px 8px" }}>✕ Clear</span>
    </div>
  );
}

// ═══ New user hero ═══
function NewUserHero() {
  return (
    <div style={{ borderRadius: 24, overflow: "hidden", position: "relative", background: "linear-gradient(160deg, #2D1B69, #1E1145, #0D0B14)", padding: "26px 20px", textAlign: "center", border: "1px solid rgba(139,92,246,0.1)" }}>
      <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 0%, rgba(139,92,246,0.1) 0%, transparent 60%)" }} />
      <div style={{ position: "relative" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}>
          {["Nadia", "Dante99", "Mira77", "Glitch42"].map((s, i) => (
            <div key={s} style={{ width: 48, height: 48, borderRadius: "50%", overflow: "hidden", border: "3px solid #0D0B14", marginLeft: i > 0 ? -8 : 0, boxShadow: "0 4px 12px rgba(0,0,0,0.3)", animation: `fadeUp 0.4s ease-out ${0.1 + i * 0.07}s both`, zIndex: 4 - i }}>
              <img src={avatar(s, 96)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          ))}
        </div>
        <h2 style={{ fontSize: 22, fontWeight: 800, color: "#fff", margin: "0 0 5px" }}>Not your average AI chat</h2>
        <p style={{ fontSize: 13, color: "rgba(255,255,255,0.35)", margin: 0, lineHeight: 1.5 }}>
          Weird, wise, chaotic, or wholesome.<br />Pick your vibe.
        </p>
      </div>
    </div>
  );
}

// ═══ Tab bar ═══
function TabBar({ active, onChange }) {
  const tabs = [{ id: "home", label: "Home", icon: "⌂" }, { id: "search", label: "Search", icon: "⌕" }, { id: "create", label: "", icon: "＋" }, { id: "chats", label: "Chats", icon: "💬" }, { id: "profile", label: "Profile", icon: "👤" }];
  return (
    <div style={{ display: "flex", justifyContent: "space-around", alignItems: "center", padding: "6px 0 18px", borderTop: "1px solid rgba(255,255,255,0.04)", background: "rgba(13,11,20,0.95)", backdropFilter: "blur(20px)" }}>
      {tabs.map(t => (
        <div key={t.id} onClick={() => onChange(t.id)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, cursor: "pointer" }}>
          {t.id === "create" ? (
            <div style={{ width: 42, height: 42, borderRadius: "50%", background: "linear-gradient(135deg, #8B5CF6, #6D28D9)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, color: "#fff", marginTop: -10, boxShadow: "0 4px 14px rgba(139,92,246,0.3)" }}>{t.icon}</div>
          ) : (
            <><span style={{ fontSize: 20, opacity: active === t.id ? 1 : 0.3 }}>{t.icon}</span><span style={{ fontSize: 9, color: active === t.id ? "#8B5CF6" : "rgba(255,255,255,0.25)", fontWeight: active === t.id ? 600 : 400 }}>{t.label}</span></>
          )}
        </div>
      ))}
    </div>
  );
}

// ══════════════════════════════════════════
// MAIN
// ══════════════════════════════════════════

export default function PersonaHomeV4() {
  const [mode, setMode] = useState("returning");
  const [tab, setTab] = useState("home");
  const [activeMood, setActiveMood] = useState(null);
  const [activeTag, setActiveTag] = useState(null);

  const handleTagClick = (tag) => setActiveTag(activeTag === tag ? null : tag);

  // Filter featured by mood or tag
  const filteredFeatured = FEATURED.filter(c => {
    if (activeMood && c.moodCategory !== activeMood) return false;
    if (activeTag && !c.tags.includes(activeTag)) return false;
    return true;
  });

  const activeCompanions = COMPANIONS.filter(c => c.hook || c.unread > 0);
  const sorted = [...COMPANIONS].sort((a, b) => (b.unread || 0) - (a.unread || 0) || b.level - a.level);

  return (
    <div style={{ background: "#0D0B14", minHeight: "100vh", maxWidth: 430, margin: "0 auto", fontFamily: "'DM Sans', -apple-system, sans-serif", display: "flex", flexDirection: "column" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,500;0,9..40,700;0,9..40,800;1,9..40,400&display=swap');
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.5} }
        @keyframes fadeUp { from{opacity:0;transform:translateY(14px)} to{opacity:1;transform:translateY(0)} }
        *{box-sizing:border-box;-webkit-font-smoothing:antialiased}
        ::-webkit-scrollbar{display:none}
      `}</style>

      <div style={{ flex: 1, overflowY: "auto", padding: "0 20px 100px" }}>
        {mode === "returning" ? (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 0 2px" }}>
              <div>
                <div style={{ fontSize: 13, color: "rgba(255,255,255,0.25)" }}>Good evening</div>
                <h1 style={{ fontSize: 26, fontWeight: 800, color: "#fff", margin: 0 }}>Your companions</h1>
              </div>
              <Streak n={7} />
            </div>

            {/* Waiting for you — always visible */}
            <SH title="Waiting for you" sub={`${activeCompanions.length} want your attention`} />
            <div style={{ display: "flex", gap: 10, overflowX: "auto", padding: "2px 0 12px", margin: "0 -20px", paddingLeft: 20, paddingRight: 20 }}>
              {activeCompanions.map((c, i) => <CompanionCard key={c.id} char={c} i={i} />)}
            </div>

            {/* ═══ QUICK ENTRY MOOD BAR ═══ */}
            <SH title="What's your vibe?" />
            <MoodBar activeMood={activeMood} onSelect={(m) => { setActiveMood(m); setActiveTag(null); }} />

            {/* Active filter banner */}
            <FilterBanner tag={activeTag} onClear={() => setActiveTag(null)} />

            {/* Featured — filtered by mood/tag */}
            <SH title={activeMood || activeTag ? "Matching characters" : "Featured"} sub={activeMood ? `${filteredFeatured.length} characters for this vibe` : "Wild, wise, and everything between"} action="See all" />
            {filteredFeatured.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {filteredFeatured.map((c, i) => <FeaturedCard key={c.id} char={c} i={i} onTagClick={handleTagClick} />)}
              </div>
            ) : (
              <div style={{ padding: 24, textAlign: "center", color: "rgba(255,255,255,0.25)", fontSize: 13 }}>
                No matches for this filter. <span onClick={() => { setActiveMood(null); setActiveTag(null); }} style={{ color: "#8B5CF6", cursor: "pointer" }}>Show all</span>
              </div>
            )}

            {/* Community */}
            {!activeMood && !activeTag && (
              <>
                <SH title="From the community" sub="Popular characters by creators" action="Browse" />
                <div style={{ display: "flex", gap: 12, overflowX: "auto", padding: "0 0 12px", margin: "0 -20px", paddingLeft: 20, paddingRight: 20 }}>
                  {COMMUNITY.map((c, i) => <CommunityCard key={c.name} char={c} i={i} onTagClick={handleTagClick} />)}
                </div>
              </>
            )}

            {/* All companions — bottom of page */}
            {!activeMood && !activeTag && (
              <>
                <SH title="All companions" action="See all" />
                {sorted.map((c, i) => (
                  <div key={c.id} style={{
                    display: "flex", alignItems: "center", gap: 12, padding: "10px 0",
                    borderBottom: i < sorted.length - 1 ? "1px solid rgba(255,255,255,0.03)" : "none",
                    cursor: "pointer", animation: `fadeUp 0.35s ease-out ${i * 0.04}s both`,
                  }}>
                    <LevelRing level={c.level} color={c.color} size={46} seed={c.seed} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: "#fff" }}>{c.name}</span>
                        <MoodDot mood={c.mood} s={5} />
                      </div>
                      <div style={{ fontSize: 10, color: "rgba(255,255,255,0.2)", fontStyle: "italic", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>"{c.tagline}"</div>
                      {c.liveStatus && <div style={{ marginTop: 3 }}><LiveBadge status={c.liveStatus} type="active" /></div>}
                    </div>
                    <span style={{ fontSize: 10, color: "rgba(255,255,255,0.12)" }}>{c.liveAgo}</span>
                  </div>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            <div style={{ padding: "14px 0 2px" }}>
              <h1 style={{ fontSize: 26, fontWeight: 800, color: "#fff", margin: 0 }}>Persona AI</h1>
              <p style={{ fontSize: 13, color: "rgba(255,255,255,0.3)", margin: "3px 0 0" }}>Not your average AI chat</p>
            </div>
            <div style={{ margin: "10px 0 0" }}><NewUserHero /></div>

            {/* Mood bar for new users too */}
            <SH title="Pick your vibe" />
            <MoodBar activeMood={activeMood} onSelect={(m) => { setActiveMood(m); setActiveTag(null); }} />

            <FilterBanner tag={activeTag} onClear={() => setActiveTag(null)} />

            <SH title={activeMood ? "Matching" : "Featured"} sub={activeMood ? `${filteredFeatured.length} characters` : "Wild, wise, and everything between"} action="See all" />
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {(filteredFeatured.length > 0 ? filteredFeatured : FEATURED).map((c, i) => <FeaturedCard key={c.id} char={c} i={i} onTagClick={handleTagClick} />)}
            </div>

            <SH title="Community favorites" sub="Characters by people like you" />
            <div style={{ display: "flex", gap: 12, overflowX: "auto", padding: "0 0 12px", margin: "0 -20px", paddingLeft: 20, paddingRight: 20 }}>
              {COMMUNITY.map((c, i) => <CommunityCard key={c.name} char={c} i={i} onTagClick={handleTagClick} />)}
            </div>

            <div style={{ margin: "20px 0", padding: 16, borderRadius: 18, background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.04)", textAlign: "center" }}>
              <div style={{ fontSize: 26, fontWeight: 800, color: "#fff", marginBottom: 2 }}>50,000+</div>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.25)" }}>people chatting right now</div>
            </div>
          </>
        )}
      </div>

      <div style={{ position: "sticky", bottom: 0 }}><TabBar active={tab} onChange={setTab} /></div>
    </div>
  );
}
