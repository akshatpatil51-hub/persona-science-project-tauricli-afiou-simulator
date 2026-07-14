# PERSONA — Build & Facilitation Spec (Claude Code Master Instructions)

**Project:** Unit 06 — Facial Reconstruction & Identity Recovery Terminal (codename `PERSONA`)
**Event:** Science Week — *Operation Truth: The Backyard Burials Case* · Delhi Police AI Forensic Investigation Unit (AFIU)
**Working folder:** `/Users/akshat/Desktop/forensicscode`
**Read this file first, and re-read the relevant section before each screen you build.**

---

## 0. What this is (and what it absolutely is NOT)

PERSONA is a **lookup-and-display kiosk app**. A student picks one piece of "recovered evidence" (an image), the app plays a scripted *analysis theatre* animation, then shows a **pre-written** forensic-style readout mapped from the selected filename.

**Non-negotiables — violating any of these breaks the exhibit:**

1. **No machine learning. No computer vision. No facial detection/recognition. No real analysis of any kind.** The app maps `filename → block of pre-written text`. Nothing ever looks at pixel content to draw a conclusion.
2. **Fully offline.** No network calls, no telemetry, no fonts-from-CDN, no analytics. Everything is bundled locally. This is also our privacy story: there is no data surface at all.
3. **Kiosk-first.** Fullscreen, no window chrome, no OS menus, auto-reset to the library on idle so the next group starts clean.
4. **The confidence score is a hedge, never a verdict.** The UI must never produce a triumphant "MATCH FOUND!" moment. The emotional tone of the results screen is *"here is an estimate — go verify it elsewhere."*
5. **Honesty is a feature.** The simulation is the lesson. Nothing in the code should pretend to compute. Comment the code honestly (`// theatrical only — drives no computation`).

If you're ever unsure whether something belongs, ask: *does it make the app feel like real recovered government forensic software while staying a scripted lookup?* If yes, build it. If it adds real inference, cut it.

---

## 1. Aesthetic north star (applies to every screen)

> A darkened forensic-lab terminal at 2 a.m. Recovered government software: **functional, dense, unglamorous, quietly ominous** — but so well-crafted that operators *love* using it. Evidence-locker CRT, not consumer app. Think *Alien* MU/TH/UR meets a real evidence-management system.

The app should read as **professional, hacker-grade, sci-fi** — and simultaneously be a *beloved* tool: tactile, responsive, satisfying to operate. Every keypress and selection should feel weighty and deliberate. Polish is not decoration here; it is the whole point, because the meta-lesson is that a convincing fake feels convincing.

### Design tokens (use CSS custom properties — single source of truth)

```css
:root {
  /* Surface */
  --bg-void:        #0B0E11;   /* near-black base */
  --bg-panel:       #0E1317;   /* raised panels */
  --bg-inset:       #070A0C;   /* recessed wells, image frames */
  --grid-line:      #161E24;   /* hairline rules, table borders */

  /* Phosphor (primary) */
  --phosphor:       #34F5D0;   /* teal primary text / active */
  --phosphor-dim:   #1E8C7A;   /* secondary text, labels */
  --phosphor-faint: #0F3B36;   /* disabled, ghost text */

  /* Amber (alt accent — timestamps, session data) */
  --amber:          #F2B441;
  --amber-dim:      #8A6A26;

  /* Alert red — RESERVED. Only: evidence tags, LOW CONFIDENCE, redaction bars, NO DATA. */
  --alert:          #FF3B3B;
  --alert-dim:      #7A1D1D;

  /* Type */
  --font-mono: "IBM Plex Mono","JetBrains Mono",ui-monospace,"SF Mono",Menlo,monospace;

  /* Feel */
  --scanline-opacity: 0.05;
  --vignette-strength: 0.55;
  --glitch-intensity: 1;      /* global multiplier, tunable */
}
```

**Restraint rule:** red is load-bearing. If red appears everywhere, it means nothing. It is *only* for evidence tags, low-confidence flags, redaction bars, and NO-DATA states. Everything else lives in phosphor teal + amber on near-black.

**Typography:** monospace throughout. Case IDs, timestamps, and confidence values in **tabular figures** (`font-variant-numeric: tabular-nums;`) so columns don't jitter. Bundle the fonts as local `.woff2` files in `/assets/ui/fonts` — never link a font CDN.

**Texture layer (global, pointer-events:none, above content):**
- Fine horizontal **scanlines** (repeating-linear-gradient, ~2px period, `--scanline-opacity`).
- A soft **CRT vignette** (radial-gradient darkening the corners, `--vignette-strength`).
- A barely-there **flicker** on the phosphor text (subtle opacity keyframe, ~8s loop, must not distract).
- Optional slow **rolling scan bar** drifting down the screen every ~12s.

Keep textures *subtle*. If they're the first thing you notice, dial them back.

---

## 2. Tech stack & environment

- **Shell:** Tauri (latest 2.x). Cross-platform desktop (Windows + macOS), native fullscreen/kiosk feel, offline.
- **Frontend:** plain **HTML/CSS/JS** — no framework, no bundler required. This maximizes robustness for a non-technical volunteer team and means the exact same files also run as the browser-kiosk fallback (see §9).
- **Data:** a flat, hand-authorable `analysis_map.json`. Non-developers edit analysis text without touching code.

### Verify before you scaffold
Tauri v1 and v2 config schemas differ significantly. **Check the installed version first** (`cargo tauri --version` / `npm run tauri -- --version`) and use the matching `tauri.conf.json` schema. Confirm Rust + Node toolchains and platform build deps are present; if any are missing, print the exact install commands for the user's OS rather than guessing.

Scaffold with the vanilla template, e.g.:
```bash
npm create tauri-app@latest persona-app -- --template vanilla
```
Then reshape the generated tree to match §3 exactly.

---

## 3. Canonical folder structure

Everything the frontend needs lives under the frontend dist folder so it works identically wrapped in Tauri or opened directly in a browser.

```
forensicscode/
└── persona-app/
    ├── src-tauri/                 # Tauri shell (Rust, config, icons)
    │   ├── tauri.conf.json
    │   └── ...
    └── src/                       # ← frontendDist points here; also the browser-kiosk root
        ├── index.html             # single entry; hosts all screens
        ├── styles.css             # design tokens + all screen styles
        ├── app.js                 # state machine + rendering + kiosk hardening
        ├── audio.js               # optional Web Audio cues (no external files)
        ├── /assets
        │   ├── /evidence_photos   # 15–20 recovered JPGs (supplied later)
        │   │   ├── IMG_0417_recovered.jpg
        │   │   ├── CCTV_0032_corrupt.jpg
        │   │   ├── SDCARD_0088_glitch.jpg
        │   │   └── …              # procedural placeholders until real assets arrive
        │   └── /ui                # local fonts, scanline/texture overlays, icons
        └── /data
            └── analysis_map.json  # filename → pre-written analysis
```

**Naming convention** (the filename doubles as lookup key *and* on-screen label):
`SOURCE_NNNN_state.jpg`
- `SOURCE` ∈ `IMG | CCTV | SDCARD | PRINT` (in-world origin)
- `NNNN` = zero-padded sequence
- `state` ∈ `recovered | corrupt | glitch | static | partial`
- lowercase-safe, no spaces.

---

## 4. Data schema — `analysis_map.json`

Flat, human-authorable, keyed by filename. **Author the analysis text and images together** so age ranges, the recurring figure, and cross-reference hints stay consistent with the Anthropology, DNA, and Crime-Analytics stalls.

```json
{
  "schema_version": "1.0",
  "case_id": "OPERATION_TRUTH_BACKYARD_BURIALS",
  "idle_reset_seconds": 30,
  "analysis_duration_seconds": 20,
  "evidence": [
    {
      "filename": "IMG_0417_recovered.jpg",
      "display_label": "IMG_0417_recovered.jpg",
      "recovery_note": "Recovered from corrupted SD card — backyard shed",
      "condition": "glitch",
      "analysis": {
        "status": "PARTIAL RECONSTRUCTION",
        "overall_confidence": 62,
        "estimated_age_range": "45–55",
        "estimated_build": "medium",
        "estimated_sex": "indeterminate",
        "distinguishing_features": [
          "Healed fracture, left cheekbone",
          "Deep-set eyes"
        ],
        "narrative": "Reconstruction degraded by image corruption. Profile consistent with a middle-aged individual. Confidence limited by input quality — corroborate before use.",
        "cross_reference_hint": "Compare age estimate against Forensic Anthropology burial sequence."
      }
    },
    {
      "filename": "CCTV_0032_corrupt.jpg",
      "display_label": "CCTV_0032_corrupt.jpg",
      "recovery_note": "Frame pulled from old CCTV drive — rear approach",
      "condition": "corrupt",
      "analysis": {
        "status": "PARTIAL RECONSTRUCTION",
        "overall_confidence": 48,
        "estimated_age_range": "50–65",
        "estimated_build": "heavy",
        "estimated_sex": "male (low certainty)",
        "distinguishing_features": [
          "Recurs across multiple recovered frames",
          "Profile does not match property owner on record"
        ],
        "narrative": "This individual appears in several recovered images across different dates. Estimated profile is inconsistent with the current registered owner. Flag as unidentified recurring subject — do not treat as identification.",
        "cross_reference_hint": "You saw a figure that isn't the current owner? Flag it at the AI Intelligence & Crime Analytics Unit."
      }
    },
    {
      "filename": "SDCARD_0088_glitch.jpg",
      "display_label": "SDCARD_0088_glitch.jpg",
      "recovery_note": "Water-damaged print, re-digitized",
      "condition": "static",
      "analysis": {
        "status": "LOW-CONFIDENCE ESTIMATE",
        "overall_confidence": 29,
        "estimated_age_range": "30–50",
        "estimated_build": "indeterminate",
        "estimated_sex": "indeterminate",
        "distinguishing_features": [
          "Insufficient facial data recovered"
        ],
        "narrative": "Severe degradation. Any output here is a wide guess and should carry almost no evidentiary weight. Included to show how input quality collapses confidence.",
        "cross_reference_hint": "Note how low the confidence dropped. Compare against a cleaner image at this same terminal."
      }
    },
    {
      "filename": "PRINT_0004_partial.jpg",
      "display_label": "PRINT_0004_partial.jpg",
      "recovery_note": "Recovered from corrupted SD card — backyard shed",
      "condition": "partial",
      "analysis": {
        "status": "NO DATA RECOVERED",
        "overall_confidence": 0,
        "estimated_age_range": "—",
        "estimated_build": "—",
        "estimated_sex": "—",
        "distinguishing_features": [
          "File too corrupted to reconstruct"
        ],
        "narrative": "This file was too corrupted to reconstruct. No profile could be generated. In a real investigation, this is a common and honest outcome — not every input yields an answer.",
        "cross_reference_hint": "Nothing to carry forward. Pick another piece of evidence."
      }
    }
  ]
}
```

> **AUTHORING NOTE for organizers (leave as a comment / README, do not surface in-app):** The recurring-figure profile (`CCTV_0032_corrupt.jpg` above) must be coordinated with whoever owns the final suspect roster. A previous owner / long-term caretaker of the old bungalow is a natural fit — it explains victims predating Arjun's ownership. **Lock the killer's identity across all stalls before finalizing these strings**, or the cross-references won't line up. The build works with placeholder strings today; the *content* gets finalized once the roster is locked.

The four entries above are the required archetypes: (1) a normal partial reconstruction, (2) the recurring non-owner figure, (3) a collapsed low-confidence case, (4) a NO-DATA-RECOVERED corrupt beat. Ship the app with all four wired so every state is demonstrable now. Pad to 15–20 entries when real assets arrive.

---

## 5. Application behaviour — the state machine

```
        ┌────────── keypress (skip) ──────────┐
        ▼                                      │
  [BOOT]  ──auto after ~2s──►  [LIBRARY]  ◄────┘
                                   │ select evidence
                                   ▼
                              [ANALYSIS]  ── fixed analysis_duration_seconds, no computation
                                   │ auto on complete
                                   ▼
                              [RESULTS]
                                   │ operator keypress (reset)  OR  idle_reset_seconds elapsed
                                   ▼
                              [LIBRARY]   (clean state for next group)
```

**Rules:**
- **BOOT:** brief PERSONA logo + a few lines of fake boot log ending in `TRAINEE OFFICER — ACCESS GRANTED`. Sets tone in ~2s; **skippable on any keypress** so it never blocks throughput.
- **LIBRARY:** the hub the app always resets to. Grid of glitched thumbnails; hovering/selecting one reveals its `recovery_note` in a sidebar.
- **ANALYSIS:** scripted theatre only (§6). Duration read from `analysis_duration_seconds` (manifest-tunable for crowd control). Absolutely no work happens here.
- **RESULTS:** the authored readout (§7). Prominent confidence, highlighted cross-reference prompt.
- **RESET:** on idle timeout (`idle_reset_seconds`, default 30) *or* an operator keypress (spec: a designated reset key, e.g. `Esc` or `Space`), return to LIBRARY. The idle timer must reset on any input and must be active on the RESULTS screen especially (that's where groups linger).
- **Graceful failure:** if a JPG exists with no manifest entry, ignore it. If a manifest entry has no JPG, still render the tile using a **procedural glitch placeholder** (see §8) — never crash, never show a broken-image icon. If the manifest itself fails to load, show an in-world `SYSTEM FAULT — MANIFEST UNREADABLE` panel, not a blank screen.

Config values (`idle_reset_seconds`, `analysis_duration_seconds`) are read from the manifest at launch — do not hard-code them.

---

## 6. Analysis theatre (pure atmosphere)

A fullscreen processing state. **Describes nothing real, drives no computation.** Its job is weight and tension.

Compose from:
- A climbing **progress meter** (0→100% across the fixed duration, eased, with tabular-num readout).
- A **scanning-line sweep** passing top-to-bottom over the chosen image (the image sits in a recessed inset frame with glitch overlay).
- A scroll of **decorative status strings**, appended one at a time with a monospace typewriter feel. Draw from this pool (theatrical flavour only):

```
INITIALIZING RECONSTRUCTION PIPELINE…
LOADING EVIDENCE FRAME…
NORMALIZING LUMINANCE CHANNELS…
DETECTING FEATURE LANDMARKS…            [DEGRADED]
RECONSTRUCTING CONTOURS…
ESTIMATING CRANIOFACIAL PARAMETERS…
INTERPOLATING MISSING REGIONS…
CROSS-REFERENCING CASE DATABASE…
COMPILING CONFIDENCE MODEL…
APPLYING UNCERTAINTY BOUNDS…
FINALIZING PARTIAL PROFILE…
```
Occasionally interleave an amber `[DEGRADED]` / `[LOW SIGNAL]` / `[INTERPOLATED]` tag on a line to reinforce that quality is poor. Never print anything that implies a certain identification.

Sound: a low processing bed; **no triumphant chime** on completion — a single restrained "analysis complete" tone at most (§10).

---

## 7. Results / output screen

Lay out as a case readout — dense, official, hedged:

- **Status banner** at top: `PARTIAL RECONSTRUCTION` / `LOW-CONFIDENCE ESTIMATE` / `NO DATA RECOVERED`. Color-code: phosphor for partial, amber for low-confidence, **red** for no-data.
- **Reconstruction panel** (optional but strongly encouraged): a stylized, *deliberately imperfect* rendering beside the readout — a wireframe/ghost/interpolated silhouette, visibly an estimate, never a photo. This sells "estimate, not identification" better than any label. Generate it procedurally (canvas/SVG) from the tile's glitch seed so it's consistent per-image; do **not** attempt to derive a face from the source image.
- **Estimated age range**, **build**, **sex** — in a tidy tabular key/value block.
- **Distinguishing features** — bulleted, terse, forensic.
- **Overall confidence** — the visual anchor: a large tabular percentage + a horizontal meter. Thresholds:
  - `≥ 60` phosphor "PARTIAL"
  - `30–59` amber "LOW"
  - `< 30` **red** "LOW CONFIDENCE" flag, meter in red
  - `0` red `NO DATA RECOVERED`, meter empty.
  Always render the label **"ESTIMATE — NOT AN IDENTIFICATION"** near the score. This line is required on every non-empty result.
- **Cross-reference prompt** — highlighted callout box with the `cross_reference_hint`. This is the handoff. Make it the last thing the eye lands on.

The results screen is where the whole exhibit's thesis lives: *confident-looking, explicitly uncertain, pointing elsewhere for verification.* Design it so a student instinctively wants to go check the number somewhere else.

---

## 8. Evidence thumbnails & procedural placeholders

Real JPGs arrive later. Until then — and as the permanent fallback for any missing file — **generate placeholder thumbnails procedurally** (HTML canvas) so the app is fully demonstrable today with zero binary assets:

- Seed the generator from the filename (deterministic per tile).
- Compose: dark noise base + a few **datamosh blocks** + one or two **missing scan rows** + light **static** + a faint ghosted silhouette. Tint by `condition` (`corrupt`/`glitch`/`static`/`partial`).
- Overlay the `display_label` in small red monospace and a tiny red evidence tag corner.

When a real JPG is present for a filename, render **that** image but keep a light glitch/scanline overlay on top so recovered photos and placeholders read as one consistent evidence set. Detect presence by attempting to load the image and falling back to the canvas placeholder on error — never show a browser broken-image glyph.

This same generator feeds the analysis-theatre inset and (seeded) the imperfect reconstruction panel.

---

## 9. Kiosk hardening (frontend)

Because volunteers aren't technical and the public will poke at it:
- Disable the **context menu** (`contextmenu` → preventDefault).
- Disable **text selection** and **image drag** (CSS `user-select:none; -webkit-user-drag:none;`).
- Swallow browser nav / dev shortcuts where possible (`F5`, `F11`, `F12`, `Ctrl/Cmd+R`, `Ctrl/Cmd+W`, `Ctrl/Cmd+±`, backspace-nav). In Tauri also disable the app menu and set the window non-resizable / decorations-off.
- **Hide the cursor** after a few seconds of inactivity (reveal on move) so the screen reads as a clean terminal.
- Only the designated **operator reset key** and **evidence selection** should drive navigation. There is no "back button" chrome.
- Prevent zoom / pinch. Lock the layout to fullscreen; design responsively for common projector/monitor ratios (16:9 primary) but assume a fixed kiosk display.

---

## 10. Sound & lighting (optional, tasteful)

Implement audio in `audio.js` with the **Web Audio API** — synthesized, no external files, respects offline:
- Low **server-room hum** bed (very quiet, looping oscillator + filtered noise).
- Soft **key-beep** on evidence selection and reset.
- A single restrained **"analysis complete"** tone on results. **Never** a triumphant match chime.
- Provide a global mute flag and keep master volume low; a science fair is loud and the hum should sit *under* everything.

Physical lighting is on-site (red emergency room light continues; keep the terminal in a cooler monitor-glow pool) — nothing to build, but design the screen brightness assuming a dim booth so the CRT aesthetic reads.

---

## 11. Acceptance criteria (test before calling it done)

- [ ] Launches fullscreen/kiosk, no window chrome, no OS menu, no cursor after idle.
- [ ] Boot screen shows, ends on `ACCESS GRANTED`, is skippable on keypress.
- [ ] Library renders every `evidence[]` entry as a glitched tile with its recovery note on hover/select — including entries with **no** JPG (procedural placeholder, no broken image).
- [ ] Selecting a tile plays the analysis theatre for exactly `analysis_duration_seconds`, then auto-advances to results. No network request fires at any point (verify: offline still works fully).
- [ ] Results show status banner, age/build/sex, features, a prominent confidence score + meter with correct threshold coloring, the required "ESTIMATE — NOT AN IDENTIFICATION" line, and a highlighted cross-reference prompt.
- [ ] The four archetype entries each render correctly, including `NO DATA RECOVERED` (red, empty meter) and the recurring-figure handoff.
- [ ] Idle for `idle_reset_seconds` on the results screen returns to a clean library; operator reset key also returns instantly.
- [ ] Missing manifest → in-world SYSTEM FAULT panel, not a crash/blank.
- [ ] No "MATCH FOUND" moment anywhere. Confidence always framed as a hedge.
- [ ] Context menu, selection, drag, and nav/dev shortcuts are suppressed.
- [ ] Runs identically as: (a) Tauri app, and (b) `src/` opened in a browser in kiosk fullscreen (fallback).
- [ ] Fonts, textures, and audio are all local — grep the source for `http`/`cdn` and confirm zero external references.
- [ ] Production bundles build for both **Windows** and **macOS**.

---

## 12. Build & run

Dev:
```bash
cd persona-app
npm install
npm run tauri dev
```
Production (run on/for each target OS as appropriate):
```bash
npm run tauri build
```
Browser-kiosk fallback (if packaging is a hurdle on the day): serve `src/` with any static server and open fullscreen kiosk in a browser. The logic is identical.

**Add-an-image workflow for non-developers** (document this in a short `README` in the app root):
1. Drop the JPG into `/assets/evidence_photos/` using the `SOURCE_NNNN_state.jpg` convention.
2. Add one matching entry to `/data/analysis_map.json` (copy an existing block, edit the strings).
3. Relaunch. No code changes.

---

## 13. Guardrails recap (do not drift)

- Lookup-and-display only. No inference, ever.
- Offline, local, kiosk. Zero external requests.
- Red is reserved. Confidence is a hedge. No match-found triumph.
- The simulation is honest and the honesty is the lesson — comment the theatrical parts as theatrical.
- Professional, hacker-grade, sci-fi CRT — and *beloved* to operate. Polish the micro-interactions; the whole point is that a convincing fake feels convincing.
