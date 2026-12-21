// Shared generators and scene probes for the property and invariant suites.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as T from "three";
import { createEffectContext, resolveActors } from "../core/ctx.mjs";
import { createEffect as createMeteor } from "../effects/astra_meteor/effect.mjs";
import { createEffect as createTide } from "../effects/abyssal_tide/effect.mjs";

import { createEffect as createFireball } from "../effects/elara_fireball/effect.mjs";
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REACTIONS = ["hit", "guard", "barrier_break", "evade"];
const brief = (id) => JSON.parse(readFileSync(path.join(ROOT, "effects", id, "brief.json"), "utf8"));
export const EFFECTS = [
  { id: "astra_meteor", create: createMeteor, brief: brief("astra_meteor") },
  { id: "abyssal_tide", create: createTide, brief: brief("abyssal_tide") },
  { id: "elara_fireball", create: createFireball, brief: brief("elara_fireball") },
];

// Seeded test-case generator (mulberry32); every failure is reproducible from its seed.
export function prng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.float = (lo, hi) => lo + next() * (hi - lo);
  next.pick = (list) => list[next.int(0, list.length - 1)];
  next.shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = next.int(0, i);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return next;
}

// n victims with unique ids, mixed reactions, and a mix of explicit and auto positions.
export function randomVictims(r, n, reaction = null) {
  const ids = r.shuffle(Array.from({ length: n }, (_, i) => "k" + (i * 7 + 3)));
  return ids.map((id) => ({
    id,
    reaction: reaction ?? r.pick(REACTIONS),
    ...(r() < 0.6 ? { position: [r.float(-3, 4), 0, r.float(-3, 3)] } : {}),
  }));
}

export function borrowedAssets() {
  return { depthTexture: new T.DepthTexture(4, 4) };
}

export function createInstance(effect, options = {}) {
  const ctx = createEffectContext({ seed: effect.brief.seed, ...options });
  return { ctx, fx: effect.create(ctx) };
}

export const frame = (inputs = {}) => ({ ...inputs, ...resolveActors(inputs) });

// Objects the renderer would actually draw: visible through every ancestor and non-empty.
export function drawables(group) {
  const out = [];
  (function walk(node) {
    if (!node.visible) return;
    if ((node.isMesh || node.isLine || node.isPoints) && !(node.isInstancedMesh && node.count === 0)) out.push(node);
    node.children.forEach(walk);
  })(group);
  return out;
}

const pathOf = (node, root) => {
  const parts = [];
  for (let n = node; n !== root; n = n.parent) parts.unshift(n.name || n.parent.children.indexOf(n));
  return parts.join("/");
};

const materialsOf = (node) => (Array.isArray(node.material) ? node.material : [node.material]);

function uniformNumbers(material) {
  const out = [];
  for (const key of Object.keys(material.uniforms ?? {}).sort()) {
    const v = material.uniforms[key].value;
    if (typeof v === "number" || typeof v === "boolean") out.push([key, [+v]]);
    else if (v?.isColor || v?.isVector2 || v?.isVector3) out.push([key, v.toArray()]);
    else if (Array.isArray(v) && v.every(p => p?.isVector4)) out.push([key, v.flatMap(p => p.toArray())]);
    else if (v?.isMatrix4) out.push([key, v.elements]);
  }
  if (material.color?.isColor) out.push(["color", material.color.toArray()]);
  out.push(["opacity", [material.opacity]]);
  return out;
}

// Every number that reaches the GPU for one drawable, in a stable order.
function renderState(node) {
  const g = node.geometry;
  const blocks = [["matrixWorld", node.matrixWorld.elements]];
  if (node.isInstancedMesh) {
    blocks.push(["instanceMatrix", node.instanceMatrix.array.subarray(0, node.count * 16)]);
    for (const [name, attr] of Object.entries(g.attributes)) {
      if (attr.isInstancedBufferAttribute) blocks.push([name, attr.array.subarray(0, node.count * attr.itemSize)]);
    }
  } else if (g.isInstancedBufferGeometry) {
    blocks.push(["instances",[g.instanceCount]]);
    for(const [key,attr] of Object.entries(g.attributes))
      if(attr.isInstancedBufferAttribute) blocks.push([key,attr.array.subarray(0,g.instanceCount*attr.itemSize)]);
  } else if (node.isLine) {
    const n = Math.min(g.drawRange.count, g.attributes.position.count);
    for (const [name, attr] of Object.entries(g.attributes)) blocks.push([name, attr.array.subarray(0, n * attr.itemSize)]);
  }
  for (const m of materialsOf(node)) blocks.push(...uniformNumbers(m));
  return blocks;
}

// Digest of the exact rendered state: transforms, visibility, instances, dynamic buffers, uniforms.
export function snapshot(group) {
  group.updateMatrixWorld(true);
  const hash = createHash("sha1");
  for (const node of drawables(group)) {
    hash.update(pathOf(node, group) + "#" + node.renderOrder + (node.isInstancedMesh ? "x" + node.count : ""));
    for (const [name, values] of renderState(node)) {
      hash.update(name);
      const raw = ArrayBuffer.isView(values) ? values : Float64Array.from(values);
      hash.update(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    }
  }
  return hash.digest("hex");
}

// Returns a description of the first non-finite rendered number, or null.
export function firstNonFinite(group) {
  group.updateMatrixWorld(true);
  for (const node of drawables(group)) {
    for (const [name, values] of renderState(node)) {
      for (let i = 0; i < values.length; i++) {
        if (!Number.isFinite(values[i])) return `${pathOf(node, group)}.${name}[${i}] = ${values[i]}`;
      }
    }
  }
  return null;
}

export function instancedOverflow(group) {
  let bad = null;
  group.traverse((m) => {
    if(m.geometry?.isInstancedBufferGeometry)
      for(const a of Object.values(m.geometry.attributes))
        if(a.isInstancedBufferAttribute&&m.geometry.instanceCount>a.count)bad=m.name;
    if (m.isInstancedMesh && m.count > m.instanceMatrix.count) bad = `${m.name}: ${m.count} > ${m.instanceMatrix.count}`;
    if (m.isLine && Number.isFinite(m.geometry.drawRange.count) && m.geometry.drawRange.count > m.geometry.attributes.position.count)
      bad = `${m.name}: draw range exceeds buffer`;
  });
  return bad;
}

// Every disposable GPU resource reachable from the scene graph, found without the tracker.
export function reachableResources(group) {
  const found = new Set();
  group.traverse((node) => {
    if (typeof node.dispose === "function") found.add(node);
    if (node.geometry) found.add(node.geometry);
    if (!node.material) return;
    for (const m of materialsOf(node)) {
      found.add(m);
      for (const v of [m.map, m.alphaMap, ...Object.values(m.uniforms ?? {}).map((u) => u.value)]) {
        if (v?.isTexture) found.add(v);
      }
    }
  });
  return found;
}

export function countDisposals(resources) {
  const counts = new Map();
  for (const r of resources) {
    counts.set(r, 0);
    r.addEventListener("dispose", () => counts.set(r, counts.get(r) + 1));
  }
  return counts;
}

export function sourceFiles(dir, pattern = /\.mjs$/) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, pattern));
    else if (pattern.test(name)) out.push({ full, rel: path.relative(ROOT, full).replace(/\\/g, "/"), text: readFileSync(full, "utf8") });
  }
  return out;
}

// Static import/export specifiers of a module source.
export const importsOf = (text) =>
  [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\1/g)].map((m) => m[2]);
