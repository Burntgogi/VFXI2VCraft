#!/usr/bin/env node
// Single entry point for VFXI2VCraft.
// Commands: lint | stress | capture | verify | review-bundle | review-verify | studio

import { DoubleSide } from "three";
import { existsSync, readdirSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEffectContext } from "./core/ctx.mjs";
import { validateBrief, validateEffectInstance } from "./core/contract.mjs";
import { lintDirectory } from "./core/lint.mjs";
import { computeBuildHash, createReviewBundle, verifyBundleVerdict } from "./core/report.mjs";

const packageRoot = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const VALUE_FLAGS = new Set([
  "--root",
  "--port",
  "--out",
  "--width",
  "--height",
  "--gpu-sheets",
  "--ref-sheet",
  "--report",
  "--bundle",
  "--verdict",
  "--author-session",
]);
const positionals = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE_FLAGS.has(a)) {
    i++;
    continue;
  }
  if (a.startsWith("--") || a === "-h") continue;
  positionals.push(a);
}
const cmd = positionals[0];

function flag(name, fallback = null) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const hasFlag = (name) => args.includes(name);
const explicitRoot = flag("--root");
const rootDir = explicitRoot
  ? path.resolve(explicitRoot)
  : existsSync(path.join(process.cwd(), "effects"))
    ? process.cwd()
    : packageRoot;

async function loadEffect(effectId) {
  const dir = path.join(rootDir, "effects", effectId);
  const briefPath = path.join(dir, "brief.json");
  const modPath = path.join(dir, "effect.mjs");
  if (!existsSync(briefPath) || !existsSync(modPath)) {
    throw new Error(`Effect "${effectId}" requires effects/${effectId}/{brief.json,effect.mjs}`);
  }
  const brief = JSON.parse(readFileSync(briefPath, "utf8"));
  const mod = await import(pathToFileURL(modPath).href);
  if (typeof mod.createEffect !== "function") {
    throw new Error(`effects/${effectId}/effect.mjs must export createEffect(ctx)`);
  }
  return { dir, brief, createEffect: mod.createEffect };
}

export function runStress(brief, createEffect) {
  const counts = [0, 1, 3, 16, 128];
  const reactions = ["hit", "guard", "barrier_break", "evade"];
  const times = [0, brief.impactSec * 0.5, brief.impactSec, Math.min(brief.duration, brief.impactSec + 0.5), brief.duration];
  const maxDrawBudget = brief.budgets?.maxDraws ?? 8;
  const maxTriangleBudget = brief.budgets?.maxTriangles ?? null;
  let evaluations = 0;
  let peakInstances = 0;
  let peakDrawCalls = 0;
  const budgets = [];

  for (const quality of [0, 1, 2, 3]) {
    const ctx = createEffectContext({ seed: brief.seed, lod: quality });
    const fx = createEffect(ctx);
    const check = validateEffectInstance(fx, brief);
    if (!check.ok) throw new Error(`Invalid effect instance: ${check.errors.join("; ")}`);

    for (const victims of counts) {
      for (const reaction of reactions) {
        const actors = { victims, reaction };
        for (const t of times) {
          fx.sample(t, actors);
          fx.group.updateMatrixWorld(true);
          let draws = 0;
          let inst = 0;
          // Renderer traversal stops at a hidden parent, even if its children are visible.
          fx.group.traverseVisible((m) => {
            const g = m.geometry;
            if (g?.isInstancedBufferGeometry) {
              const n = g.instanceCount;
              if (!Number.isInteger(n) || n<0) throw Error("Invalid instance count");
              if (!n) return;
              for (const a of Object.values(g.attributes)) {
                if (!a.isInstancedBufferAttribute) continue;
                if (n > a.count) throw Error("Instance overflow: "+m.name);
                for(let j=0;j<n*a.itemSize;j++) if(!Number.isFinite(a.array[j])) throw Error("Non-finite attribute: "+m.name);
              }
              inst+=n;
            }
            if (m.isInstancedMesh && m.count === 0) return;
            for (const v of m.matrixWorld.elements) {
              if (!Number.isFinite(v)) throw new Error(`Non-finite matrixWorld at t=${t}, victims=${victims}`);
            }
            if (m.isMesh || m.isLine || m.isPoints) {
              const mat = m.material;
              draws += mat.transparent && mat.side === DoubleSide && !mat.forceSinglePass ? 2 : 1;
            }
            if (m.isInstancedMesh) {
              if (m.count > m.instanceMatrix.count) {
                throw new Error(`InstancedMesh overflow (${m.count} > ${m.instanceMatrix.count}) at victims=${victims}`);
              }
              const arr = m.instanceMatrix.array;
              for (let k = 0; k < m.count * 16; k++) {
                if (!Number.isFinite(arr[k])) throw new Error(`Non-finite instance matrix at t=${t}`);
              }
              inst += m.count;
            }
          });
          if (draws > maxDrawBudget) throw new Error(`Draw budget exceeded: ${draws} > ${maxDrawBudget} at t=${t}, victims=${victims}`);
          if (draws > peakDrawCalls) peakDrawCalls = draws;
          if (inst > peakInstances) peakInstances = inst;
          evaluations++;
        }
      }
    }
    // Uniform 10 ms samples measure overlaps between the selected review frames.
    for (const victims of [3, 128]) {
      const input = { victims, reaction: "barrier_break" };
      let frames = 0,
        draws = 0,
        triangles = 0,
        maxDraws = 0,
        maxTriangles = 0;
      for (let i = 0; i / 100 < brief.duration; i++) {
        const t = i / 100;
        fx.sample(t, input);
        const { activeDraws, activeTriangles } = fx.getStats();
        if (!Number.isFinite(activeDraws) || activeDraws < 0 || !Number.isFinite(activeTriangles) || activeTriangles < 0) {
          throw new Error(`Invalid stats at t=${t}, victims=${victims}: draws=${activeDraws}, triangles=${activeTriangles}`);
        }
        if (activeDraws > maxDrawBudget) {
          throw new Error(`Draw budget exceeded during sweep: ${activeDraws} > ${maxDrawBudget} at t=${t}, victims=${victims}, lod=${quality}`);
        }
        if (maxTriangleBudget !== null && activeTriangles > maxTriangleBudget) {
          throw new Error(`Triangle budget exceeded during sweep: ${activeTriangles} > ${maxTriangleBudget} at t=${t}, victims=${victims}, lod=${quality}`);
        }
        frames++;
        draws += activeDraws;
        triangles += activeTriangles;
        maxDraws = Math.max(maxDraws, activeDraws);
        maxTriangles = Math.max(maxTriangles, activeTriangles);
      }
      peakDrawCalls = Math.max(peakDrawCalls, maxDraws);
      budgets.push({ lod: quality, victims, frames, avgDraws: draws / frames, avgTriangles: triangles / frames, maxDraws, maxTriangles });
    }
    fx.dispose();
    const leak = ctx.resources.stats().alive.total;
    if (leak !== 0) throw new Error(`GPU resource leak after dispose(): ${leak} owned resources still alive`);
  }
  return { ok: true, evaluations, peakDrawCalls, peakInstances, budgets, leakedResources: 0 };
}

async function main() {
  if (!cmd || hasFlag("--help") || hasFlag("-h")) {
    console.log(
      [
        "VFXI2VCraft v1.0.0",
        "  node run.mjs lint [effectId]",
        "  node run.mjs stress <effectId>",
        "  node run.mjs capture <effectId> [--out <dir>] [--width 640] [--height 360]",
        "  node run.mjs verify <effectId> [--skip-gpu]",
        "  node run.mjs review-bundle <effectId> --out <dir> --gpu-sheets <a.png,b.png> [--report <verify_report.json>]",
        "  node run.mjs review-verify <effectId> --bundle <dir>",
        "  node run.mjs studio [--port 4173]",
        "  (pass --root <dir> to target a project directory outside cwd)",
      ].join("\n"),
    );
    return;
  }

  if (cmd === "studio") {
    const { startStudioServer } = await import("./studio/server.mjs");
    const port = Number(flag("--port", "4173"));
    const srv = await startStudioServer({ rootDir, port });
    console.log(`VFXI2VCraft Studio running at ${srv.url}`);
    return;
  }

  const effectId = positionals[1]?.replace(/^effects[\\/]/, "");
  if (cmd === "lint" && !effectId) {
    const root = path.join(rootDir, "effects");
    const ids = readdirSync(root).filter((id) => existsSync(path.join(root, id, "brief.json")));
    const reports = Object.fromEntries(
      ["three", "core", "studio", "run.mjs"]
        .filter((id) => existsSync(path.join(rootDir, id)))
        .map((id) => [id, lintDirectory(path.join(rootDir, id))]),
    );
    for (const id of ids) {
      const { dir, brief } = await loadEffect(id);
      reports[id] = { ...lintDirectory(dir), brief: validateBrief(brief) };
    }
    const ok = Object.values(reports).every((r) => r.ok && (r.brief?.ok ?? true));
    console.log(JSON.stringify({ ok, reports }, null, 2));
    if (!ok) process.exitCode = 1;
    return;
  }
  if (!effectId) throw new Error(`Missing <effectId> for command "${cmd}"`);

  if (cmd === "lint") {
    const { dir, brief } = await loadEffect(effectId);
    const briefRes = validateBrief(brief);
    const lintRes = lintDirectory(dir);
    const out = { ok: briefRes.ok && lintRes.ok, effectId, brief: briefRes, lint: lintRes };
    console.log(JSON.stringify(out, null, 2));
    if (!out.ok) process.exitCode = 1;
    return;
  }

  if (cmd === "stress") {
    const { brief, createEffect } = await loadEffect(effectId);
    const res = runStress(brief, createEffect);
    console.log(JSON.stringify({ effectId, ...res }, null, 2));
    return;
  }

  if (cmd === "capture" || cmd === "verify") {
    const { dir, brief, createEffect } = await loadEffect(effectId);
    const briefRes = validateBrief(brief);
    const lintRes = lintDirectory(dir);
    const stressRes = runStress(brief, createEffect);
    const { buildHash } = computeBuildHash(rootDir, effectId);

    if (cmd === "verify" && hasFlag("--skip-gpu")) {
      const out = {
        status: "UNVERIFIED",
        ok: briefRes.ok && lintRes.ok && stressRes.ok,
        effectId,
        buildHash,
        brief: briefRes,
        lint: { ok: lintRes.ok, filesScanned: lintRes.filesScanned, errors: lintRes.errors.length, warnings: lintRes.warnings.length },
        stress: stressRes,
        gpu: null,
        note: "Real GPU capture skipped; status is UNVERIFIED (never PASS).",
      };
      console.log(JSON.stringify(out, null, 2));
      if (!out.ok) process.exitCode = 1;
      return;
    }

    const { verifyEffectOnGpu } = await import("./three/capture.mjs");
    const outDir = path.resolve(flag("--out", path.join(rootDir, "out", "verify", effectId)));
    const width = Number(flag("--width", "640"));
    const height = Number(flag("--height", "360"));
    const { lodStats, ...gpuRes } = await verifyEffectOnGpu({ rootDir, effectId, brief, outDir, width, height });
    const out = {
      status: briefRes.ok && lintRes.ok && stressRes.ok && gpuRes.ok ? "GPU_VERIFIED_AWAITING_REVIEW" : "FAIL",
      ok: briefRes.ok && lintRes.ok && stressRes.ok && gpuRes.ok,
      effectId,
      buildHash,
      brief: briefRes,
      lint: { ok: lintRes.ok, filesScanned: lintRes.filesScanned, errors: lintRes.errors.length, warnings: lintRes.warnings.length },
      stress: stressRes,
      lodStats,
      gpu: gpuRes,
    };
    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, "verify_report.json"), JSON.stringify(out, null, 2) + "\n");
    console.log(JSON.stringify(out, null, 2));
    if (!out.ok) process.exitCode = 1;
    return;
  }

  if (cmd === "review-bundle") {
    const outDir = path.resolve(flag("--out", path.join(rootDir, "..", "vfxi2vcraft-reviews", effectId)));
    const gpuSheets = (flag("--gpu-sheets", "") || "").split(",").filter(Boolean).map((p) => path.resolve(p));
    const refComparisonPath = flag("--ref-sheet") ? path.resolve(flag("--ref-sheet")) : null;
    const reportPath = flag("--report") ? path.resolve(flag("--report")) : null;
    const res = createReviewBundle({ rootDir, effectId, bundleDir: outDir, gpuSheets, refComparisonPath, reportPath });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "review-verify") {
    const bundleDir = path.resolve(flag("--bundle", ""));
    const verdictPath = flag("--verdict") ? path.resolve(flag("--verdict")) : undefined;
    const authorSession = flag("--author-session", null);
    const res = verifyBundleVerdict({ rootDir, effectId, bundleDir, verdictPath, authorSession });
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exitCode = 1;
});
