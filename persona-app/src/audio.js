/* ============================================================================
   PERSONA // AFIU — audio.js
   Synthesized ambience + UI cues via the Web Audio API. NO external files,
   no network, offline-safe. Everything sits low in the mix: a science fair is
   loud and the server-room hum must sit UNDER everything.

   Design rules (spec §10):
     - low server-room hum bed (very quiet, looping)
     - soft key-beep on selection / reset
     - a single restrained "analysis complete" tone — NEVER a triumphant chime
     - global mute; master volume low
   Browsers require a user gesture before audio starts, so nothing is created
   until unlock() is called from the first keypress/click in app.js.
   ============================================================================ */

let ctx = null;          // AudioContext (created on first gesture)
let master = null;       // master gain — global volume + mute
let humNodes = null;     // handle so we can keep the bed alive
let muted = false;
let started = false;

const MASTER_LEVEL = 0.5; // overall ceiling; individual cues stay well below

/* Create the context + master bus. Safe to call repeatedly. Returns false if
   the platform has no Web Audio (we then simply run silent). */
function ensureContext() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_LEVEL;
    master.connect(ctx.destination);
    return true;
  } catch (_e) {
    ctx = null;
    return false;
  }
}

/* A small buffer of white noise, reused for the hum bed. */
function makeNoiseBuffer(seconds = 2) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/* Low server-room hum: two detuned low oscillators + heavily filtered noise,
   all at a whisper. Looping for the life of the app. */
function startHum() {
  if (!ctx || humNodes) return;
  const bed = ctx.createGain();
  bed.gain.value = 0.022; // whisper-quiet
  bed.connect(master);

  const osc1 = ctx.createOscillator();
  osc1.type = "sine";
  osc1.frequency.value = 52;
  const osc2 = ctx.createOscillator();
  osc2.type = "sine";
  osc2.frequency.value = 78.5; // slight beat against osc1
  const oscGain = ctx.createGain();
  oscGain.gain.value = 0.6;
  osc1.connect(oscGain);
  osc2.connect(oscGain);
  oscGain.connect(bed);

  const noise = ctx.createBufferSource();
  noise.buffer = makeNoiseBuffer(2);
  noise.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 320;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.5;
  noise.connect(lp);
  lp.connect(noiseGain);
  noiseGain.connect(bed);

  osc1.start();
  osc2.start();
  noise.start();
  humNodes = { osc1, osc2, noise, bed };
}

/* A short tone helper with a soft attack/decay envelope.
   `pan` (-1..1) places the sound in the stereo field — UI sounds are panned
   toward the HUD panel that "emitted" them (database feed right, mesh left),
   which sells physical presence for almost nothing. */
function blip({ freq = 660, dur = 0.08, type = "sine", peak = 0.08, when = 0, pan = 0 }) {
  if (!ctx) return;
  const t0 = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  if (pan && ctx.createStereoPanner) {
    const pn = ctx.createStereoPanner();
    pn.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(pn);
    pn.connect(master);
  } else {
    g.connect(master);
  }
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/* ---- Public API ----------------------------------------------------------- */

/* Call on the first user gesture. Creates the context and starts the hum. */
export function unlock() {
  if (started) {
    if (ctx && ctx.state === "suspended") ctx.resume();
    return;
  }
  if (!ensureContext()) return;
  if (ctx.state === "suspended") ctx.resume();
  startHum();
  started = true;
}

/* Soft key-beep — evidence hover/navigation. */
export function keyBeep() {
  if (!ctx || muted) return;
  blip({ freq: 520, dur: 0.05, type: "square", peak: 0.03 });
}

/* Slightly heavier confirm — evidence selected / begin. */
export function selectBeep() {
  if (!ctx || muted) return;
  blip({ freq: 300, dur: 0.09, type: "sine", peak: 0.06 });
  blip({ freq: 450, dur: 0.09, type: "sine", peak: 0.05, when: 0.045 });
}

/* Reset chirp — back to the library. */
export function resetBeep() {
  if (!ctx || muted) return;
  blip({ freq: 420, dur: 0.06, type: "sine", peak: 0.05 });
  blip({ freq: 260, dur: 0.10, type: "sine", peak: 0.05, when: 0.05 });
}

/* Analysis-complete tone. Deliberately restrained + slightly downward —
   this is a hedge, not a victory. NEVER a triumphant chime. */
export function completeTone() {
  if (!ctx || muted) return;
  blip({ freq: 392, dur: 0.5, type: "sine", peak: 0.06 });        // G4
  blip({ freq: 330, dur: 0.7, type: "sine", peak: 0.05, when: 0.14 }); // E4 (down)
}

/* Very soft processing tick — one per analysis status line. Quiet, high, dry.
   Reinforces "work is happening" without ever sounding like a result chime. */
export function tick() {
  if (!ctx || muted) return;
  blip({ freq: 1400, dur: 0.02, type: "square", peak: 0.012 });
}

/* Even softer database-churn tick — panned RIGHT, where the X-REF panel
   lives on the HUD. */
export function dbTick() {
  if (!ctx || muted) return;
  blip({ freq: 980 + Math.random() * 500, dur: 0.014, type: "square", peak: 0.006, pan: 0.55 });
}

/* Landmark/mesh lock tick — panned LEFT, where the mesh panel lives. */
export function lockTick() {
  if (!ctx || muted) return;
  blip({ freq: 720, dur: 0.03, type: "sine", peak: 0.02, pan: -0.55 });
  blip({ freq: 1080, dur: 0.02, type: "sine", peak: 0.012, pan: -0.55, when: 0.03 });
}

/* ---- Phase signatures -------------------------------------------------------
   A very quiet secondary bed whose register tells you (eyes closed) which
   analyser phase is running: ingest rises, landmarking pulses, cross-reference
   churns, compile settles downward. One at a time; stopPhaseTone() kills it. */
let phaseNodes = null;
export function stopPhaseTone() {
  if (!phaseNodes) return;
  try {
    const { g } = phaseNodes;
    g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
    const nodes = phaseNodes;
    setTimeout(() => nodes.oscs.forEach((o) => { try { o.stop(); } catch (_e) {} }), 400);
  } catch (_e) { /* context torn down — nothing to do */ }
  phaseNodes = null;
}
export function phaseTone(name) {
  if (!ctx || muted) { stopPhaseTone(); return; }
  stopPhaseTone();
  const t0 = ctx.currentTime;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.016, t0 + 0.4);
  g.connect(master);
  const oscs = [];
  const mk = (type, freq) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.connect(g);
    o.start(t0);
    oscs.push(o);
    return o;
  };
  switch (name) {
    case "ingest": { // rising — something arriving
      const o = mk("sine", 74);
      o.frequency.linearRampToValueAtTime(112, t0 + 2.2);
      break;
    }
    case "landmark": { // soft slow pulse — probing
      const o = mk("sine", 132);
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 0.7;
      lg.gain.value = 0.008;
      lfo.connect(lg);
      lg.connect(g.gain);
      lfo.start(t0);
      oscs.push(lfo);
      break;
    }
    case "xref": { // faster churn tremolo — searching
      const o = mk("triangle", 92);
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 5.5;
      lg.gain.value = 0.007;
      lfo.connect(lg);
      lg.connect(g.gain);
      lfo.start(t0);
      oscs.push(lfo);
      break;
    }
    case "compile": { // settling downward — deflation, not victory
      const o = mk("sine", 96);
      o.frequency.linearRampToValueAtTime(58, t0 + 3.0);
      g.gain.setValueAtTime(0.016, t0 + 0.4);
      g.gain.exponentialRampToValueAtTime(0.006, t0 + 3.0);
      break;
    }
    default:
      g.disconnect();
      return;
  }
  phaseNodes = { g, oscs };
}

/* ---- Silence as punctuation -------------------------------------------------
   Duck EVERYTHING (hum, beds, everything on the master bus) to near-zero for
   `durS` — the held breath right before the results reveal. Restores softly. */
export function breath(durS = 0.5) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime;
  master.gain.setTargetAtTime(0.0001, t0, 0.03);
  master.gain.setTargetAtTime(MASTER_LEVEL, t0 + durS, 0.09);
}

/* The Option-B retract: a bright "almost" immediately taken back by a flat
   descending pair. The second half must always read as a NO. */
export function retractTone() {
  if (!ctx || muted) return;
  blip({ freq: 740, dur: 0.09, type: "sine", peak: 0.055, pan: 0.5 });
  blip({ freq: 494, dur: 0.16, type: "sine", peak: 0.045, pan: 0.5, when: 0.55 });
  blip({ freq: 370, dur: 0.22, type: "sine", peak: 0.04, pan: 0.5, when: 0.64 });
}

/* CRT degauss thump — a low pitch-drop with a hint of noise. Cold-open only. */
export function degauss() {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(140, t0);
  osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.45);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.11, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + 0.55);
}

/* Biometric scan sweep — a slow rising filtered tone under the iris scan.
   Rises but resolves flat (no triumphant leap). Pure theatre. */
export function bioSweep(durS = 1.6) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(220, t0);
  osc.frequency.linearRampToValueAtTime(420, t0 + durS);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.028, t0 + 0.25);
  g.gain.setValueAtTime(0.028, t0 + durS - 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + durS);
  osc.connect(lp);
  lp.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + durS + 0.05);
}

/* ACCESS GRANTED stamp — a short, dry, low double-knock. Deliberately NOT a
   fanfare: authority, not celebration. */
export function stampPunch() {
  if (!ctx || muted) return;
  blip({ freq: 180, dur: 0.09, type: "sine", peak: 0.09 });
  blip({ freq: 120, dur: 0.16, type: "sine", peak: 0.07, when: 0.07 });
}

/* Global mute toggle. Returns the new muted state. */
export function toggleMute() {
  muted = !muted;
  if (master) {
    // Cancel any in-flight ramps (e.g. breath()) so mute always wins.
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.value = muted ? 0 : MASTER_LEVEL;
  }
  if (muted) stopPhaseTone();
  return muted;
}

export function isMuted() {
  return muted;
}
