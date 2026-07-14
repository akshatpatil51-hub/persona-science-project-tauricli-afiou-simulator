# `analysis_map.json` — authoring guide (organizers only)

This file is the **entire brain** of PERSONA. The app does no analysis: it looks up
the selected filename in this file and displays the pre-written text. Editing this
file is how non-developers add or change evidence — no code changes required.

JSON does not allow comments, so the organizers' authoring note lives here instead.
**None of this is shown in the app.**

---

## ⚠️ AUTHORING NOTE (from the build spec §4 — do not surface in-app)

> The recurring-figure profile (`CCTV_0032_corrupt.jpg`) must be coordinated with
> whoever owns the final suspect roster. A previous owner / long-term caretaker of the
> old bungalow is a natural fit — it explains victims predating Arjun's ownership.
> **Lock the killer's identity across all stalls before finalizing these strings**, or
> the cross-references won't line up. The build works with placeholder strings today;
> the *content* gets finalized once the roster is locked.

The four seeded entries are the **required archetypes**, one per result state:

| Filename | Archetype | Confidence | Result state |
|---|---|---|---|
| `IMG_0417_recovered.jpg` | Normal partial reconstruction | 62 | phosphor "PARTIAL" |
| `CCTV_0032_corrupt.jpg` | Recurring non-owner figure (the handoff) | 48 | amber "LOW" |
| `SDCARD_0088_glitch.jpg` | Collapsed low-confidence case | 29 | red "LOW CONFIDENCE" |
| `PRINT_0004_partial.jpg` | No data recovered (corrupt beat) | 0 | red, empty meter |

Pad to 15–20 entries once real photos and the locked roster arrive.

---

## Top-level config (read at launch — never hard-coded in the app)

| Key | Meaning |
|---|---|
| `idle_reset_seconds` | Seconds of no input before the kiosk auto-returns to the library (crowd control). |
| `analysis_duration_seconds` | How long the analysis theatre plays. Pure pacing — no work happens. |

## Adding a piece of evidence (no code)

1. Drop the JPG into `../assets/evidence_photos/` using the naming convention
   `SOURCE_NNNN_state.jpg` where `SOURCE ∈ IMG | CCTV | SDCARD | PRINT`,
   `NNNN` is a zero-padded number, and `state ∈ recovered | corrupt | glitch | static | partial`.
2. Copy an existing block in `evidence[]` and edit the strings. `filename` must match
   the JPG exactly. A missing JPG is fine — a procedural glitch placeholder is drawn instead.
3. Relaunch. Confidence colouring is automatic from `overall_confidence`
   (≥60 phosphor · 30–59 amber · 1–29 red flag · 0 = NO DATA).

Keep the tone hedged. There is no "match found" — every readout points the student
somewhere else to verify. That is the whole lesson.
