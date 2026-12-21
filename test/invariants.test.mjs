// Implicit invariants of core/, three/ and effects/, each either proven (see
// docs/INVARIANTS.md for the argument) and checked here, or pinned as a counterexample.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import * as T from "three";
import {
  clamp,
  createEffectContext,
  createResourceTracker,
  DEFAULT_FORMATION_3,
  hash3,
  jumpGenerator,
  keyedSeed,
  LCG_A,
  LCG_C,
  lcg,
  lcgUint32,
  phaseU,
  resolveActors,
  resolveVisibleLayers,
  smoothstep,
} from "../core/ctx.mjs";
import { validateBrief, validateEffectInstance } from "../core/contract.mjs";
import { canonicalJson, computeBuildHash, hashContent } from "../core/report.mjs";
import {cast,boxRay} from "../three/cast.mjs";
import { depthGLSL } from "../three/primitives.mjs";
import {
  borrowedAssets,
  createInstance,
  drawables,
  EFFECTS,
  firstNonFinite,
  frame,
  importsOf,
  instancedOverflow,
  prng,
  REACTIONS,
  ROOT,
  sourceFiles,
} from "./helpers.mjs";

const live = EFFECTS.map((effect) => ({ ...effect, ...createInstance(effect, borrowedAssets()) }));
const EDGE = [-1, -0, 0, 1e-300, 0.5, 1, 2.7, 3.7, 1e300, -1e300, NaN, Infinity, -Infinity];

// ---------------------------------------------------------------- I1
const MOD = 1n << 32n;
// Coefficients (A, C) of the k-fold LCG step x -> A*x + C (mod 2^32), in exact integer arithmetic.
function affinePower(k) {
  let [A, C, a, c] = [1n, 0n, BigInt(LCG_A), BigInt(LCG_C)];
  for (; k > 0n; k >>= 1n) {
    if (k & 1n) [A, C] = [(A * a) % MOD, (C * a + c) % MOD];
    [a, c] = [(a * a) % MOD, ((a + 1n) * c) % MOD];
  }
  return [A, C];
}

test("I1 LCG has full period 2^32 for every seed (Hull-Dobell, machine-checked)", () => {
  assert.equal(LCG_C % 2, 1, "c must be coprime to 2^32");
  assert.equal((LCG_A - 1) % 4, 0, "a - 1 must be divisible by 4");
  // T^(2^32) is the identity and T^(2^31) is x + 2^31, which fixes no x: every orbit has length exactly 2^32.
  assert.deepEqual(affinePower(1n << 32n), [1n, 0n]);
  assert.deepEqual(affinePower(1n << 31n), [1n, 1n << 31n]);
  // The low k bits form the same LCG mod 2^k; enumerate those periods directly.
  for (let k = 1; k <= 16; k++) {
    const mask = 2 ** k - 1;
    let s = 0,
      steps = 0;
    do {
      s = lcgUint32(s) & mask;
      steps++;
    } while (s !== 0);
    assert.equal(steps, 2 ** k);
  }
});

test("I1 jumpGenerator(s, k) equals k single steps, for k in [0, 100000] and beyond", () => {
  const r = prng(1);
  let checks = 0;
  for (let walk = 0; walk < 4; walk++) {
    const seed = r.int(0, 0xffffffff);
    const stops = new Set([0, 1, 2, 100000, ...Array.from({ length: 60 }, () => r.int(0, 100000))]);
    let s = seed;
    for (let k = 0; k <= 100000; k++) {
      if (stops.has(k)) {
        assert.equal(jumpGenerator(seed, k), s, `seed ${seed}, k ${k}`);
        checks++;
      }
      s = lcgUint32(s);
    }
  }
  assert.ok(checks >= 200);
  for (let i = 0; i < 200; i++) {
    const seed = r.int(0, 0xffffffff),
      a = r.int(0, 0xffffffff),
      b = r.int(0, 0xffffffff);
    const [A, C] = affinePower(BigInt(a));
    assert.equal(jumpGenerator(seed, a), Number((A * BigInt(seed) + C) % MOD));
    assert.equal(jumpGenerator(jumpGenerator(seed, a), b), jumpGenerator(seed, (a + b) % 2 ** 32), "jumps compose additively");
    assert.equal(jumpGenerator(seed, a + 2 ** 32), jumpGenerator(seed, a), "k is taken modulo the period");
  }
  // Out-of-domain step counts are clamped, never NaN.
  assert.equal(jumpGenerator(5, -3), 5);
  assert.equal(jumpGenerator(5, NaN), 5);
  assert.equal(jumpGenerator(5, 2.9), jumpGenerator(5, 2));
});

test("I1 lcg() and hash3() stay in [0, 1) and replay exactly", () => {
  const r = prng(2);
  for (let i = 0; i < 200; i++) {
    const seed = r.int(-(2 ** 31), 2 ** 32);
    const a = lcg(seed),
      b = lcg(seed);
    let s = seed >>> 0;
    for (let k = 0; k < 20; k++) {
      s = lcgUint32(s);
      const v = a();
      assert.equal(v, b());
      assert.equal(v, s / 2 ** 32);
      assert.ok(v >= 0 && v < 1);
    }
    const h = hash3(r.int(-1e6, 1e6), r.int(-1e6, 1e6), r.int(-1e6, 1e6), seed);
    assert.ok(h >= 0 && h < 1);
  }
});

test("I1 keyedSeed: streams are isolated across 10,000 (seed, key) tuples", () => {
  const seeds = new Set();
  const firstDraws = new Set();
  for (let base = 0; base < 10; base++) {
    for (let i = 0; i < 1000; i++) {
      const key = i < 500 ? "v" + i : ["foam", "sparks", "impact_burst", "spray_droplets", "lightning"][i % 5] + ":" + i;
      const s = keyedSeed(base * 2654435761, key);
      seeds.add(s);
      firstDraws.add(lcg(s)());
    }
  }
  // A perfect 32-bit hash expects 10^8 / 2^33 = 0.012 collisions here.
  assert.ok(10000 - seeds.size <= 1, `${10000 - seeds.size} seed collisions`);
  assert.ok(10000 - firstDraws.size <= 1);
  assert.equal(createEffectContext({ seed: 7 }).rng("a")(), lcg(keyedSeed(7,"a"))());
  assert.notEqual(keyedSeed(7, "a"), keyedSeed(8, "a"));
});

test("I1 COUNTEREXAMPLE (documented, not fixed): keyedSeed key encoding is not injective", () => {
  assert.equal(keyedSeed(1, "a\u001fb"), keyedSeed(1, "a", "b"));
  assert.equal(keyedSeed(1, 12), keyedSeed(1, "12"));
  assert.equal(keyedSeed(1), keyedSeed(1, ""));
});

// ---------------------------------------------------------------- I2
test("I2 time math is closed: phaseU, clamp, smoothstep never leak NaN", () => {
  for (const a of EDGE) {
    for (const b of EDGE) {
      for (const c of EDGE) {
        const u = phaseU(a, b, c);
        assert.ok(u === -1 || (u >= 0 && u <= 1), `phaseU(${a}, ${b}, ${c}) = ${u}`);
        const s = smoothstep(a, b, c);
        assert.ok(s >= 0 && s <= 1, `smoothstep(${a}, ${b}, ${c}) = ${s}`);
        if (!Number.isNaN(b) && !Number.isNaN(c) && b <= c) {
          const v = clamp(a, b, c);
          assert.ok(v >= b && v <= c, `clamp(${a}, ${b}, ${c}) = ${v}`);
        }
      }
    }
  }
  const r = prng(3);
  for (let i = 0; i < 300; i++) {
    const [start, end] = [r.float(-2, 4), r.float(-2, 4)];
    const t = r.pick([start, end, r.float(-3, 5)]);
    const u = phaseU(t, start, end);
    assert.equal(u >= 0, t >= start && t <= end, "active exactly on the closed interval [start, end]");
    if (start > end) assert.equal(u, -1, "an inverted interval is never active");
    if (start === end && t === start) assert.equal(u, 1);
    const [x, y] = [r.float(-2, 3), r.float(-2, 3)];
    assert.ok(smoothstep(start, end, Math.min(x, y)) <= smoothstep(start, end, Math.max(x, y)), "smoothstep is monotone");
    assert.equal(clamp(x, -1, 2), Math.min(Math.max(x, -1), 2));
  }
});

test("I2 cast rejects a misaligned manifest before attaching the boundary",()=>{
  assert.throws(()=>cast({},new T.Group(),[["missing",0,1]],null,null,null,null,{}),/manifest/);
});

function assertFiniteNumbers(value, label) {
  if (typeof value === "number") assert.ok(Number.isFinite(value), label);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) assertFiniteNumbers(v, `${label}.${k}`);
}

for (const effect of live) {
  test(`I2 sample(t) is total: no NaN/Infinity reaches the scene or the returned state: ${effect.id}`, () => {
    const { duration, impactSec } = effect.brief;
    const boundaries = effect.fx.layers.flatMap((l) => [l.start, l.end]);
    const times = [...EDGE, impactSec, duration, duration + 1, Number.MAX_VALUE, -Number.MAX_VALUE, ...boundaries];
    const frames = [
      frame({ victims: 0 }),
      frame({ victims: 128, reaction: "barrier_break" }),
      // Fully degenerate layout: caster, target and victim coincide (every atan2 sees 0, 0).
      frame({ caster: [1, 0, 1], target: [1, 0, 1], victims: [{ id: "a", position: [1, 0, 1], reaction: "guard" }] }),
      frame({ target: [1e6, -1e6, 1e6], victims: 3, reaction: "guard" }),
    ];
    for (const f of frames) {
      for (const t of times) {
        const state = effect.fx.sample(t, f);
        assert.equal(firstNonFinite(effect.fx.group), null, `t=${t}`);
        assertFiniteNumbers({ ...state, onTip: undefined }, `state(t=${t})`);
        if (!Number.isFinite(t) || t < 0 || t > duration) {
          assert.equal(drawables(effect.fx.group).length, 0, `nothing may draw at t=${t}`);
          assert.equal(state.hitbox, null);
        }
      }
    }
  });
}

test("I2 non-finite actor positions are rejected before they reach a matrix", () => {
  for (const bad of [[NaN, 0, 0], [0, Infinity, 0], [1, 2], { x: 1, y: undefined, z: 0 }]) {
    assert.throws(() => resolveActors({ caster: bad }), RangeError);
    assert.throws(() => resolveActors({ target: bad }), RangeError);
    assert.throws(() => resolveActors({ victims: [{ id: "a", position: bad }] }), RangeError);
  }
});

// ---------------------------------------------------------------- I3
test("I3 solo/mute algebra: V(L, S, M) = (S != {} ? L n S : L) \\ M", () => {
  const r = prng(4);
  const universe = ["a", "b", "c", "d", "e", "f", "ghost"];
  const subset = () => universe.filter(() => r() < 0.4);
  for (let i = 0; i < 400; i++) {
    const L = subset().filter((x) => x !== "ghost"),
      S = r() < 0.3 ? [] : subset(),
      M = subset();
    const expected = (S.length ? L.filter((x) => S.includes(x)) : L).filter((x) => !M.includes(x));
    const V = [...resolveVisibleLayers(L, { solo: S, mute: M })];
    assert.deepEqual(V, expected);
    assert.deepEqual([...resolveVisibleLayers(L.map((id) => ({ id })), { solo: S, mute: M })], expected, "manifest objects");
    assert.deepEqual([...resolveVisibleLayers(V, { solo: S, mute: M })], V, "idempotent");
    assert.ok(V.every((x) => !M.includes(x)), "mute dominates solo");
    assert.deepEqual([...resolveVisibleLayers(L, { mute: M })], L.filter((x) => !M.includes(x)), "empty solo is the identity");
    assert.deepEqual([...resolveVisibleLayers(L, { solo: [...S, ...S], mute: [...M].reverse() })], V, "sets, not lists");
  }
  assert.deepEqual([...resolveVisibleLayers(["a", "b"])], ["a", "b"]);
  assert.deepEqual([...resolveVisibleLayers(["a", "b"], { solo: ["ghost"] })], [], "soloing an unknown layer shows nothing");
});

for (const effect of live) {
  test(`I3 solo/mute is enforced on the real scene graph: ${effect.id}`, () => {
    const { fx } = effect;
    const ids = fx.layers.map((l) => l.id);
    const victims = { victims: 5, reaction: "guard" };
    const topLevel = (node) => {
      while (node.parent !== fx.group) node = node.parent;
      return node.name;
    };
    for (let t = 0; t <= effect.brief.duration; t += 0.15) {
      fx.sample(t, frame({ ...victims, layerOverrides: { mute: ids } }));
      assert.equal(drawables(fx.group).length, 0, `muting every layer left something visible at t=${t}`);
    }
    for (const layer of fx.layers) {
      // Both mid-phase and, for a broken barrier, late enough for the shards.
      for (const t of [(layer.start + layer.end) / 2, layer.start + 0.75 * (layer.end - layer.start)]) {
        fx.sample(t, frame({ ...victims, layerOverrides: { solo: [layer.id] } }));
        const drawn = drawables(fx.group);
        assert.ok(drawn.length > 0, `solo ${layer.id} drew nothing at t=${t}`);
        assert.deepEqual([...new Set(drawn.map(topLevel))], [layer.id]);
        assert.deepEqual(fx.group.children.filter((c) => c.visible).map((c) => c.name), [layer.id]);

        fx.sample(t, frame({ ...victims, layerOverrides: { solo: [layer.id], mute: [layer.id] } }));
        assert.equal(drawables(fx.group).length, 0, "mute must win over solo");
      }
    }
  });
}

// ---------------------------------------------------------------- I4
const cameras = (r) => {
  const near = r.float(0.01, 1),
    far = near + r.float(5, 500);
  const perspective = new T.PerspectiveCamera(r.float(20, 90), r.float(0.5, 2.5), near, far);
  const ortho = new T.OrthographicCamera(-r.float(1, 8), r.float(1, 8), r.float(1, 6), -r.float(1, 6), near, far);
  for (const c of [perspective, ortho]) {
    c.position.set(r.float(-9, 9), r.float(1, 9), r.float(-9, 9));
    c.lookAt(r.float(-1, 1), r.float(0, 2), r.float(-1, 1));
    c.updateMatrixWorld(true);
    c.updateProjectionMatrix();
  }
  return [perspective, ortho];
};
// Window-space depth of a view-space point, exactly as the rasterizer stores it.
const storedDepth = (camera, viewPoint) => 0.5 + 0.5 * viewPoint.clone().applyMatrix4(camera.projectionMatrix).z;

test("I4 eyeDepth() in depthGLSL inverts the depth buffer exactly for perspective AND orthographic", () => {
  // Evaluate the shipped GLSL expression itself (it is also valid JavaScript).
  const body = depthGLSL.match(/float eyeDepth\(float d\)\{\s*return ([^;]+);/)[1];
  const eyeDepth = new Function("isOrtho", "cameraNear", "cameraFar", "d", "mix", `return ${body};`);
  const mix = (a, b, t) => a + (b - a) * t;
  const r = prng(5);
  for (let i = 0; i < 200; i++) {
    for (const camera of cameras(r)) {
      const z = camera.near + (camera.far - camera.near) * r() ** 3;
      const d = storedDepth(camera, new T.Vector3(r.float(-1, 1), r.float(-1, 1), -z));
      const got = eyeDepth(!!camera.isOrthographicCamera, camera.near, camera.far, d, mix);
      assert.ok(Math.abs(got - z) <= 1e-6 * camera.far, `${camera.type}: eyeDepth(${d}) = ${got}, expected ${z}`);
    }
  }
  assert.match(depthGLSL, /eyeDepth\(texture2D\(opaqueDepth,gl_FragCoord\.xy\/resolution\)\.r\)-eyeDepth\(gl_FragCoord\.z\)/);
});

test("I4 depth uniforms follow the active camera on every depth-reading material", () => {
  const r = prng(6);
  const renderer = (target, size) => ({ getRenderTarget: () => target, getDrawingBufferSize: (v) => v.set(...size) });
  let hooked = 0;
  for (const effect of live) {
    effect.fx.sample(effect.brief.impactSec, frame({ victims: 4, reaction: "guard" }));
    effect.fx.group.updateMatrixWorld(true);
    effect.fx.group.traverse((mesh) => {
      const uniforms = mesh.material?.uniforms;
      if (!mesh.material?.fragmentShader?.includes("opaqueDepth")) return;
      hooked++;
      assert.equal(uniforms.opaqueDepth.value, effect.ctx.depthTexture, "depth texture must be the borrowed scene depth");
      assert.equal(uniforms.hasDepth.value, true);
      for (const camera of cameras(r)) {
        const target = r() < 0.5 ? { width: r.int(1, 4000), height: r.int(1, 4000) } : null;
        mesh.onBeforeRender(renderer(target, [640, 360]), null, camera);
        assert.deepEqual(uniforms.resolution.value.toArray(), target ? [target.width, target.height] : [640, 360]);
          assert.equal(uniforms.isOrtho.value, !!camera.isOrthographicCamera, camera.type);
          assert.equal(uniforms.cameraNear.value, camera.near);
          assert.equal(uniforms.cameraFar.value, camera.far);
      }
    });
  }
  assert.ok(hooked === 4, "volumes and wave halves must all be covered");
});

test("I4 inverse projection is exact for both camera types", () => {
  const r = prng(7);
  for (let i = 0; i < 200; i++) {
    for (const camera of cameras(r)) {
      const view = new T.Vector3(r.float(-2, 2), r.float(-2, 2), -(camera.near + (camera.far - camera.near) * r() ** 3));
      const ndc = view.clone().applyMatrix4(camera.projectionMatrix);
      const p = new T.Vector4(ndc.x, ndc.y, storedDepth(camera, view) * 2 - 1, 1).applyMatrix4(camera.projectionMatrixInverse);
      assert.ok(Math.abs(-p.z / p.w + view.z) <= 1e-6 * camera.far, camera.type);
    }
  }
});

// Line-for-line port of the boxRay in three/cast.mjs.
function volumeRay(camera, mesh, exitPoint, depthGap, clampToNear = true) {
  const objectToView = new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
  const local = objectToView.clone().invert();
  const exitView = exitPoint.clone().applyMatrix4(objectToView);
  const back = camera.isOrthographicCamera ? new T.Vector3(0, 0, 1) : exitView.clone().normalize().negate();
  const dir = back.clone().applyMatrix3(new T.Matrix3().setFromMatrix4(local));
  const speed = dir.length();
  dir.divideScalar(speed);
  const boxFront = Math.min(...["x","y","z"].map(k=>
    (1-Math.sign(dir[k])*exitPoint[k])/Math.max(Math.abs(dir[k]),1e-9)));
  const front = clampToNear ? Math.min(boxFront, ((-camera.near - exitView.z) * speed) / back.z) : boxFront;
  const rear = Math.max(0, (-depthGap * speed) / back.z);
  const at = (s) => exitPoint.clone().addScaledVector(dir, s);
  return { front, boxFront, rear, at, viewZ: (s) => at(s).applyMatrix4(objectToView).z, eyeDistance: exitView.length(), speed };
}

test("I4 volume raymarch: exact occlusion, and no sample behind the eye when the camera is inside", () => {
  assert.ok(boxRay.includes("(-cameraNear-view.z)*speed/back.z"));
  assert.ok(boxRay.includes("max(0.,-depthGap()*speed/back.z)"));
  assert.ok(boxRay.includes("sign(direction)*exitPoint"));
  const r = prng(8);
  const seen = { inside: 0, outside: 0, behindEyeWithoutClamp: 0 };
  for (let i = 0; i < 400; i++) {
    const mesh = new T.Mesh();
    mesh.position.set(r.float(-2, 2), r.float(0, 2), r.float(-2, 2));
    mesh.rotation.set(r.float(0, 6), r.float(0, 6), r.float(0, 6));
    mesh.scale.set(r.float(0.3, 2), r.float(0.3, 2), r.float(0.3, 2));
    mesh.updateMatrixWorld(true);
    const inside = i % 2 === 0;
    const unit = () => new T.Vector3(r.float(-1, 1), r.float(-1, 1), r.float(-1, 1)).normalize();
    const through = mesh.localToWorld(unit().multiplyScalar(0.9 * r())); // a point inside the sphere to look through

    for (const camera of cameras(r)) {
      camera.near = 0.02;
      camera.far = 1000;
      camera.updateProjectionMatrix();
      const eye = inside ? unit().multiplyScalar(0.8 * r()) : unit().multiplyScalar(r.float(4, 12));
      camera.position.copy(mesh.localToWorld(eye));
      camera.lookAt(through);
      camera.updateMatrixWorld(true);
      // Follow this pixel's ray away from the camera to where it leaves the 2x2x2 box (the BackSide fragment).
      const worldToObject = mesh.matrixWorld.clone().invert();
      const origin = through.clone().applyMatrix4(worldToObject);
      const away = camera.isOrthographicCamera
        ? camera.getWorldDirection(new T.Vector3()).transformDirection(worldToObject)
        : origin.clone().sub(camera.position.clone().applyMatrix4(worldToObject)).normalize();
      const tExit = Math.min(...["x", "y", "z"].map((k) => (Math.sign(away[k]) - origin[k]) / away[k]).filter((v) => v > 0));
      const exitPoint = origin.clone().addScaledVector(away, tExit);

      const open = volumeRay(camera, mesh, exitPoint, 1e4);
      assert.ok(open, "a ray through the box must hit it");
      seen[inside ? "inside" : "outside"]++;
      assert.ok(open.rear >= -1e-9 && open.front > open.rear);

      // 1. The marched segment never crosses the near plane, so nothing behind the eye is integrated.
      for (let k = 0; k < 20; k++) {
        const s = open.front + (open.rear - open.front) * ((k + 0.5) / 20);
        assert.ok(open.viewZ(s) <= -camera.near + 1e-9, `${camera.type}: sample ${k} is in front of the near plane`);
      }
      // 2. gl_FragDepth of the entry point is a valid depth.
      const clip = new T.Vector4(...open.at(open.front).toArray(), 1).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      const fragDepth = 0.5 + (0.5 * clip.z) / clip.w;
      assert.ok(clip.w > 0 && fragDepth >= -1e-9 && fragDepth <= 1 + 1e-9, `${camera.type}: gl_FragDepth ${fragDepth}`);

      const unclamped = volumeRay(camera, mesh, exitPoint, 1e4, false);
      const entry=unclamped.at(unclamped.front);
      assert.ok(Math.abs(Math.max(...entry.toArray().map(Math.abs))-1)<1e-7);
      if (inside) {
        // 3. The pre-fix formula is a real counterexample: its entry point lies behind the camera.
        if (!camera.isOrthographicCamera) {
          assert.ok(unclamped.viewZ(unclamped.front) > 0, "expected the unclamped entry point behind a camera inside the volume");
          assert.ok(Math.abs(open.at(open.eyeDistance * open.speed).distanceTo(camera.position.clone().applyMatrix4(worldToObject))) < 1e-6, "ray must pass through the eye");
          seen.behindEyeWithoutClamp++;
        }
      } else {
        // 4. With the camera outside, the clamp is inert: bit-identical to the unclamped shader.
        assert.equal(open.front, unclamped.front);
      }

      // 5. An opaque surface between the faces cuts the segment exactly at its own eye depth.
      const sCut = open.rear + (open.front - open.rear) * r.float(0.05, 0.95);
      const gap = -open.viewZ(sCut) - -open.viewZ(0);
      const cut = volumeRay(camera, mesh, exitPoint, gap);
      assert.ok(Math.abs(cut.rear - sCut) < 1e-7 * (1 + sCut), `${camera.type}: occluder cut at ${cut.rear}, expected ${sCut}`);
      // 6. An opaque surface in front of the whole volume discards the fragment (front <= rear).
      const hidden = volumeRay(camera, mesh, exitPoint, -open.viewZ(open.front) - -open.viewZ(0) - 0.01);
      assert.ok(hidden.front <= hidden.rear);
    }
  }
  assert.ok(seen.inside >= 300 && seen.outside >= 300 && seen.behindEyeWithoutClamp >= 150, JSON.stringify(seen));
});

// ---------------------------------------------------------------- I5
// Argument lists of every call to a GLSL builtin (JS method calls such as Math.pow are skipped).
function calls(text, name) {
  const out = [];
  for (const m of text.matchAll(new RegExp(String.raw`(?<![.\w])${name}\s*\(`, "g"))) {
    const args = [""];
    let depth = 1;
    for (let i = m.index + m[0].length; depth > 0 && i < text.length; i++) {
      const c = text[i];
      if (c === "(") depth++;
      if (c === ")" && --depth === 0) break;
      if (c === "," && depth === 1) args.push("");
      else args[args.length - 1] += c;
    }
    out.push(args.map((a) => a.replace(/\s+/g, "")));
  }
  return out;
}
const shaderSources = () => [...sourceFiles(path.join(ROOT, "three")), ...sourceFiles(path.join(ROOT, "effects"))];
// True when `expr` is exactly one call `name(...)`.
const isCall = (expr, name) => expr.startsWith(name + "(") && calls(expr, name)[0].join(",").length === expr.length - name.length - 2;

test("I5 every GLSL pow/sqrt/smoothstep has a provably valid domain", () => {
  const seen = { pow: 0, sqrt: 0, smoothstep: 0 };
  for (const file of shaderSources()) {
    for (const [base, exponent, ...rest] of calls(file.text, "pow")) {
      seen.pow++;
      const where = `${file.rel}: pow(${base}, ${exponent})`;
      assert.equal(rest.length, 0, where);
      assert.ok(Number(exponent) > 0, `${where}: exponent must be a positive literal`);
      const floorOf = isCall(base, "max") ? calls(base, "max")[0] : [];
      const safe =
        (floorOf.length === 2 && (floorOf[1] === "1e-6" || floorOf[0] === "0.")) || // base >= 0, and x^y is defined at 0 for y > 0
        (base.startsWith("1.-") && isCall(base.slice(3), "clamp") && base.endsWith(",0.,1.)")) || // 1 - [0,1]
        (base.startsWith(".5+.5*") && isCall(base.slice(6), "sin")); // (1 + sin) / 2
      assert.ok(safe, `${where}: base is not provably >= 0`);
    }
    for (const [arg] of calls(file.text, "sqrt")) {
      seen.sqrt++;
      assert.ok(["det", "best.x", "best.y","a","b","f.x","f.y","e.y","vy*vy+2.*g*h"].includes(arg), `${file.rel}: sqrt(${arg})`);
      if (arg === "det") assert.match(file.text, /if\(det<=0\.\)discard;[^;]*float front=min\(-b\+sqrt\(det\)/);
    }
    for (const [e0, e1] of calls(file.text, "smoothstep")) {
      seen.smoothstep++;
      if (Number.isFinite(Number(e0)) && Number.isFinite(Number(e1))) {
        assert.ok(Number(e0) < Number(e1), `${file.rel}: smoothstep(${e0}, ${e1}, ..) needs edge0 < edge1`);
      } else {
        assert.ok(["a,b",".011,.023+aa*.94",".133,burst?.341:.24"].includes(e0+","+e1) || e1 === e0 + "+.09" || (e0 === "0." && e1 === "w") || (e0 === ".0" && e1 === "aa+.024"), `${file.rel}: smoothstep(${e0}, ${e1}, ..)`);
      }
    }
    // Builtins with a restricted domain or unbounded range are not used at all.
    for (const name of ["log", "log2", "inversesqrt", "acos", "asin", "tan", "acosh", "atanh"]) {
      assert.deepEqual(calls(file.text, name), [], `${file.rel}: ${name}()`);
    }
  }
  assert.ok(seen.pow >= 12 && seen.sqrt >= 4 && seen.smoothstep >= 40, JSON.stringify(seen));
});

for (const effect of live) {
  test(`I5 linear-HDR inputs are finite and non-negative at every time: ${effect.id}`, () => {
    const nonNegative = (values, label) => {
      for (const v of values) assert.ok(v >= 0 && Number.isFinite(v), `${label} = ${v}`);
    };
    for (const reaction of REACTIONS) {
      for (let t = 0; t <= effect.brief.duration; t += 0.09) {
        effect.fx.sample(t, frame({ victims: 9, reaction }));
        for (const node of drawables(effect.fx.group)) {
          const m = node.material;
          const label = `${node.name || node.parent.name} t=${t}`;
          nonNegative([m.opacity], `${label} opacity`);
          if (m.color) nonNegative(m.color.toArray(), `${label} color`);
          for (const [key, { value }] of Object.entries(m.uniforms ?? {})) {
            if (value?.isColor) nonNegative(value.toArray(), `${label} ${key}`);
            if (key === "opacity") nonNegative([value], `${label} uniform opacity`);
          }
          const g = node.geometry.attributes;
          if (g.instanceOpacity) nonNegative(g.instanceOpacity.array.subarray(0, node.count), `${label} instanceOpacity`);
          if (node.isLine && g.color) nonNegative(g.color.array.subarray(0, node.geometry.drawRange.count * 3), `${label} vertex color`);
        }
      }
    }
  });
}

// ---------------------------------------------------------------- I6
for (const effect of live) {
  test(`I6 draw calls and GPU objects are O(1) in the victim count: ${effect.id}`, () => {
    const { fx, ctx } = effect;
    const times = new Set(fx.layers.flatMap(({ start, end }) => [start, end, start + 1e-5, end - 1e-5]));
    for (let t = 0; t <= effect.brief.duration + 1e-9; t += 0.1) times.add(t);
    const peak = {};
    let objects = null;
    for (const reaction of REACTIONS) {
      for (const n of [1, 2, 3, 16, 64, 128, 0]) {
        const f = frame({ victims: n, reaction });
        let max = 0;
        for (const t of times) {
          fx.sample(t, f);
          const calls = drawables(fx.group).reduce((n, { material: m }) =>
            n + (m.transparent && m.side === T.DoubleSide && !m.forceSinglePass ? 2 : 1), 0);
          max = Math.max(max, calls);
          assert.equal(instancedOverflow(fx.group), null, `n=${n} ${reaction} t=${t}`);
        }
        assert.ok(max <= 32, `${max} draw calls at n=${n} ${reaction}`);
        // The victim count may only switch one instanced batch on or off; it never adds a draw.
        if (n > 0) assert.equal(max, (peak[reaction] ??= max), `draw calls changed with n=${n} (${reaction})`);
        else assert.ok(max <= peak[reaction] && max >= peak[reaction] - 1);

        let nodes = 0;
        fx.group.traverse(() => nodes++);
        const census = `${nodes} nodes, ${ctx.resources.stats().alive.total} resources`;
        if (reaction !== REACTIONS[0]) assert.equal(census, (objects ??= census), `allocation grew at n=${n} (${reaction})`);
      }
    }
    effect.peakDrawCalls = peak;
  });
}

test("I6 fixed buffers are sized for the worst case", () => {
  const [meteor, tide, fireball] = live;
  for(const victims of [0,1,2,8,9,128]){
    fireball.fx.sample(1.08,frame({victims}));
    const flames=fireball.fx.group.getObjectByName("flames").geometry;
    assert.equal(flames.instanceCount,victims*8);
    assert.equal(flames.attributes.anchor.count,1024);
    const glyphs=meteor.fx.group.getObjectByName("glyphs").geometry;
    meteor.fx.sample(1.82,frame({victims}));
    assert.equal(glyphs.instanceCount,6*victims);
    meteor.fx.sample(.3,frame({victims}));
    assert.equal(glyphs.instanceCount,20+3*victims);
    assert.equal(glyphs.attributes.startPos.count,1024);
  }
  tide.fx.sample(1.2, frame({ victims: 128, reaction: "guard" }));
  const ward = tide.fx.group.getObjectByName("defensive_ward");
  assert.deepEqual([ward.count, ward.instanceMatrix.count], [128, 128]);
});

// ---------------------------------------------------------------- I7+
test("I7 resolveActors: sorted unique ids, exact count, finite layout, pure", () => {
  const r = prng(9);
  for (let i = 0; i < 200; i++) {
    const n = r.pick([0, 1, 3, 128, r.int(0, 128)]);
    const named = r() < 0.5;
    const victims = named
      ? r.shuffle(Array.from({ length: n }, (_, k) => ({ id: "id" + k * 3, ...(r() < 0.5 ? { position: [r.float(-5, 5), 0, r.float(-5, 5)] } : {}) })))
      : n;
    const inputs = { victims, reaction: r.pick(REACTIONS), target: [r.float(-3, 3), 0, r.float(-3, 3)] };
    const frozen = JSON.stringify(inputs);
    const out = resolveActors(inputs);
    assert.equal(JSON.stringify(inputs), frozen, "inputs must not be mutated");
    assert.equal(out.victims.length, n);
    for (let k = 0; k < n; k++) {
      if (k) assert.ok(out.victims[k - 1].id < out.victims[k].id, "ids strictly ascending");
      assert.ok(out.victims[k].position.every(Number.isFinite));
      assert.equal(out.victims[k].reaction, inputs.reaction);
    }
    assert.deepEqual(resolveActors(inputs), out, "deterministic");
    if (named) assert.deepEqual(resolveActors({ ...inputs, victims: r.shuffle(victims) }), out, "order of the input array is irrelevant");
  }
  // Auto layout never stacks two victims on the same spot.
  const crowd = resolveActors({ victims: 128 }).victims;
  let nearest = Infinity;
  for (let a = 0; a < 128; a++) for (let b = 0; b < a; b++) nearest = Math.min(nearest, Math.hypot(crowd[a].position[0] - crowd[b].position[0], crowd[a].position[2] - crowd[b].position[2]));
  assert.ok(nearest > 0.75, `closest pair is ${nearest}`);
  // The default formation is copied, never aliased.
  resolveActors({}).victims[0].position[0] = 99;
  assert.equal(DEFAULT_FORMATION_3[0].position[0], 0.35);
  assert.equal(resolveActors({}).victims[0].position[0], 0.35);
});

test("I7 canonicalJson: key-order invariant, valid JSON, and hashing ignores CRLF only in text", () => {
  const r = prng(10);
  const value = (depth) => {
    const kind = r.int(0, depth > 2 ? 4 : 6);
    if (kind === 0) return r.pick([null, true, false]);
    if (kind === 1) return r.pick([0, -1.5, 1e21, 42]);
    if (kind <= 4) return r.pick(["", "a\r\nb", 'q"uote', "\u00e9\u001f"]);
    if (kind === 5) return Array.from({ length: r.int(0, 4) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: r.int(0, 5) }, (_, i) => ["k" + r.int(0, 9) + i, value(depth + 1)]));
  };
  const reorder = (v) =>
    Array.isArray(v) ? v.map(reorder) : v && typeof v === "object" ? Object.fromEntries(r.shuffle(Object.entries(v)).map(([k, x]) => [k, reorder(x)])) : v;
  for (let i = 0; i < 300; i++) {
    const v = value(0);
    const text = canonicalJson(v);
    assert.deepEqual(JSON.parse(text), v, "round trip");
    assert.equal(canonicalJson(reorder(v)), text, "key order must not matter");
  }
  // Values JSON cannot represent are dropped exactly like JSON.stringify drops them.
  const odd = { a: undefined, b: () => 1, c: [undefined, 1, , 2], d: NaN, e: Symbol("s") };
  assert.equal(canonicalJson(odd), '{"c":[null,1,null,2],"d":null}');
  assert.deepEqual(JSON.parse(canonicalJson(odd)), JSON.parse(JSON.stringify(odd)));
  assert.equal(canonicalJson(undefined), "null");

  const text = (s) => hashContent("effect.mjs", Buffer.from(s));
  assert.equal(text("a\r\nb\r\n\u00e9\r\n"), text("a\nb\n\u00e9\n"), "CRLF checkout must hash like LF");
  assert.notEqual(text("a\rb\n"), text("a\nb\n"), "a lone CR is a real change");
  for (let i = 0; i < 200; i++) {
    const lf = Array.from({ length: r.int(0, 30) }, () => r.pick(["\n", "\r", "a", "\u00e9", " "])).join("").replace(/\r+\n/g, "\n");
    assert.equal(text(lf.replace(/\n/g, "\r\n")), text(lf), JSON.stringify(lf));
  }
  // Invalid UTF-8 bytes are distinct content (decode-then-hash used to collapse them to U+FFFD).
  assert.notEqual(hashContent("a.mjs", Buffer.from([0xff, 10])), hashContent("a.mjs", Buffer.from([0xfe, 10])));
  assert.notEqual(hashContent("a.png", Buffer.from([1, 13, 10, 2])), hashContent("a.png", Buffer.from([1, 10, 2])), "binary is byte-exact");
});

test("I7 resource tracker: dispose is idempotent and never touches borrowed assets", () => {
  const tracker = createResourceTracker();
  const geometry = new T.BufferGeometry(),
    material = new T.MeshBasicMaterial(),
    texture = new T.Texture();
  let events = 0;
  for (const res of [geometry, material, texture]) res.addEventListener("dispose", () => events++);
  tracker.borrow(texture);
  tracker.trackTree(new T.Group().add(new T.Mesh(geometry, material)));
  tracker.track(texture);
  tracker.track(geometry);
  assert.deepEqual(tracker.stats().alive, { total: 2, geometry: 1, material: 1, texture: 0, renderTarget: 0, other: 0 });
  assert.equal(tracker.dispose(), 2);
  assert.equal(tracker.dispose(), 0);
  tracker.track(geometry); // re-tracking something already freed must not free it again
  assert.equal(tracker.dispose(), 0);
  assert.equal(events, 2);
  assert.equal(tracker.stats().alive.total, 0);
});

for (const effect of live) {
  test(`I8 hitbox honesty: gameplay volume, telegraph and brief agree: ${effect.id}`, () => {
    const { brief, fx } = effect;
    assert.deepEqual(validateBrief(brief), { ok: true, errors: [] });
    assert.deepEqual(validateEffectInstance(fx, brief), { ok: true, errors: [] });
    assert.deepEqual(fx.group.children.map((c) => c.name), fx.layers.map((l) => l.id));

    const active = [];
    for (let i = 0; i <= Math.round(brief.duration * 100); i++) {
      const t = i / 100;
      const { hitbox } = fx.sample(t, frame({}));
      if (hitbox) {
        assert.equal(hitbox.radius, brief.hitboxRadius);
        active.push(i);
      }
    }
    assert.equal(active[0], Math.round(brief.impactSec * 100), "damage starts exactly at impactSec");
    assert.equal(active.at(-1) - active[0], active.length - 1, "the hit window is one contiguous interval");

    // The ground telegraph shows the true radius before the hit lands.
    fx.sample(brief.impactSec - 0.05, frame({}));
    const rings = drawables(fx.group).filter((m) => m.geometry.type === "RingGeometry");
    assert.equal(rings.length, 1);
    assert.equal(rings[0].getWorldScale(new T.Vector3()).x, brief.hitboxRadius);
  });
}

test("I9 the build hash covers the whole import closure of what renders", () => {
  for (const effect of EFFECTS) {
    const { entries } = computeBuildHash(ROOT, effect.id);
    assert.ok(entries["node_modules/three#version"].match(/^\d+\.\d+\.\d+/));
    const modules = ["core", "three", "studio", `effects/${effect.id}`].flatMap((dir) => sourceFiles(path.join(ROOT, dir)));
    assert.ok(modules.length >= 14);
    for (const file of modules) {
      assert.ok(file.rel in entries, `${file.rel} is not hashed`);
      for (const spec of importsOf(file.text)) {
        if (spec === "three" || spec.startsWith("node:")) continue;
        assert.match(spec, /^[./]/, `${file.rel} imports unhashed package ${spec}`);
        const target = spec.startsWith("/") ? spec.slice(1) : path.posix.join(path.posix.dirname(file.rel), spec);
        assert.ok(target in entries, `${file.rel} imports ${target}, which the build hash does not cover`);
      }
    }
  }
});

test("Elara holds ignition for 80 ms and contracts the single multi-lobe volume during the spark release", () => {
  const { fx } = live.find(({ id }) => id === "elara_fireball");
  const blast = fx.group.getObjectByName("pyroclast");
  assert.equal(blast.geometry.type, "BoxGeometry");
  for (const t of [0.62, 0.66, 0.69999]) {
    fx.sample(t, frame());
    assert.ok(fx.group.getObjectByName("projectile").visible);
    assert.equal(blast.material.uniforms.age.value,t-.62);
  }
  fx.sample(.7,frame());
  assert.ok(fx.group.getObjectByName("crater").visible&&blast.visible);
  assert.equal(fx.group.getObjectByName("projectile").visible,false);
  fx.sample(1.02, frame());
  const peak = blast.scale.x;
  for (const t of [1.064, 1.108, 1.20]) {
    fx.sample(t, frame());
    assert.ok(fx.group.getObjectByName("shower").visible);
    assert.ok(blast.scale.x <= peak * (t < 1.108 ? 0.81 : t===1.108?.61:.71));
  }
});

test("I10 weapon tips normalize, clamp and bind without mutating the host", () => {
  const caster = [-2, 1, 0];
  for (const id of ["astra_meteor", "elara_fireball"]) {
    const { fx } = createInstance(EFFECTS.find(e => e.id === id), { casterTip: [1, -1, 2], hitboxRadius: 2.37 });
    const endpoint = () => {
      const mesh=fx.group.getObjectByName("projectile")??fx.group.getObjectByName("glyphs");
      const local=mesh.geometry.attributes.startPos?
        new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.startPos,0):mesh.material.uniforms.start.value.clone();
      return fx.group.localToWorld(local);
    };
    assert.equal(fx.sample(0.86, { caster }).hitbox.radius, 2.37);
    fx.sample(0.3, { caster });
    assert.ok(endpoint().distanceTo(new T.Vector3(1, 1.35, 2)) < 1e-6);
    for (const tip of [[2, -3, 1], { x: 2, y: -3, z: 1 }, new T.Vector3(2, -3, 1)]) {
      Object.freeze(tip);
      assert.deepEqual(resolveActors({ caster, casterTip: tip }).casterTip, [2, 1.35, 1]);
      fx.sample(0.3, { caster, casterTip: tip });
      const expected = new T.Vector3(2, 1.35, 1);
      assert.ok(endpoint().distanceTo(expected) < 1e-6);
      if (id === "astra_meteor") {
        fx.sample(0.3, { caster }).onTip(tip);
        assert.ok(endpoint().distanceTo(expected) < 1e-6);
      }
    }
    fx.dispose();
  }
});

test("I11 visible-unit restoration leaves the volume density intact",()=>{
  for(const [id,name,t,gain] of [["elara_fireball","pyroclast",.84,.60],["astra_meteor","nebula",1.25,.82]]){
    const {fx}=live.find(e=>e.id===id);
    const m=fx.group.getObjectByName(name);
    assert.equal(m.material.side,T.BackSide);
    assert.ok(m.material.depthTest&&!m.material.depthWrite);
    assert.equal(m.material.blending,T.NormalBlending);
    assert.doesNotMatch(m.material.fragmentShader,/uCutout|uVictims/);
    assert.match(m.material.fragmentShader,/gl_FragDepth/);
    assert.match(m.material.fragmentShader,/\(-cameraNear-view.z\)\*speed\/back.z/);
    assert.equal(fx.sample(t,{victims:128}).readability.restoreGain,gain);
    assert.equal(fx.sample(-1,{}).readability.restoreGain,0);
    assert.equal(fx.sample(3,{}).readability.restoreGain,0);
  }
});

test("I12 LOD limits, shader controls and palette conversion", () => {
  assert.equal(createEffectContext().colorSpace,"srgb");
  assert.equal(createEffectContext().lod,0);
  for (const effect of EFFECTS) {
    const {fx} = createInstance(effect,{lod:99});
    assert.equal(fx.getStats().lod,3);
    for (const [input,lod] of [[-1,0],[1.9,1],[2,2],[4,3],[NaN,0]]) {
      fx.setLOD(input);
      const stats = fx.getStats();
      assert.equal(stats.lod,lod);
      fx.group.traverse(m => {
        const u = m.material?.uniforms;
        if (!u?.steps) return;
        const [steps,lobes]=effect.id==="astra_meteor"?[[40,28,18,10],[13,10,8,6]]:
          effect.id==="elara_fireball"?[[56,40,28,18],[13,11,9,7]]:[[28,22,16,12],[0,0,0,0]];
        assert.equal(u.steps.value,steps[lod]);
        assert.equal((u.count??u.lobes)?.value??0,lobes[lod]);
      });
    }
    for (const key of ["getStats","setLOD"]) assert.ok(!validateEffectInstance({...fx,[key]:null},effect.brief).ok);
    fx.dispose();
  }
});

test("Elara keeps each victim's flame seeds when an earlier ID enters the formation",()=>{
  const {fx}=createInstance(EFFECTS[2]);
  const target={id:"b",position:[4,0,2]};
  const g=fx.group.getObjectByName("flames").geometry;
  fx.sample(1,{victims:[target]});
  const seeds=g.attributes.aSeed.array.slice(0,32);
  fx.sample(1,{victims:[target,{id:"a"}]});
  assert.deepEqual(g.attributes.aSeed.array.slice(32,64),seeds);
  fx.dispose();
});

test("Astra uses the live constellation positions and retains the complete voxel shell",()=>{
  const {fx}=createInstance(EFFECTS[0]);
  const glyph=fx.group.getObjectByName("glyphs").geometry;
  for(const x of [3,5,3]){
    fx.sample(.24,{target:[0,0,0],victims:[{id:"a",position:[x,0,0]}]});
    assert.equal(glyph.attributes.endPos.getX(20),x);
  }
  fx.sample(.68);
  assert.equal(fx.group.getObjectByName("crust").geometry.instanceCount,76);
  assert.equal(fx.group.getObjectByName("core").geometry.parameters.detail,2);
  assert.equal(fx.group.getObjectByName("wake").scale.x,8);
  fx.dispose();
});

test("Brief validation rejects unusable capture plans and unknown camera presets",()=>{
  const b=EFFECTS[0].brief;
  for(const beats of [null,[],[0],[NaN,b.impactSec],[Infinity,b.impactSec]])assert.ok(!validateBrief({...b,beats}).ok);
  for(const extra of [{seed:NaN},{paletteLimits:{purpleBleedFrac:-1}},{paletteLimits:{unknown:1}},{cameras:["first","side"]},{cameras:["iso","iso"]}])
    assert.ok(!validateBrief({...b,...extra}).ok);
});

test("Early-impact effects produce a valid boundary telegraph window in cast()",()=>{
  const ctx=createEffectContext({seed:1});
  const group=new T.Group();
  const vol=new T.Mesh(new T.BoxGeometry(2,2,2),new T.ShaderMaterial({uniforms:{steps:{value:12}},vertexShader:"void main(){gl_Position=vec4(0.);}",fragmentShader:"void main(){gl_FragColor=vec4(1.);}"}));
  const floor=new T.Mesh(new T.PlaneGeometry(1,1),new T.ShaderMaterial({uniforms:{},vertexShader:"void main(){gl_Position=vec4(0.);}",fragmentShader:"void main(){gl_FragColor=vec4(1.);}"}));
  group.add(vol,floor);
  const fx=cast(ctx,group,[["vol",0,1],["floor",0,1]],vol,floor,null,{position:[0,1,0],color:[1,1,1],intensity:1,distance:5},{
    radius:1,impact:.2,end:.5,duration:1,gain:.5,restoreStart:.1,tint:new T.Color(1,1,1),flash:0,update:()=>({}),quality:()=>{},
  });
  const brief={id:"fast_hit",name:"Fast",duration:1,impactSec:.2,hitboxRadius:1,beats:[0,.2,1],seed:1,targetRange:{min:0,max:8},visual:{primary:"flash"},cameras:["iso","orbit"]};
  assert.deepEqual(validateBrief(brief),{ok:true,errors:[]});
  assert.deepEqual(validateEffectInstance(fx,brief),{ok:true,errors:[]});
  const boundary=fx.layers.find(l=>l.id==="boundary");
  assert.ok(boundary.start>=0&&boundary.start<boundary.end&&boundary.end===.2);
  fx.dispose();
});

test("Scaled weapon floor applies on sample and live binding",()=>{
  const {fx}=createInstance(EFFECTS[0]);
  for(const worldScale of [.01,1,10]){
    const input={worldScale,casterTip:[0,-1,0]};
    assert.equal(resolveActors(input).casterTip[1],.35*worldScale);
    const state=fx.sample(.2,input);
    state.onTip([0,-2,0]);
    assert.ok(Math.abs(fx.group.getObjectByName("glyphs").geometry.attributes.startPos.getY(0)-.35)<1e-6);
  }
  fx.dispose();
});

test("128 victims fit the active glyph prefix throughout the cast",()=>{
  const {fx}=createInstance(EFFECTS[0]);
  const g=fx.group.getObjectByName("glyphs").geometry;
  let peak=0;
  for(let ms=0;ms<=2700;ms+=2){
    fx.sample(ms/1000,{victims:128});
    peak=Math.max(peak,g.instanceCount);
    assert.ok(g.instanceCount<=1024);
    if(g.instanceCount)for(const a of Object.values(g.attributes))if(a.isInstancedBufferAttribute)
      assert.deepEqual(a.updateRanges,[{start:0,count:g.instanceCount*a.itemSize}]);
  }
  assert.ok(peak>=850&&peak<=863);
  fx.dispose();
});

test("Projected wake tracks a rotated group in all four views",()=>{
  const {fx}=createInstance(EFFECTS[0]);
  fx.sample(.68);
  const wake=fx.group.getObjectByName("wake");
  assert.match(wake.material.fragmentShader,/normalize\(mat3\(modelViewMatrix\)\*vec3\(1.49,2.45,-.32\)\).xy/);
  assert.ok(wake.material.fragmentShader.includes("p.y/=length(vec2(span,.045))"));
  for(const [pos,expected] of [[[-4.8,6.4,10],1],[[0,10,.001],.54],[[7.4,5.2,5.4],.76],[[-8,2.8,2.4],.92]]){
    const camera=new T.PerspectiveCamera();
    camera.position.fromArray(pos);camera.lookAt(.15,1.48,0);camera.updateMatrixWorld();
    for(const yaw of [0,1.2]){
      fx.group.rotation.y=yaw;fx.group.updateMatrixWorld(true);
      const v=new T.Vector3(1.49,2.45,-.32);
      const axis=v.clone().transformDirection(new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,wake.matrixWorld));
      const projected=v.applyQuaternion(fx.group.quaternion).transformDirection(camera.matrixWorldInverse);
      assert.ok(axis.distanceTo(projected)<1e-6);
      if(!yaw)assert.ok(Math.abs(Math.hypot(axis.x,axis.y)-expected)<.03);
    }
  }
  fx.dispose();
});

test("Meteor axial transmittance stays below 40% even at minimum noise",()=>{
  const {fx}=createInstance(EFFECTS[0]);
  const mesh=fx.group.getObjectByName("nebula"),u=mesh.material.uniforms;
  assert.ok(mesh.material.fragmentShader.includes("length(p-b.xyz)-b.w"));
  for(const t of [1.07,1.13,1.25]){
    fx.sample(t);
    const stride=2/u.steps.value,rise=smoothstep(.97,1.125,t);
    let trans=1;
    for(let j=0;j<u.steps.value;j++){
      const y=1-(j+.5)*stride;
      let d=1;
      for(const b of u.balls.value.slice(0,u.lobes.value))d=Math.min(d,Math.hypot(b.x,y-b.y,b.z)-b.w);
      // Every normalized texture sample is >= 0. Thus noise >= -.87.
      const density=1-smoothstep(-.076,.021,d+.235*.87);
      trans*=Math.exp(-stride*rise*density*19);
    }
    assert.ok(1-trans>.6);
  }
  fx.dispose();
});

test("Elara's lobe envelope has completed inward recoil by +460 ms",()=>{
  const {fx}=createInstance(EFFECTS[2]);
  const mesh=fx.group.getObjectByName("pyroclast");
  function extent(t){
    fx.sample(t);
    const u=mesh.material.uniforms;
    return mesh.scale.x*Math.max(...u.lobes.value.slice(0,u.count.value).map(b=>Math.hypot(b.x,b.z)+b.w));
  }
  const peak=extent(1.02),recoil=extent(1.08);
  assert.ok(peak>1.25&&recoil<.72&&recoil<=extent(1.108)+.01);
  assert.ok(extent(1.2)>recoil);
  fx.dispose();
});
