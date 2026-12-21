// Every bug class this project has hit, restated as a seeded randomized property.
// A failure message carries the trial seed, so any counterexample replays exactly.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import * as T from "three";
import {runStress} from "../run.mjs";
import {openCaptureSession} from "../three/capture.mjs";
import { createResourceTracker, resolveActors,createEffectContext } from "../core/ctx.mjs";
import { evaluateVerdict, RUBRIC_CRITERIA } from "../core/contract.mjs";
import { lintDirectory, lintSource } from "../core/lint.mjs";
import { computeBuildHash, createReviewBundle, hashContent, sha256Hex, verifyBundleVerdict } from "../core/report.mjs";
import { createHostEffect } from "../three/stage.mjs";
import {
  borrowedAssets,
  countDisposals,
  createInstance,
  drawables,
  EFFECTS,
  firstNonFinite,
  frame,
  importsOf,
  instancedOverflow,
  prng,
  randomVictims,
  reachableResources,
  REACTIONS,
  ROOT,
  snapshot,
  sourceFiles,
} from "./helpers.mjs";

const temp = mkdtempSync(path.join(tmpdir(), "vfxi2vcraft-prop-"));
after(() => rmSync(temp, { recursive: true, force: true }));

const observable = (state) => JSON.stringify({ ...state, onTip: undefined });

// ---------------------------------------------------------------- P1
for (const effect of EFFECTS) {
  test(`P1 seek order never changes a frame: ${effect.id}`, () => {
    const r = prng(0xa11ce);
    let comparisons = 0;
    for (let trial = 0; trial < 2; trial++) {
      const seed = r.int(0, 0xffffffff);
      const inputs = { victims: randomVictims(r, r.int(1, 128)), caster: [r.float(-4, -1), 0, r.float(-1, 1)] };
      const { duration } = effect.brief;
      const times = [0, duration, effect.brief.impactSec, ...Array.from({ length: 13 }, () => r.float(-0.2, duration + 0.2))];
      const assets = borrowedAssets();
      let { fx } = createInstance(effect, { seed, ...assets });
      const see = (t) => observable(fx.sample(t, frame(inputs))) + snapshot(fx.group);

      const forward = new Map(times.map((t) => [t, see(t)]));
      const orders = { reverse: [...times].reverse(), shuffled: r.shuffle(times) };
      for (const [name, order] of Object.entries(orders)) {
        for (const t of order) {
          assert.equal(see(t), forward.get(t), `seed ${seed}: ${name} seek differs at t=${t}`);
          comparisons++;
        }
      }
      fx.dispose();
      ({ fx } = createInstance(effect, { seed, ...assets }));
      for (const t of r.shuffle(times)) {
        assert.equal(see(t), forward.get(t), `seed ${seed}: recreated instance differs at t=${t}`);
        comparisons++;
      }
      fx.dispose();
    }
    assert.ok(comparisons >= 96);
  });
}

// ---------------------------------------------------------------- P2
for (const effect of EFFECTS) {
  test(`P2 victims 0..128: no overflow, no NaN, input order irrelevant: ${effect.id}`, () => {
    const r = prng(0xb0b);
    const { fx } = createInstance(effect, borrowedAssets());
    const counts = [0, 1, 2, 3, 127, 128, ...Array.from({ length: 54 }, () => r.int(0, 128))];
    for (const n of counts) {
      const reaction = r.pick([...REACTIONS, null]);
      const victims = randomVictims(r, n, reaction);
      const t = r() < 0.3 ? effect.brief.impactSec + r.float(0, 0.6) : r.float(0, effect.brief.duration);
      const label = `n=${n} reaction=${reaction ?? "mixed"} t=${t}`;

      fx.sample(t, frame({ victims }));
      assert.equal(instancedOverflow(fx.group), null, label);
      assert.equal(firstNonFinite(fx.group), null, label);
      const reference = snapshot(fx.group);

      fx.sample(t, frame({ victims: r.shuffle(victims) }));
      assert.equal(snapshot(fx.group), reference, `permuted victim array changed the frame: ${label}`);
    }
    fx.dispose();
  });
}

test("P2 victim counts outside 0..128 are rejected, never truncated", () => {
  const r = prng(7);
  for (const bad of [-1, 129, 1.5, NaN, Infinity, "3", {}, randomVictims(r, 129)]) {
    assert.throws(() => resolveActors({ victims: bad }), RangeError);
  }
  assert.throws(() => resolveActors({ victims: [{ id: "a" }, { id: "a" }] }), /Duplicate victim id/);
});

// ---------------------------------------------------------------- P3
const FILLER = [
  "float a=sin(x)*.5+.5;",
  'const k = ctx.rng("stream")();',
  "vec3 c=max(col,0.);",
  "float f=pow(max(x,1e-6),2.2);",
  "gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);",
  'const url = "https://example.com/a//b";',
  "t += 0.5;",
  "x += dtheta;",
  "const y = Math.pow(a, 2);",
  "// an ordinary comment",
  "if(gl_Position.z==0.){}",
  "side: T.BackSide, depthWrite: false,",
  "gl_FragDepth=.5+.5*clip.z/clip.w;",
];
const id = (r) => r.pick(["t", "phase", "acc", "this.time", "state.elapsed", "_x$"]);
const num = (r) => r.pick(["0.01", "1.", ".5", "bias", "2.0*k"]);
const VIOLATIONS = {
  "no-z-cheat": [
    ()=>"polygonOffset: true",
    ()=>"m.depthTest = false",
    ()=>"gl_FragDepth=.5+.5*clip.z/clip.w-.01;",
    ()=>"gl_FragDepth+=.1;",
    (r) => `gl_Position.z ${r.pick(["+=", "-=", "*=", "/=", "="])} ${num(r)};`,
    (r) => `gl_Position . z+=${num(r)};`,
    (r) => `gl_Position\n   .z -= ${num(r)};`,
    (r) => `gl_Position.zw *= ${num(r)};`,
    (r) => `gl_Position[2] += ${num(r)};`,
  ],
  "no-color-space-hack": [
    ()=>"sRGBTransferOETF(col);",
    () => "color.convertLinearToSRGB();",
    (r) => `col=pow(col,vec3(${r.pick(["1.0/2.2", "1./2.2", "1.0 / 2.2", ".4545", "0.4545"])}));`,
  ],
  "no-nondeterministic-code": [
    (r) => `const v = ${r.pick(["Math.random()", "Date.now()", "performance.now()", "Math . random ()", "Date\n.now()"])};`,
    (r) => `${id(r)} += dt;`,
    (r) => `${id(r)}+=dt*${num(r)};`,
  ],
  "no-absolute-paths": [
    (r) => `load(${r.pick(['"C:\\\\Users\\\\me\\\\tex.png"', "'D:/work/tex.png'", '"/Users/me/tex.png"', "'/home/me/tex.png'", "`file:///tmp/tex.png`"])});`,
  ],
  "no-glsl-pow-ub": [
    (r) => `float g=pow(${r.pick(["negVar", "x-1.", "dot(n,l)", "v.x", "uTime*-1."])}, ${r.pick(["2.0", "y", ".5"])});`,
  ],
};

function program(r, lines) {
  const before = Array.from({ length: r.int(0, 4) }, () => r.pick(FILLER));
  const after = Array.from({ length: r.int(0, 4) }, () => r.pick(FILLER));
  const body = [...before, ...lines, ...after].map((l) => " ".repeat(r.int(0, 6)) + l).join("\n");
  return r() < 0.5 ? "export const shader = `\n" + body + "\n`;" : body;
}

test("P3 lint: every injected violation is caught, every commented-out one is ignored", () => {
  const r = prng(0x5afe);
  let trials = 0;
  for (const [rule, makers] of Object.entries(VIOLATIONS)) {
    for (let i = 0; i < 50; i++, trials++) {
      const bad = r.pick(makers)(r);
      const live = program(r, [bad]);
      assert.ok(
        lintSource(live).some((f) => f.rule === rule),
        `${rule} missed (trial ${i}):\n${live}`,
      );
      // A string that merely contains "//" must not hide the code that follows it.
      const hidden = program(r, [`const sep = "//"; ${bad}`]);
      assert.ok(lintSource(hidden).some((f) => f.rule === rule), `${rule} hidden behind a string:\n${hidden}`);

      const commented = r() < 0.5 ? bad.split("\n").map((l) => "// " + l) : ["/* " + bad + " */"];
      const dead = program(r, commented);
      assert.deepEqual(lintSource(dead), [], `${rule} flagged inside a comment:\n${dead}`);
    }
  }
  assert.ok(trials >= 250);
});

test("P3 lint: clean code, including BackSide + gl_FragDepth volumes, has zero findings", () => {
  const r = prng(31);
  for (let i = 0; i < 100; i++) assert.deepEqual(lintSource(program(r, [])), []);
});

test("P3 lint: all effects and three/ have 0 errors and 0 warnings", () => {
  for (const dir of [...EFFECTS.map(({ id }) => "effects/" + id), "three"]) {
    const res = lintDirectory(path.join(ROOT, dir));
    assert.ok(res.filesScanned > 0, dir);
    assert.deepEqual(res.findings, [], dir);
  }
});

// ---------------------------------------------------------------- P4
for (const effect of EFFECTS) {
  test(`P4 create -> sample x k -> dispose frees everything once, never a borrowed asset: ${effect.id}`, () => {
    const r = prng(0xd15c);
    for (let trial = 0; trial < 6; trial++) {
      const assets = borrowedAssets();
      const borrowed = [assets.depthTexture];
      const { ctx, fx } = createInstance(effect, { seed: r.int(0, 1e9), lod: r.int(-1, 5), ...assets });
      for (let k = r.int(0, 6); k > 0; k--) {
        fx.sample(r.float(0, effect.brief.duration), frame({ victims: randomVictims(r, r.int(0, 128)) }));
      }
      const reachable = reachableResources(fx.group);
      const counts = countDisposals(new Set([...reachable, ...borrowed]));
      assert.ok(ctx.resources.stats().alive.total > 0);

      fx.dispose();
      fx.dispose(); // double dispose must be a no-op
      assert.equal(ctx.resources.stats().alive.total, 0, `trial ${trial}`);
      assert.ok(fx.group.parent === null);
      for (const [resource, n] of counts) {
        const expected = borrowed.includes(resource) ? 0 : 1;
        assert.equal(n, expected, `trial ${trial}: ${resource.type ?? resource.constructor.name} disposed ${n}x`);
      }
    }
  });
}

test("P4 resource tracker: random track/borrow/dispose sequences", () => {
  const r = prng(99);
  for (let trial = 0; trial < 200; trial++) {
    const tracker = createResourceTracker();
    const pool = Array.from({ length: r.int(1, 12) }, () => ({ n: 0, dispose() { this.n++; } }));
    // Reference model: owned-and-not-borrowed resources are disposed once, at the next dispose().
    const borrowed = new Set();
    const owned = new Set();
    const expected = new Map(pool.map((res) => [res, 0]));
    const dispose = () => {
      for (const res of owned) if (!borrowed.has(res)) expected.set(res, 1);
      owned.clear();
      tracker.dispose();
    };
    for (let op = r.int(1, 40); op > 0; op--) {
      const res = r.pick(pool);
      const kind = r.int(0, 9);
      if (kind < 5) {
        const material = r() < 0.5 ? r.pick(pool) : null;
        tracker.track(material ? { geometry: res, material: [material] } : res);
        for (const x of [res, material]) if (x && !borrowed.has(x)) owned.add(x);
      } else if (kind < 7) {
        tracker.borrow(res);
        borrowed.add(res);
      } else dispose();
    }
    dispose();
    assert.equal(tracker.stats().alive.total, 0);
    for (const res of pool) assert.equal(res.n, expected.get(res), `trial ${trial}`);
    assert.equal(tracker.dispose(), 0);
  }
});

// ---------------------------------------------------------------- P5
const NUMBER = String.raw`\s*(-?(?:\d+\.?\d*|\.\d+))\s*`;
const TRIPLE = new RegExp(String.raw`(?:vec3|Color)\(${NUMBER},${NUMBER},${NUMBER}\)`, "g");
function themedTints(text) {
  const colors = [...text.matchAll(TRIPLE)].map((m) => [m[0], +m[1], +m[2], +m[3]]);
  for (const m of text.matchAll(/(?:0x|#)([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi)) {
    colors.push([m[0], ...m.slice(1, 4).map((h) => parseInt(h, 16) / 255)]);
  }
  const out = { violet: [], amber: [] };
  for (const [src, red, green, blue] of colors) {
    const max = Math.max(red, green, blue),
      min = Math.min(red, green, blue);
    if (min < 0 || max < 0.3 || (max - min) / max < 0.55) continue; // only bright, saturated tints carry a theme
    const d = max - min;
    const hue = (60 * (max === red ? ((green - blue) / d + 6) % 6 : max === green ? (blue - red) / d + 2 : (red - green) / d + 4)) % 360;
    if (hue >= 255 && hue <= 330) out.violet.push(src);
    if (hue >= 12 && hue <= 50) out.amber.push(src);
  }
  return out;
}

test("P5 three/ is theme-neutral and the effects share no code", () => {
  const shared = sourceFiles(path.join(ROOT, "three"));
  assert.ok(shared.length >= 6);
  for (const file of shared) {
    assert.deepEqual(themedTints(file.text), { violet: [], amber: [] }, file.rel);
    assert.doesNotMatch(file.text, /elara|fireball|astra|meteor|abyssal|\btide\b|magic_circle|void_rift|shockwave_ring/i, file.rel);
    assert.ok(importsOf(file.text).every((s) => !s.includes("effects/")), file.rel);
  }
  for (const file of sourceFiles(path.join(ROOT, "core"))) {
    assert.ok(importsOf(file.text).every((s) => !/effects\/|three/.test(s)), file.rel);
  }
  const sources = EFFECTS.map(({ id }) => sourceFiles(path.join(ROOT, "effects", id)));
  const [meteor, tide] = sources;
  for (const [i, files] of sources.entries()) for (const file of files) {
    for (const spec of importsOf(file.text)) {
      for (const { id } of EFFECTS) {
        if (id !== EFFECTS[i].id) assert.ok(!spec.includes(id), file.rel);
      }
      assert.match(spec, /^(three$|\.\/|\.\.\/\.\.\/(core|three)\/)/, `${file.rel} imports ${spec}`);
    }
  }
  // The classifier is not vacuous: it does see the meteor's own palette, and the tide has no violet.
  const meteorTints = themedTints(meteor.map((f) => f.text).join("\n"));
  assert.ok(meteorTints.violet.length > 0 && meteorTints.amber.length > 0);
  assert.deepEqual(themedTints(tide.map((f) => f.text).join("\n")).violet, []);
});

// ---------------------------------------------------------------- P6
function passingCase(r) {
  const scores = {};
  for (const key of RUBRIC_CRITERIA) scores[key] = { score: 3, note: "" };
  for (const key of r.shuffle(RUBRIC_CRITERIA).slice(0, r.int(0, 7))) scores[key] = { score: 2, note: "soft edge on rim" };
  return {
    expectedBuildHash: "b".repeat(64),
    expectedCaptureHash: "c".repeat(64),
    authorSession: r.pick([null, "author-1"]),
    verdict: {
      buildHash: "b".repeat(64),
      captureHash: "c".repeat(64),
      contaminated: false,
      reviewer: { model: "reviewer-model", session: "reviewer-9" },
      scores,
    },
  };
}
const MUTATIONS = [
  (c, r) => (c.expectedCaptureHash = r.pick([undefined, null, "", 0, 123, {}])),
  (c, r) => (c.expectedBuildHash = r.pick([undefined, null, ""])),
  (c, r) => (c.verdict.contaminated = r.pick([true, undefined, null, "false", 0])),
  (c) => ((c.authorSession = "same"), (c.verdict.reviewer.session = "same")),
  (c, r) => (c.verdict.reviewer = r.pick([undefined, {}, { model: "", session: "s" }, { model: "m" }])),
  (c, r) => (c.verdict.captureHash = r.pick(["d".repeat(64), undefined, null])),
  (c, r) => (c.verdict.buildHash = r.pick(["e".repeat(64), undefined, null])),
  (c, r) => (c.verdict.scores[r.pick(RUBRIC_CRITERIA)] = r.pick([0, 1, -1, 4, 2.5, NaN, "3", null, { score: 1, note: "bad" }])),
  (c, r) => (c.verdict.scores[r.pick(RUBRIC_CRITERIA)] = { score: 2, note: r.pick(["", "   ", undefined, 7]) }),
  (c) => RUBRIC_CRITERIA.slice(0, 8).forEach((k) => (c.verdict.scores[k] = { score: 2, note: "weak" })), // total 19
  (c, r) => (c.verdict.scores = r.pick([undefined, null, {}, []])),
  (c, r) => (c.verdict = r.pick([null, undefined, "PASS", [], 1])),
];
// Independent restatement of the PASS rule.
function mayPass(c) {
  const v = c.verdict;
  const str = (s) => typeof s === "string" && s.length > 0;
  if (!str(c.expectedCaptureHash) || !str(c.expectedBuildHash) || !v || typeof v !== "object") return false;
  if (v.contaminated !== false || v.buildHash !== c.expectedBuildHash || v.captureHash !== c.expectedCaptureHash) return false;
  if (!v.reviewer?.model || !v.reviewer?.session) return false;
  if (c.authorSession && v.reviewer.session === c.authorSession) return false;
  let total = 0;
  for (const key of RUBRIC_CRITERIA) {
    const e = v.scores?.[key];
    const s = typeof e === "number" ? e : e?.score;
    if (!Number.isInteger(s) || s < 2 || s > 3) return false;
    if (s < 3 && !(typeof e?.note === "string" && e.note.trim())) return false;
    total += s;
  }
  return total >= 20;
}

test("P6 verdict: PASS exactly when every honesty condition holds", () => {
  const r = prng(0x600d);
  let passes = 0;
  for (let i = 0; i < 400; i++) {
    const c = passingCase(r);
    const applied = [];
    for (let k = r.int(0, 2); k > 0; k--) {
      try {
        const m = r.int(0, MUTATIONS.length - 1);
        MUTATIONS[m](c, r);
        applied.push(m);
      } catch {
        // an earlier mutation already removed the field this one edits
      }
    }
    const res = evaluateVerdict(c);
    assert.equal(res.status === "PASS", mayPass(c), `trial ${i}, mutations ${applied}`);
    assert.equal(res.ok, res.status === "PASS");
    if (!applied.length) assert.equal(res.status, "PASS", "an untouched honest verdict must pass");
    passes += res.ok;
  }
  assert.ok(passes > 20 && passes < 380);
  for (const m of MUTATIONS) {
    for (let i = 0; i < 20; i++) {
      const c = passingCase(r);
      m(c, r);
      assert.notEqual(evaluateVerdict(c).status, "PASS", String(m));
    }
  }
  assert.equal(evaluateVerdict().status, "UNVERIFIED");
});

// A disposable tree of real runtime and effect files (plus CRLF text and a binary), safe to tamper with.
const SANDBOX_FILES = [
  "core/ctx.mjs",
  "core/report.mjs",
  "three/primitives.mjs",
  "three/stage.mjs",
  "studio/main.mjs",
  "effects/abyssal_tide/effect.mjs",
  "effects/abyssal_tide/shaders.mjs",
  "effects/abyssal_tide/brief.json",
];
let sandboxRoot;
function sandbox() {
  if (sandboxRoot) return sandboxRoot;
  const root = (sandboxRoot = path.join(temp, "root"));
  const put = (rel, content) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  };
  for (const rel of SANDBOX_FILES) put(rel, readFileSync(path.join(ROOT, rel)));
  put("review.md", readFileSync(path.join(ROOT, "review.md")));
  put("node_modules/three/package.json", '{"version":"0.182.0"}');
  put("three/crlf.mjs", "// runtime\r\n\r\nexport const e = '\u00e9';\r\n");
  put("effects/abyssal_tide/textures/t.png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 13, 10]));
  return root;
}

test("P6 build hash: any 1-bit edit to an effect, three/, core/ or studio/ file changes it", () => {
  const r = prng(0x7a3);
  const root = sandbox();
  const hash = () => computeBuildHash(root, "abyssal_tide");
  const base = hash();
  const files = Object.keys(base.entries).filter((f) => !f.includes("#"));
  assert.deepEqual(files.sort(), [...SANDBOX_FILES, "three/crlf.mjs", "effects/abyssal_tide/textures/t.png"].sort());

  // End to end on disk: one flipped bit in each file. Edits accumulate, so every
  // state must hash differently from the one before it.
  let previous = base.buildHash;
  for (const rel of files) {
    const bytes = readFileSync(path.join(root, rel));
    const at = r.int(0, bytes.length - 1);
    bytes[at] ^= 1 << r.int(0, 7);
    writeFileSync(path.join(root, rel), bytes);
    const { buildHash } = hash();
    assert.notEqual(buildHash, previous, `${rel} byte ${at} did not change the hash`);
    previous = buildHash;
  }
  assert.equal(hash().buildHash, previous, "hash is a pure function of content");

  // In memory, over every file of both real builds: any single flipped bit changes that file's entry.
  let flips = 0;
  for (const effect of EFFECTS) {
    const { entries } = computeBuildHash(ROOT, effect.id);
    for (const dir of [`effects/${effect.id}/`, "three/", "core/", "studio/"]) assert.ok(Object.keys(entries).some((f) => f.startsWith(dir)), dir);
    for (const [rel, digest] of Object.entries(entries)) {
      if (rel.includes("#")) continue;
      const original = readFileSync(path.join(ROOT, rel));
      assert.equal(hashContent(rel, original), digest);
      for (let k = 0; k < (original.length>100000?1:6); k++, flips++) {
        const at = r.int(0, original.length - 1);
        const bit = 1 << r.int(0, 7);
        original[at] ^= bit;
        assert.notEqual(hashContent(rel, original), digest, `${rel} byte ${at}`);
        original[at] ^= bit;
      }
    }
  }
  assert.ok(flips >= 200, `${flips} flips`);

  writeFileSync(path.join(root, "three/new_file.mjs"), "export {};\n");
  assert.notEqual(hash().buildHash, previous, "added file");
  previous = hash().buildHash;
  writeFileSync(path.join(root, "node_modules/three/package.json"), '{"version":"0.183.0"}');
  assert.notEqual(hash().buildHash, previous, "three.js upgrade");
});

test("P6 review bundle: source-free, provenance-checked, and a verdict dies with any later tampering", () => {
  const root = sandbox();
  const png = (name, fill) => {
    const file = path.join(temp, name);
    writeFileSync(file, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, ...fill]));
    return file;
  };
  const sheets = [png("gpu_sheet_iso.png", [1, 2, 3]), png("gpu_cameras.png", [4, 5, 6])];
  const writeVerifyReport = (overrides = {}) => {
    const reportDir = path.join(root, "out", "verify", "abyssal_tide");
    mkdirSync(reportDir, { recursive: true });
    const { buildHash } = computeBuildHash(root, "abyssal_tide");
    const sheetHashes = Object.fromEntries(sheets.map((p) => [path.basename(p), sha256Hex(readFileSync(p))]));
    const report = {
      ok: true,
      effectId: "abyssal_tide",
      buildHash,
      gpu: { ok: true, captureHash: "a".repeat(64), sheetHashes, gpuInfo: { renderer: "test-gpu" }, readability: {} },
      ...overrides,
    };
    const reportPath = path.join(reportDir, "verify_report.json");
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    return reportPath;
  };

  // Missing verify_report.json must fail provenance check before packaging.
  const bundleDir = path.join(temp, "review-out");
  assert.throws(
    () => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets }),
    /verify_report\.json/,
  );

  // Stale buildHash, failed report, wrong effectId, or mismatched PNG must all be rejected.
  writeVerifyReport({ buildHash: "0".repeat(64) });
  assert.throws(() => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets }), /Stale/);
  writeVerifyReport({ ok: false });
  assert.throws(() => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets }), /passing GPU/);
  writeVerifyReport({ effectId: "astra_meteor" });
  assert.throws(() => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets }), /effectId mismatch/);
  writeVerifyReport({ gpu: { ok: true, sheetHashes: { "gpu_sheet_iso.png": "f".repeat(64), "gpu_cameras.png": "f".repeat(64) } } });
  assert.throws(() => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets }), /provenance hash/);

  writeVerifyReport();
  const bundle = createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir, gpuSheets: sheets });

  const listed = readdirSync(bundleDir, { recursive: true }).map(String);
  assert.deepEqual(listed.sort(), ["brief.json", "gpu_cameras.png", "gpu_sheet_iso.png", "manifest.json", "review.md", "verdict.template.json"]);
  for (const name of listed) {
    assert.doesNotMatch(name, /\.(mjs|js|glsl|vert|frag)$/i);
    assert.doesNotMatch(readFileSync(path.join(bundleDir, name), "latin1"), /createEffect\s*\(|gl_FragColor|gl_Position/, name);
  }

  // Source can never be smuggled in as a "sheet", and the bundle can never land inside hashed code.
  const disguised = path.join(temp, "effect.png");
  cpSync(path.join(root, "effects/abyssal_tide/effect.mjs"), disguised);
  const make = (over) => () => createReviewBundle({ rootDir: root, effectId: "abyssal_tide", bundleDir: path.join(temp, "rejected"), gpuSheets: sheets, ...over });
  assert.throws(make({ gpuSheets: [path.join(root, "effects/abyssal_tide/effect.mjs")] }), /PNG/);
  assert.throws(make({ gpuSheets: [disguised] }), /PNG/);
  assert.throws(make({ refComparisonPath: disguised }), /PNG/);
  assert.throws(make({ gpuSheets: [] }), /Real GPU capture/);
  assert.throws(make({ gpuSheets: [path.join(temp, "missing.png")] }), /Real GPU capture/);
  assert.throws(make({ gpuSheets: [sheets[0], sheets[0]] }), /unique/);
  for (const inside of ["effects/abyssal_tide/review", "three", "core/x", "studio/y"]) {
    assert.throws(make({ bundleDir: path.join(root, inside) }), /outside/);
  }

  const check = () => verifyBundleVerdict({ rootDir: root, effectId: "abyssal_tide", bundleDir, authorSession: "author-1" });
  assert.equal(check().status, "UNVERIFIED", "no verdict yet");
  const verdict = JSON.parse(readFileSync(path.join(bundleDir, "verdict.template.json"), "utf8"));
  for (const key of RUBRIC_CRITERIA) verdict.scores[key] = { score: 3, note: "" };
  verdict.reviewer = { model: "reviewer-model", session: "reviewer-9" };
  writeFileSync(path.join(bundleDir, "verdict.json"), JSON.stringify(verdict));
  assert.equal(check().status, "PASS");
  assert.equal(bundle.captureHash, verdict.captureHash);

  const tamper = (file) => {
    const original = readFileSync(file);
    const edited = Buffer.from(original);
    edited[edited.length - 1] ^= 1;
    writeFileSync(file, edited);
    assert.notEqual(check().status, "PASS", `verdict survived tampering with ${path.basename(file)}`);
    writeFileSync(file, original);
    assert.equal(check().status, "PASS");
  };
  tamper(path.join(bundleDir, "gpu_sheet_iso.png"));
  tamper(path.join(root, "effects/abyssal_tide/shaders.mjs"));
  tamper(path.join(root, "three/primitives.mjs"));
  tamper(path.join(root, "core/ctx.mjs"));
  rmSync(path.join(bundleDir, "gpu_cameras.png"));
  assert.notEqual(check().status, "PASS", "verdict survived a deleted capture");
});

// ---------------------------------------------------------------- P7
for (const effect of EFFECTS) {
  test(`P7 createHostEffect adds only the effect to a bare scene and removes it cleanly: ${effect.id}`, () => {
    const r = prng(0x4057);
    const scene = new T.Scene();
    const assets = borrowedAssets();
    const host = createHostEffect(effect.create, { scene, seed: 11, ...assets });

    // Identity checks: a deep diff of a scene graph is pathologically slow when it fails.
    const onlyEffect = () => scene.children.length === 1 && scene.children[0] === host.group;
    assert.ok(onlyEffect(), "the host scene must contain exactly the effect group");
    assert.equal(scene.background, null);
    scene.traverse((node) => {
      assert.ok(!node.isLight && !node.isCamera, "host scene received a demo light or camera");
      for (const m of node.material ? [node.material].flat() : []) assert.ok(!m.isMeshStandardMaterial, "demo knight/arena material in host scene");
    });
    assert.deepEqual(host.group.children.map((c) => c.name), host.layers.map((l) => l.id));

    const camera = new T.PerspectiveCamera();
    for (const n of [0, 1, 3, 16, 64, 128, ...Array.from({ length: 20 }, () => r.int(0, 128))]) {
      const reaction = r.pick(REACTIONS);
      const t = r.float(0, effect.brief.duration);
      const state = host.sample(t, { victims: n, reaction, camera });
      assert.equal(firstNonFinite(host.group), null, `n=${n} ${reaction} t=${t}`);
      assert.equal(instancedOverflow(host.group), null, `n=${n} ${reaction} t=${t}`);
      assert.ok(Array.isArray(state.lights));
    }
    host.sample(effect.brief.impactSec, { victims: 128, reaction: "barrier_break" });
    assert.ok(drawables(host.group).length > 0);
    assert.ok(onlyEffect(), "sampling must not add nodes to the host scene");

    const borrowed = [assets.depthTexture];
    const counts = countDisposals(new Set([...reachableResources(host.group), ...borrowed]));
    host.dispose();
    host.dispose();
    assert.equal(scene.children.length, 0);
    assert.equal(host.resources.stats().alive.total, 0);
    for (const [resource, n] of counts) assert.equal(n, borrowed.includes(resource) ? 0 : 1);
  });
}

for (const effect of EFFECTS) {
  test(`P8 host units, light cues, exposure and decals survive seeks: ${effect.id}`, () => {
    const { brief } = effect;
    const host = createHostEffect(effect.create, {
      scene: new T.Scene(), metersPerUnit: 1.5, exposure: 0.5, decalOpacity: 0.25,
      casterTip: { x: 1, y: -4, z: 2 },
    });
    const get = (name) => host.group.getObjectByName(name);
    const ring = get("boundary");
    const floor = get("crater") ?? get("coolingCrater") ?? get("floor_caustics");
    const base = host.sample(brief.impactSec);
    assert.equal(base.hitbox.radius, brief.hitboxRadius * 1.5);
    assert.equal(ring.getWorldScale(new T.Vector3()).x, base.hitbox.radius);
    assert.ok(base.lights.length);
    for (const radius of [1.85, 1.93, 2.37]) {
      const inputs = { hitboxRadius: radius, worldScale: 0.8, exposure: 2, decalOpacity: 1 };
      const state = host.sample(brief.impactSec, inputs);
      assert.equal(state.hitbox.radius, radius);
      assert.ok(Math.abs(ring.getWorldScale(new T.Vector3()).x-radius)<1e-10);
      assert.equal(state.lights[0].intensity, base.lights[0].intensity * 4);
      assert.ok(Math.abs(state.lights[0].distance / base.lights[0].distance - (effect.id==="elara_fireball"?radius/base.hitbox.radius:0.8/1.5)) < 1e-10);
      host.sample(1.34, inputs);
      const opacity = floor.material.uniforms.opacity.value;
      const scale = floor.getWorldScale(new T.Vector3()).x/inputs.worldScale;
      assert.ok(opacity > 0);
      assert.equal(floor.material.uniforms.uExposure.value, 2);
      host.sample(1.34, { hitboxRadius: radius * 2 });
      assert.ok(Math.abs(floor.getWorldScale(new T.Vector3()).x-scale*inputs.worldScale*2)<1e-6);
      assert.equal(floor.material.uniforms.opacity.value, opacity / 4);
      host.sample(1.34, { decalOpacity: -1 });
      assert.equal(floor.material.uniforms.opacity.value, 0);
      for (const t of [...brief.beats, ...host.layers.flatMap(l => [l.start, l.end])]) {
        const sample = host.sample(t, inputs);
        for (const light of sample.lights) {
          assert.ok(Number.isFinite(light.intensity) && light.intensity >= 0);
          assert.ok(Number.isFinite(light.distance) && light.distance > 0);
          for (const xyz of [light.position, light.color]) {
            assert.equal(xyz.length, 3);
            assert.ok(xyz.every(Number.isFinite));
          }
        }
        assert.equal(firstNonFinite(host.group), null);
        const digest = snapshot(host.group);
        host.sample(1.34, { worldScale: NaN, hitboxRadius: Infinity, exposure: 0, decalOpacity: NaN });
        assert.equal(firstNonFinite(host.group), null);
        assert.equal(observable(host.sample(t, inputs)), observable(sample));
        assert.equal(snapshot(host.group), digest);
      }
    }
    host.dispose();
  });


  test(`P9 active beat budgets including instanced shards: ${effect.id}`, () => {
    const { fx } = createInstance(effect);
    for (const reaction of effect.id === "abyssal_tide" ? REACTIONS : ["hit"]) for (const t of effect.brief.beats) {
      let calls;
      for (let victims = 1; victims <= 128; victims++) {
        fx.sample(t, { victims, reaction });
        const active = drawables(fx.group);
        const triangles = active.reduce((total, m) => {
          if (!m.isMesh) return total;
          const g = m.geometry;
          return total + (g.index ?? g.attributes.position).count / 3 * (m.isInstancedMesh ? m.count : g.instanceCount??1);
        }, 0);
        assert.equal(active.length, calls ??= active.length);
        assert.equal(fx.getStats().activeTriangles,triangles);
        assert.equal(fx.getStats().activeDraws,calls);
        assert.ok(calls <= 8 && triangles <= (effect.id==="elara_fireball"?5146:effect.id==="abyssal_tide"?4500:3600), JSON.stringify({ t, reaction, victims, calls, triangles }));
      }
    }
    fx.dispose();
  });
}

for (const effect of EFFECTS) {
  test(`P10 LOD switching reuses buffers and monotonically reduces work: ${effect.id}`, () => {
    const {fx,ctx} = createInstance(effect);
    for (const t of effect.brief.beats) {
      const input = { victims:128, reaction:"barrier_break" };
      fx.sample(t,input);
      const assets = [...reachableResources(fx.group)];
      const buffers = assets.filter(r => r.isInstancedMesh).map(m => m.instanceMatrix);
      const attributes=assets.filter(g=>g.isInstancedBufferGeometry).flatMap(g=>Object.values(g.attributes));
      const arrays=attributes.map(a=>a.array);
      const states = [];
      for (const level of [0,1,2,3,0,3,1,0]) {
        fx.setLOD(level);
        const paused = snapshot(fx.group);
        fx.sample(t,input);
        assert.equal(snapshot(fx.group),paused);
        const stats = fx.getStats();
        assert.equal(stats.lod,level);
        assert.equal(firstNonFinite(fx.group),null);
        const current = [...reachableResources(fx.group)];
        assert.equal(current.length,assets.length);
        current.forEach((r,i) => assert.equal(r,assets[i]));
        current.filter(r => r.isInstancedMesh).forEach((m,i) => assert.equal(m.instanceMatrix,buffers[i]));
        current.filter(g=>g.isInstancedBufferGeometry).flatMap(g=>Object.values(g.attributes)).forEach((attr,i)=>{
          assert.equal(attr,attributes[i]);
          assert.equal(attr.array,arrays[i]);
        });
        const state = {stats, digest:snapshot(fx.group)};
        if (states[level]) assert.deepEqual(state,states[level]);
        states[level] = state;
        if (level) for (const key of ["activeDraws","activeTriangles","raymarchSteps","lobes","instances"])
          assert.ok(stats[key] <= states[level-1].stats[key],key);
      }
    }
    fx.dispose();
    assert.equal(ctx.resources.stats().alive.total,0);
  });
  test(`P11 both host palettes remain finite and seekable: ${effect.id}`, () => {
    for (const colorSpace of ["srgb","linear"]) {
      const host = createHostEffect(effect.create,{scene:new T.Scene(),colorSpace,lod:2});
      for (const t of effect.brief.beats) {
        const state = host.sample(t);
        assert.equal(host.getStats().lod,2);
        assert.equal(firstNonFinite(host.group),null);
        for (const l of state.lights) assert.ok([...l.color,...l.position,l.distance,l.intensity].every(Number.isFinite));
        const digest = snapshot(host.group);
        host.sample(0);
        assert.equal(observable(host.sample(t)),observable(state));
        assert.equal(snapshot(host.group),digest);
      }
      host.dispose();
    }
  });
}

test("Every batch uses its own keyed RNG without shifted prefixes",()=>{
  for(const [i,expected] of [
    [0,["crust","rocks","dust","needles"]],
    [1,["foam","spray"]],
    [2,["Filaments","SPARK","Ejecta","SPIKE","SMOKE","furnace","flame:v0","eddies"]]
  ]){
    const ctx=createEffectContext({seed:7919}),keys=new Set(),rng=ctx.rng;
    ctx.rng=key=>{keys.add(key);return rng(key)};
    const fx=EFFECTS[i].create(ctx);
    fx.sample(1,{victims:3});
    const used=new Set();
    for(const key of expected){
      assert.ok(keys.has(key),key);
      const draw=rng(key);
      for(let j=0;j<4096;j++){
        const value=draw();
        assert.ok(!used.has(value),key+" repeats an earlier batch");
        used.add(value);
      }
    }
    const values=new Set();
    for(const m of fx.group.children){
      const a=m.geometry.attributes.aSeed??m.geometry.attributes.rnd;
      if(!a)continue;
      for(let j=0;j<Math.min(a.array.length-3,96);j++){
        const tuple=a.array.subarray(j,j+4).join();
        assert.ok(!values.has(tuple),m.name);
        values.add(tuple);
      }
    }
    fx.dispose();
  }
});

test("Paused LOD changes retain a normalized snapshot and the last live tip",()=>{
  for(const effect of EFFECTS){
    const {fx}=createInstance(effect);
    const input={victims:[{id:"a",reaction:"guard",position:[2,0,1]}],target:[1,0,0],layerOverrides:{mute:[]}};
    const saved=structuredClone(input),tip=[5,3,5], t=effect===EFFECTS[0]?.2:1.2;
    fx.sample(t,input).onTip?.(tip);
    input.target[0]=6;
    input.victims[0].position[1]=4;
    input.victims.length=0;
    input.layerOverrides.mute.push(...fx.layers.map(x=>x.id));
    tip[0]=8;
    fx.setLOD(3);fx.setLOD(2);
    const paused=snapshot(fx.group);
    fx.sample(t,saved).onTip?.([5,3,5]);
    assert.equal(snapshot(fx.group),paused);
    fx.dispose();
  }
});

test("Fireball leaves unchanged anchor and seed buffers clean",()=>{
  const {fx}=createInstance(EFFECTS[2]);
  const a=fx.group.getObjectByName("flames").geometry.attributes;
  const versions=()=>[a.anchor.version,a.aSeed.version];
  fx.sample(1,{victims:128});
  const old=versions();
  fx.sample(1.1,{victims:128});
  assert.deepEqual(versions(),old);
  fx.setLOD(2);
  assert.notDeepEqual(versions(),old);
  fx.dispose();
});

test("Effects emit no Three.js warnings during creation, LOD switching or disposal",t=>{
  const warn=t.mock.method(console,"warn",()=>{});
  for(const effect of EFFECTS)for(const colorSpace of ["srgb","linear"]){
    const {fx}=createInstance(effect,{colorSpace});
    for(const beat of effect.brief.beats)fx.sample(beat);
    fx.setLOD(3);
    fx.dispose();
  }
  assert.deepEqual(warn.mock.calls,[]);
});

test("Browser exiting before CDP startup leaves no profile",async()=>{
  const profiles=()=>readdirSync(tmpdir()).filter(f=>f.startsWith("vfxi2vcraft-cdp-"));
  const before=new Set(profiles());
  await assert.rejects(openCaptureSession("about:blank",{browserPath:process.execPath,browserArgs:["-e","process.exit(0)","--"],timeoutMs:3000}),/exited before CDP/);
  assert.deepEqual(profiles().filter(p=>!before.has(p)),[]);
});

test("Stress counts instanced buffer geometry and catches a short attribute",()=>{
  for(const e of EFFECTS){
    const result=runStress(e.brief,e.create);
    assert.ok(result.peakInstances>0);
    assert.equal(result.leakedResources,0);
    assert.ok(result.budgets.every(b=>b.maxDraws<=8&&(e!==EFFECTS[1]||b.maxTriangles<=4500)));
  }
  const e=EFFECTS[2];
  assert.throws(()=>runStress(e.brief,ctx=>{
    const fx=e.create(ctx);
    fx.group.getObjectByName("filaments").geometry.attributes.aSeed.count=1;
    return fx;
  }),/overflow/);
});

test("Hosts with incompatible depth encoding fail before attachment",()=>{
  for(const key of ["reversedDepthBuffer","logarithmicDepthBuffer"]){
    const scene=new T.Scene();
    assert.throws(()=>createHostEffect(EFFECTS[0].create,{scene,renderer:{capabilities:{[key]:true}}}),/standard WebGL depth/);
    assert.equal(scene.children.length,0);
  }
});

test("Package exports resolve effects, cast helpers, and host adapter", async () => {
  const core = await import("vfxi2vcraft");
  const stage = await import("vfxi2vcraft/three");
  const castMod = await import("vfxi2vcraft/cast");
  const castPathMod = await import("vfxi2vcraft/three/cast.mjs");
  const fb = await import("vfxi2vcraft/effects/elara_fireball");
  const fbPath = await import("vfxi2vcraft/effects/elara_fireball/effect.mjs");
  const mt = await import("vfxi2vcraft/effects/astra_meteor");
  const td = await import("vfxi2vcraft/effects/abyssal_tide");
  assert.equal(typeof core.createEffectContext, "function");
  assert.equal(typeof stage.createHostEffect, "function");
  assert.equal(typeof castMod.cast, "function");
  assert.equal(castMod.boxRay, castPathMod.boxRay);
  assert.equal(fb.createEffect, fbPath.createEffect);
  assert.equal(typeof mt.createEffect, "function");
  assert.equal(typeof td.createEffect, "function");
});

test("Three-victim formation translates with target and Vector3 actor records normalize cleanly", () => {
  const translated = resolveActors({ target: [100, 5, 100], victims: 3 });
  const omitted = resolveActors({ target: [100, 5, 100] });
  assert.deepEqual(translated.victims, omitted.victims);
  assert.deepEqual(
    translated.victims.map((v) => v.position.map((x) => Math.round(x * 100) / 100)),
    [
      [99.35, 5, 98.88],
      [99.9, 5, 101.08],
      [101.28, 5, 99.82],
    ],
  );
  const v3 = resolveActors({
    caster: new T.Vector3(-10, 2, 4),
    target: new T.Vector3(20, 5, 30),
    victims: [
      { id: "hero", position: new T.Vector3(1, 2, 3) },
      { id: "ally", pos: new T.Vector3(4, 5, 6), reaction: "guard" },
    ],
  });
  assert.deepEqual(v3.caster, [-10, 2, 4]);
  assert.deepEqual(v3.target, [20, 5, 30]);
  assert.deepEqual(v3.victims, [
    { id: "ally", position: [4, 5, 6], reaction: "guard" },
    { id: "hero", position: [1, 2, 3], reaction: "hit" },
  ]);
  for (const effect of EFFECTS) {
    const { fx } = createInstance(effect);
    const cues = fx.sample(effect.brief.impactSec, {
      target: new T.Vector3(100, 5, 100),
      victims: [{ id: "hero", position: new T.Vector3(101, 5, 102) }],
    });
    assert.deepEqual(cues.actors.target, [100, 5, 100]);
    assert.deepEqual(cues.actors.victims[0].position, [101, 5, 102]);
    assert.equal(firstNonFinite(fx.group), null);
    fx.dispose();
  }
});

test("Returned cues cannot corrupt paused LOD replay and stale onTip callbacks are ignored", () => {
  const { fx: fb } = createInstance(EFFECTS[2]);
  const cues = fb.sample(0.84, { target: [20, 0, 30], victims: [{ id: "a", position: [21, 0, 31] }] });
  cues.actors.target[0] += 3;
  cues.actors.victims[0].position[2] += 9;
  fb.setLOD(2);
  assert.deepEqual(fb.group.position.toArray(), [20, 0, 30]);
  fb.dispose();

  const { fx: mt } = createInstance(EFFECTS[0]);
  const early = mt.sample(0.16);
  mt.sample(1.07);
  const glyphs = mt.group.getObjectByName("glyphs").geometry.attributes.startPos;
  const before = [glyphs.getX(0), glyphs.getY(0), glyphs.getZ(0)];
  early.onTip([44, 5, 10]);
  assert.deepEqual([glyphs.getX(0), glyphs.getY(0), glyphs.getZ(0)], before);
  mt.dispose();
});

test("Stress enforces draw and triangle budgets throughout the 10 ms sweep", () => {
  const baseBrief = EFFECTS[0].brief;
  const synthetic = (ctx) => {
    const group = new T.Group();
    const geom = ctx.resources.track(new T.PlaneGeometry(1, 1));
    const mat = ctx.resources.track(new T.MeshBasicMaterial());
    const meshes = Array.from({ length: 9 }, (_, i) => {
      const m = new T.Mesh(geom, mat);
      m.name = "m" + i;
      group.add(m);
      return m;
    });
    const layers = meshes.map((m) => ({ id: m.name, start: 0, end: baseBrief.duration }));
    return {
      group,
      layers,
      setLOD() {},
      sample(t) {
        const spike = t >= 0.09 && t <= 0.12;
        meshes.forEach((m, i) => {
          m.visible = spike || i < 4;
        });
        return { lights: [], hitbox: null };
      },
      getStats() {
        const activeDraws = meshes.filter((m) => m.visible).length;
        return { lod: 0, activeDraws, activeTriangles: activeDraws * 2, instances: 0, raymarchSteps: 0, lobes: 0 };
      },
      dispose() {
        ctx.resources.dispose();
      },
    };
  };
  assert.throws(() => runStress(baseBrief, synthetic), /Draw budget exceeded during sweep/);
  assert.throws(
    () => runStress({ ...baseBrief, budgets: { maxDraws: 12, maxTriangles: 10 } }, synthetic),
    /Triangle budget exceeded during sweep/,
  );
  // Fractional durations must include the final 10 ms step strictly before duration.
  const tailBrief = { ...baseBrief, duration: 2.704 };
  const tailSpike = (ctx) => {
    const fx = synthetic(ctx);
    const origSample = fx.sample;
    fx.sample = (t) => {
      origSample(t);
      const spike = Math.abs(t - 2.7) < 1e-6;
      fx.group.children.forEach((m, i) => {
        m.visible = spike || i < 4;
      });
      return { lights: [], hitbox: null };
    };
    return fx;
  };
  assert.throws(() => runStress(tailBrief, tailSpike), /Draw budget exceeded during sweep/);
});

test("Host palette overrides propagate into effects", () => {
  const scene = new T.Scene();
  const host = createHostEffect(EFFECTS[2].create, { scene, palette: { gold: 0x112233 } });
  const gold = host.group.getObjectByName("pyroclast").material.uniforms.gold.value;
  assert.equal(gold.getHex(), 0x112233);
  host.dispose();
});
