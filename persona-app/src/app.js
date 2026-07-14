/* ============================================================================
   PERSONA // AFIU — app.js
   State machine + rendering + procedural evidence art + kiosk hardening.

   ⚠️  HONESTY NOTE (spec §0, §13): This application performs NO analysis of any
   kind. There is no machine learning, no computer vision, no facial detection.
   Every "result" is a block of pre-written text looked up by filename in
   data/analysis_map.json. The analysis screen is THEATRE ONLY — a timer with
   animation. Nothing here ever inspects pixel content to draw a conclusion.
   Sections that only exist for atmosphere are commented as such.
   ============================================================================ */

import {
  unlock,
  keyBeep,
  selectBeep,
  resetBeep,
  completeTone,
  tick,
  dbTick,
  lockTick,
  degauss,
  bioSweep,
  stampPunch,
  phaseTone,
  stopPhaseTone,
  breath,
  retractTone,
  toggleMute,
  isMuted,
} from "./audio.js";

/* ---- Dev-only flags (OFF in production) -----------------------------------
   ?debug=1  exposes window.__persona navigation helpers (verification only).
   ?turbo=N  divides the manifest durations by N to speed up manual testing.
   Neither changes the shipped behaviour: durations still come from the
   manifest; turbo just scales them locally when explicitly requested.        */
const PARAMS = new URLSearchParams(location.search);
const DEBUG = PARAMS.get("debug") === "1";
const TURBO = Math.max(1, parseFloat(PARAMS.get("turbo")) || 1);

/* ---- FX tier (performance knob) --------------------------------------------
   2 = full cinema · 1 = reduced (fewer particles/edges) · 0 = minimal.
   Set via ?fx=N, or auto-downshifted if the frame budget blows (see the
   analyser's jank monitor). Mirrored to [data-fx] + --fx-tier for CSS.      */
const FX = {
  tier: (() => {
    const q = parseInt(PARAMS.get("fx"), 10);
    return q >= 0 && q <= 2 ? q : 2;
  })(),
};
function applyFxTier() {
  document.documentElement.setAttribute("data-fx", String(FX.tier));
  document.documentElement.style.setProperty("--fx-tier", String(FX.tier));
}
function downshiftFx() {
  if (FX.tier > 0) {
    FX.tier--;
    applyFxTier();
    console.info(`[PERSONA] frame budget exceeded — fx tier → ${FX.tier}`);
  }
}

/* ---- Global application state --------------------------------------------- */
const S = {
  screen: null,
  manifest: null,
  entries: [],
  config: { idleResetMs: 30000, analysisMs: 20000, caseId: "————" },
  selectedIndex: 0, // keyboard focus in the library
  hoverIndex: -1, // pointer hover in the library
  selectedEntry: null, // evidence currently being "analysed"
  timers: { raf: 0, boot: 0, idle: 0, cursor: 0, libGlitch: 0, seq: [] },
  run: 0, // transition token: every go() bumps it; stale rAF loops self-stop
};

// True during a tile "lock-on" so a second select can't double-fire. Reset on
// every screen transition (see clearScreenTimers).
let selecting = false;

/* ---- Ephemeral session memory ----------------------------------------------
   ⚠ NOT personalization, NOT data collection. In-memory only, gone on
   relaunch, wiped whenever the idle timeout fires (i.e. the group walked
   away). Exists purely so the machine can say "RUN 2 OF SESSION" and
   "already cross-referenced this session" — continuity theatre.            */
const SESSION = {
  runs: 0,
  conditionsSeen: {}, // condition → true, within this group's session only
  reset() {
    this.runs = 0;
    this.conditionsSeen = {};
  },
};

/* ---- PERSONA's voice --------------------------------------------------------
   Authored in data/voice_lines.json (non-developers edit that file, not code).
   Purely textural: lines never affect any outcome. A built-in fallback keeps
   the app fully functional if the file is missing/broken.                   */
let VOICE = {
  easter_chance: 0.125,
  retract_on: null,
  retract_match_line: "▶ POSSIBLE MATCH: ████ ███████ — HOLD",
  retract_retract_line: "RETRACTED — INSUFFICIENT CONFIDENCE",
  retract_voice_line: "DO NOT ACT ON RETRACTED RECORDS.",
  pools: { generic: [], low_confidence: [], recurring: [], no_data: [], easter: [] },
};
async function loadVoice() {
  try {
    const res = await fetch("data/voice_lines.json", { cache: "no-store" });
    if (!res.ok) return;
    const v = await res.json();
    if (v && v.pools) VOICE = { ...VOICE, ...v, pools: { ...VOICE.pools, ...v.pools } };
  } catch (_e) {
    /* voice file is optional flavour — silently keep the fallback */
  }
}
function pickVoice(pool, rndFn) {
  const arr = VOICE.pools[pool] || [];
  if (!arr.length) return null;
  return arr[(rndFn() * arr.length) | 0];
}

/* ============================================================================
   Tiny DOM helper. Uses `text` for untrusted/manifest strings (textContent),
   `html` only for trusted static markup.
   ============================================================================ */
function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "html") n.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function")
      n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

const root = () => document.getElementById("screen-root");

/* ============================================================================
   Deterministic PRNG — seeded by filename so every tile / reconstruction is
   identical each time the same evidence is shown (spec §8).
   ============================================================================ */
function hashString(str) {
  let hsh = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    hsh ^= str.charCodeAt(i);
    hsh = Math.imul(hsh, 16777619);
  }
  return hsh >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Condition → colour identity for the procedural glitch art (spec §8). */
const CONDITION_TINT = {
  corrupt: { base: [24, 8, 12], accent: [255, 70, 90], noise: 46 },
  glitch: { base: [6, 20, 20], accent: [52, 245, 208], noise: 40 },
  static: { base: [14, 15, 17], accent: [190, 200, 205], noise: 78 },
  partial: { base: [22, 17, 7], accent: [242, 180, 65], noise: 38 },
  recovered: { base: [8, 16, 18], accent: [52, 245, 208], noise: 30 },
  default: { base: [8, 14, 16], accent: [52, 245, 208], noise: 40 },
};
const tintFor = (cond) => CONDITION_TINT[cond] || CONDITION_TINT.default;
const rgb = (a) => `rgb(${a[0]},${a[1]},${a[2]})`;
const rgba = (a, al) => `rgba(${a[0]},${a[1]},${a[2]},${al})`;

/* ============================================================================
   Procedural evidence placeholder (spec §8).
   Deterministic glitch thumbnail seeded from the filename. Purely decorative —
   it represents "recovered, degraded evidence" and computes nothing about a
   face. Reused for the analysis-theatre inset.
   ============================================================================ */
function drawEvidence(canvas, entry, opts = {}) {
  const { label = true, tag = true } = opts;
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext("2d");
  const t = tintFor(entry.condition);
  const rnd = mulberry32(hashString(entry.filename));

  // 1) Tinted noise base (heavier grain for "static" condition).
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * t.noise;
    const vgY = 1 - (0.35 * Math.floor(i / 4 / W)) / H; // slight top-lit gradient
    d[i] = Math.max(0, Math.min(255, t.base[0] * vgY + n));
    d[i + 1] = Math.max(0, Math.min(255, t.base[1] * vgY + n));
    d[i + 2] = Math.max(0, Math.min(255, t.base[2] * vgY + n));
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // 2) Faint ghosted silhouette (head + shoulders) — an absence, not a face.
  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.fillStyle = rgb(t.accent);
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.42, W * 0.16, H * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(W * 0.2, H);
  ctx.quadraticCurveTo(W * 0.5, H * 0.58, W * 0.8, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 3) Datamosh blocks — copy strips from elsewhere and paste them offset.
  const blocks = 4 + Math.floor(rnd() * 6);
  for (let b = 0; b < blocks; b++) {
    const bw = 16 + rnd() * (W * 0.4);
    const bh = 4 + rnd() * (H * 0.12);
    const bx = rnd() * (W - bw);
    const by = rnd() * (H - bh);
    const sx = rnd() * (W - bw);
    ctx.drawImage(canvas, sx, by, bw, bh, bx, by, bw, bh);
    ctx.fillStyle = rgba(t.accent, 0.06 + rnd() * 0.08);
    ctx.fillRect(bx, by, bw, bh);
  }

  // 4) Chromatic-aberration slivers (thin offset accent lines).
  for (let c = 0; c < 3; c++) {
    const y = rnd() * H;
    ctx.fillStyle = rgba(t.accent, 0.18);
    ctx.fillRect(0, y, W, 1);
  }

  // 5) Missing scan rows.
  const rows = 1 + Math.floor(rnd() * 2);
  for (let r = 0; r < rows; r++) {
    const ry = rnd() * H;
    const rh = 2 + rnd() * 5;
    ctx.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,0.85)" : rgba(t.accent, 0.4);
    ctx.fillRect(0, ry, W, rh);
  }

  // 6) Light static specks.
  const specks = Math.floor(W * H * 0.006);
  ctx.fillStyle = rgba(t.accent, 0.5);
  for (let s = 0; s < specks; s++) {
    ctx.fillRect((rnd() * W) | 0, (rnd() * H) | 0, 1, 1);
  }

  // 7) Inner vignette so the frame reads as recessed.
  const g = ctx.createRadialGradient(
    W / 2,
    H / 2,
    Math.min(W, H) * 0.2,
    W / 2,
    H / 2,
    Math.max(W, H) * 0.7,
  );
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 8) Red evidence tag corner (RED — reserved use).
  if (tag) {
    const label8 = "EVIDENCE";
    ctx.font = '700 10px "IBM Plex Mono", monospace';
    const tw = ctx.measureText(label8).width + 12;
    ctx.fillStyle = "#FF3B3B";
    ctx.fillRect(W - tw, 0, tw, 16);
    ctx.fillStyle = "#0B0E11";
    ctx.textBaseline = "middle";
    ctx.fillText(label8, W - tw + 6, 9);
  }

  // 9) display_label in small red monospace along the bottom.
  if (label) {
    ctx.fillStyle = "rgba(7,10,12,0.8)";
    ctx.fillRect(0, H - 22, W, 22);
    ctx.font = '500 13px "IBM Plex Mono", monospace';
    ctx.fillStyle = "#FF3B3B";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(entry.display_label, 8, H - 7);
  }
}

/* Real photo path (spec §8): draw the JPG cover-fit, then keep a light
   glitch/scanline overlay so recovered photos and placeholders read as one
   set. We never place an <img> in the DOM, so a missing file can never show a
   broken-image glyph — we simply fall back to drawEvidence(). */
const missingPhotos = new Set(); // filenames known to have no JPG this session
function paintEvidence(canvas, entry, opts = {}) {
  // Draw the placeholder immediately (instant, never blank)…
  drawEvidence(canvas, entry, opts);
  // Evidence is only added via relaunch (see README), so once a file is known
  // absent we skip re-probing it on every render — no repeated 404s.
  if (missingPhotos.has(entry.filename)) return;
  // …then try to upgrade to a real photo if one exists for this filename.
  const img = new Image();
  img.onload = () => {
    const W = canvas.width;
    const H = canvas.height;
    const ctx = canvas.getContext("2d");
    // cover-fit the REAL photo
    const scale = Math.max(W / img.width, H / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    // Per-file corruption/decrypt treatment — a rendering layer drawn ON TOP of
    // the real photo (never replaces it). Deterministic per filename (§8 seed
    // continuity) so a file's "personality" is identical on every run.
    drawTreatment(ctx, entry, W, H);
    if (opts.tag !== false || opts.label !== false) {
      // redraw the tag/label on top of the treated photo
      drawEvidenceChrome(canvas, entry, opts);
    }
  };
  img.onerror = () => {
    /* No real file — the placeholder already drawn stands. Offline-safe:
       this was a local (same-origin) probe, not a network request. */
    missingPhotos.add(entry.filename);
  };
  img.src = `assets/evidence_photos/${encodeURIComponent(entry.filename)}`;
}

/* Just the red tag + label chrome (shared by placeholder + real-photo paths). */
function drawEvidenceChrome(canvas, entry, opts = {}) {
  const { label = true, tag = true } = opts;
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext("2d");
  if (tag) {
    const s = "EVIDENCE";
    ctx.font = '700 10px "IBM Plex Mono", monospace';
    const tw = ctx.measureText(s).width + 12;
    ctx.fillStyle = "#FF3B3B";
    ctx.fillRect(W - tw, 0, tw, 16);
    ctx.fillStyle = "#0B0E11";
    ctx.textBaseline = "middle";
    ctx.fillText(s, W - tw + 6, 9);
  }
  if (label) {
    ctx.fillStyle = "rgba(7,10,12,0.8)";
    ctx.fillRect(0, H - 22, W, 22);
    ctx.font = '500 13px "IBM Plex Mono", monospace';
    ctx.fillStyle = "#FF3B3B";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(entry.display_label, 8, H - 7);
  }
}

/* ============================================================================
   Per-file corruption / decrypt TREATMENTS (spec §8 extended).
   Each recovered photo gets its OWN visible degradation, drawn on top of the
   real pixels (never replacing them). Purely a rendering layer — it inspects
   nothing and computes nothing about the person. Seeded per filename so the
   pattern is identical every time that evidence is shown.
   ============================================================================ */
function drawTreatment(ctx, entry, W, H) {
  const rnd = mulberry32(hashString(entry.filename) ^ 0x7a2b17);
  const t = tintFor(entry.condition);
  switch (entry.treatment) {
    case "datamosh": treatDatamosh(ctx, W, H, rnd, t); break;
    case "decrypt": treatDecrypt(ctx, W, H, rnd, t); break;
    case "metadata": treatMetadata(ctx, W, H, rnd, t); break;
    case "withheld": treatWithheld(ctx, W, H, rnd, t); break;
    default: break;
  }
  // Shared faint scanline so every recovered frame reads as one evidence set.
  ctx.fillStyle = "rgba(7,10,12,0.16)";
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
}

/* VIKRAM — datamosh: scattered block corruption, photo mostly legible. */
function treatDatamosh(ctx, W, H, rnd, t) {
  const cv = ctx.canvas;
  const n = 10 + Math.floor(rnd() * 8);
  for (let i = 0; i < n; i++) {
    const bw = 20 + rnd() * (W * 0.34);
    const bh = 6 + rnd() * (H * 0.14);
    const bx = rnd() * (W - bw);
    const by = rnd() * (H - bh);
    const sx = Math.max(0, Math.min(W - bw, bx + (rnd() - 0.5) * W * 0.3));
    ctx.drawImage(cv, sx, by, bw, bh, bx, by, bw, bh); // shifted strip = mosh
    if (rnd() < 0.5) {
      ctx.fillStyle = rgba(t.accent, 0.05 + rnd() * 0.08);
      ctx.fillRect(bx, by, bw, bh);
    }
  }
  // chroma-separation slivers
  for (let c = 0; c < 4; c++) {
    const y = rnd() * H;
    ctx.fillStyle = "rgba(255,40,70,0.10)"; ctx.fillRect(-3, y, W, 1);
    ctx.fillStyle = "rgba(0,245,220,0.10)"; ctx.fillRect(3, y + 1, W, 1);
  }
  for (let r = 0; r < 2; r++) {
    const ry = rnd() * H;
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fillRect(0, ry, W, 2 + rnd() * 3);
  }
}

/* RAJEEV/RAJVEER — decrypt: top-to-bottom reveal PAUSED partway; lower region
   still encrypted (scrambled strips + hex noise), with a live % readout. */
function treatDecrypt(ctx, W, H, rnd, t) {
  const cv = ctx.canvas;
  const pct = 54 + Math.floor(rnd() * 10); // deterministic pause point, 54–63%
  const revealY = Math.round(H * (pct / 100));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, revealY, W, H - revealY);
  ctx.clip();
  ctx.fillStyle = "rgba(5,7,10,0.60)";
  ctx.fillRect(0, revealY, W, H - revealY);
  // scrambled horizontal strips of the underlying image
  for (let y = revealY; y < H; y += 8) {
    const dx = (rnd() - 0.5) * W * 0.5;
    ctx.globalAlpha = 0.5;
    ctx.drawImage(cv, 0, y, W, 7, dx, y, W, 7);
    ctx.globalAlpha = 1;
  }
  // hex / block-glyph noise over the encrypted region
  const glyphs = "0123456789ABCDEF▓▒░";
  ctx.font = '8px "IBM Plex Mono", monospace';
  ctx.fillStyle = rgba(t.accent, 0.28);
  for (let y = revealY + 8; y < H; y += 10) {
    let s = "";
    for (let x = 0; x < W; x += 8) s += glyphs[(rnd() * glyphs.length) | 0];
    ctx.fillText(s, 2, y);
  }
  ctx.restore();
  // bright decrypt line + glow
  ctx.fillStyle = rgba(t.accent, 0.95);
  ctx.fillRect(0, revealY - 1, W, 2);
  ctx.fillStyle = rgba(t.accent, 0.18);
  ctx.fillRect(0, revealY - 6, W, 6);
  // live % readout
  const label = `DECRYPTING ${pct}%`;
  ctx.font = '700 11px "IBM Plex Mono", monospace';
  const tw = ctx.measureText(label).width + 12;
  ctx.fillStyle = "rgba(7,10,12,0.82)";
  ctx.fillRect(W - tw - 6, revealY + 4, tw, 16);
  ctx.fillStyle = rgba(t.accent, 1);
  ctx.textBaseline = "middle";
  ctx.fillText(label, W - tw, revealY + 12);
  ctx.textBaseline = "alphabetic";
}

/* MEERA — metadata: static-laced photo + garbled EXIF-style readout panel,
   reinforcing that the FILE itself (timestamps/GPS) is unreliable. */
function treatMetadata(ctx, W, H, rnd, t) {
  const specks = Math.floor(W * H * 0.03);
  for (let i = 0; i < specks; i++) {
    ctx.fillStyle = rnd() < 0.5 ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.12)";
    ctx.fillRect((rnd() * W) | 0, (rnd() * H) | 0, 1, 1);
  }
  for (let i = 0; i < 3; i++) {
    const y = rnd() * H;
    ctx.fillStyle = "rgba(190,200,205,0.06)";
    ctx.fillRect(0, y, W, 4 + rnd() * 8);
  }
  const lines = [
    "META ▚ CORRUPT",
    "DATE 20██:██:██ ██:▓▓",
    "GPS  ██.▓▓▓▓N ▓▓.▒▒▒E",
    "ISO  ▓▓▓  f/█.▓",
    "DEV  SD-CARD  CHKSUM ✗",
  ];
  const pad = Math.max(6, W * 0.02);
  const fs = Math.max(8, Math.round(W * 0.026));
  ctx.font = `${fs}px "IBM Plex Mono", monospace`;
  const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
  const boxH = lines.length * (fs + 3) + pad;
  const bx = pad;
  const by = H - boxH - pad;
  ctx.fillStyle = "rgba(7,10,12,0.76)";
  ctx.fillRect(bx, by, boxW, boxH);
  ctx.strokeStyle = "rgba(242,180,65,0.5)";
  ctx.lineWidth = 1;
  ctx.strokeRect(bx + 0.5, by + 0.5, boxW, boxH);
  ctx.textBaseline = "alphabetic";
  lines.forEach((l, i) => {
    ctx.fillStyle =
      i === 0 ? "#F2B441" : l.includes("✗") ? "#FF3B3B" : "rgba(242,180,65,0.82)";
    ctx.fillText(l, bx + pad, by + pad + (i + 0.8) * (fs + 3));
  });
}

/* ARJUN — withheld: heaviest treatment. ~70% of the frame blacked out; only a
   narrow fragment of the photo is visible. Reads as sealed, not failed. */
function treatWithheld(ctx, W, H, rnd, t) {
  const fragY = Math.round(H * (0.30 + rnd() * 0.26)); // visible slit position
  const fragH = Math.round(H * (0.12 + rnd() * 0.06)); // visible slit height
  ctx.fillStyle = "rgba(4,5,7,0.95)";
  ctx.fillRect(0, 0, W, fragY); // top sealed
  ctx.fillRect(0, fragY + fragH, W, H - (fragY + fragH)); // bottom sealed
  // partial occlusions even within the visible slit
  for (let r = 0; r < 3; r++) {
    const ry = fragY + rnd() * fragH;
    ctx.fillStyle = "rgba(4,5,7,0.9)";
    ctx.fillRect(rnd() * W * 0.4, ry, W * (0.3 + rnd() * 0.4), 2 + rnd() * 4);
  }
  for (let c = 0; c < 2; c++) {
    ctx.fillStyle = "rgba(4,5,7,0.92)";
    ctx.fillRect(rnd() * W, fragY, W * (0.12 + rnd() * 0.15), fragH);
  }
  ctx.strokeStyle = "rgba(30,140,122,0.5)";
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, fragY + 0.5, W - 1, fragH - 1);
  // RED "RECORD SEALED" stamp (reserved-red: this is a redaction marker).
  ctx.save();
  ctx.translate(W * 0.5, H * 0.5);
  ctx.rotate(-0.14);
  ctx.font = `700 ${Math.max(13, Math.round(W * 0.055))}px "IBM Plex Mono", monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const stamp = "RECORD SEALED";
  const sw = ctx.measureText(stamp).width;
  ctx.strokeStyle = "rgba(255,59,59,0.5)";
  ctx.lineWidth = 2;
  ctx.strokeRect(-sw / 2 - 12, -18, sw + 24, 36);
  ctx.fillStyle = "rgba(255,59,59,0.62)";
  ctx.fillText(stamp, 0, 2);
  ctx.restore();
  ctx.textAlign = "left";
}

/* ============================================================================
   Procedural reconstruction ghost (spec §7).
   A deliberately imperfect wireframe/ghost head, seeded from the filename so it
   is consistent per image. It is EXPLICITLY not derived from any source photo —
   it sells "estimate, not identification". More gaps + red at low confidence.
   ============================================================================ */
function drawReconstruction(canvas, entry) {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext("2d");
  const conf = entry.analysis.overall_confidence;
  const noData = entry.analysis.status === "NO DATA RECOVERED" || conf === 0;
  const rnd = mulberry32(hashString(entry.filename) ^ 0x9e3779b9);

  // Recessed dark base + grid.
  ctx.fillStyle = "#070A0C";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(22,30,36,0.7)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += W / 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += H / 10) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // NO DATA → redacted empty frame (RED — reserved use). No mesh.
  if (noData) {
    ctx.strokeStyle = "rgba(255,59,59,0.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W * 0.2, H * 0.2);
    ctx.lineTo(W * 0.8, H * 0.8);
    ctx.moveTo(W * 0.8, H * 0.2);
    ctx.lineTo(W * 0.2, H * 0.8);
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const y = H * (0.25 + i * 0.12);
      ctx.fillStyle = "rgba(255,59,59,0.14)";
      ctx.fillRect(0, y, W, 6);
    }
    ctx.font = '700 15px "IBM Plex Mono", monospace';
    ctx.fillStyle = "#FF3B3B";
    ctx.textAlign = "center";
    ctx.fillText("NO RECONSTRUCTION", W / 2, H * 0.52);
    ctx.font = '400 11px "IBM Plex Mono", monospace';
    ctx.fillStyle = "rgba(255,59,59,0.7)";
    ctx.fillText("SIGNAL INSUFFICIENT", W / 2, H * 0.58);
    ctx.textAlign = "left";
    return;
  }

  // Confidence → colour + how "broken" the mesh looks.
  const accent =
    conf >= 60 ? [52, 245, 208] : conf >= 30 ? [242, 180, 65] : [255, 70, 90];
  const gapChance = conf >= 60 ? 0.1 : conf >= 30 ? 0.28 : 0.5; // fewer edges when unsure
  const jitter = conf >= 60 ? 0.012 : conf >= 30 ? 0.03 : 0.055;

  // Canonical face landmarks (normalised inside a face box). NOT from any photo.
  const P = [
    [0.5, 0.13], [0.3, 0.19], [0.7, 0.19], [0.17, 0.36], [0.83, 0.36],
    [0.35, 0.37], [0.65, 0.37], [0.5, 0.35], [0.5, 0.52], [0.41, 0.55],
    [0.59, 0.55], [0.38, 0.68], [0.62, 0.68], [0.5, 0.68], [0.22, 0.58],
    [0.78, 0.58], [0.5, 0.9], [0.31, 0.8], [0.69, 0.8],
  ];
  const E = [
    [0, 1], [0, 2], [1, 3], [2, 4], [1, 5], [2, 6], [1, 7], [2, 7], [7, 5],
    [7, 6], [5, 14], [6, 15], [3, 14], [4, 15], [7, 8], [8, 9], [8, 10],
    [9, 11], [10, 12], [11, 13], [12, 13], [9, 14], [10, 15], [14, 11],
    [15, 12], [11, 17], [12, 18], [17, 16], [18, 16], [13, 16], [14, 17],
    [15, 18], [3, 17], [4, 18],
  ];

  // Map normalised → canvas face box, with seeded jitter (imperfection).
  const fx0 = W * 0.16, fx1 = W * 0.84, fy0 = H * 0.08, fy1 = H * 0.94;
  const pts = P.map(([nx, ny]) => [
    fx0 + (nx + (rnd() - 0.5) * jitter) * (fx1 - fx0),
    fy0 + (ny + (rnd() - 0.5) * jitter) * (fy1 - fy0),
  ]);

  // Ghost head outline.
  ctx.save();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = rgb(accent);
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.5, W * 0.32, H * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Wireframe edges, some intentionally dropped to look interpolated.
  ctx.lineWidth = 1;
  for (const [a, b] of E) {
    if (rnd() < gapChance) continue; // missing region
    ctx.strokeStyle = rgba(accent, 0.35 + rnd() * 0.35);
    ctx.beginPath();
    ctx.moveTo(pts[a][0], pts[a][1]);
    ctx.lineTo(pts[b][0], pts[b][1]);
    ctx.stroke();
  }

  // Landmark nodes.
  for (const [x, y] of pts) {
    ctx.fillStyle = rgba(accent, 0.9);
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }

  // A couple of "missing data" bands crossing the face.
  const bands = conf >= 60 ? 1 : 2;
  for (let i = 0; i < bands; i++) {
    const y = fy0 + rnd() * (fy1 - fy0);
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(0, y, W, 3 + rnd() * 6);
  }

  // Scanline sheen.
  ctx.fillStyle = "rgba(7,10,12,0.22)";
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
}

/* ============================================================================
   Manifest loading (spec §4, §5). Read config from the manifest — never
   hard-code. On failure, the caller shows the in-world SYSTEM FAULT screen.
   ============================================================================ */
async function loadManifest() {
  // cache:no-store so re-launches always read the freshly-authored file.
  const res = await fetch("data/analysis_map.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.evidence) || data.evidence.length === 0) {
    throw new Error("manifest has no evidence[]");
  }
  return data;
}

const numOr = (v, dflt) => (typeof v === "number" && isFinite(v) ? v : dflt);

/* ============================================================================
   Screen chrome (persistent header/footer) helpers.
   ============================================================================ */
function fmtClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}
function tickWallClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const elClock = document.getElementById("clock");
  if (elClock) elClock.textContent = `${hh}:${mm}:${ss}`;
}
function setChrome(modeText, showChrome) {
  document.getElementById("mode").textContent = `MODE ${modeText}`;
  document
    .getElementById("crt")
    .setAttribute("data-chrome", showChrome ? "on" : "off");
}

/* A stable, official-looking (but entirely fake) session id for the header. */
function makeSessionId() {
  const hex = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .toUpperCase()
      .padStart(4, "0");
  return `${hex()}-${hex()}`;
}

/* CRT power-on flash — plays once at launch, then removes itself. */
function triggerPowerOn() {
  const el = document.getElementById("power-on");
  if (!el) return;
  el.classList.add("fire");
  el.addEventListener("animationend", () => el.classList.remove("fire"), {
    once: true,
  });
}

/* ============================================================================
   Idle auto-reset (spec §5). Any input re-arms it; it is active on LIBRARY and
   (especially) RESULTS — where groups linger. An idle timeout means the group
   walked away, so it also wipes the ephemeral SESSION memory.

   On RESULTS the reset is staged in-world: the readout visibly "powers down"
   (panels dim in sequence, SESSION TERMINATED note) before the cut back to
   the library — even the reset stays in fiction.
   ============================================================================ */
function armIdle() {
  clearTimeout(S.timers.idle);
  if (S.screen === "LIBRARY") {
    S.timers.idle = setTimeout(() => {
      SESSION.reset(); // group left — forget the session
      go("LIBRARY");
    }, S.config.idleResetMs);
  } else if (S.screen === "RESULTS") {
    const lead = Math.min(1700, S.config.idleResetMs * 0.4); // power-down length
    S.timers.idle = setTimeout(() => {
      startPowerDown();
      S.timers.idle = setTimeout(() => {
        SESSION.reset(); // group left — forget the session
        go("LIBRARY");
      }, lead);
    }, S.config.idleResetMs - lead);
  }
}
function resetIdle() {
  cancelPowerDown(); // any input during the wind-down aborts it
  armIdle();
}

/* Staged, in-world power-down of the results screen (idle path only). */
function startPowerDown() {
  const sc = root().querySelector(".screen--results");
  if (!sc || sc.classList.contains("power-down")) return;
  sc.classList.add("power-down");
  sc.append(
    h("div", { class: "terminate-note" }, "SESSION TERMINATED — RESETTING FOR NEXT OPERATOR"),
  );
}
function cancelPowerDown() {
  const sc = root().querySelector(".screen--results.power-down");
  if (!sc) return;
  sc.classList.remove("power-down");
  sc.querySelector(".terminate-note")?.remove();
}

/* ============================================================================
   Per-screen timer cleanup — called on every transition so nothing from the
   previous screen (RAF, boot sequence, status typer) leaks into the next.
   ============================================================================ */
function clearScreenTimers() {
  cancelAnimationFrame(S.timers.raf);
  S.timers.raf = 0;
  clearTimeout(S.timers.boot);
  S.timers.boot = 0;
  clearInterval(S.timers.libGlitch);
  S.timers.libGlitch = 0;
  S.timers.seq.forEach(clearTimeout);
  S.timers.seq = [];
  selecting = false;
}

/* ============================================================================
   THE STATE MACHINE (spec §5)
   BOOT → LIBRARY → ANALYSIS → RESULTS → (idle | operator key) → LIBRARY
   ============================================================================ */
function go(screen, payload) {
  const prev = S.screen;
  S.run++; // invalidate any in-flight rAF loop from the previous screen
  clearScreenTimers();
  S.screen = screen;
  const mount = root();
  mount.innerHTML = "";

  switch (screen) {
    case "BOOT":
      setChrome("BOOT", false);
      mount.append(renderBoot());
      break;
    case "LIBRARY":
      setChrome("LIBRARY", true);
      S.hoverIndex = -1;
      S.selectedIndex = 0;
      S.selectedEntry = null;
      mount.append(renderLibrary());
      break;
    case "ANALYSIS":
      setChrome("ANALYSIS", true);
      S.selectedEntry = payload;
      SESSION.runs++; // ephemeral continuity only (see SESSION above)
      mount.append(renderAnalysis(payload));
      break;
    case "RESULTS":
      setChrome("RESULTS", true);
      mount.append(renderResults(payload));
      break;
    case "FAULT":
      setChrome("FAULT", false);
      mount.append(renderFault(payload));
      break;
  }
  // Channel-change "cut" on every transition except the very first paint
  // (the power-on flash covers that one).
  if (prev !== null) flashSwitch();
  stopPhaseTone(); // no phase bed survives a transition
  updateRunBadge();
  armIdle();
}

/* "RUN N OF SESSION" chip — quiet continuity acknowledgement, 2nd run onward. */
function updateRunBadge() {
  const el = document.getElementById("run-badge");
  if (!el) return;
  const show =
    SESSION.runs >= 2 && (S.screen === "ANALYSIS" || S.screen === "RESULTS");
  el.hidden = !show;
  if (show) el.textContent = `RUN ${SESSION.runs} OF SESSION`;
}

/* Flash the channel-change cut overlay (decorative only). */
function flashSwitch() {
  const el = document.getElementById("tex-switch");
  if (!el) return;
  el.classList.remove("fire");
  void el.offsetWidth; // reflow so the animation restarts
  el.classList.add("fire");
}

/* Operator reset key / idle → return to a clean library from anywhere. */
function operatorReset() {
  if (S.screen === "LIBRARY") return; // already home
  resetBeep();
  go("LIBRARY");
}

/* ============================================================================
   ACCESS / COLD OPEN (spec §5 BOOT, cinematic build). ~4.8s total, skippable
   on ANY keypress (the global keyboard handler jumps straight to LIBRARY),
   auto-advances — it can never block throughput.

   ⚠ THEATRE ONLY. The "POST", the "biometric scan" and the "credential
   decrypt" read nothing, verify nothing, authenticate nothing. Every beat is
   a timed animation. The spectacle sells authority; the software stays a
   lookup table.

   Beats (ms from mount):
     0     degauss thump + CRT hold-roll settling + logo
     260   POST diagnostics cascade (fast monospace lines)
     2050  biometric iris sweep + auto-typing credential decrypt
     3650  clearance seal assembles → ACCESS GRANTED stamp punches (shake)
     4450  glitch-wipe → LIBRARY
   ============================================================================ */
const POST_LINES = [
  { t: "AFIU SECURE KERNEL v4.2.1 — PERSONA TERMINAL 06" },
  { t: "power-on self test .......................... ", ok: "OK" },
  { t: "memory check 262144K ........................ ", ok: "OK" },
  { t: "evidence bus /dev/eviction0 mount ........... ", ok: "OK" },
  { t: "cryptographic handshake (local vault) ....... ", ok: "OK" },
  { t: "phosphor calibration ........................ ", ok: "OK" },
  { t: "reconstruction pipeline load ................ ", ok: "OK" },
  { t: "signal integrity probe ...................... ", deg: "[DEGRADED]" },
  { t: "verify offline isolation .................... ", ok: "OK · NO NETWORK IFACE" },
  { t: "case archive OPERATION_TRUTH decrypt ........ ", ok: "OK" },
  { t: "biometric module warm-up .................... ", ok: "OK" },
  { t: "awaiting operator authentication …" },
];

function renderBoot() {
  // (Kept name `renderBoot` — the state machine's BOOT case calls it.)
  const stage = h("div", { class: "access-stage" });
  const screen = h("section", { class: "screen screen--access rolling" }, stage);

  // Cold-open corner chrome: live clock, session, geo, classification.
  const acClock = h("span", { class: "ac-clock num" }, "--:--:--");
  screen.append(
    h(
      "div",
      { class: "access-chrome" },
      h(
        "div",
        { class: "ac tl" },
        h("span", {}, "AFIU // OPERATION TRUTH"),
        h("span", { class: "conf-stamp" }, "CONFIDENTIAL"),
      ),
      h("div", { class: "ac tr" }, acClock),
      h(
        "div",
        { class: "ac bl" },
        h("span", { class: "radar" }),
        h("span", { class: "num" }, "28.6139N 77.2090E · IST"),
      ),
      h("div", { class: "ac br" }, h("span", {}, "TERMINAL 06 · EVIDENCE NET: ISOLATED")),
    ),
  );

  // --- beat 0: logo + degauss ---
  stage.append(
    h("div", { class: "access-logo" }, "PERSONA"),
    h("div", { class: "access-sub" }, "AFIU · Facial Reconstruction & Identity Recovery"),
  );
  degauss();

  const at = (ms, fn) => S.timers.seq.push(setTimeout(fn, ms));

  // --- beat 1: POST cascade ---
  const post = h("div", { class: "post-log" });
  at(260, () => stage.append(post));
  POST_LINES.forEach((line, i) => {
    at(300 + i * 130, () => {
      const row = h("div", { class: "post-line" }, line.t);
      if (line.ok) row.append(h("span", { class: "ok" }, line.ok));
      if (line.deg) row.append(h("span", { class: "deg" }, line.deg));
      post.append(row);
      while (post.children.length > 8) post.firstChild.remove();
    });
  });

  // --- beat 2: biometric iris sweep + credential decrypt ---
  const iris = h("canvas", { class: "bio-iris", width: 150, height: 150 });
  const credValue = h("div", { class: "cred-value num" }, "");
  const credStatus = h("div", { class: "cred-status" }, "READING…");
  const bioRow = h(
    "div",
    { class: "bio-row" },
    iris,
    h(
      "div",
      { class: "bio-cred" },
      h("div", { class: "cred-label" }, "Operator ID"),
      credValue,
      credStatus,
    ),
  );
  let bioStart = 0; // set when the beat fires; drives the iris animation
  at(2050, () => {
    stage.append(bioRow);
    bioStart = performance.now();
    bioSweep(1.5);
  });

  // Credential "decryption": scrambled glyphs resolve left→right. Pure
  // animation — there is no credential and nothing is decrypted.
  const CRED = "████-TRAINEE";
  const GLYPHS = "0123456789ABCDEF#$%&@";
  for (let step = 0; step <= 12; step++) {
    at(2200 + step * 75, () => {
      const solved = Math.min(CRED.length, step);
      let out = CRED.slice(0, solved);
      for (let i = solved; i < CRED.length; i++)
        out += GLYPHS[(Math.random() * GLYPHS.length) | 0];
      credValue.textContent = `OPERATOR ID: ${out}`;
      if (solved >= CRED.length) credStatus.textContent = "CLEARANCE: TRAINEE";
    });
  }

  // --- beat 3: seal + ACCESS GRANTED stamp ---
  at(3650, () => {
    bioRow.replaceWith(
      h(
        "div",
        { class: "bio-row" },
        h(
          "div",
          { class: "seal-wrap" },
          h("div", { class: "seal-ring" }),
          h("div", { class: "seal-ring r2" }),
          h("div", { class: "seal-core" }, "AFIU"),
        ),
      ),
    );
  });
  at(3950, () => {
    stage.append(h("div", { class: "grant-stamp" }, "Access Granted — Trainee Officer"));
    stampPunch();
    const crt = document.getElementById("crt");
    crt.classList.add("shake");
    S.timers.seq.push(setTimeout(() => crt.classList.remove("shake"), 260));
  });

  // --- beat 4: glitch-wipe out (auto-advance path; a key-skip is instant) ---
  at(4450, () => screen.classList.add("wiping"));
  S.timers.boot = setTimeout(() => go("LIBRARY"), 4700);

  // Single rAF drives the iris scan + the corner clock while on this screen.
  const run = S.run; // self-stop if a transition happens (token guard)
  function frame(now) {
    if (S.run !== run) return;
    const d = new Date();
    acClock.textContent =
      `${String(d.getHours()).padStart(2, "0")}:` +
      `${String(d.getMinutes()).padStart(2, "0")}:` +
      `${String(d.getSeconds()).padStart(2, "0")}`;
    if (bioStart) drawIris(iris, (now - bioStart) / 1600);
    S.timers.raf = requestAnimationFrame(frame);
  }
  S.timers.raf = requestAnimationFrame(frame);

  return screen;
}

/* Iris/retina scan graphic — concentric reticles + radial sweep. Reads
   nothing; it is a clock-driven drawing. */
function drawIris(canvas, p) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2, R = W * 0.44;
  ctx.clearRect(0, 0, W, H);

  // Concentric rings.
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (R * i) / 4, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(52,245,208,${i === 4 ? 0.5 : 0.16})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // Tick marks around the rim.
  for (let t = 0; t < 24; t++) {
    const a = (t / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.92, cy + Math.sin(a) * R * 0.92);
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.strokeStyle = "rgba(52,245,208,0.35)";
    ctx.stroke();
  }
  // Radial sweep line + trailing glow wedge.
  const sweepA = p * Math.PI * 4 - Math.PI / 2; // two revolutions over the beat
  const grad = ctx.createConicGradient
    ? (() => {
        const g = ctx.createConicGradient(sweepA - 1.1, cx, cy);
        g.addColorStop(0, "rgba(52,245,208,0)");
        g.addColorStop(0.16, "rgba(52,245,208,0.22)");
        g.addColorStop(0.18, "rgba(52,245,208,0)");
        return g;
      })()
    : "rgba(52,245,208,0.1)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R * 0.9, sweepA - 1.1, sweepA);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweepA) * R * 0.9, cy + Math.sin(sweepA) * R * 0.9);
  ctx.strokeStyle = "rgba(52,245,208,0.9)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // "Read" arcs that light up as the sweep passes.
  const lit = Math.min(1, p) * 5;
  for (let s = 0; s < 5; s++) {
    if (s > lit) continue;
    const a0 = s * 1.25 - Math.PI / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, R * (0.55 + 0.07 * s), a0, a0 + 0.8);
    ctx.strokeStyle = "rgba(242,180,65,0.6)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

/* ============================================================================
   LIBRARY screen (spec §5). Grid of glitch tiles; hover/select shows the
   recovery_note in the sidebar. This is the reset hub.
   ============================================================================ */
function renderLibrary() {
  const grid = h("div", { class: "evidence-grid" });

  const side = h("aside", { class: "library-side" });
  const sideFile = h("div", { class: "side-filename" });
  const sideNote = h("div", { class: "side-note" });
  const sideMeta = h("div", { class: "side-meta" });
  const sideDetail = h(
    "div",
    { class: "side-detail" },
    sideFile,
    sideNote,
    sideMeta,
  );
  const beginCta = h(
    "div",
    { class: "begin-cta", role: "button", onclick: () => selectCurrent() },
    "▶ Begin reconstruction",
  );
  side.append(
    h("div", { class: "label" }, "Evidence detail"),
    sideDetail,
    beginCta,
  );

  // Sidebar reflects hover if hovering, else the keyboard-focused tile.
  function refreshSidebar() {
    const i = S.hoverIndex >= 0 ? S.hoverIndex : S.selectedIndex;
    const e = S.entries[i];
    if (!e) return;
    sideFile.textContent = e.display_label;
    sideNote.textContent = e.recovery_note || "—";
    sideMeta.innerHTML = "";
    sideMeta.append(
      document.createTextNode("CONDITION "),
      h("b", {}, (e.condition || "unknown").toUpperCase()),
    );
    // Re-trigger the subtle slide-in each time the detail changes.
    sideDetail.classList.remove("side-anim");
    void sideDetail.offsetWidth; // reflow so the animation restarts
    sideDetail.classList.add("side-anim");
  }

  // Dwell tracking: hovering the same tile ~2.2s without committing gets a
  // quiet acknowledgement — the note flickers and an AWAITING INPUT pulse
  // appears. Subtle, never needy. (Ephemeral UI state only.)
  let dwellTimer = 0;
  const awaiting = h("div", { class: "side-awaiting", hidden: true }, "▍ AWAITING INPUT");
  side.insertBefore(awaiting, beginCta);
  function clearDwell() {
    clearTimeout(dwellTimer);
    awaiting.hidden = true;
    sideNote.classList.remove("flicker");
  }

  // Build tiles.
  S.entries.forEach((entry, i) => {
    const cv = h("canvas", { width: 380, height: 285 });
    const tile = h(
      "div",
      {
        class: "tile" + (i === S.selectedIndex ? " is-active" : ""),
        "data-index": i,
        onmouseenter: () => {
          S.hoverIndex = i;
          refreshSidebar();
          clearDwell();
          dwellTimer = setTimeout(() => {
            if (S.hoverIndex !== i) return;
            awaiting.hidden = false;
            sideNote.classList.add("flicker");
          }, 2200);
          S.timers.seq.push(dwellTimer);
        },
        onmouseleave: () => {
          if (S.hoverIndex === i) S.hoverIndex = -1;
          clearDwell();
          refreshSidebar();
        },
        onclick: () => {
          S.selectedIndex = i;
          clearDwell();
          selectCurrent();
        },
      },
      cv,
      h("div", { class: "tile-reticle" }), // targeting brackets on hover/focus
    );
    grid.append(tile);
    // Draw the procedural (or real, if present) evidence art.
    paintEvidence(cv, entry, { label: true, tag: true });
  });

  refreshSidebar();

  // Periodic "signal glitch" — seeded continuity: damaged files glitch more.
  // Selection is weighted by CONDITION_SEVERITY so a given file's restlessness
  // is part of its permanent personality, not random set dressing.
  const weights = S.entries.map((e) => 0.25 + (CONDITION_SEVERITY[e.condition] ?? 0.4));
  const wTotal = weights.reduce((a, b) => a + b, 0);
  S.timers.libGlitch = setInterval(() => {
    const tiles = grid.children;
    if (!tiles.length) return;
    let r = Math.random() * wTotal;
    let idx = 0;
    while (idx < weights.length - 1 && (r -= weights[idx]) > 0) idx++;
    const t = tiles[idx];
    if (!t || t.classList.contains("locking")) return; // don't fight a selection
    t.classList.add("glitching");
    setTimeout(() => t.classList.remove("glitching"), 220);
  }, 2200);

  const screen = h(
    "section",
    { class: "screen screen--library" },
    h(
      "div",
      { class: "library-head" },
      h(
        "div",
        { class: "library-title" },
        "Evidence Locker",
        h("span", { class: "sub" }, "select a recovered file to reconstruct"),
      ),
      h(
        "div",
        { class: "library-count" },
        `${S.entries.length} FILE${S.entries.length === 1 ? "" : "S"} RECOVERED`,
      ),
    ),
    grid,
    side,
  );

  // Expose a refresh hook for keyboard navigation.
  screen._refreshSidebar = refreshSidebar;
  screen._grid = grid;
  return screen;
}

/* Move keyboard focus among tiles (spec §9: selection drives navigation). */
function moveFocus(dx, dy) {
  const screen = root().querySelector(".screen--library");
  if (!screen) return;
  const grid = screen._grid;
  const tiles = [...grid.children];
  if (!tiles.length) return;

  // Determine columns by counting tiles sharing the first row's offsetTop.
  const top0 = tiles[0].offsetTop;
  let cols = 0;
  for (const t of tiles) {
    if (t.offsetTop === top0) cols++;
    else break;
  }
  cols = Math.max(1, cols);

  let i = S.selectedIndex;
  if (dx) i += dx;
  if (dy) i += dy * cols;
  i = Math.max(0, Math.min(tiles.length - 1, i));
  if (i === S.selectedIndex) return;

  tiles[S.selectedIndex]?.classList.remove("is-active");
  S.selectedIndex = i;
  tiles[i].classList.add("is-active");
  tiles[i].scrollIntoView({ block: "nearest" });
  keyBeep();
  screen._refreshSidebar();
}

/* Commit the current selection → analysis theatre, with a brief tactile
   "lock-on" flash on the chosen tile so selection feels weighty (spec §1). */
function selectCurrent() {
  if (selecting) return;
  const i = S.hoverIndex >= 0 ? S.hoverIndex : S.selectedIndex;
  const entry = S.entries[i];
  if (!entry) return;
  selectBeep();
  const screen = root().querySelector(".screen--library");
  const tile = screen && screen._grid && screen._grid.children[i];
  if (tile) tile.classList.add("locking");
  selecting = true;
  const id = setTimeout(() => go("ANALYSIS", entry), 280);
  S.timers.seq.push(id);
}

/* ============================================================================
   ANALYSIS screen (spec §6). THEATRE ONLY — DRIVES NO COMPUTATION.
   A fixed-duration timer with a climbing meter, a scanning sweep over the
   chosen image, and decorative status strings typed one at a time.
   ============================================================================ */
const STATUS_POOL = [
  "INITIALIZING RECONSTRUCTION PIPELINE…",
  "LOADING EVIDENCE FRAME…",
  "NORMALIZING LUMINANCE CHANNELS…",
  "DETECTING FEATURE LANDMARKS…",
  "RECONSTRUCTING CONTOURS…",
  "ESTIMATING CRANIOFACIAL PARAMETERS…",
  "INTERPOLATING MISSING REGIONS…",
  "CROSS-REFERENCING CASE DATABASE…",
  "COMPILING CONFIDENCE MODEL…",
  "APPLYING UNCERTAINTY BOUNDS…",
  "FINALIZING PARTIAL PROFILE…",
];
// Amber quality tags — reinforce that the input is poor. Never certainty.
const STATUS_TAGS = ["[DEGRADED]", "[LOW SIGNAL]", "[INTERPOLATED]"];

/* ============================================================================
   THE ANALYSER — fullscreen command-center HUD (spec §6, cinematic build).

   ⚠⚠ EVERYTHING BELOW IS THEATRE. NO COMPUTATION HAPPENS. ⚠⚠
   The mesh is a generic parametric head (never derived from the image). The
   "database search" prints seeded fake records and finds nothing. The
   "landmarks" are seeded random points. The whole show runs on one clock
   (a single rAF) for exactly analysis_duration_seconds, then lands on the
   pre-written, hedged result. The cinema sells authority; the output stays
   uncertain — that contrast is the exhibit's lesson. NO MATCH-FOUND MOMENT.
   ============================================================================ */
const NODATA_LINES = [
  "SIGNAL INTEGRITY BELOW THRESHOLD…",
  "RETRYING FRAME REGIONS…               [LOW SIGNAL]",
  "LANDMARK SET EMPTY — CANNOT PROCEED",
  "RECONSTRUCTION HALTED",
  "COMPILING NULL REPORT…",
];

/* Input damage → how hard the theatre visibly "struggles" (0..1). Worse input
   ⇒ more glitching, more dropped landmarks, weaker mesh. Teaching tool:
   garbage in → wider, weaker estimate. */
const CONDITION_SEVERITY = {
  recovered: 0.2, glitch: 0.35, corrupt: 0.65, static: 0.8, partial: 0.9,
};

function renderAnalysis(entry) {
  const a = entry.analysis;
  const conf = a.overall_confidence;
  const noData = a.status === "NO DATA RECOVERED" || conf === 0;
  const sev = CONDITION_SEVERITY[entry.condition] ?? 0.4;
  const struggle = noData ? 1 : Math.min(1, 0.6 * ((100 - conf) / 100) + 0.4 * sev);
  const rnd = mulberry32(hashString(entry.filename) ^ 0xa11ce);

  /* ---------- DOM: the HUD grid ---------- */
  const phaseEl = h("div", { class: "hud-phase num" }, "INGEST");
  const title = h(
    "div",
    { class: "hud-title" },
    h("span", { class: "dot" }),
    "Reconstruction in progress",
    h("span", { class: "hud-file" }, entry.display_label),
    phaseEl,
  );

  // Center stage.
  const stageImg = h("canvas", { class: "stage-img", width: 640, height: 640 });
  const sweep = h("div", { class: "stage-sweep" });
  const brackets = ["tl", "tr", "bl", "br"].map((c) =>
    h("div", { class: `stage-bracket ${c}` }),
  );
  const stageWell = h(
    "div",
    { class: "stage-well" },
    stageImg,
    sweep,
    ...brackets,
    h("div", { class: "stage-caption" }, entry.display_label),
  );
  const stagePanel = h(
    "div",
    { class: "hpanel hpanel--stage" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Subject · Evidence Frame"),
    h("div", { class: "hpanel-body" }, stageWell),
  );

  // Rotating reconstruction mesh.
  const meshCv = h("canvas", { width: 280, height: 320 });
  const meshPanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Reconstruction Mesh"),
    h("div", { class: "hpanel-body" }, meshCv),
  );

  // Geo / map.
  const mapCv = h("canvas", { width: 280, height: 240 });
  const mapPanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led amber" }), "Geo Correlation"),
    h("div", { class: "hpanel-body" }, mapCv),
  );

  // Database cross-reference feed.
  const feed = h("div", { class: "dbfeed" });
  const counter = h("div", { class: "db-counter num" }, "SCANNED 00,000 / 89,204");
  const dbPanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Case Database X-REF"),
    h("div", { class: "hpanel-body" }, feed, counter),
  );

  // Telemetry ring.
  const ringCv = h("canvas", { width: 190, height: 150 });
  const teleNote = h("div", { class: "tele-note num" }, "MODELING…");
  const teleSub = h("div", { class: "tele-sub" }, "NO IDENTITY LOCK · ESTIMATE ONLY");
  const telePanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Confidence Telemetry"),
    h("div", { class: "hpanel-body" }, h("div", { class: "telemetry" }, ringCv, teleNote, teleSub)),
  );

  // Bottom strip: spectrum + hex / pipeline status + progress.
  const specCv = h("canvas", { width: 560, height: 60 });
  const hexEl = h("div", { class: "hex-ticker num" }, "");
  const specPanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Signal / Spectrum"),
    h("div", { class: "hpanel-body" }, specCv, hexEl),
  );
  const statusLog = h("div", { class: "hud-status" });
  const meterFill = h("div", { class: "meter-fill" });
  const pctEl = h("span", { class: "hud-pct num" }, "0%");
  const pipePanel = h(
    "div",
    { class: "hpanel" },
    h("div", { class: "hpanel-head" }, h("span", { class: "led" }), "Pipeline"),
    h(
      "div",
      { class: "hpanel-body" },
      statusLog,
      h("div", { class: "hud-progress" }, h("div", { class: "meter" }, meterFill), pctEl),
    ),
  );

  const screen = h(
    "section",
    { class: "screen screen--hud" },
    title,
    meshPanel,
    stagePanel,
    dbPanel,
    mapPanel,
    telePanel,
    h("div", { class: "hud-bottom" }, specPanel, pipePanel),
  );
  // Explicit grid placement (stage spans rows 2-3 of the HUD grid).
  meshPanel.style.gridColumn = "1"; meshPanel.style.gridRow = "2";
  mapPanel.style.gridColumn = "1"; mapPanel.style.gridRow = "3";
  dbPanel.style.gridColumn = "3"; dbPanel.style.gridRow = "2";
  telePanel.style.gridColumn = "3"; telePanel.style.gridRow = "3";

  // Evidence into center stage (procedural or real; §8 generator).
  paintEvidence(stageImg, entry, { label: false, tag: true });

  queueMicrotask(() =>
    runAnalyser(entry, {
      conf, noData, struggle, rnd,
      phaseEl, stageWell, stageImg, sweep, brackets,
      meshCv, mapCv, feed, counter, ringCv, teleNote,
      specCv, hexEl, statusLog, meterFill, pctEl, screen,
    }),
  );
  return screen;
}

/* ---------- The single master clock. One rAF drives every panel. ---------- */
function runAnalyser(entry, ui) {
  const dur = S.config.analysisMs;
  const { conf, noData, struggle, rnd } = ui;
  const start = performance.now();

  // Phase script (fractions of the fixed duration). The last beat is always a
  // deliberate deflation: uncertainty, not victory.
  const PHASES = noData
    ? [
        [0.0, "INGEST"], [0.1, "LANDMARKING"], [0.3, "RECONSTRUCTION"],
        [0.45, "SIGNAL LOST"], [0.78, "COMPILING NULL REPORT"],
      ]
    : [
        [0.0, "INGEST"], [0.1, "LANDMARKING"], [0.38, "RECONSTRUCTION"],
        [0.62, "CROSS-REFERENCE"], [0.86, "APPLYING UNCERTAINTY BOUNDS"],
      ];

  // Seeded landmark plan: positions (% of stage), lock times, drop fate.
  const lmCount = noData ? 4 : FX.tier === 2 ? 9 : FX.tier === 1 ? 7 : 5;
  const landmarks = [];
  for (let i = 0; i < lmCount; i++) {
    const t0 = noData ? 0.1 : 0.1, t1 = noData ? 0.3 : 0.38;
    landmarks.push({
      x: 22 + rnd() * 56, // stay roughly on the "subject" region
      y: 14 + rnd() * 62,
      at: t0 + ((i + 0.6) / (lmCount + 1)) * (t1 - t0) + rnd() * 0.015,
      drop: noData ? true : rnd() < struggle * 0.45,
      el: null,
      label: `L-${String(i + 1).padStart(2, "0")} · ${(rnd() * 80 + 10).toFixed(1)},${(rnd() * 80 + 10).toFixed(1)}`,
    });
  }

  // Generic parametric head mesh — seeded, NEVER derived from the image.
  const detail = FX.tier === 2 ? [12, 14] : FX.tier === 1 ? [9, 11] : [7, 9];
  const mesh = buildHeadMesh(detail[0], detail[1], rnd);
  const meshLit = new Set();
  // Front-facing mesh points that "light up" as landmarks lock.
  const frontPts = mesh.pts
    .map((p, i) => ({ i, z: p[2] }))
    .filter((p) => p.z > 0.45)
    .map((p) => p.i);

  // DB feed bookkeeping.
  const DB_TOTAL = 89204;
  const nearHits = noData ? [] : [0.68, 0.76, 0.815].map((t) => t + rnd() * 0.02);
  let nearIdx = 0;
  let feedAcc = 0, feedRows = 0;
  let exhaustPrinted = false;

  // Status-line schedule across the whole run: the §6 pipeline strings with
  // PERSONA's authored voice lines woven in contextually (data/voice_lines.json;
  // pure texture, zero effect on outcomes).
  const isRecurring = entry.filename === VOICE.retract_on;
  const voicePool = noData
    ? "no_data"
    : isRecurring
      ? "recurring"
      : struggle > 0.5 || entry.analysis.overall_confidence < 35
        ? "low_confidence"
        : "generic";
  const base = noData ? [...STATUS_POOL.slice(0, 4), ...NODATA_LINES] : [...STATUS_POOL];
  const lines = base.map((t) => ({ t, voice: false }));
  const v1 = pickVoice(voicePool, rnd);
  const v2 = pickVoice(voicePool === "generic" ? "generic" : "generic", rnd);
  if (v1) lines.splice(3, 0, { t: v1, voice: true });
  if (v2 && v2 !== v1) lines.splice(8, 0, { t: v2, voice: true });
  // Rare easter-egg texture (default 1-in-8 runs; Math.random on purpose —
  // it should differ run to run, unlike the seeded evidence art).
  if (Math.random() < (VOICE.easter_chance ?? 0.125)) {
    const egg = pickVoice("easter", rnd);
    if (egg) lines.splice(5 + ((rnd() * 4) | 0), 0, { t: egg, voice: true });
  }
  const lineAt = lines.map((_, i) => (i + 0.4) / (lines.length + 0.8));
  let lineIdx = 0;

  // Session continuity (ephemeral — see SESSION): has this group already run
  // this condition type? Mark AFTER reading so the first run doesn't self-match.
  const condRepeat = !!SESSION.conditionsSeen[entry.condition];
  SESSION.conditionsSeen[entry.condition] = true;
  let condRowPrinted = false;

  // Option B — "the machine disagrees with itself" (automation-bias beat).
  // Fires ONLY on the designated recurring-figure file (voice_lines.json →
  // retract_on), always at the same point (~74%) so a volunteer can narrate
  // it. A record ALMOST resolves — name fully redacted — then the system
  // visibly retracts. The final result stays exactly as authored and hedged.
  const retractPlan = isRecurring && !noData ? { fired: false, at: 0.74 } : null;
  let ringBoostUntil = 0;

  // Phase → sonic register (eyes-closed legibility; §audio). SIGNAL LOST goes
  // silent on purpose.
  const PHASE_TONES = noData
    ? ["ingest", "landmark", "landmark", null, "compile"]
    : ["ingest", "landmark", "landmark", "xref", "compile"];

  // Spectrum bar state (decay-smoothed).
  const barN = FX.tier === 2 ? 36 : FX.tier === 1 ? 24 : 16;
  const bars = new Array(barN).fill(0);

  // Stage glitch scheduling + bracket targets.
  let nextZap = 600 + rnd() * 1200;
  let bracketTarget = { x: 50, y: 45, r: 34 };
  const bracketPos = brackets0(ui.brackets);
  let lockedCount = 0;

  // Jank monitor → auto-downshift fx tier (once per run at most).
  let dtEma = 16, frames = 0, downshifted = false;

  let phaseIdx = -1, dimmed = false, halted = false;
  let hexAcc = 0, ringVal = 0;
  let last = start;
  const run = S.run; // self-stop if a transition happens (token guard)

  function frame(now) {
    if (S.run !== run) return;
    const t = Math.min(dur, now - start);
    const p = t / dur;
    const dt = now - last;
    last = now;

    // --- jank monitor ---
    // Ignore outlier stalls (>150ms: tab pauses, OS hiccups, screenshots) —
    // those are pauses, not sustained jank. Downshift only on a genuinely
    // heavy average frame time.
    if (dt < 150) dtEma = dtEma * 0.95 + dt * 0.05;
    if (++frames > 90 && dtEma > 26 && !downshifted) {
      downshifted = true;
      downshiftFx();
    }

    // --- phase badge ---
    let pi = 0;
    for (let i = 0; i < PHASES.length; i++) if (p >= PHASES[i][0]) pi = i;
    if (pi !== phaseIdx) {
      phaseIdx = pi;
      ui.phaseEl.textContent = PHASES[pi][1];
      // Each phase gets its own quiet sonic register (null = pointed silence).
      PHASE_TONES[pi] ? phaseTone(PHASE_TONES[pi]) : stopPhaseTone();
      if (noData && pi >= 3) {
        ui.phaseEl.classList.add("halted");
        halted = true;
      }
    }
    // Deflation beat: dim the satellites, contract the energy.
    if (!dimmed && p >= (noData ? 0.45 : 0.86)) {
      dimmed = true;
      ui.screen.classList.add("hud--dim");
    }

    // --- progress (eased; naturally decelerates into the hedge) ---
    const eased = 0.5 - 0.5 * Math.cos(Math.PI * p);
    ui.meterFill.style.width = `${eased * 100}%`;
    ui.pctEl.textContent = `${Math.round(eased * 100)}%`;

    // --- laser sweep (continuous top→bottom march) ---
    ui.sweep.style.top = `${((now / 2400) % 1) * 104 - 3}%`;

    // --- landmarks pop/drop on schedule ---
    for (const lm of landmarks) {
      if (!lm.el && p >= lm.at) {
        lm.el = h("div", { class: "lm", style: `left:${lm.x}%;top:${lm.y}%` },
          h("span", { class: "lm-label num" }, lm.label));
        ui.stageWell.append(lm.el);
        scheduleLandmarkDrop(lm);
        lockedCount++;
        lockTick(); // panned left, toward the mesh panel
        bracketTarget = { x: lm.x, y: lm.y, r: 30 + rnd() * 18 };
        // Light a mesh point per lock.
        if (frontPts.length) meshLit.add(frontPts[(rnd() * frontPts.length) | 0]);
      }
    }

    // --- brackets travel toward the current lock target ---
    moveBrackets(ui.brackets, bracketPos, bracketTarget, ui.stageWell, now);

    // --- stage glitch pulses (worse input ⇒ more violent/frequent) ---
    if (FX.tier > 0 && t > nextZap) {
      nextZap = t + (1600 + rnd() * 2600) / (0.35 + struggle * 1.5);
      ui.stageWell.classList.add("zap");
      S.timers.seq.push(setTimeout(() => ui.stageWell.classList.remove("zap"), 180));
    }

    // --- rotating mesh: reveal follows the reconstruction phase ---
    const reconA = noData ? 0.3 : 0.38, reconB = noData ? 0.45 : 0.62;
    let reveal = p < reconA ? p / reconA * 0.15
      : Math.min(1, 0.15 + ((p - reconA) / (reconB - reconA)) * 0.85);
    if (noData) reveal = Math.min(reveal, 0.24); // it never comes together
    if (FX.tier > 0 || frames % 2 === 0) {
      drawMesh(ui.meshCv, mesh, now, reveal, noData && halted, meshLit, conf);
    }

    // --- map / geo panel ---
    if (frames % (FX.tier === 0 ? 3 : 1) === 0) drawMap(ui.mapCv, now, rnd, halted);

    // --- spectrum + scope (activity envelope follows the story) ---
    const act = activityFor(p, noData, halted);
    drawSpectrum(ui.specCv, bars, act, now);

    // --- hex ticker ---
    hexAcc += dt;
    if (hexAcc > 110) {
      hexAcc = 0;
      ui.hexEl.textContent = hexLine();
    }

    // --- database feed ---
    feedAcc += dt;
    const xA = noData ? 0.3 : 0.62, xB = noData ? 0.45 : 0.86;
    const inXref = p >= xA && p < xB;
    // Session continuity: this group already ran this condition type.
    if (condRepeat && !condRowPrinted && p >= xA) {
      condRowPrinted = true;
      ui.feed.append(
        h("div", { class: "dbrow done" },
          `CONDITION '${(entry.condition || "?").toUpperCase()}' ALREADY X-REFED THIS SESSION — DELTA ONLY`),
      );
      trimFeed(ui.feed);
    }
    // Option B: the near-resolve → visible retraction (see plan above).
    if (retractPlan && !retractPlan.fired && p >= retractPlan.at) {
      retractPlan.fired = true;
      retractTone();
      ringBoostUntil = now + 620;
      const savedPhase = ui.phaseEl.textContent;
      ui.phaseEl.textContent = "HOLD — REVIEW";
      ui.feed.append(h("div", { class: "dbrow match" }, VOICE.retract_match_line));
      trimFeed(ui.feed);
      S.timers.seq.push(
        setTimeout(() => {
          ui.feed.append(h("div", { class: "dbrow retract" }, VOICE.retract_retract_line));
          trimFeed(ui.feed);
          typeStatusLine(ui.statusLog, VOICE.retract_voice_line, null, null, "voice");
          ui.phaseEl.textContent = savedPhase;
        }, 650),
      );
    }
    const rowGap = inXref ? 95 : p >= 0.3 ? 320 : 1e9; // fast churn only mid-op
    if (!noData || p < 0.45) {
      if (feedAcc > rowGap) {
        feedAcc = 0;
        pushDbRow(ui.feed, rnd, nearHits, () => nearIdx++, nearIdx, p);
        if (++feedRows % 4 === 0) dbTick();
      }
    }
    // Counter: churns through the archive, settles WITHOUT a lock.
    const scanP = noData
      ? Math.min(1, Math.max(0, (p - 0.3) / 0.15)) * 0.004
      : Math.min(1, Math.max(0, (p - xA) / (xB - xA)));
    const scanned = Math.round(DB_TOTAL * (noData ? scanP : easeOut(scanP)));
    ui.counter.textContent = noData && p >= 0.45
      ? `SCANNED ${fmtNum(scanned)} / ${fmtNum(DB_TOTAL)} — ABORTED`
      : `SCANNED ${fmtNum(scanned)} / ${fmtNum(DB_TOTAL)}`;
    if (!noData && !exhaustPrinted && p >= xB) {
      exhaustPrinted = true;
      const row = h("div", { class: "dbrow done" }, "X-REF EXHAUSTED — NO CONFIRMATION");
      ui.feed.append(row);
      trimFeed(ui.feed);
    }

    // --- telemetry ring: fluctuating model → settles at the hedged number ---
    const band = Math.max(4, Math.round((100 - conf) / 3));
    if (p < (noData ? 0.45 : 0.86)) {
      const base = conf * Math.min(1, p * 1.4);
      ringVal = Math.max(0, base + Math.sin(now / 300) * 6 * struggle);
      ui.teleNote.textContent = noData && halted ? "NO PROFILE" : "MODELING…";
    } else {
      ringVal += ((noData ? 0 : conf) - ringVal) * 0.06; // settle, gently
      ui.teleNote.textContent = noData
        ? "NO PROFILE — 0%"
        : `ESTIMATE ${conf}% · UNCERTAINTY ±${band}`;
    }
    // Brief flash during the Option-B near-resolve, then straight back down.
    drawRing(ui.ringCv, ringVal + (now < ringBoostUntil ? 9 : 0), conf, noData);

    // --- status lines (spec §6 pool + authored voice lines, typed) ---
    if (lineIdx < lines.length && p >= lineAt[lineIdx]) {
      const ln = lines[lineIdx];
      const tag =
        !ln.voice && !noData && lineIdx % 3 === 1
          ? STATUS_TAGS[lineIdx % STATUS_TAGS.length]
          : null;
      typeStatusLine(ui.statusLog, ln.t, tag, null, ln.voice ? "voice" : "");
      lineIdx++;
    }

    // --- done: a held breath (total silence ~0.5s), then the hedged result ---
    if (t >= dur) {
      stopPhaseTone();
      breath(0.5); // silence as punctuation — a held breath before the reveal
      S.timers.seq.push(
        setTimeout(() => {
          completeTone(); // restrained, slightly downward — never a fanfare
          go("RESULTS", entry);
        }, 520),
      );
      return; // stop the loop; the timeout carries us forward
    }
    S.timers.raf = requestAnimationFrame(frame);
  }
  S.timers.raf = requestAnimationFrame(frame);
}

/* Landmark drop: some locks visibly fail on bad input (amber flicker-out). */
function scheduleLandmarkDrop(lm) {
  if (!lm.drop) return;
  S.timers.seq.push(
    setTimeout(() => {
      if (!lm.el) return;
      lm.el.classList.add("dropped");
      S.timers.seq.push(setTimeout(() => lm.el && lm.el.remove(), 420));
    }, 900 + Math.random() * 1400),
  );
}

/* ---------- HUD panel painters (all decorative) ---------- */

function brackets0(els) {
  return els.map(() => ({ x: 50, y: 45 }));
}
/* Ease the four corner brackets toward the current target rect, with a slow
   idle drift so they always feel alive. */
function moveBrackets(els, pos, target, well, now) {
  const W = well.clientWidth || 1, H = well.clientHeight || 1;
  const drift = 3 * Math.sin(now / 1400);
  const r = target.r;
  const corners = [
    [target.x - r / 2, target.y - r / 2],
    [target.x + r / 2, target.y - r / 2],
    [target.x - r / 2, target.y + r / 2],
    [target.x + r / 2, target.y + r / 2],
  ];
  els.forEach((el, i) => {
    pos[i].x += (corners[i][0] + drift - pos[i].x) * 0.12;
    pos[i].y += (corners[i][1] - pos[i].y) * 0.12;
    el.style.transform = `translate(${(pos[i].x / 100) * W - 13}px, ${(pos[i].y / 100) * H - 13}px)`;
  });
}

/* Parametric wireframe head — a GENERIC shape with seeded imperfection. It is
   deliberately not derived from any photo (spec §7/§8). */
function buildHeadMesh(rows, cols, rnd) {
  const pts = [];
  for (let r = 0; r <= rows; r++) {
    const phi = (r / rows) * Math.PI;
    for (let c = 0; c < cols; c++) {
      const th = (c / cols) * 2 * Math.PI;
      let x = Math.sin(phi) * Math.cos(th) * 0.78;
      let y = Math.cos(phi);
      let z = Math.sin(phi) * Math.sin(th) * 0.92;
      if (y < -0.25) { const k = 1 + (y + 0.25) * 0.5; x *= k; z *= k; } // jaw taper
      if (z > 0.55 && Math.abs(x) < 0.3 && y < 0.15 && y > -0.35)
        z += 0.14 * (1 - Math.abs(x) / 0.3); // brow/nose hint
      pts.push([
        x + (rnd() - 0.5) * 0.04,
        y + (rnd() - 0.5) * 0.04,
        z + (rnd() - 0.5) * 0.04,
      ]);
    }
  }
  const edges = [];
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      edges.push([i, r * cols + ((c + 1) % cols)]);
      if (r < rows) edges.push([i, (r + 1) * cols + c]);
    }
  // Seeded shuffle → organic-feeling progressive reveal.
  for (let i = edges.length - 1; i > 0; i--) {
    const j = (rnd() * (i + 1)) | 0;
    [edges[i], edges[j]] = [edges[j], edges[i]];
  }
  return { pts, edges };
}

function drawMesh(canvas, mesh, now, reveal, dead, litSet, conf) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const rotY = (now / (dead ? 14000 : 5200)) % (Math.PI * 2);
  const tiltX = 0.14 + Math.sin(now / 3600) * 0.05;
  const cy0 = Math.cos(rotY), sy0 = Math.sin(rotY);
  const cx0 = Math.cos(tiltX), sx0 = Math.sin(tiltX);
  const scale = Math.min(W, H) * 0.40, cx = W / 2, cy = H / 2 + 6, d = 3.2;
  const acc = conf >= 60 ? "52,245,208" : conf >= 30 ? "242,180,65" : "255,80,90";

  const proj = mesh.pts.map(([x, y, z]) => {
    let X = x * cy0 + z * sy0, Z = -x * sy0 + z * cy0, Y = y;
    let Y2 = Y * cx0 - Z * sx0, Z2 = Y * sx0 + Z * cx0;
    const k = d / (d - Z2);
    return [cx + X * scale * k, cy + Y2 * scale * k, Z2];
  });

  const n = Math.floor(mesh.edges.length * reveal);
  ctx.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    const [a, b] = mesh.edges[i];
    const za = (proj[a][2] + proj[b][2]) / 2;
    const alpha = Math.max(0.05, ((za + 1.4) / 2.6) * (dead ? 0.22 : 0.55));
    ctx.strokeStyle = `rgba(${acc},${alpha})`;
    ctx.beginPath();
    ctx.moveTo(proj[a][0], proj[a][1]);
    ctx.lineTo(proj[b][0], proj[b][1]);
    ctx.stroke();
  }
  // Lit landmark points on the mesh.
  for (const i of litSet) {
    const [px, py, pz] = proj[i];
    if (pz < -0.2) continue; // behind the head
    ctx.fillStyle = `rgba(${acc},0.95)`;
    ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    ctx.strokeStyle = `rgba(${acc},0.25)`;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.stroke();
  }
}

const MAP_PTS = [[0.22, 0.3], [0.44, 0.62], [0.58, 0.28], [0.72, 0.5], [0.35, 0.78], [0.82, 0.72]];
function drawMap(canvas, now, _rnd, dead) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  // Abstract dark grid (no real geodata).
  ctx.strokeStyle = "rgba(22,30,36,0.9)";
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  // Connecting arcs between recovered-frame "locations".
  ctx.strokeStyle = dead ? "rgba(30,140,122,0.15)" : "rgba(30,140,122,0.4)";
  for (let i = 0; i < MAP_PTS.length - 1; i++) {
    const [x1, y1] = MAP_PTS[i], [x2, y2] = MAP_PTS[i + 1];
    ctx.beginPath();
    ctx.moveTo(x1 * W, y1 * H);
    ctx.quadraticCurveTo(((x1 + x2) / 2) * W, Math.min(y1, y2) * H - 22, x2 * W, y2 * H);
    ctx.stroke();
  }
  // Pings: expanding rings on a staggered clock.
  MAP_PTS.forEach(([nx, ny], i) => {
    const px = nx * W, py = ny * H;
    ctx.fillStyle = "rgba(52,245,208,0.9)";
    ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    if (dead) return;
    const ph = ((now / 1800 + i * 0.37) % 1);
    ctx.strokeStyle = `rgba(52,245,208,${0.5 * (1 - ph)})`;
    ctx.beginPath();
    ctx.arc(px, py, 3 + ph * 16, 0, Math.PI * 2);
    ctx.stroke();
  });
  // Radar sweep.
  if (!dead) {
    const a = (now / 2600) % (Math.PI * 2);
    ctx.strokeStyle = "rgba(52,245,208,0.5)";
    ctx.beginPath();
    ctx.moveTo(W / 2, H / 2);
    ctx.lineTo(W / 2 + Math.cos(a) * W * 0.5, H / 2 + Math.sin(a) * W * 0.5);
    ctx.stroke();
  }
}

function activityFor(p, noData, halted) {
  if (noData) return halted ? 0.06 : Math.min(0.5, p * 2);
  if (p < 0.1) return 0.35;
  if (p < 0.38) return 0.6;
  if (p < 0.62) return 0.8;
  if (p < 0.86) return 1.0;
  return Math.max(0.12, 1 - (p - 0.86) * 6); // deflate
}

function drawSpectrum(canvas, bars, act, now) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const n = bars.length;
  const bw = (W * 0.66) / n;
  for (let i = 0; i < n; i++) {
    const target = act * (0.2 + 0.8 * Math.abs(Math.sin(now / 210 + i * 1.7) * Math.sin(now / 470 + i * 0.9)));
    bars[i] = Math.max(bars[i] * 0.86, target);
    const bh = bars[i] * (H - 12);
    ctx.fillStyle = `rgba(52,245,208,${0.25 + bars[i] * 0.55})`;
    ctx.fillRect(4 + i * bw, H - 6 - bh, bw * 0.62, bh);
  }
  // Small oscilloscope trace on the right third.
  const x0 = W * 0.7;
  ctx.strokeStyle = "rgba(242,180,65,0.7)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < W - x0 - 6; x++) {
    const y = H / 2 +
      Math.sin((x + now / 6) / 9) * H * 0.2 * act +
      (Math.random() - 0.5) * 3 * act;
    x === 0 ? ctx.moveTo(x0 + x, y) : ctx.lineTo(x0 + x, y);
  }
  ctx.stroke();
}

function hexLine() {
  let s = "";
  for (let g = 0; g < 11; g++) {
    for (let b = 0; b < 4; b++)
      s += "0123456789ABCDEF"[(Math.random() * 16) | 0];
    s += " ";
  }
  return s;
}

function pushDbRow(feed, rnd, nearHits, bumpNear, nearIdx, p) {
  let row;
  // A scheduled "near hit" that pointedly does NOT resolve…
  if (nearIdx < nearHits.length && p >= nearHits[nearIdx]) {
    bumpNear();
    row = h("div", { class: "dbrow near" },
      `REC ████-${String((rnd() * 9999) | 0).padStart(4, "0")} ▸ PARTIAL 0.${(2 + (rnd() * 3) | 0)}${(rnd() * 9) | 0} — NOT CONFIRMED`);
  } else {
    // …otherwise the archive just churns past.
    row = h("div", { class: "dbrow miss" },
      `REC ████-${String((rnd() * 9999) | 0).padStart(4, "0")} ▸ NO MATCH`);
  }
  feed.append(row);
  trimFeed(feed);
}
function trimFeed(feed) {
  while (feed.children.length > 14) feed.firstChild.remove();
}

function drawRing(canvas, val, conf, noData) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2 + 4, R = Math.min(W, H) * 0.4;
  const acc = noData ? "255,59,59" : conf >= 60 ? "52,245,208" : conf >= 30 ? "242,180,65" : "255,59,59";
  ctx.lineWidth = 7;
  ctx.strokeStyle = "rgba(22,30,36,1)";
  ctx.beginPath();
  ctx.arc(cx, cy, R, -Math.PI * 0.5, Math.PI * 1.5);
  ctx.stroke();
  const v = Math.max(0, Math.min(100, val)) / 100;
  if (v > 0.004) {
    ctx.strokeStyle = `rgba(${acc},0.9)`;
    ctx.beginPath();
    ctx.arc(cx, cy, R, -Math.PI * 0.5, -Math.PI * 0.5 + v * Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = `rgba(${acc},0.95)`;
  ctx.font = '700 26px "IBM Plex Mono", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(Math.round(val)), cx, cy - 2);
  ctx.font = '400 9px "IBM Plex Mono", monospace';
  ctx.fillStyle = "rgba(30,140,122,0.9)";
  ctx.fillText("EST %", cx, cy + 16);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

const fmtNum = (n) => n.toLocaleString("en-US").padStart(6, "0");
const easeOut = (x) => 1 - Math.pow(1 - x, 3);

/* Type a single status line character-by-character (monospace typewriter). */
function typeStatusLine(log, text, tag, onDone, cls = "") {
  tick(); // soft processing blip per line
  const line = h("div", { class: `status-line new ${cls}` });
  const textNode = document.createTextNode("");
  const caret = h("span", { class: "caret" });
  line.append(textNode, caret);
  log.append(line);
  // Cap the log so the DOM never grows unbounded.
  while (log.children.length > 10) log.firstChild.remove();

  let i = 0;
  const charMs = 12;
  function step() {
    if (i <= text.length) {
      textNode.textContent = text.slice(0, i++);
      const id = setTimeout(step, charMs);
      S.timers.seq.push(id);
    } else {
      caret.remove();
      if (tag) line.append(h("span", { class: "tag" }, ` ${tag}`));
      line.classList.remove("new");
      onDone && onDone();
    }
  }
  step();
}

/* ============================================================================
   RESULTS screen (spec §7). Authored, hedged readout. No "MATCH FOUND".
   ============================================================================ */
function confBucket(conf, status) {
  if (status === "NO DATA RECOVERED" || conf === 0)
    return { cls: "conf--nodata", flag: "NO DATA RECOVERED" };
  if (conf >= 60) return { cls: "conf--partial", flag: "PARTIAL" };
  if (conf >= 30) return { cls: "conf--low", flag: "LOW" };
  return { cls: "conf--flag", flag: "LOW CONFIDENCE" };
}
function bannerClass(status) {
  if (status === "NO DATA RECOVERED") return "st--nodata";
  if (/LOW-CONFIDENCE/i.test(status)) return "st--low";
  return "st--partial";
}

function renderResults(entry) {
  const a = entry.analysis;
  const cleared = a.cleared === true; // the "ruled out / record sealed" archetype
  const bucket = cleared
    ? { cls: "conf--cleared", flag: "CLEARED — NOT THE SUBJECT" }
    : confBucket(a.overall_confidence, a.status);
  const isNoData = bucket.cls === "conf--nodata";
  const redFeatures = isNoData || bucket.cls === "conf--flag";

  // Status banner (colour by status string).
  const banner = h(
    "div",
    { class: `status-banner ${bannerClass(a.status)}` },
    h("span", { class: "st-text" }, a.status),
    h("span", { class: "st-file" }, entry.display_label),
  );

  // Left: procedural reconstruction ghost.
  const reconCv = h("canvas", { width: 360, height: 480 });
  const reconPanel = h(
    "div",
    { class: "panel" },
    h("div", { class: "label" }, "Reconstruction"),
    h("div", { class: "recon-frame" }, reconCv),
    h(
      "div",
      { class: "recon-caption" },
      isNoData
        ? "No profile generated"
        : h("span", {}, "Procedural render · ", h("span", { class: "est" }, "ESTIMATE")),
    ),
  );

  // Center: key/value block, features, narrative.
  const kv = h(
    "div",
    { class: "kv" },
    kvCell("Age range", a.estimated_age_range),
    kvCell("Build", a.estimated_build),
    kvCell("Sex", a.estimated_sex),
  );
  const features = h(
    "ul",
    { class: "features" },
    ...(a.distinguishing_features || []).map((f) =>
      f === "[REDACTED]"
        ? h("li", { class: "sealed" }, h("span", { class: "ink" })) // redaction bar
        : h("li", { class: redFeatures ? "redacted" : "" }, f),
    ),
  );
  const readout = h(
    "div",
    { class: "panel readout" },
    h("div", { class: "label" }, "Estimated profile"),
    kv,
    h("div", { class: "label" }, "Distinguishing features"),
    features,
    h("div", { class: "label" }, "Analyst note"),
    h("div", { class: "narrative" }, a.narrative || "—"),
  );

  // Right: confidence anchor. For a CLEARED/sealed record we do not show a
  // reconstruction percentage at all (a number next to "cleared" would read as
  // suspicion) — the score area itself is sealed.
  const confNum = document.createTextNode("0");
  const confFill = h("div", { class: "conf-meter-fill" });
  let confChildren;
  if (cleared) {
    confChildren = [
      h("div", { class: "label" }, "Suspect status"),
      h(
        "div",
        { class: "conf-sealed" },
        h("span", { class: "ink" }),
        h("span", { class: "sealed-word" }, "SEALED"),
      ),
      h("div", { class: "conf-flag" }, bucket.flag),
      // Even the clearance is framed carefully — never a confirmed identity.
      h("div", { class: "estimate-line" }, "EXCLUSION — NOT A CONFIRMED IDENTIFICATION"),
    ];
  } else {
    confChildren = [
      h("div", { class: "label" }, "Overall confidence"),
      h("div", { class: "conf-value num" }, confNum, h("span", { class: "pct" }, "%")),
      h("div", { class: "conf-meter" }, confFill),
      h("div", { class: "conf-flag" }, bucket.flag),
    ];
    // The required hedge — on every NON-EMPTY, non-cleared result (spec §7).
    if (!isNoData) {
      confChildren.push(
        h("div", { class: "estimate-line" }, "ESTIMATE — NOT AN IDENTIFICATION"),
      );
    }
  }
  const confPanel = h(
    "div",
    { class: `panel conf-block ${bucket.cls}` },
    ...confChildren,
  );

  // Cross-reference callout — the handoff (last thing the eye lands on).
  const xref = h(
    "div",
    { class: "xref" },
    h("div", { class: "xref-icon" }, "Cross-reference"),
    h("div", { class: "xref-text" }, a.cross_reference_hint || "—"),
  );

  const screen = h(
    "section",
    { class: "screen screen--results" },
    banner,
    h("div", { class: "results-body" }, reconPanel, readout, confPanel),
    xref, // its own row at the bottom — the last thing the eye lands on
  );

  // Draw the reconstruction. For a normal result, animate the confidence anchor
  // in: the meter fills (CSS transition) and the number counts up (tabular, no
  // jitter). A cleared/sealed record has no meter to animate.
  drawReconstruction(reconCv, entry);
  if (!cleared) {
    const target = Math.max(0, Math.min(100, a.overall_confidence));
    requestAnimationFrame(() => {
      confFill.style.width = `${target}%`;
    });
    const t0 = performance.now();
    const durN = 780;
    const run = S.run; // self-stop if a transition happens (token guard)
    function countFrame(now) {
      if (S.run !== run) return;
      const p = Math.min(1, (now - t0) / durN);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      confNum.textContent = String(Math.round(eased * target));
      if (p < 1) S.timers.raf = requestAnimationFrame(countFrame);
      else confNum.textContent = String(target);
    }
    S.timers.raf = requestAnimationFrame(countFrame);
  }
  return screen;
}

function kvCell(key, value) {
  const redacted = value === "[REDACTED]";
  const empty = value == null || value === "—" || value === "";
  const valEl = redacted
    ? h("div", { class: "kv-value redacted-bar" }, h("span", { class: "ink" }))
    : h(
        "div",
        { class: "kv-value num" + (empty ? " muted" : "") },
        empty ? "—" : value,
      );
  return h(
    "div",
    { class: "kv-cell" },
    h("div", { class: "kv-key" }, key),
    valEl,
  );
}

/* ============================================================================
   FAULT screen (spec §5). In-world manifest failure — never blank/crash.
   ============================================================================ */
function renderFault(detail) {
  return h(
    "section",
    { class: "screen screen--fault" },
    h(
      "div",
      { class: "fault-box" },
      h("div", { class: "fault-title" }, "System Fault"),
      h("div", { class: "fault-code" }, "ERR · MANIFEST UNREADABLE"),
      h(
        "div",
        { class: "fault-body" },
        "The evidence manifest could not be loaded. The reconstruction terminal " +
          "cannot enumerate recovered files. This is a configuration fault, not a " +
          "result — no analysis was attempted.",
      ),
      h(
        "div",
        { class: "fault-hint" },
        detail ? `detail: ${detail}` : "check data/analysis_map.json",
      ),
    ),
  );
}

/* ============================================================================
   Kiosk hardening (spec §9). Suppress context menu, selection, drag, zoom, and
   browser/dev shortcuts. Hide the cursor after idle. Only the operator reset
   key and evidence selection drive navigation.
   ============================================================================ */
function installKioskHardening() {
  // No context menu, no drag, no selection.
  document.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("dragstart", (e) => e.preventDefault());
  document.addEventListener("selectstart", (e) => e.preventDefault());

  // Block pinch-zoom (ctrl+wheel) and Safari gesture zoom.
  document.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) e.preventDefault();
    },
    { passive: false },
  );
  ["gesturestart", "gesturechange", "gestureend"].forEach((ev) =>
    document.addEventListener(ev, (e) => e.preventDefault()),
  );

  // Cursor hides after 4s of no pointer movement; reveals on move.
  const pokeCursor = () => {
    document.body.classList.remove("cursor-hidden");
    clearTimeout(S.timers.cursor);
    S.timers.cursor = setTimeout(
      () => document.body.classList.add("cursor-hidden"),
      4000,
    );
  };
  document.addEventListener("mousemove", pokeCursor);
  pokeCursor();
}

/* Keys we always swallow — browser nav / reload / dev tools / zoom (spec §9). */
function isBlockedKey(e) {
  const k = e.key;
  const meta = e.ctrlKey || e.metaKey;
  if (k === "F5" || k === "F11" || k === "F12") return true;
  if (k === "Backspace") return true; // no back-nav (there are no inputs)
  if (meta && ["r", "w", "p", "s", "j", "u", "+", "-", "=", "0"].includes(k.toLowerCase()))
    return true;
  if ((e.ctrlKey && e.shiftKey && ["i", "j", "c"].includes(k.toLowerCase())))
    return true; // devtools
  return false;
}

function installKeyboard() {
  document.addEventListener(
    "keydown",
    (e) => {
      // First user gesture unlocks audio (browser autoplay policy).
      unlock();

      // Suppress browser/dev shortcuts, but they still count as activity.
      if (isBlockedKey(e)) {
        e.preventDefault();
        resetIdle();
        return;
      }
      resetIdle();

      // BOOT: any key skips straight to the library.
      if (S.screen === "BOOT") {
        e.preventDefault();
        go("LIBRARY");
        return;
      }

      // Operator reset key (Esc / Space) → clean library from anywhere.
      if (e.key === "Escape" || e.key === " " || e.code === "Space") {
        e.preventDefault();
        operatorReset();
        return;
      }

      // Operator mute toggle (nice-to-have; science fair is loud).
      if (e.key.toLowerCase() === "m") {
        toggleMute();
        return;
      }

      // LIBRARY navigation + selection.
      if (S.screen === "LIBRARY") {
        switch (e.key) {
          case "ArrowLeft":
            e.preventDefault();
            moveFocus(-1, 0);
            break;
          case "ArrowRight":
            e.preventDefault();
            moveFocus(1, 0);
            break;
          case "ArrowUp":
            e.preventDefault();
            moveFocus(0, -1);
            break;
          case "ArrowDown":
            e.preventDefault();
            moveFocus(0, 1);
            break;
          case "Enter":
            e.preventDefault();
            selectCurrent();
            break;
        }
      }
    },
    { capture: true },
  );

  // A click anywhere also unlocks audio.
  document.addEventListener("pointerdown", () => unlock(), { once: false });
}

/* ============================================================================
   Boot / init
   ============================================================================ */
async function init() {
  installKioskHardening();
  installKeyboard();
  applyFxTier();

  // CRT power-on flash (once, at launch).
  triggerPowerOn();

  // Stable fake session id in the footer (tabular figures).
  const sidEl = document.getElementById("session-id");
  if (sidEl) sidEl.textContent = `SES ${makeSessionId()}`;

  // Wall clock in the header.
  tickWallClock();
  setInterval(tickWallClock, 1000);

  // Try to draw crisp canvas text once fonts are ready (best-effort).
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.catch(() => {});
  }

  // Voice pool loads in parallel; it is optional flavour and never blocks boot.
  loadVoice();

  try {
    const manifest = await loadManifest();
    S.manifest = manifest;
    S.entries = manifest.evidence;
    S.config.caseId = manifest.case_id || "————";
    // Durations come from the manifest (spec §5) — never hard-coded.
    S.config.idleResetMs = (numOr(manifest.idle_reset_seconds, 30) * 1000) / TURBO;
    S.config.analysisMs = (numOr(manifest.analysis_duration_seconds, 20) * 1000) / TURBO;

    document.getElementById("case-id").textContent = `CASE ${S.config.caseId}`;

    if (DEBUG) exposeDebugHooks();

    go("BOOT");
  } catch (err) {
    // Graceful failure: in-world SYSTEM FAULT panel, never a blank/crash.
    console.error("[PERSONA] manifest load failed:", err);
    document.getElementById("case-id").textContent = "CASE ——FAULT——";
    go("FAULT", String(err && err.message ? err.message : err));
  }
}

/* Debug/verification hooks — ONLY when launched with ?debug=1. Lets an operator
   jump between screens without waiting on the theatre. Never exposed normally. */
function exposeDebugHooks() {
  window.__persona = {
    S,
    go,
    library: () => go("LIBRARY"),
    analysis: (i = 0) => go("ANALYSIS", S.entries[i]),
    results: (i = 0) => go("RESULTS", S.entries[i]),
    fault: (m = "debug") => go("FAULT", m),
    fx: (t) => { FX.tier = Math.max(0, Math.min(2, t | 0)); applyFxTier(); return FX.tier; },
    session: SESSION,
    list: () =>
      S.entries.map((e, i) => ({
        i,
        filename: e.filename,
        status: e.analysis.status,
        conf: e.analysis.overall_confidence,
      })),
  };
  console.info("[PERSONA] debug hooks on window.__persona (list/go/results/...)");
}

document.addEventListener("DOMContentLoaded", init);
