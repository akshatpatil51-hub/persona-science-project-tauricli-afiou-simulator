# PERSONA — AFIU Identity Reconstruction Terminal

Kiosk terminal for the Science Week forensic exhibit *Operation Truth: The
Backyard Burials Case*. A student picks one piece of recovered "evidence", the
terminal plays a scripted analysis animation, then shows a pre-written,
deliberately **hedged** forensic readout.

> **This app performs no analysis.** No machine learning, no computer vision, no
> facial detection. It maps `filename → pre-written text` from
> `src/data/analysis_map.json`. The analysis screen is theatre only. That honesty
> is the whole lesson — see the comments in `src/app.js`. Fully offline: no
> network, no CDN, no telemetry.

## Layout

```
persona-app/
├── src-tauri/            Tauri v2 shell (kiosk window, empty menu, strict CSP)
└── src/                  ← frontendDist; also the browser-kiosk fallback root
    ├── index.html        single entry, hosts all screens
    ├── styles.css        design tokens (§1) + all screen styles
    ├── app.js            state machine, procedural art, kiosk hardening
    ├── audio.js          synthesized Web Audio cues (no files)
    ├── assets/
    │   ├── evidence_photos/   drop real JPGs here (optional)
    │   └── ui/fonts/          bundled IBM Plex Mono + JetBrains Mono (.woff2)
    └── data/
        ├── analysis_map.json  the entire "brain" (edit this, no code)
        └── README.md          organizer authoring notes (never shown in-app)
```

## Run — desktop (Tauri v2)

Requires Node, Rust/Cargo, and the Tauri v2 CLI (already present on the build
machine). From `persona-app/`:

```bash
npm install
npm run tauri dev      # launches the fullscreen kiosk window
npm run tauri build    # production bundle for the current OS
```

The window is fullscreen, undecorated, non-resizable, always-on-top, with the
app menu disabled and title `PERSONA // AFIU`.

## Run — browser-kiosk fallback

The exact same `src/` files run in a browser. It must be **served** (the app
fetches `data/analysis_map.json`, which `file://` blocks):

```bash
cd src && python3 -m http.server 4599
# then open http://localhost:4599 and press F11 / kiosk-fullscreen the browser
```

Dev query flags (never used in production): `?turbo=10` speeds the timers for
testing; `?debug=1` exposes `window.__persona` navigation helpers; `?fx=0|1|2`
pins the effects tier (see below).

## Day-of tuning knobs

| Knob | Where | Effect |
|---|---|---|
| `analysis_duration_seconds` | `src/data/analysis_map.json` | Length of the analyser theatre. Crowd control: shorten for long queues. |
| `idle_reset_seconds` | `src/data/analysis_map.json` | Idle time before auto-reset to the library (esp. on results). |
| `?fx=2 / 1 / 0` | URL (browser fallback) or `__persona.fx(n)` in debug | Effects tier: full cinema / reduced / minimal. Auto-downshifts if the machine can't hold ~60fps. |
| `--scanline-opacity`, `--vignette-strength`, `--glitch-intensity` | `:root` in `src/styles.css` | Global CRT texture feel. |
| `MASTER_LEVEL` | `src/audio.js` | Master volume ceiling (keep low; the hum sits under the room). **M** mutes live. |
| ACCESS beat times | `renderBoot()` in `src/app.js` (`at(ms, …)` calls) | Cold-open pacing (~4.7s default; any key skips). |
| Mesh spin / sweep speeds | `drawMesh` (`now/5200`) & `runAnalyser` (`now/2400`) in `src/app.js` | Rotation and laser-sweep pacing. |

## Controls

- **Select evidence** — click a tile, or arrow-key to it and press **Enter**.
- **Operator reset** — **Esc** or **Space** returns to a clean library instantly.
- **Auto-reset** — after `idle_reset_seconds` of no input (esp. on results).
- **Mute** — **M** toggles the audio bed.

## Add an evidence photo (no code)

1. Drop a JPG into `src/assets/evidence_photos/` named
   `SOURCE_NNNN_state.jpg` (`SOURCE ∈ IMG|CCTV|SDCARD|PRINT`, `NNNN` zero-padded,
   `state ∈ recovered|corrupt|glitch|static|partial`).
2. Copy an existing block in `src/data/analysis_map.json` and edit the strings;
   `filename` must match the JPG exactly. A missing JPG is fine — a procedural
   glitch placeholder is drawn instead (never a broken image).
3. Relaunch. Confidence colouring follows `overall_confidence` automatically.

See `src/data/README.md` for the authoring notes and archetype table.
