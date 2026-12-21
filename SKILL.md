---
name: vfxi2vcraft
description: Minimal, real-GPU-verified 3D skill VFX authoring loop for Three.js, Unity, Godot, and Unreal Engine.
---

# VFXI2VCraft

Three-stage VFX authoring (keyframes → motion references → native playback) paired with a host-neutral Three.js WebGL 2 runtime. Accept 0–128 live victims and either `srgb` (ACES) or `linear` (direct palette). Preserve genuine depth and use `cast()` and `boxRay` with standard WebGL depth. Restore lit actors with `restoreVisibleGLSL` using MSAA coverage against opaque scene and effect geometry. Switch LOD 0–3 through uniforms and preallocated instance buffers. Check draws, triangles, ray samples, lobes and instances in Studio.

Build real-time 3D skill VFX by iterating directly against **real engine renders** and **visual references** — never proxy approximations.

## Core Loop (Any 3D Engine)

1. **Contract (`effects/<id>/brief.json`)**
   - Declare an unsigned 32-bit seed, finite beats including the exact impact, gameplay `duration`, `impactSec`, `hitboxRadius`, `targetRange` (`0..128`), `cameras` (`>=2` unique presets from `["iso", "topdown", "orbit", "shoulder"]`), and `visual: { primary, secondary, contrast, avoid[] }`.
2. **Visual Reference (Stage 1 & 2 — Optional for Pure Procedural)**
   - Render an empty locked-camera frame from your target 3D stage.
   - Paint 3–4 keyframes directly over that stage (image model), verifying geometry before Stage 2 (`tools/reference.py geometry`).
   - Generate multi-take I2V clips (3–5 takes, no mid-flight seam), reject curves/camera-drift/dead-pauses (`tools/reference.py trajectory`), and extract an 8-beat sheet.
3. **Native Implementation (Stage 3 — Video → Code)**
   - Write **native engine code** directly:
     - **Three.js**: `effects/<id>/effect.mjs` exporting `createEffect(ctx) -> { group, layers: [{id, start, end}], sample(t, frame), setLOD(level), getStats(), dispose() }`.
     - **Unity / Godot / Unreal**: Native HLSL/VFX Graph/gdshader/Niagara using the exact same `brief.json` and `refs/`.
   - **Rule #1 (Blockout First)**: Mute all particles and ribbons. Does the core 3D mesh/volume alone unmistakably read as the skill silhouette from all cameras? If not, fix the primary silhouette before adding sparks.
   - **Rule #2 (Capability Injection)**: Never use `Math.random()`, `Date.now()`, `performance.now()`, or `+= dt`. Use `ctx.rng(key)`, `ctx.phaseU(t, start, end)`, and `ctx.resources.track(...)` so `dispose()` leaks `0` GPU resources.
   - **Rule #3 (Zero Cheats)**: No `gl_Position.z` depth pulls, no `.convertLinearToSRGB()`, `BackSide + gl_FragDepth` on all volumetric raymarching, `pow(max(x, 1e-6), p)` in GLSL.
4. **Real-GPU Verification & Visual Iteration**
   - Run `node run.mjs verify <id>`:
     - Runs static lint, contract check, `0..128` crowd/reaction stress + disposal leak test, AND **persistent headless Chrome WebGL 2 capture** (`0-pixel-diff` across `rebuild()` + reverse seek across all 4 cameras at LOD 0–3).
     - Require ≥75% silhouette retention, ≤1% whiteout, zero changes outside visible actor coverage and compliance with the effect palette limits. Run `npm test` (92 tests) and `node run.mjs lint` before review. Use `tools/compare.py` separately for reference comparisons.
   - Inspect the generated GPU multi-camera sheet and reference comparison image yourself. Use Solo/Mute per layer to isolate and fix visual defects. Repeat until the real GPU output rivals the reference.
5. **Independent Review (Real GPU Only)**
   - Run `node run.mjs review-bundle <id> --out <dir-outside-repo> --gpu-sheets out/verify/<id>/gpu_sheet_iso.png,out/verify/<id>/gpu_cameras.png [--ref-sheet <compare.png>] [--report out/verify/<id>/verify_report.json]` to pack ONLY provenance-verified real GPU sheets, optional side-by-side reference comparison, `brief.json`, and `review.md` (zero source files).
   - Hand the bundle to a separate reviewer session following `review.md`.
   - **No GPU capture = `UNVERIFIED` (never `PASS`).**

## Engine Support Honesty
- **Three.js (WebGL 2)**: Full automated capture, determinism, readability, and 128-target stress harness included.
- **Unity / Godot / Unreal**: Share `brief.json`, `refs/`, `SKILL.md`, and `review.md`; capture real engine PNG sheets via your engine's batch renderer and pass them into `tools/compare.py`. Do not claim `verified` until captured inside the target engine.
