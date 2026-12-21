# Invariants of VFXI2VCraft

`npm test` runs 92 tests across `test/invariants.test.mjs` and `test/properties.test.mjs`. Seeded generators and scene probes live in `test/helpers.mjs`. The GPU verifier separately exercises compiled shaders.

## Counterexamples found and fixed

| # | Counterexample | Effect before the fix | Fix |
|---|---|---|---|
| C1 | Nonfinite sample time | Invalid matrices | `cast()` maps it to zero and hides the effect |
| C2 | Extreme finite time | Trigonometric overflow | Clamp to the authored duration before evaluation |
| C3 | NaN interpolation | Invalid opacity | Clamp to the lower bound |
| C4 | `resolveActors({ victims: [{ id: "a", position: [NaN, 0, 0] }] })`, or a 2-element position | NaN written into instance matrices | positions of caster, target and victims must be finite `[x, y, z]`, else `RangeError` |
| C5 | Camera inside the volume | Density behind the eye | Clip the local slab interval against the near plane and opaque depth |
| C6 | `evaluateVerdict({ verdict, expectedCaptureHash })` where neither side has a `buildHash` | `undefined === undefined` passed the stale-build check, so a verdict could PASS without being bound to any build | a missing or empty `expectedBuildHash` is `UNVERIFIED` |
| C7 | `createReviewBundle({ gpuSheets: ["effects/x/effect.mjs"] })`, or source renamed to `.png` | source code copied into the "source-free" bundle | sheets and the reference image must be real PNG files (extension and signature) |
| C8 | Two sheets with the same file name; `bundleDir` inside `effects/<id>/`, `three/`, `core/` or `studio/` | the second sheet silently overwrote the first; a bundle inside a hashed directory changed the build hash it had just recorded, so its verdict could never verify | both are rejected with an error |
| C9 | `three/capture.mjs` imports `studio/server.mjs`, and `studio/main.mjs` builds the renderer; neither was in the build hash. Nor was the installed three.js version | editing the capture page or upgrading three.js changed the pixels but kept old verdicts valid | `computeBuildHash` also covers `studio/` and the installed three.js version |
| C10 | Two `.mjs` files that differ only in invalid UTF-8 bytes (`0xFF` vs `0xFE`) | both decoded to U+FFFD and hashed identically | CRLF is folded on raw bytes, with no decoding. Hashes of valid UTF-8 files are unchanged |
| C11 | Lint: `const s = "//"; Math.random()` | everything after the `//` inside the string was treated as a comment and skipped | comment stripping is string-aware |
| C12 | Lint: `"file:///tmp/a.png"` | the third slash started a "comment", so the usual form of a file URL was never flagged | the `//` of `://` is kept as text |
| C13 | Lint: a violation split over two lines (`gl_Position` newline `.z += b`, `Date` newline `.now()`) | rules ran line by line and missed it | rules match the whole comment-stripped text |
| C14 | Lint: `gl_Position.zw *= 2.`, `gl_Position[2] += b`; and `if (gl_Position.z == 0.)` | the first two were missed; the comparison was a false positive | pattern covers swizzles containing `z` and index 2, and excludes `==` |
| C15 | `lintDirectory("three")` | 8 errors in `three/capture.mjs` (hard-coded `C:/Program Files/...` browser paths, `Date.now()` timeouts) | browser roots come from `%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LOCALAPPDATA%`; the startup wait counts its own 50 ms steps; elapsed time uses `process.hrtime` |
| C16 | `canonicalJson({ a: undefined })`, `canonicalJson([1, , 2])` | produced `{"a":undefined}` and `[1,,2]`, which are not JSON | same omissions as `JSON.stringify` |
| C17 | `target: [100, 5, 100], victims: 3` or `{ position: new THREE.Vector3(...) }` | 3-victim formation stayed near origin; nested `Vector3` threw `RangeError` | translate 3-victim offsets around `target` and normalize both array and `{x,y,z}` positions |
| C18 | Mutating returned `cues.actors` or invoking a stale `onTip` after seeking | corrupted paused `setLOD()` replay or overwrote current glyph vertices | deep-copy returned `actors` and guard `onTip` with a per-render generation token |
| C19 | Early-impact effect (`impactSec = 0.20`), unknown `brief.cameras`, or sweep draw spike | invalid `boundary` (`0.32 >= 0.20`), camera `TypeError`, or unreported `>8` draws in 10 ms sweep | default `boundaryStart` below `impact`, validate against `CAMERA_PRESETS`, enforce draw/triangle budgets in sweep |
| C20 | Stale/external PNG passed to `createReviewBundle` | stale capture could be bundled under the current build hash | record `gpu.sheetHashes` during verify and require matching `verify_report.json` build + sheet hashes |

`C15` note: `process.hrtime` is not on the lint's list. It is used only for the `elapsedMs`
diagnostic of the capture harness, never for anything rendered.

## Counterexamples found and left in place

- **`keyedSeed` key encoding is not injective.** `keyedSeed(s, "a\u001fb") === keyedSeed(s, "a", "b")`,
  `keyedSeed(s, 12) === keyedSeed(s, "12")`, `keyedSeed(s) === keyedSeed(s, "")`. Every call site
  passes one string key, so no stream collides today. A length-prefixed encoding would fix it but
  would change every stream seed and therefore every rendered frame. Pinned by a test so the
  behaviour cannot drift unnoticed.
- **The lint is a tripwire, not a proof.** It cannot be complete. Known evasions:
  `const { random } = Math`, `x = x + dt`, `new Date()`, `gl_Position = vec4(p.xy, p.z - bias, p.w)`,
  an absolute path in the middle of a string, and `pow(.5 - x, 2.)` (a base that starts with a
  literal is assumed safe). The `pow` domain is instead checked exhaustively by I5.
- CLI review can compare author and reviewer sessions when supplied with `--author-session`.
- **Bundles are not signed.** Whoever can edit both `manifest.json` and `verdict.json` in a bundle
  can make them agree. The hashes detect accidents and stale builds, not forgery.
- **`atan(0, 0)`** is undefined in GLSL and is evaluated at the exact centre texel of the meteor's
  ground seals. ANGLE and desktop drivers return a finite value there; no NaN was observed in the
  GPU captures.

## Proven invariants

### I1. PRNG period, jump equivalence, stream isolation

**Full period.** `lcgUint32` is `T(x) = a·x + c mod 2^32` with `a = 1664525`, `c = 1013904223`.
Hull–Dobell for `m = 2^32` requires `c` odd and `a ≡ 1 (mod 4)`; both hold. The test also checks
the conclusion directly, for all `2^32` seeds at once: with exact integer arithmetic it computes
the coefficients of `T^k` and finds `T^(2^32) = x` and `T^(2^31) = x + 2^31`. So every orbit length
divides `2^32` but not `2^31`, hence equals `2^32`. Periods `2^k` of the low `k` bits are also
enumerated for `k ≤ 16`.

**Jump.** `jumpGenerator` keeps two affine maps, `acc` and `cur`. Loop invariant with `n` the
remaining exponent and `i` the number of iterations done: `cur = T^(2^i)` and
`acc ∘ cur^n = T^k`. Squaring `(A, C)` gives `(A², (A + 1)·C)` and composing gives
`(acc.A·cur.A, acc.C·cur.A + cur.C)`, which is what the code computes; `Math.imul` and `>>> 0`
are exact mod `2^32`. At `n = 0`, `acc = T^k`. Checked against `k` single steps for
`k ∈ [0, 100000]`, against exact arithmetic up to `2^32 − 1`, and for additivity
`jump(jump(s, a), b) = jump(s, a + b)`. `k ≥ 2^32` wraps, which is exact because the period is `2^32`.
Negative, fractional and NaN step counts are floored and clamped to 0.

**Isolation.** `keyedSeed` is FNV-1a followed by the murmur3 finalizer, which is a bijection on
32-bit words, so collisions come only from FNV. Across 10,000 `(seed, key)` tuples the test finds
0 collisions (a perfect hash expects 0.012).

### I2. Time-domain closure

- `phaseU(t, s, e) ∈ {−1} ∪ [0, 1]` for all inputs: non-finite arguments return `−1`; otherwise the
  value is `−1`, `1` (span ≤ 1e−9) or a clamped quotient of finite numbers with a positive divisor.
  It is `≥ 0` exactly on the closed interval `[s, e]`; an inverted interval is never active.
- `clamp(v, lo, hi) ∈ [lo, hi]` for every `v` including NaN, given `lo ≤ hi` and neither NaN.
- `smoothstep ∈ [0, 1]` for all inputs, and is monotone in `x`: the degenerate branch returns 0 or 1,
  the other is `t²(3 − 2t)` of a clamped `t`.
- Tide uses the envelope `max(0, min(1, 8u, 6(1 − u)))`.
- `effect.sample(t, frame)` is total on all three effects. For `t ∈ {−1, −0, 0, every layer boundary,
  impact, duration, duration + 1, ±1e300, ±MAX_VALUE, NaN, ±Infinity}` and for an empty, a full
  (128 broken barriers), a far-away and a fully coincident layout (caster = target = victim), no
  rendered matrix, instance, uniform or returned value is non-finite, and nothing draws outside
  `[0, duration]`.

### I3. Solo/mute algebra

`V(L, S, M) = (S ≠ ∅ ? L ∩ S : L) \ M`. `resolveVisibleLayers` iterates `L` once and keeps `x` iff
`x ∉ M ∧ (S = ∅ ∨ x ∈ S)`, which is the formula. Consequences checked on 400 random triples:
idempotence, `V ∩ M = ∅` (mute wins), `V(L, ∅, M) = L \ M`, order and duplicates in `S`, `M` are
irrelevant, and soloing an unknown id shows nothing.

On the real scene graphs of all three effects: muting all layers leaves zero drawables at every time;
soloing each layer draws something and everything drawn descends from that layer's node; solo plus
mute of the same layer draws nothing.

### I4. Depth linearization and volumes

**Linearization.** With stored depth `d ∈ [0, 1]` and eye distance `z`:
orthographic depth is linear, `d = (z − n)/(f − n)`, so `z = mix(n, f, d)`; perspective depth is
`d = f(z − n)/(z(f − n))`, so `z = n·f/(f − d(f − n))`. `eyeDepth()` in `depthGLSL` selects between
exactly these on `isOrtho`. The test evaluates the shipped GLSL expression against three.js
projection matrices for random perspective and orthographic cameras. The inverse projection test checks the same distances independently.

**Uniform binding.** Three volumes and the two instanced wave wings share four depth hooks. Each hook binds the current projection type, near and far planes, depth texture and target dimensions. Standard WebGL depth is required. The stage and adapter reject reversed and logarithmic depth.

**Box clipping.** At a back-face fragment, eye-space z is negative. The unit vector back toward the camera has positive z for both projection types. Inverse model-view transforms that vector to a local vector of length `speed`. The nearest opposite slab along the normalized local ray bounds entry. An eye-depth change of `d` corresponds to `d * speed / back.z` local units. Clamp entry to the near plane and trim the exit by the negative depth gap. Discard empty intervals. I4 checks randomized rotations, nonuniform scales, interior cameras, entry faces and depth cuts.

### I5. GLSL domain safety and non-negative HDR

Every `pow`, `sqrt` and `smoothstep` in every shader string of `three/` and `effects/` is extracted
with a balanced-parenthesis scanner. Powers use positive exponents and nonnegative bases. Square roots take guarded discriminants, squared distances, unit random samples or the ballistic impact term `vy² + 2gh` with nonnegative height. Symbolic smoothstep bounds cover the time gate, antialiased edges and the two spark lifetimes. The tests check finite and nonnegative input colors and opacity across reactions.

### I6. O(1) draw calls and bounded buffers

All renderable nodes are created once. Fireball reserves eight tongues per victim at maximum detail and generates their seeds by stable ID. Meteor reserves 256 global glyphs plus six per victim. Lock-on uses three per victim and the later ember phase uses six. Empty formations have no targeted instances. Tide keeps its 128 ward slots. Tests check both instanced geometry attributes and instance matrices against live counts.

### I7. Bonus invariants

- **`resolveActors`**: output ids are strictly ascending and unique; `victims.length` equals the
  request; every position is finite; the result does not depend on the order of the input array;
  inputs are not mutated and the default formation is copied, not aliased. The golden-angle auto
  layout keeps every pair of 128 victims more than 0.75 units apart.
- **`canonicalJson`**: for JSON data it round-trips through `JSON.parse` and is invariant under
  key reordering at every depth.
- **File hashing**: a text file hashes identically as CRLF or LF; a lone CR, any other byte change
  and any change to a binary file alter the hash.
- **Resource tracker**: `dispose()` frees each owned resource exactly once, never a borrowed one,
  and is idempotent. Verified against a reference model on 200 random operation sequences, and on
  real effects by counting three.js `dispose` events on every resource reachable from the scene
  graph, found independently of the tracker.

### I8. Hitbox honesty

With default inputs on all three effects the gameplay hitbox first appears exactly at `brief.impactSec`, is active on one
contiguous interval, has radius `brief.hitboxRadius`, and the single ground ring visible before
impact has exactly that world radius. `validateBrief` and `validateEffectInstance` pass, and the
layer manifest matches the scene graph.

### I9. Build-hash closure

Every module under `core/`, `three/`, `studio/` and the effect directory is in the build hash, and
every static import from those modules resolves to a hashed file, to `three` (hashed by version) or
to a `node:` builtin. This is what C9 violated.

### I10. Host coordinates and lighting

Frame inputs override context defaults. A positive finite `worldScale` defaults to
`metersPerUnit` or 1. The default radius is the authored radius times that scale.
An explicit positive finite `hitboxRadius` is already in world units. Its ratio to the
authored radius scales area layers. Actor coordinates stay in world units.
Weapon tips accept arrays or xyz objects, including Three vectors. Both sample and
tether callbacks copy the input and clamp its height to at least caster y + 0.35 × worldScale.

`decalOpacity` clamps to [0, 1]. Positive finite `exposure` scales linear emissive
RGB and light intensities. Both default to 1. Every light carries a finite position
and color triple, nonnegative finite intensity and positive finite distance.

### I11. Visible actors and blast depth

Both blasts trace the local box from a back face, clipping the segment to the nearest box entry, camera near plane and sampled opaque depth. Orthographic rays are parallel. Perspective rays pass through the eye. The first significant density sample supplies fragment depth without bias. No victim coordinates enter either density calculation.

The MSAA actor pass clears to transparent black. Opaque occluders keep their vertex shaders and write zero RGBA. Stencil coverage preserves victim flames on actors. For resolved radiance `A`, coverage `m > 0` and clamped gain `g`, the output is `final * (1 - m*g) + display(A/m) * m*g`. Zero coverage bypasses the operation. The maximum gains are 0.60, 0.82 and 0.90 for Fireball, Meteor and Tide.

GPU verification compares restoration on and off at impact and a follow-up beat across all four views. It requires zero off-mask changes, ≥75% silhouette retention and ≤1% whiteout on iso beats. At +220 ms the two blasts must exceed 60% axial opacity on an isolated GPU target. Tide permits zero purple and orange bleed.

## Property tests (historical bugs)

| ID | Property | Random cases |
|---|---|---|
| P1 | Forward, reverse, shuffled and dispose-then-recreate seeks give the same frame: the digest covers world matrices, effective visibility, instance matrices and attributes, dynamic line buffers and all numeric uniforms | 2 seeds × 16 timestamps × 4 orders per effect |
| P2 | Victim counts 0..128 with mixed reactions: no instanced overflow, no non-finite number, and a permuted victim array gives the identical frame | 60 per effect |
| P3 | Each lint rule catches its violations in random surrounding code, also behind a `"//"` string; the same code commented out is silent; clean code is silent; all three effects and `three/` have 0 errors and 0 warnings | 250+ violating, 250+ commented, 100 clean |
| P4 | `create → sample × k → dispose` frees every reachable resource exactly once and never the borrowed depth texture; double dispose is a no-op | 6 lifecycles per effect, plus 200 tracker sequences |
| P5 | `three/` has no saturated violet or amber tint, no effect name and no effect texture name; no effect imports another; `core/` imports neither `three/` nor effects | static |
| P6 | `evaluateVerdict` returns PASS exactly when an independent restatement of the rule allows it; one flipped bit in any hashed file changes the build hash; bundles are source-free and a verdict stops passing after tampering with a capture or source file | 400 + 240 verdicts, 200+ bit flips |
| P7 | `createHostEffect` on a bare `THREE.Scene` adds only the effect group (no arena, knight, light or camera), samples 0..128 victims, and leaves an empty scene and zero live resources | 26 per effect |
| P8 | Host scaling, light schema, decals, exposure and seek stability | Three radii at every beat and layer boundary |
| P9 | At most eight draws. Fireball ≤5,146 triangles, Meteor ≤3,600, Tide ≤4,500 | Every beat × 1–128 victims, all four reactions for Tide |
| P10 | Paused LOD changes retain the last tip and copied inputs | All four levels |
| P11 | Both output modes reproduce seek state | All effects |

Additional checks cover independent batch RNG streams, the active glyph prefix at 2 ms intervals, flame buffer reuse, scaled tip height, projected wake rotation, conservative axial opacity, recoil extent at +460 ms, warning interception, instance overflow and CDP profile cleanup after early browser exit.

## Verification

Run `npm test`, `node run.mjs lint` and `node run.mjs verify <effect>` for each effect. GPU verification compares rebuilt reverse seeks across four cameras and all four detail levels. It also checks direct hosts, disposal and inside-box seeks with both projections. These comparisons establish replay stability. Visual parity with a separate renderer requires matched reference captures.

## I12 · Runtime detail and output color

P10 checks the same frame at levels 0, 1, 2, 3 and again after 0 → 3 → 1 → 0. Each level selects a nonincreasing prefix of the same instance buffer. Growing a paused batch evaluates its transforms at the stored time. Victim batches retain all live anchors. Cloud steps and lobes are uniform limits, so switching requires no new shader or geometry. The tests compare resource identities, rendered state, finite values and work counts. Capture checks renderer geometry and texture counts after successive disposals.

P11 samples both output modes and seeks back to each reference beat. Colors, transforms and lights must remain finite and reproduce their own mode’s state. GPU verification also renders the beats in reverse on bare hosts, compares each frame with its forward render and checks disposal. The two modes use different output transfers and need not match pixel for pixel.
