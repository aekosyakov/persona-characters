import { useState, useEffect, useRef } from "react";

const ACCENT_COLORS = [
  "#7f77dd", "#d4537e", "#1d9e75", "#ef9f27",
  "#378add", "#d85a30", "#e24b4a", "#888780",
];

const STYLES = [
  { icon: "🎬", name: "Pixar 3D" },
  { icon: "⛩️", name: "Anime" },
  { icon: "📷", name: "Semi-real" },
  { icon: "🎮", name: "Game char" },
  { icon: "🌸", name: "Soft illus" },
  { icon: "🎎", name: "Chibi" },
  { icon: "🌆", name: "Cyberpunk" },
  { icon: "🧙", name: "Fantasy" },
  { icon: "🖌️", name: "Watercolor" },
];

const OUTFITS = [
  { icon: "👕", name: "Casual" },
  { icon: "🧥", name: "Streetwear" },
  { icon: "👗", name: "Elegant" },
  { icon: "📚", name: "Academic" },
  { icon: "🏋️", name: "Sporty" },
  { icon: "🌿", name: "Bohemian" },
];

const TRAITS = ["Witty","Caring","Mysterious","Bold","Playful","Intellectual","Sarcastic","Warm","Adventurous","Creative"];
const INTERESTS = ["Music","Gaming","Art","Travel","Film","Fitness","Books","Food","Tech"];
const NAME_SUGGESTIONS = ["Maya","Zara","Nora","Iris","Elara","Cleo"];

const CHARACTERS = [
  { name: "Sofia",  age: 24, bg: "#1a1530", accent: "#c4a0ff", vibe: "Intellectual", tags: ["Witty","Curious"] },
  { name: "Luna",   age: 22, bg: "#201520", accent: "#ffb0c8", vibe: "Warm",         tags: ["Caring","Dreamy"] },
  { name: "Kai",    age: 26, bg: "#0e1a25", accent: "#80c8ff", vibe: "Deep",         tags: ["Bold","Creative"] },
  { name: "Aria",   age: 23, bg: "#1a1f10", accent: "#a0d060", vibe: "Flirt",        tags: ["Playful","Free"] },
  { name: "Marcus", age: 28, bg: "#1a150e", accent: "#ffa060", vibe: "Warm",         tags: ["Calm","Honest"] },
  { name: "Yuki",   age: 21, bg: "#1a101a", accent: "#e080ff", vibe: "Deep",         tags: ["Mysterious","Artistic"] },
  { name: "Lena",   age: 25, bg: "#10181a", accent: "#60e8d0", vibe: "Intellectual", tags: ["Sharp","Witty"] },
  { name: "Sasha",  age: 27, bg: "#181420", accent: "#ffcc80", vibe: "Flirt",        tags: ["Charming","Fun"] },
];

const AVATAR_BGS = ["#1a1530","#201528","#101830","#181020","#1a1820","#1a2030","#201818","#18201a"];

const css = `
  @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'DM Sans', sans-serif; background: #f0eef8; }
  .wizard-root { display: flex; flex-direction: column; align-items: center; padding: 24px 0; gap: 16px; min-height: 100vh; }
  .nav-row { display: flex; align-items: center; gap: 12px; }
  .nav-btn { background: #f0eef8; border: 1px solid #d0cce8; border-radius: 8px; padding: 6px 18px; font-size: 13px; cursor: pointer; font-family: inherit; color: #333; transition: background .15s; }
  .nav-btn:hover:not(:disabled) { background: #e4e0f4; }
  .nav-btn:disabled { opacity: 0.3; cursor: default; }
  .screen-label { font-size: 12px; color: #888; min-width: 200px; text-align: center; }
  .phone { width: 375px; border-radius: 44px; border: 8px solid #1a1a1f; background: #08080d; overflow: hidden; box-shadow: 0 0 0 1px #2a2a35; position: relative; }
  .status-bar { display: flex; justify-content: space-between; align-items: center; padding: 14px 24px 0; }
  .status-time { color: #888; font-size: 12px; font-weight: 500; }
  .status-icons { display: flex; gap: 4px; align-items: center; }
  .screen-inner { min-height: 760px; background: #08080d; display: flex; flex-direction: column; }
  .progress-bar-wrap { display: flex; gap: 4px; margin-bottom: 16px; }
  .progress-seg { height: 3px; border-radius: 2px; flex: 1; background: #222; transition: background .3s; }
  .progress-seg.done { background: #7f77dd; }
  .progress-seg.active { background: #534ab7; opacity: 0.6; }
  .back-btn { color: #666; font-size: 22px; cursor: pointer; line-height: 1; margin-bottom: 6px; display: inline-block; user-select: none; }
  .step-title { font-size: 22px; font-weight: 600; color: #fff; margin-bottom: 2px; }
  .step-sub { font-size: 13px; color: #555; margin-bottom: 16px; }
  .section-lbl { font-size: 11px; color: #555; text-transform: uppercase; letter-spacing: 1px; font-weight: 500; margin: 0 24px 8px; }
  .bottom-btn { margin: 16px 24px 28px; border-radius: 16px; padding: 15px; text-align: center; color: #fff; font-size: 15px; font-weight: 500; cursor: pointer; font-family: inherit; border: none; transition: background .15s; flex-shrink: 0; }
  .chip { background: #111118; border: 1.5px solid #222; border-radius: 20px; padding: 7px 13px; font-size: 13px; color: #888; cursor: pointer; white-space: nowrap; user-select: none; transition: border-color .15s, background .15s, color .15s; }
  .chip.sel { background: #1a1730; border-color: #7f77dd; color: #c4baff; }
  .chip:hover:not(.sel) { border-color: #333; color: #aaa; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 24px; margin-bottom: 16px; }

  /* S1 */
  .s1-logo { font-size: 13px; color: #9d8fff; letter-spacing: 2px; text-transform: uppercase; text-align: center; padding: 28px 0 20px; font-weight: 500; }
  .s1-hed { font-size: 28px; font-weight: 600; color: #fff; padding: 0 24px; margin-bottom: 4px; }
  .s1-sub { font-size: 14px; color: #555; padding: 0 24px; margin-bottom: 20px; }
  .char-scroll { display: flex; gap: 10px; padding: 0 24px 20px; overflow-x: auto; scrollbar-width: none; }
  .char-scroll::-webkit-scrollbar { display: none; }
  .char-chip { display: flex; flex-direction: column; align-items: center; gap: 6px; flex-shrink: 0; cursor: pointer; }
  .char-av { width: 56px; height: 56px; border-radius: 18px; display: flex; align-items: center; justify-content: center; border: 2px solid transparent; transition: border-color .2s; }
  .char-av:hover { border-color: #534ab7; }
  .char-name { font-size: 10px; color: #555; text-align: center; }
  .divider-line { display: flex; align-items: center; gap: 10px; padding: 0 24px; margin-bottom: 16px; }
  .divider-line::before, .divider-line::after { content: ''; flex: 1; height: 1px; background: #1e1e2a; }
  .divider-line span { font-size: 11px; color: #333; }
  .choice-card { background: #111118; border: 1.5px solid #2a2a3a; border-radius: 18px; padding: 18px 16px; margin: 0 24px 12px; display: flex; align-items: center; gap: 14px; cursor: pointer; transition: border-color .2s; }
  .choice-card:hover { border-color: #534ab7; }
  .choice-card.primary { border-color: #534ab7; background: #14122a; }
  .choice-icon { width: 44px; height: 44px; border-radius: 13px; display: flex; align-items: center; justify-content: center; font-size: 20px; flex-shrink: 0; }
  .choice-text h3 { color: #fff; font-size: 15px; font-weight: 500; margin-bottom: 2px; }
  .choice-text p { color: #555; font-size: 12px; line-height: 1.4; }
  .choice-arr { margin-left: auto; font-size: 18px; }

  /* S2 style grid */
  .style-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; padding: 0 24px; margin-bottom: 4px; }
  .style-card { background: #111118; border: 1.5px solid #222; border-radius: 14px; padding: 12px 6px 10px; display: flex; flex-direction: column; align-items: center; gap: 7px; cursor: pointer; transition: border-color .15s, background .15s; }
  .style-card.sel { border-color: #7f77dd; background: #1a1730; }
  .style-card:hover:not(.sel) { border-color: #2e2e3e; }
  .style-thumb { width: 50px; height: 50px; border-radius: 10px; background: #1a1a25; display: flex; align-items: center; justify-content: center; font-size: 24px; }
  .style-name { font-size: 11px; color: #888; font-weight: 500; text-align: center; }
  .style-card.sel .style-name { color: #a89fff; }

  /* S3 tabs */
  .tab-row { display: flex; padding: 0 24px; border-bottom: 1px solid #1e1e2a; margin-bottom: 14px; }
  .tab { flex: 1; padding: 10px 0; text-align: center; font-size: 13px; color: #444; cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; transition: color .15s; }
  .tab.active { color: #9d8fff; border-bottom-color: #7f77dd; }
  .gender-row { display: flex; gap: 8px; padding: 0 24px; margin-bottom: 14px; }
  .gender-btn { flex: 1; background: #111118; border: 1.5px solid #222; border-radius: 12px; padding: 10px 4px; text-align: center; cursor: pointer; transition: border-color .15s, background .15s; }
  .gender-btn.sel { border-color: #7f77dd; background: #1a1730; }
  .gender-btn .gi { font-size: 18px; margin-bottom: 3px; }
  .gender-btn .gt { font-size: 11px; color: #777; }
  .gender-btn.sel .gt { color: #a89fff; }
  .color-row { display: flex; gap: 8px; padding: 0 24px; margin-bottom: 14px; flex-wrap: wrap; }
  .col-sw { width: 32px; height: 32px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; transition: transform .15s; }
  .col-sw:hover { transform: scale(1.1); }
  .col-sw.sel { border: 2px solid #fff; box-shadow: 0 0 0 1px #7f77dd; }

  /* S4 outfit */
  .outfit-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 9px; padding: 0 24px; margin-bottom: 14px; }
  .outfit-card { background: #111118; border: 1.5px solid #222; border-radius: 14px; padding: 14px 6px 10px; display: flex; flex-direction: column; align-items: center; gap: 8px; cursor: pointer; transition: border-color .15s, background .15s; }
  .outfit-card.sel { border-color: #7f77dd; background: #1a1730; }
  .outfit-card:hover:not(.sel) { border-color: #2e2e3e; }
  .outfit-icon { width: 48px; height: 48px; border-radius: 10px; background: #1a1a25; display: flex; align-items: center; justify-content: center; font-size: 22px; }
  .outfit-name { font-size: 11px; color: #888; font-weight: 500; }
  .outfit-card.sel .outfit-name { color: #a89fff; }
  .accent-section { padding: 0 24px; margin-bottom: 14px; }
  .accent-label { font-size: 11px; color: #555; text-transform: uppercase; letter-spacing: 1px; font-weight: 500; margin-bottom: 10px; }
  .accent-swatches { display: flex; gap: 10px; flex-wrap: wrap; }
  .accent-sw { width: 34px; height: 34px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; transition: transform .15s; }
  .accent-sw:hover { transform: scale(1.12); }
  .accent-preview { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding: 10px 12px; background: #111118; border-radius: 10px; border: 1px solid #1e1e2a; }
  .accent-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
  .accent-preview-text { font-size: 12px; color: #555; flex: 1; }
  .accent-bar { height: 4px; border-radius: 2px; width: 40px; opacity: 0.4; }

  /* S5 name */
  .name-input { width: 100%; background: #111118; border: 1.5px solid #2a2a3a; border-radius: 14px; padding: 16px; font-size: 18px; color: #fff; font-family: 'DM Sans', sans-serif; font-weight: 500; outline: none; caret-color: #7f77dd; }
  .name-input:focus { border-color: #534ab7; }
  .name-input::placeholder { color: #333; }
  .name-suggestions { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 24px; margin-bottom: 16px; }
  .name-sug { background: #111118; border: 1px dashed #2a2a3a; border-radius: 20px; padding: 7px 14px; font-size: 13px; color: #555; cursor: pointer; font-family: inherit; transition: color .15s, border-color .15s; }
  .name-sug:hover { color: #888; border-color: #444; }
  .char-preview { margin: 0 24px 16px; background: #14122a; border: 1px solid #2e2860; border-radius: 16px; padding: 16px; display: flex; align-items: center; gap: 12px; }
  .cp-av { width: 48px; height: 48px; border-radius: 14px; display: flex; align-items: center; justify-content: center; font-size: 24px; flex-shrink: 0; transition: background .3s; }
  .cp-name { font-size: 16px; color: #fff; font-weight: 500; margin-bottom: 4px; }
  .cp-chips { display: flex; gap: 5px; flex-wrap: wrap; }
  .cp-chip { font-size: 10px; padding: 3px 8px; border-radius: 10px; border: 1px solid; font-weight: 500; }

  /* Browse */
  .browse-inner { flex: 1; display: flex; flex-direction: column; background: #08080d; }
  .browse-header { padding: 18px 24px 0; }
  .browse-title { font-size: 22px; font-weight: 600; color: #fff; margin-bottom: 12px; }
  .vibe-row { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; padding-bottom: 12px; }
  .vibe-row::-webkit-scrollbar { display: none; }
  .vibe-pill { flex-shrink: 0; background: #111118; border: 1.5px solid #222; border-radius: 20px; padding: 6px 14px; font-size: 12px; color: #666; cursor: pointer; white-space: nowrap; transition: all .15s; }
  .vibe-pill.sel { background: #1a1730; border-color: #7f77dd; color: #c4baff; }
  .char-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; padding: 4px 24px 24px; overflow-y: auto; flex: 1; }
  .char-card { background: #111118; border: 1.5px solid #1e1e2a; border-radius: 18px; overflow: hidden; cursor: pointer; transition: border-color .2s; }
  .char-card:hover { border-color: #3a3060; }
  .char-card-img { aspect-ratio: 3/4; display: flex; align-items: center; justify-content: center; position: relative; }
  .char-card-body { padding: 10px 12px 12px; }
  .char-card-name { font-size: 14px; font-weight: 500; color: #fff; margin-bottom: 2px; }
  .char-card-vibe { font-size: 11px; color: #555; margin-bottom: 6px; }
  .char-card-tags { display: flex; gap: 4px; }
  .char-tag { font-size: 10px; padding: 2px 7px; border-radius: 8px; border: 1px solid; font-weight: 500; }
  .start-btn { margin: 0 24px 28px; border-radius: 14px; padding: 14px; text-align: center; font-size: 14px; font-weight: 500; cursor: pointer; border: none; font-family: inherit; }

  .gen-header { padding: 18px 24px 12px; }
  .gen-title { font-size: 21px; font-weight: 600; color: #fff; margin-bottom: 2px; }
  .gen-sub { font-size: 13px; color: #555; }
  .counter-badge { display: inline-flex; align-items: center; gap: 6px; background: #1a1730; border: 1px solid #3a3060; border-radius: 20px; padding: 5px 14px; font-size: 12px; color: #9d8fff; margin: 0 24px 14px; }
  .counter-dot { width: 6px; height: 6px; border-radius: 50%; background: #7f77dd; animation: pulse 1s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.3; } }
  .av-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; padding: 0 24px; }
  .av-card { border-radius: 16px; overflow: hidden; cursor: pointer; position: relative; border: 2px solid transparent; transition: border-color .2s; }
  .av-img { width: 100%; aspect-ratio: 3/4; display: flex; align-items: center; justify-content: center; background: #1a1a25; }
  .av-card.skel .av-img { background: #131320; animation: shim 1.5s ease-in-out infinite; }
  @keyframes shim { 0%,100% { opacity: 0.35; } 50% { opacity: 0.7; } }
  .av-lbl { background: #0e0e18; padding: 7px 10px; }
  .av-lbl span { font-size: 11px; color: #555; }
  .chk-badge { position: absolute; top: 7px; right: 7px; width: 20px; height: 20px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; color: #fff; }
`;

// ── tiny sub-components ──────────────────────────────────────────────────────

function StatusBar() {
  return (
    <div className="status-bar">
      <span className="status-time">9:41</span>
      <div className="status-icons">
        <svg width="15" height="11" viewBox="0 0 15 11">
          <rect x="0" y="3" width="3" height="8" rx="1" fill="#888"/>
          <rect x="4" y="2" width="3" height="9" rx="1" fill="#888"/>
          <rect x="8" y="1" width="3" height="10" rx="1" fill="#888"/>
          <rect x="12" y="0" width="3" height="11" rx="1" fill="#444"/>
        </svg>
        <svg width="24" height="11" viewBox="0 0 24 11">
          <rect x=".5" y=".5" width="21" height="10" rx="3" stroke="#888"/>
          <rect x="2" y="2" width="14" height="7" rx="2" fill="#888"/>
        </svg>
      </div>
    </div>
  );
}

function ProgressBar({ step, total }) {
  return (
    <div className="progress-bar-wrap">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className={`progress-seg ${i < step - 1 ? "done" : i === step - 1 ? "active" : ""}`}
        />
      ))}
    </div>
  );
}

function CharAvatar({ char }) {
  return (
    <div className="char-chip">
      <div className="char-av" style={{ background: char.bg }}>
        <svg width="32" height="32" viewBox="0 0 32 32">
          <circle cx="16" cy="11" r="6" fill={char.accent + "55"} />
          <path d="M4 28c0-7 5-10 12-10s12 3 12 10" fill={char.accent + "55"} />
          <circle cx="12.5" cy="10" r="1.5" fill={char.accent} />
          <circle cx="19.5" cy="10" r="1.5" fill={char.accent} />
          <path d="M12.5 14q3.5 3 7 0" stroke={char.accent} strokeWidth="1" fill="none" strokeLinecap="round" />
        </svg>
      </div>
      <div className="char-name">{char.name}</div>
    </div>
  );
}

// ── screens ──────────────────────────────────────────────────────────────────

function BrowseScreen({ onBack }) {
  const vibes = ["All", "Flirt", "Warm", "Deep", "Intellectual"];
  const [vibe, setVibe] = useState("All");
  const [selected, setSelected] = useState(null);

  const filtered = vibe === "All" ? CHARACTERS : CHARACTERS.filter(c => c.vibe === vibe);

  return (
    <div className="screen-inner">
      <StatusBar />
      <div className="browse-inner">
        <div className="browse-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
            <div className="back-btn" onClick={onBack} style={{ marginBottom: 0 }}>‹</div>
            <div className="browse-title" style={{ marginBottom: 0 }}>Browse characters</div>
          </div>
          <div className="vibe-row">
            {vibes.map(v => (
              <div key={v} className={`vibe-pill ${vibe === v ? "sel" : ""}`} onClick={() => setVibe(v)}>{v}</div>
            ))}
          </div>
        </div>

        <div className="char-grid">
          {filtered.map(c => (
            <div
              key={c.name}
              className="char-card"
              style={{ borderColor: selected === c.name ? c.accent : undefined }}
              onClick={() => setSelected(c.name)}
            >
              <div className="char-card-img" style={{ background: c.bg }}>
                <svg width="64" height="80" viewBox="0 0 64 80">
                  <circle cx="32" cy="26" r="16" fill={c.accent + "44"} />
                  <path d="M6 72c0-14 10-22 26-22s26 8 26 22" fill={c.accent + "44"} />
                  <circle cx="25" cy="23" r="2.2" fill={c.accent} />
                  <circle cx="39" cy="23" r="2.2" fill={c.accent} />
                  <path d="M25 32q7 5 14 0" stroke={c.accent} strokeWidth="1.8" fill="none" strokeLinecap="round" />
                  <path d="M16 18q16-8 32 0" stroke={c.accent} strokeWidth="1.2" fill="none" />
                </svg>
                {selected === c.name && (
                  <div style={{ position: "absolute", top: 8, right: 8, width: 22, height: 22, borderRadius: "50%", background: c.accent, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "#fff" }}>✓</div>
                )}
              </div>
              <div className="char-card-body">
                <div className="char-card-name">{c.name}, {c.age}</div>
                <div className="char-card-vibe">{c.vibe}</div>
                <div className="char-card-tags">
                  {c.tags.map(t => (
                    <div key={t} className="char-tag" style={{ background: c.accent + "18", borderColor: c.accent + "50", color: c.accent }}>{t}</div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        <button
          className="start-btn"
          style={{
            background: selected ? "#7f77dd" : "#1e1e2a",
            color: selected ? "#fff" : "#333",
            cursor: selected ? "pointer" : "default",
          }}
        >
          {selected ? `Start talking with ${selected} →` : "Select a character"}
        </button>
      </div>
    </div>
  );
}


function Screen1({ onCreateOwn, onBrowse }) {
  return (
    <div className="screen-inner">
      <StatusBar />
      <div className="s1-logo">Persona AI</div>
      <div className="s1-hed">Who do you want to meet?</div>
      <div className="s1-sub">Choose from our characters or create your own</div>

      <div className="char-scroll">
        {CHARACTERS.map(c => <CharAvatar key={c.name} char={c} />)}
      </div>

      <div className="choice-card" onClick={onBrowse}>
        <div className="choice-icon" style={{ background: "#1e1e2a" }}>👥</div>
        <div className="choice-text">
          <h3>Browse characters</h3>
          <p>16 curated personas, ready to chat now</p>
        </div>
        <div className="choice-arr" style={{ color: "#444" }}>›</div>
      </div>

      <div className="divider-line"><span>or</span></div>

      <div className="choice-card primary" onClick={onCreateOwn}>
        <div className="choice-icon" style={{ background: "#2a2060" }}>✨</div>
        <div className="choice-text">
          <h3>Create your own</h3>
          <p>Design someone unique from scratch</p>
        </div>
        <div className="choice-arr" style={{ color: "#7f77dd" }}>›</div>
      </div>

      <div style={{ marginTop: "auto", textAlign: "center", paddingBottom: 28, paddingTop: 16 }}>
        <span style={{ fontSize: 12, color: "#333" }}>
          Have an account?{" "}
          <span style={{ color: "#7f77dd", cursor: "pointer" }}>Sign in</span>
        </span>
      </div>
    </div>
  );
}

function Screen2({ onBack, onNext }) {
  const [selected, setSelected] = useState(0);
  return (
    <div className="screen-inner">
      <StatusBar />
      <div style={{ padding: "18px 24px 0" }}>
        <ProgressBar step={2} total={6} />
        <div className="back-btn" onClick={onBack}>‹</div>
        <div className="step-title">Choose a style</div>
        <div className="step-sub">Shapes how your character looks</div>
      </div>
      <div className="style-grid">
        {STYLES.map((s, i) => (
          <div key={i} className={`style-card ${selected === i ? "sel" : ""}`} onClick={() => setSelected(i)}>
            <div className="style-thumb">{s.icon}</div>
            <div className="style-name">{s.name}</div>
          </div>
        ))}
      </div>
      <div className="bottom-btn" style={{ background: "#7f77dd" }} onClick={onNext}>Continue</div>
    </div>
  );
}

function Screen3({ onBack, onNext }) {
  const [tab, setTab] = useState(1);
  const [gender, setGender] = useState(0);
  const [hairColor, setHairColor] = useState(0);
  const [traits, setTraits] = useState(["Witty","Caring","Bold","Warm"]);
  const [interests, setInterests] = useState(["Music","Art","Film"]);
  const hairColors = ["#111","#4a2f1a","#8b5e3c","#d4a664","#e8d5b7","#c0392b","#8e44ad","#2980b9"];
  const eyeColors = ["Brown","Blue","Green","Hazel","Gray"];
  const [eye, setEye] = useState("Brown");
  const [hair, setHair] = useState("Medium");

  const toggleTrait = t => setTraits(prev => prev.includes(t) ? prev.filter(x => x !== t) : prev.length < 5 ? [...prev, t] : prev);
  const toggleInt = t => setInterests(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);

  return (
    <div className="screen-inner">
      <StatusBar />
      <div style={{ padding: "18px 24px 0" }}>
        <ProgressBar step={3} total={6} />
        <div className="back-btn" onClick={onBack}>‹</div>
        <div className="step-title">Appearance</div>
        <div className="step-sub">How your character looks and feels</div>
      </div>
      <div className="tab-row">
        {["Look","Personality"].map((t, i) => (
          <div key={i} className={`tab ${tab === i+1 ? "active" : ""}`} onClick={() => setTab(i+1)}>{t}</div>
        ))}
      </div>

      {tab === 1 && (
        <div style={{ flex: 1, overflowY: "auto" }}>
          <div className="section-lbl">Gender</div>
          <div className="gender-row">
            {[["♀️","Woman"],["♂️","Man"],["✦","Non-binary"]].map(([icon, label], i) => (
              <div key={i} className={`gender-btn ${gender === i ? "sel" : ""}`} onClick={() => setGender(i)}>
                <div className="gi">{icon}</div>
                <div className="gt">{label}</div>
              </div>
            ))}
          </div>
          <div className="section-lbl">Hair color</div>
          <div className="color-row">
            {hairColors.map((c, i) => (
              <div key={i} className={`col-sw ${hairColor === i ? "sel" : ""}`}
                style={{ background: c }} onClick={() => setHairColor(i)} />
            ))}
          </div>
          <div className="section-lbl">Eye color</div>
          <div className="chips">
            {eyeColors.map(c => (
              <div key={c} className={`chip ${eye === c ? "sel" : ""}`} onClick={() => setEye(c)}>{c}</div>
            ))}
          </div>
          <div className="section-lbl">Hair length</div>
          <div className="chips">
            {["Short","Medium","Long"].map(h => (
              <div key={h} className={`chip ${hair === h ? "sel" : ""}`} onClick={() => setHair(h)}>{h}</div>
            ))}
          </div>
        </div>
      )}

      {tab === 2 && (
        <div style={{ flex: 1, overflowY: "auto" }}>
          <div className="section-lbl" style={{ marginTop: 2 }}>Traits (up to 5)</div>
          <div className="chips">
            {TRAITS.map(t => (
              <div key={t} className={`chip ${traits.includes(t) ? "sel" : ""}`} onClick={() => toggleTrait(t)}>{t}</div>
            ))}
          </div>
          <div className="section-lbl">Interests</div>
          <div className="chips">
            {INTERESTS.map(t => (
              <div key={t} className={`chip ${interests.includes(t) ? "sel" : ""}`} onClick={() => toggleInt(t)}>{t}</div>
            ))}
          </div>
          <div className="section-lbl">Tone</div>
          <div style={{ padding: "0 24px 10px" }}>
            {[["Casual","Formal"],["Playful","Serious"]].map(([a, b], i) => (
              <div key={i} style={{ marginBottom: i === 0 ? 12 : 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                  <span style={{ fontSize: 11, color: "#444" }}>{a}</span>
                  <span style={{ fontSize: 11, color: "#444" }}>{b}</span>
                </div>
                <input type="range" min="0" max="100" defaultValue={i === 0 ? 30 : 45} style={{ width: "100%" }} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bottom-btn" style={{ background: "#7f77dd" }} onClick={onNext}>Continue</div>
    </div>
  );
}

function Screen4({ onBack, onNext, accent, setAccent }) {
  const [outfit, setOutfit] = useState(0);
  return (
    <div className="screen-inner">
      <StatusBar />
      <div style={{ padding: "18px 24px 0" }}>
        <ProgressBar step={4} total={6} />
        <div className="back-btn" onClick={onBack}>‹</div>
        <div className="step-title">Style & color</div>
        <div className="step-sub">Starting wardrobe and signature color</div>
      </div>
      <div style={{ flex: 1, overflowY: "auto" }}>
        <div className="section-lbl">Outfit style</div>
        <div className="outfit-grid">
          {OUTFITS.map((o, i) => (
            <div key={i} className={`outfit-card ${outfit === i ? "sel" : ""}`} onClick={() => setOutfit(i)}>
              <div className="outfit-icon">{o.icon}</div>
              <div className="outfit-name">{o.name}</div>
            </div>
          ))}
        </div>

        <div className="accent-section">
          <div className="accent-label">Signature color</div>
          <div className="accent-swatches">
            {ACCENT_COLORS.map(c => (
              <div
                key={c}
                className="accent-sw"
                style={{
                  background: c,
                  border: accent === c ? `2px solid #fff` : "2px solid transparent",
                  boxShadow: accent === c ? `0 0 0 2px ${c}` : "none",
                }}
                onClick={() => setAccent(c)}
              />
            ))}
          </div>
          <div className="accent-preview">
            <div className="accent-dot" style={{ background: accent }} />
            <span className="accent-preview-text">Appears in chat UI, profile, and level badges</span>
            <div className="accent-bar" style={{ background: accent }} />
          </div>
        </div>
      </div>
      <div className="bottom-btn" style={{ background: "#7f77dd" }} onClick={onNext}>Continue</div>
    </div>
  );
}

function Screen5({ onBack, onNext, accent }) {
  const [name, setName] = useState("");
  return (
    <div className="screen-inner">
      <StatusBar />
      <div style={{ padding: "18px 24px 0" }}>
        <ProgressBar step={5} total={6} />
        <div className="back-btn" onClick={onBack}>‹</div>
        <div className="step-title">Give them a name</div>
        <div className="step-sub">This is how you'll call each other</div>
      </div>

      <div style={{ padding: "0 24px", marginBottom: 16 }}>
        <input
          className="name-input"
          placeholder="Enter a name…"
          maxLength={24}
          value={name}
          onChange={e => setName(e.target.value)}
        />
      </div>

      <div className="section-lbl">Suggestions</div>
      <div className="name-suggestions">
        {NAME_SUGGESTIONS.map(n => (
          <button key={n} className="name-sug" onClick={() => setName(n)}>{n}</button>
        ))}
      </div>

      <div className="section-lbl">Preview</div>
      <div className="char-preview">
        <div className="cp-av" style={{ background: accent + "22" }}>
          <svg width="28" height="28" viewBox="0 0 28 28">
            <circle cx="14" cy="10" r="5" fill={accent + "55"} />
            <path d="M3 25c0-6 4.5-9 11-9s11 3 11 9" fill={accent + "55"} />
            <circle cx="11.5" cy="9" r="1.3" fill={accent} />
            <circle cx="16.5" cy="9" r="1.3" fill={accent} />
            <path d="M11.5 12.5q2.5 2 5 0" stroke={accent} strokeWidth="1" fill="none" strokeLinecap="round" />
          </svg>
        </div>
        <div>
          <div className="cp-name">{name || "—"}</div>
          <div className="cp-chips">
            <div className="cp-chip" style={{ background: accent + "20", borderColor: accent + "60", color: accent }}>Witty</div>
            <div className="cp-chip" style={{ background: accent + "20", borderColor: accent + "60", color: accent }}>Caring</div>
            <div className="cp-chip" style={{ background: "#1a2010", borderColor: "#2a3810", color: "#88a860" }}>Casual</div>
          </div>
        </div>
      </div>

      <div
        className="bottom-btn"
        style={{ marginTop: "auto", background: name.trim() ? "#7f77dd" : "#1e1e2a", color: name.trim() ? "#fff" : "#333", cursor: name.trim() ? "pointer" : "default" }}
        onClick={() => name.trim() && onNext()}
      >
        Generate →
      </div>
    </div>
  );
}

function Screen6({ onBack, accent }) {
  const [ready, setReady] = useState(3);
  const [selected, setSelected] = useState(0);
  const timerRef = useRef(null);

  useEffect(() => {
    timerRef.current = setInterval(() => {
      setReady(r => {
        if (r >= 8) { clearInterval(timerRef.current); return r; }
        return r + 1;
      });
    }, 1400);
    return () => clearInterval(timerRef.current);
  }, []);

  return (
    <div className="screen-inner">
      <StatusBar />
      <div className="gen-header">
        <ProgressBar step={6} total={6} />
        <div className="gen-title">Choose their look</div>
        <div className="gen-sub">Pick the variant that feels right</div>
      </div>
      <div className="counter-badge">
        <div className="counter-dot" />
        <span>{ready >= 8 ? "8 / 8 — pick one" : `${ready} / 8 ready`}</span>
      </div>
      <div className="av-grid">
        {AVATAR_BGS.map((bg, i) => {
          const isLoaded = i < ready;
          const isSel = selected === i;
          return (
            <div
              key={i}
              className={`av-card ${isLoaded ? "" : "skel"}`}
              style={{ borderColor: isSel ? accent : "transparent" }}
              onClick={() => isLoaded && setSelected(i)}
            >
              <div className="av-img" style={{ background: isLoaded ? bg : undefined }}>
                {isLoaded && (
                  <svg width="52" height="65" viewBox="0 0 52 65">
                    <circle cx="26" cy="20" r="12" fill={accent + "44"} />
                    <path d="M5 58c0-11 8-17 21-17s21 6 21 17" fill={accent + "44"} />
                    <circle cx="21" cy="18" r="1.8" fill={accent} />
                    <circle cx="31" cy="18" r="1.8" fill={accent} />
                    <path d="M21 25q5 4 10 0" stroke={accent} strokeWidth="1.5" fill="none" strokeLinecap="round" />
                  </svg>
                )}
              </div>
              <div className="av-lbl">
                <span style={{ color: isLoaded ? (isSel ? accent : "#666") : "#222" }}>
                  {isLoaded ? `Variant ${i + 1}` : "Generating…"}
                </span>
              </div>
              {isSel && (
                <div className="chk-badge" style={{ background: accent }}>✓</div>
              )}
            </div>
          );
        })}
      </div>
      <div
        className="bottom-btn"
        style={{ marginTop: 12, background: selected !== null ? "#7f77dd" : "#1e1e2a", color: "#fff" }}
      >
        Start chatting →
      </div>
    </div>
  );
}

// ── root ─────────────────────────────────────────────────────────────────────

const WIZARD_LABELS = [
  "1 / 6 — Выбор пути",      // [0] choice screen (not used directly)
  "2 / 6 — Стиль",           // [1] step 1 in wizard
  "3 / 6 — Внешность",       // [2] step 2
  "4 / 6 — Наряд и цвет",    // [3] step 3
  "5 / 6 — Имя",             // [4] step 4
  "6 / 6 — Генерация",       // [5] step 5
];

export default function PersonaOnboardingWizard() {
  // flow: "choice" | "browse" | "wizard"
  const [flow, setFlow] = useState("choice");
  const [step, setStep] = useState(1); // only used in wizard flow (1-5 after choice)
  const [accent, setAccent] = useState("#7f77dd");

  const next = () => setStep(s => Math.min(s + 1, 5));
  const prev = () => setStep(s => Math.max(s - 1, 1));

  const screenProps = { onBack: prev, onNext: next, accent, setAccent };

  // nav bar state
  const showPrev = flow === "wizard" && step > 1;
  const showNext = flow === "wizard" && step < 5;
  const label = flow === "browse"
    ? "Browse characters"
    : flow === "wizard"
    ? WIZARD_LABELS[step]  // step 1→[1], step 2→[2], etc.
    : WIZARD_LABELS[0];

  return (
    <>
      <style>{css}</style>
      <div className="wizard-root">
        <div className="nav-row">
          <button className="nav-btn" onClick={prev} disabled={!showPrev}>← Назад</button>
          <span className="screen-label">{label}</span>
          <button className="nav-btn" onClick={next} disabled={!showNext}>Далее →</button>
        </div>

        <div className="phone">
          {flow === "choice" && (
            <Screen1
              onCreateOwn={() => { setFlow("wizard"); setStep(1); }}
              onBrowse={() => setFlow("browse")}
            />
          )}
          {flow === "browse" && (
            <BrowseScreen onBack={() => setFlow("choice")} />
          )}
          {flow === "wizard" && step === 1 && <Screen2 onBack={() => setFlow("choice")} onNext={next} />}
          {flow === "wizard" && step === 2 && <Screen3 {...screenProps} />}
          {flow === "wizard" && step === 3 && <Screen4 {...screenProps} />}
          {flow === "wizard" && step === 4 && <Screen5 {...screenProps} />}
          {flow === "wizard" && step === 5 && <Screen6 {...screenProps} />}
        </div>
      </div>
    </>
  );
}
