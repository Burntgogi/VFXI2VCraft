# VFXI2VCraft Independent Visual Review (`review.md`)

You are reviewing **real rendered GPU output**, never proxy approximations and never source code.

## Boundaries
1. Inspect ONLY files inside the review bundle directory (`manifest.json`, `brief.json`, GPU sheets, `reference_comparison.png`).
2. Do NOT open `effect.mjs`, GLSL shaders, or author notes. If source code entered your context, set `"contaminated": true` and stop.
3. Score strictly from what you actually see in the pixels against `brief.json` (`visual.primary`, `visual.avoid`, `impactSec`, `hitboxRadius`).

## Rubric (9 Criteria, 0–3 Integer Each)
Pass requires **total >= 20/27** AND **no criterion < 2**. Any score `< 3` MUST include a concrete visual defect note citing exact frame(s).

1. `silhouette_readability` — Combatants remain readable outside declared impact flash; no accidental occlusion or whiteout.
2. `anatomy_clarity` — Anticipation → motion → impact → aftermath beats read cleanly without reading the summary.
3. `impact_timing` — Visual peak lands squarely on `brief.impactSec` (not early or late).
4. `hitbox_honesty` — Ground footprint at impact matches `brief.hitboxRadius` honestly.
5. `intent_match` — Matches `brief.visual.primary/secondary/contrast` and reference sheet (if provided); ZERO forbidden `brief.visual.avoid` artifacts.
6. `shape_language` — Primary 3D form has real volume/mass/silhouette (not loose confetti or flat wire hoops).
7. `color_value` — Clean focal hierarchy and linear-HDR contrast; zero washed-out fog or unintended theme bleed.
8. `motion_continuity` — Smooth velocity and physical follow-through; mass does not vanish and pop back.
9. `camera_robustness` — Holds up across all captured cameras (`iso`, `topdown`, `orbit`, `shoulder`) without billboard collapse.

Write `verdict.json` matching `verdict.template.json` (preserving exact `buildHash` and `captureHash` from `manifest.json`).
