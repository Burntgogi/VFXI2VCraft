// Capability-injected effect context: deterministic PRNG, safe time math,
// actor layout, Solo/Mute layer algebra, and strict GPU resource tracking.

export const LCG_A = 1664525;
export const LCG_C = 1013904223;

// NaN-absorbing: clamp(NaN, lo, hi) === lo, so the range is always [lo, hi].
export const clamp = (v, lo, hi) => (v >= lo ? (v <= hi ? v : hi) : lo);
export const smoothstep = (e0, e1, x) => {
  if (e1 <= e0) return x >= e1 ? 1 : 0;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
// Safe normalized phase fraction: never returns NaN/Infinity even if end <= start.
// Non-finite input is outside every phase (-1), never "active at u = 0".
export function phaseU(t, start, end) {
  if (!Number.isFinite(t) || !Number.isFinite(start) || !Number.isFinite(end)) return -1;
  if (t < start || t > end) return -1;
  const span = end - start;
  if (span <= 1e-9) return 1;
  return clamp((t - start) / span, 0, 1);
}

// 32-bit LCG (exact golden-compatible with v1.0).
export function lcgUint32(state) {
  return (Math.imul(state >>> 0, LCG_A) + LCG_C) >>> 0;
}

export function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = lcgUint32(s);
    return s / 4294967296;
  };
}

export function jumpGenerator(seed, steps) {
  let accMul = 1;
  let accAdd = 0;
  let curMul = LCG_A;
  let curAdd = LCG_C;
  let n = Math.max(0, Math.floor(steps)) >>> 0;
  while (n > 0) {
    if (n & 1) {
      accMul = Math.imul(accMul, curMul) >>> 0;
      accAdd = (Math.imul(accAdd, curMul) + curAdd) >>> 0;
    }
    curAdd = Math.imul(curMul + 1, curAdd) >>> 0;
    curMul = Math.imul(curMul, curMul) >>> 0;
    n >>>= 1;
  }
  return (Math.imul(seed >>> 0, accMul) + accAdd) >>> 0;
}

export function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// Deterministic stream seed derived from baseSeed + arbitrary string/number keys.
export function keyedSeed(baseSeed, ...keys) {
  let h = fnv1a32(keys.map(String).join("\u001f"), (baseSeed >>> 0) ^ 0x9e3779b9);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export function hash3(ix, iy, iz, seed = 0) {
  let h =
    (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(iz | 0, 2147483647) + (seed | 0)) >>>
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Exact Solo/Mute boolean algebra: V(L, S, M) = (S != empty ? L ∩ S : L) \ M.
export function resolveVisibleLayers(layers, { solo = [], mute = [] } = {}) {
  const soloSet = new Set(solo);
  const muteSet = new Set(mute);
  const visible = new Set();
  for (const layer of layers) {
    const id = typeof layer === "string" ? layer : layer.id;
    if (muteSet.has(id)) continue;
    if (soloSet.size > 0 && !soloSet.has(id)) continue;
    visible.add(id);
  }
  return visible;
}

const posOf = (a, fallback) =>
  a?.position ?? a?.pos ?? (Array.isArray(a) || (a && typeof a === "object" && "x" in a) ? a : fallback);

// Default clean 3-knight triangle matching locked showcase framing around [1, 0, 0].
export const DEFAULT_FORMATION_3 = Object.freeze([
  Object.freeze({ id: "v0", position: Object.freeze([0.35, 0, -1.12]) }),
  Object.freeze({ id: "v1", position: Object.freeze([0.9, 0, 1.08]) }),
  Object.freeze({ id: "v2", position: Object.freeze([2.28, 0, -0.18]) }),
]);

function toTriple(p) {
  if (Array.isArray(p)) return p.length >= 3 ? [p[0], p[1], p[2]] : [NaN, NaN, NaN];
  if (p && typeof p === "object" && "x" in p) return [p.x, p.y, p.z];
  return [NaN, NaN, NaN];
}

function finitePosition(p, label) {
  const xyz = toTriple(p);
  if (!xyz.every(Number.isFinite)) throw new RangeError(`Expected finite [x, y, z] for ${label}, got [${xyz}]`);
  return xyz;
}

// Numeric formations always use the same lexicographic ID order and spiral.
// Cache only the template. Callers own their resolved positions.
const formations = new Map([[3, DEFAULT_FORMATION_3]]);
function formation(n) {
  if (!formations.has(n)) {
    const ids = Array.from({ length: n }, (_, i) => "v" + i).sort();
    formations.set(
      n,
      ids.map((id, i) => ({ id, position: offset(i) })),
    );
  }
  return formations.get(n);
}
function offset(i) {
  const a = i * 2.399963229728653,
    r = 0.78 * Math.sqrt(i);
  return [Math.cos(a) * r, 0, Math.sin(a) * r];
}
export function resolveActors(inputs = {}) {
  const caster = finitePosition(posOf(inputs.caster, [-2.3, 0, 0]), "caster");
  const target = finitePosition(posOf(inputs.target, [1.0, 0, 0]), "target");
  const raw = inputs.victims ?? 3;
  if (!Array.isArray(raw) && (!Number.isInteger(raw) || raw < 0 || raw > 128)) {
    throw new RangeError(`Expected 0..128 victims, got ${raw}`);
  }
  const casterTip =
    inputs.casterTip == null
      ? undefined
      : resolveTip(inputs.casterTip, caster, positive(inputs.worldScale, positive(inputs.metersPerUnit, 1)));
  if (typeof raw === "number") {
    const reaction = inputs.reaction ?? "hit";
    const defaultTarget = target[0] === 1 && target[1] === 0 && target[2] === 0;
    const victims = formation(raw).map(({ id, position: p }) => ({
      id,
      reaction,
      position:
        raw === 3
          ? defaultTarget
            ? [...p]
            : [target[0] + p[0] - 1, target[1] + p[1], target[2] + p[2]]
          : [target[0] + p[0], target[1], target[2] + p[2]],
    }));
    return { caster, target, victims, casterTip };
  }
  const list = raw;
  if (list.length > 128) throw new RangeError(`Maximum 128 victims, got ${list.length}`);
  const victims = list
    .map((v, i) => ({
      id: String(v.id ?? i),
      position: posOf(v, null) ? finitePosition(posOf(v, null), `victim ${v.id ?? i}`) : null,
      reaction: v.reaction ?? inputs.reaction ?? "hit",
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (let i = 0; i < victims.length; i++) {
    if (i > 0 && victims[i - 1].id === victims[i].id) {
      throw new RangeError(`Duplicate victim id: ${victims[i].id}`);
    }
    if (!victims[i].position) {
      const p = offset(i);
      victims[i].position = [target[0] + p[0], target[1], target[2] + p[2]];
    }
  }
  return { caster, target, victims, casterTip };
}

export function resolveTip(tip, caster, worldScale = 1) {
  const p = finitePosition(posOf(tip, []), "casterTip");
  p[1] = Math.max(caster[1] + 0.35 * worldScale, p[1]);
  return p;
}

const positive = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);
const opacity = (v, fallback) => (Number.isFinite(v) ? clamp(v, 0, 1) : fallback);

// Actor coordinates and explicit radii are already in host world units.
export function effectFrame(ctx, inputs = {}, authoredRadius) {
  const worldScale = positive(inputs.worldScale, positive(inputs.metersPerUnit, ctx.worldScale));
  const hitboxRadius = positive(inputs.hitboxRadius, ctx.hitboxRadius ?? authoredRadius * worldScale);
  return {
    layerOverrides: inputs.layerOverrides,
    ...resolveActors({ ...inputs, worldScale, casterTip: inputs.casterTip ?? ctx.casterTip }),
    worldScale,
    hitboxRadius,
    exposure: positive(inputs.exposure, ctx.exposure),
    decalOpacity: opacity(inputs.decalOpacity, ctx.decalOpacity),
  };
}

// Strict GPU resource tracker: every geometry/material/texture/renderTarget created
// via ctx.resources is tracked and disposed exactly once; borrowed assets are protected.
export function createResourceTracker() {
  const owned = new Set();
  const borrowed = new Set();
  const disposed = new Set();

  function classify(obj) {
    if (!obj || typeof obj !== "object") return "other";
    if (obj.isBufferGeometry) return "geometry";
    if (obj.isMaterial) return "material";
    if (obj.isWebGLRenderTarget) return "renderTarget";
    if (obj.isTexture) return "texture";
    return "other";
  }

  function borrow(obj) {
    if (obj && typeof obj === "object") borrowed.add(obj);
    return obj;
  }

  function track(obj) {
    if (!obj || typeof obj !== "object" || borrowed.has(obj)) return obj;
    if (typeof obj.dispose === "function") owned.add(obj);
    if (obj.geometry && typeof obj.geometry.dispose === "function" && !borrowed.has(obj.geometry)) {
      owned.add(obj.geometry);
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && typeof m.dispose === "function" && !borrowed.has(m)) owned.add(m);
      }
    }
    return obj;
  }

  function trackTree(root) {
    if (!root) return root;
    if (typeof root.traverse === "function") {
      root.traverse((node) => track(node));
    } else {
      track(root);
    }
    return root;
  }

  function dispose() {
    let count = 0;
    for (const res of owned) {
      if (borrowed.has(res) || disposed.has(res)) continue;
      if (typeof res.dispose === "function") {
        res.dispose();
        disposed.add(res);
        count++;
      }
    }
    owned.clear();
    return count;
  }

  function stats() {
    const alive = { total: 0, geometry: 0, material: 0, texture: 0, renderTarget: 0, other: 0 };
    for (const res of owned) {
      if (borrowed.has(res) || disposed.has(res)) continue;
      alive.total++;
      alive[classify(res)]++;
    }
    return { alive, disposedCount: disposed.size, borrowedCount: borrowed.size };
  }

  return { track, trackTree, borrow, dispose, stats };
}

export const clampLOD = (level) => Math.min(3, Math.max(0, Math.floor(Number(level) || 0)));

export function createEffectContext({
  lod = 0,
  colorSpace = "srgb",
  seed = 2049,
  depthTexture = null,
  metersPerUnit = 1,
  worldScale,
  hitboxRadius,
  casterTip,
  exposure,
  decalOpacity,
  palette,
} = {}) {
  const resources = createResourceTracker();
  if (depthTexture) resources.borrow(depthTexture);

  return {
    seed: seed >>> 0,
    lod: clampLOD(lod),
    colorSpace: colorSpace === "linear" ? "linear" : "srgb",
    worldScale: positive(worldScale, positive(metersPerUnit, 1)),
    hitboxRadius: positive(hitboxRadius, undefined),
    casterTip,
    exposure: positive(exposure, 1),
    decalOpacity: opacity(decalOpacity, 1),
    palette: palette && typeof palette === "object" && !Array.isArray(palette) ? { ...palette } : undefined,
    depthTexture,
    resources,
    rng: (streamKey) => lcg(keyedSeed(seed >>> 0, streamKey)),
    phaseU,
    clamp,
    smoothstep,
    resolveActors,
    resolveVisibleLayers,
  };
}
