<p align="center">
  <img src="assets/vfxi2vcraft-showcase.gif" alt="Animated real Three.js WebGL 2 playback of Elara Fireball, Astra Meteor, and Abyssal Tide on a neutral isometric stage." width="100%">
</p>

<h1 align="center">VFXI2VCraft</h1>

<p align="center">
  A host-neutral Three.js WebGL 2 skill VFX runtime and real-GPU verification workflow.<br>
  From keyframes and I2V motion references to deterministic shaders verified on real WebGL 2 hardware.
</p>

<p align="center">
  <a href="#validation-scope"><img src="https://img.shields.io/badge/status-v1.0.0-f3a6ca" alt="Status: v1.0.0"></a>
  <a href="#install"><img src="https://img.shields.io/badge/release-v1.0.0-315BFF" alt="Release: v1.0.0"></a>
  <a href="#usage"><img src="https://img.shields.io/badge/runtime-Three.js_WebGL2-2f80ed" alt="Runtime: Three.js WebGL 2"></a>
  <a href="#validation-scope"><img src="https://img.shields.io/badge/checks-92_tests_passed-8a78d6" alt="Checks: 92 automated tests passed"></a>
  <a href="licenses/Permissive-1.2.md"><img src="https://img.shields.io/badge/License-SE--PL--P--1.2-blue.svg" alt="License: SE-PL-P-1.2"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ko.md">한국어</a> ·
  <a href="#bundled-effects">Effects</a> · <a href="#install">Install</a> ·
  <a href="#usage">Usage</a> · <a href="#validation-scope">Validation</a> ·
  <a href="#references--acknowledgments">References</a> · <a href="#license">License</a>
</p>

`VFXI2VCraft` (`v1.0.0`) pairs a three-stage VFX authoring loop (keyframes → I2V motion reference → native Three.js GLSL) with a host-neutral runtime (`cast()`) and real-GPU verification harness. Every effect evaluates from an explicit seed and absolute time (`sample(t, frame)`), switches LOD 0–3 without reallocating GPU buffers, and leaves host renderer settings untouched.

Automated checks cover 92 property and invariant tests, static linting, 0–128 victim stress sweeps, and headless Chrome WebGL 2 replay determinism across four cameras and four LODs. See [docs/INVARIANTS.md](docs/INVARIANTS.md) for the formal checks and [SKILL.md](SKILL.md) for the authoring loop.

```js
import { createHostEffect } from "vfxi2vcraft/three";
import { createEffect } from "vfxi2vcraft/effects/elara_fireball";

const fx = createHostEffect(createEffect, { scene, renderer, seed: 1729, lod: 0, colorSpace: "srgb" });
const cues = fx.sample(0.84, { camera, casterTip, target, victims, hitboxRadius: 1.93 });
fx.dispose();
```

## Bundled effects

The contact sheet below shows real WebGL 2 captures from `node run.mjs verify` on the neutral isometric stage. No frames are painted mockups or CPU proxy approximations.

<p align="center">Four key beats per skill · WebGL 2 captures at 640×360 per tile</p>

<p align="center">
  <a href="assets/vfxi2vcraft-beats.png"><img src="assets/vfxi2vcraft-beats.png" alt="Real WebGL 2 four-beat contact sheet for Elara Fireball, Astra Meteor, and Abyssal Tide showing launch, travel, impact, and recoil or aftermath." width="760"></a>
</p>

Select the image to view it at full resolution. A static triptych banner is also available at [assets/vfxi2vcraft-banner.png](assets/vfxi2vcraft-banner.png).

| Effect | Authored seed | Impact | Duration | Default radius | Signature |
| --- | ---: | ---: | ---: | ---: | --- |
| `elara_fireball` | `1729` | 0.62 s | 2.6 s | 1.93 | Launch crescent, ignition hold, molten shell, basalt recoil |
| `astra_meteor` | `2049` | 0.85 s | 2.7 s | 1.85 | Constellation lock-on, faceted crust, starlight strike and nebula |
| `abyssal_tide` | `2049` | 1.10 s | 2.7 s | 2.15 | Curling breaker wave, defensive hex ward split, sea mist |

<details>
<summary>Inspect LOD step counts and 10 ms sweep budgets</summary>

| Effect | Raymarch steps (LOD 0–3) | Volume lobes (LOD 0–3) | Peak draws | Triangle budget (up to 128 victims) |
| --- | --- | --- | ---: | ---: |
| `elara_fireball` | 56 / 40 / 28 / 18 | 13 / 11 / 9 / 7 | 7 / 8 | 5,146 |
| `astra_meteor` | 40 / 28 / 18 / 10 | 13 / 10 / 8 / 6 | 7 / 8 | 3,600 |
| `abyssal_tide` | 28 / 22 / 16 / 12 | Single mist field | 8 / 8 | 4,500 |

Particle and instanced buffers are preallocated once and reused across LOD changes. `fx.getStats()` reports active draws, triangles, instances, raymarch steps, and lobes for the effect group only (excluding host scene, arena, and post-processing).

</details>

## Install

Runtime code, CLI tools, and bundled effects are organized into four small directories. `npm pack` ships only the runtime, license, and notice files (excluding tests and showcase media).

```text
core/        # Seeded PRNG, actor layout, layer algebra, contract, lint, provenance report
three/       # cast() wrapper, boxRay/depthGLSL, stage/compositor, CDP WebGL 2 verifier
studio/      # Interactive WebGL 2 viewer (4 cameras, LOD 0–3, Solo/Mute per layer)
effects/     # Self-contained effect modules (brief.json + effect.mjs)
run.mjs      # CLI entry point (lint | stress | verify | studio | review-bundle | review-verify)
```

Install into a Three.js game directly from GitHub or a local checkout (`three ^0.182.0` is a peer dependency to avoid duplicate Three.js instances):

```bash
npm install github:Burntgogi/VFXI2VCraft
```

Or copy `core/`, `three/`, and the chosen `effects/<id>/` directory directly into your project:

```js
// Installed package imports
import { createHostEffect, restoreVisibleGLSL } from "vfxi2vcraft/three";
import { createEffect } from "vfxi2vcraft/effects/elara_fireball";
import { cast, boxRay } from "vfxi2vcraft/cast";

// Copied source imports
import { createHostEffect, restoreVisibleGLSL } from "./three/stage.mjs";
import { createEffect } from "./effects/elara_fireball/effect.mjs";
import { cast, boxRay } from "./three/cast.mjs";
```

## Usage

### Host integration contract

- **Renderer & depth:** Requires WebGL 2, Three.js `^0.182.0`, and a standard WebGL depth buffer. `createHostEffect()` and `createStage()` reject logarithmic and reversed depth buffers before attachment.
- **Coordinates & actors:** Attach `fx.group` under an identity scene transform. Pass world-space `[x, y, z]` arrays or `{ x, y, z }` / `THREE.Vector3` objects for `caster`, `target`, `casterTip`, and live `victims` (0–128 records or a numeric count translated around `target`).
- **Seeds & palettes:** Pass each effect's authored `brief.seed` (`1729` for Fireball, `2049` for Meteor and Tide) to reproduce verified captures. Fireball and Meteor also honor optional `palette` overrides on `createHostEffect()`.
- **Color space:** Choose `"srgb"` for sRGB output with ACES tone mapping or `"linear"` for direct palette output on a linear target. The runtime never mutates host renderer state.
- **Actor restoration:** Import `restoreVisibleGLSL` from `vfxi2vcraft/three`. Render lit actors into transparent black with MSAA while walls and opaque FX write zero RGBA with their original geometry and depth tests. Keep actor-bound emission inside the stencil. For coverage `m > 0`, unpremultiply `actor.rgb / m` before tone mapping and display conversion, then call `restoreVisible(finalRGB, actorRGB, m, cues.readability.restoreGain)` after bloom. Leave uncovered pixels unchanged.

<details>
<summary>CLI commands for authoring and verification</summary>

| Task | Command |
| --- | --- |
| Run all property and invariant tests | `npm test` |
| Static lint across runtime and effects | `node run.mjs lint` |
| 0–128 victim, 4-LOD, 4-reaction stress sweep | `node run.mjs stress abyssal_tide` |
| Full headless Chrome WebGL 2 verification | `node run.mjs verify elara_fireball` |
| Launch live interactive Studio | `node run.mjs studio` |
| Build provenance-checked review bundle outside repo | `node run.mjs review-bundle abyssal_tide --out ../vfxi2vcraft-reviews/abyssal_tide --gpu-sheets out/verify/abyssal_tide/gpu_sheet_iso.png,out/verify/abyssal_tide/gpu_cameras.png` |
| Verify an independent reviewer verdict | `node run.mjs review-verify abyssal_tide --bundle ../vfxi2vcraft-reviews/abyssal_tide` |

Pass `--root <dir>` when invoking the CLI against an external project directory.

</details>

## Authoring rules

| What the runtime enforces | What stays with the host |
| --- | --- |
| Absolute-time evaluation (`sample(t, frame)`) with keyed PRNG streams | Game loop, simulation clock, hit detection, and damage state |
| Zero GPU resource leaks and borrowed `depthTexture` protection | Actors, rigs, arena geometry, lights, and camera projection |
| Standard depth-tested volumes (`BackSide` + `gl_FragDepth`, no Z-bias) | Opaque pre-pass, bloom, tone mapping, and post-processing |
| O(1) draw calls (`<= 8`), preallocated buffers, and finite attributes | Frame pacing, LOD policy selection, and audio/camera shake |
| Source-free review bundles bound to `verify_report.json` build and sheet hashes | Independent reviewer session and final visual approval |

See [SKILL.md](SKILL.md) for the full three-stage authoring guide and `brief.json` schema.

## Validation scope

Verified on Node 22.23.5, Three.js `0.182.0`, and headless Chrome WebGL 2 (ANGLE D3D11 / AMD Radeon RX 7900 GRE).

- **Automated tests:** 92/92 tests pass in `test/invariants.test.mjs` and `test/properties.test.mjs` with zero Three.js warnings.
- **Lint & packaging:** `node run.mjs lint` reports 0 errors and 0 warnings across 19 source files (`core/`, `three/`, `studio/`, `run.mjs`, and all three effects). `npm pack --dry-run` produces a clean tarball including the required license and notice files with zero warnings.
- **Real GPU gates:** All three bundled effects pass `node run.mjs verify <id>` with `maxDiff = 0` and `changedPixels = 0` across rebuild and reverse seek in four cameras (`iso`, `topdown`, `orbit`, `shoulder`) at LOD 0–3, `>= 75%` silhouette retention, `<= 1%` whiteout, `0` off-mask restoration pixel changes, `> 60%` blast center opacity at +220 ms (Fireball and Meteor), `0%` purple/orange palette bleed (Tide), and `0` GPU resource leaks.

These automated gates verify deterministic replay, budget compliance, and readability metrics on the local WebGL 2 GPU backend. They leave each effect in `GPU_VERIFIED_AWAITING_REVIEW`; a `PASS` verdict requires a separate reviewer session evaluating the source-free bundle under [review.md](review.md). Unity, Godot, and Unreal share the `brief.json`, `SKILL.md`, and `review.md` contract, but no native capture harness for those engines is bundled.

## References & acknowledgments

The X posts and open-source repositories below informed the three-stage VFX workflow, runtime contracts, and documentation layout. All code and bundled effects in `VFXI2VCraft` are original work.

| Source | What informed `VFXI2VCraft` |
| --- | --- |
| **Kevin Ngo** ([@kevin_t_ngo](https://x.com/kevin_t_ngo)) — [X post](https://x.com/kevin_t_ngo/status/2133664950212342063) | Three-stage keyframe → multi-take I2V → real-time GLSL VFX production loop |
| **SunneV** ([@_SunneV_](https://x.com/_SunneV_)) — [X post](https://x.com/_SunneV_/status/2134096327571042772) & [Eteru-ThreeJS-VFX](https://github.com/SunneV/Eteru-ThreeJS-VFX) | Browser Three.js VFX studio workflow, combat reaction testing, and procedural VFX concepts |
| [888wing/pixel-vfx-codex](https://github.com/888wing/pixel-vfx-codex) | Honest hitbox contracts, crowd scale-ladder stress testing, and multi-camera inspection |
| [wass08/wawa-vfx](https://github.com/wass08/wawa-vfx) · [mustache-dev/Three-VFX](https://github.com/mustache-dev/Three-VFX) | Host-integrated Three.js VFX ergonomics and preallocated instanced batch patterns |
| [verekia/tslfx](https://github.com/verekia/tslfx) · [jarl-opensource/drakkar-vfx](https://github.com/jarl-opensource/drakkar-vfx) | Procedural SDF shader utilities and layer-isolation editor ideas |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | Peer WebGL 2 3D rendering library (`three ^0.182.0`) |
| [Burntgogi/ai-slop-thresher](https://github.com/Burntgogi/ai-slop-thresher) | README front-page layout, Shields.io badge styling, bilingual structure, and validation-scope format |
| [Burntgogi/Serio-Public-License](https://github.com/Burntgogi/Serio-Public-License) & [the-shop/mitnc](https://github.com/the-shop/mitnc) | `Serio Public License — Permissive 1.2` terms and upstream exclusion/cure clauses |

Thank you to **Kevin Ngo**, **SunneV**, **The Shop**, and all maintainers and contributors of the referenced projects for sharing their workflows, code, and license texts openly. See [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for pinned revisions, licenses reviewed, and downstream clip credits (`@Yandii01`, `@HoshiiiNooooo`).

## License

This project is licensed under the **Serio Public License — Permissive 1.2** (`SE-PL-P-1.2`, `SPDX-License-Identifier: LicenseRef-Serio-Permissive-1.2`). Commercial and noncommercial use are permitted subject to notice retention, change marking, and the Section 6 exclusion of Anthropic and related parties.

The authoritative English text is in [licenses/Permissive-1.2.md](licenses/Permissive-1.2.md) (also reproduced in [LICENSE](LICENSE)); an unofficial Korean reference translation is in [licenses/Permissive-1.2.ko.md](licenses/Permissive-1.2.ko.md). See [NOTICE.md](NOTICE.md) and [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for copyright, license-text provenance, and third-party references. Referenced projects retain their own copyrights and licenses.

## Documentation

[한국어 README](README.ko.md) · [Invariants & proofs](docs/INVARIANTS.md) · [Authoring guide](SKILL.md) · [Review rubric](review.md) · [Attributions](ATTRIBUTIONS.md) · [Notice](NOTICE.md)
