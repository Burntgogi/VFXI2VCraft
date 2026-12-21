// Canonical build/capture hashing and source-free real-GPU review bundle builder.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluateVerdict, RUBRIC_CRITERIA } from "./contract.mjs";

export function canonicalJson(value) {
  // Same omissions as JSON.stringify, so the result is always valid JSON text.
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + Array.from(value, canonicalJson).join(",") + "]";
  const keys = Object.keys(value)
    .filter((k) => !["undefined", "function", "symbol"].includes(typeof value[k]))
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

// Content hash of one file; text files hash the same whether checked out as CRLF or LF.
export function hashContent(name, buf) {
  if (!/\.(mjs|js|json|glsl|vert|frag|md|html|css)$/i.test(name)) return sha256Hex(buf);
  // CRLF -> LF on raw bytes: without UTF-8 decoding, different bytes never hash alike.
  const out = Buffer.allocUnsafe(buf.length);
  let n = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 13 || buf[i + 1] !== 10) out[n++] = buf[i];
  }
  return sha256Hex(out.subarray(0, n));
}

function walkHashed(dir, prefix, entries) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    if (["node_modules", ".git", "out", "tmp"].includes(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    const rel = `${prefix}/${name}`;
    if (st.isDirectory()) walkHashed(full, rel, entries);
    else entries[rel] = hashContent(name, readFileSync(full));
  }
}

const RUNTIME_DIRS = ["three", "core", "studio"];

function installedThreeVersion(rootDir) {
  try {
    return String(JSON.parse(readFileSync(path.join(rootDir, "node_modules/three/package.json"), "utf8")).version);
  } catch {
    return "missing";
  }
}

// Covers effect code + brief + textures + refs + the shared runtime, the studio
// page that drives the capture, and the installed three.js version, so ANY edit
// to what produces the pixels invalidates prior GPU verdicts.
export function computeBuildHash(rootDir, effectId) {
  const entries = { "node_modules/three#version": installedThreeVersion(rootDir) };
  walkHashed(path.join(rootDir, "effects", effectId), `effects/${effectId}`, entries);
  for (const dir of RUNTIME_DIRS) walkHashed(path.join(rootDir, dir), dir, entries);
  return { buildHash: sha256Hex(canonicalJson(entries)), fileCount: Object.keys(entries).length, entries };
}

export function computeCaptureHash(files = []) {
  const entries = {};
  for (const f of [...files].sort()) {
    if (existsSync(f)) entries[path.basename(f)] = sha256Hex(readFileSync(f));
  }
  if (Object.keys(entries).length === 0) return null;
  return sha256Hex(canonicalJson(entries));
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const isPng = (file) => /\.png$/i.test(file) && readFileSync(file).subarray(0, 8).equals(PNG_SIGNATURE);

// Writes an isolated, source-free review bundle OUTSIDE the effect directory.
export function createReviewBundle({
  rootDir,
  effectId,
  bundleDir,
  gpuSheets = [],
  refComparisonPath = null,
  reportPath = null,
  gpuInfo = null,
  metrics = null,
} = {}) {
  const effectDir = path.join(rootDir, "effects", effectId);
  const briefPath = path.join(effectDir, "brief.json");
  if (!existsSync(briefPath)) throw new Error(`Missing brief.json at ${briefPath}`);
  if (!gpuSheets.length || gpuSheets.some((p) => !existsSync(p))) {
    throw new Error("Real GPU capture sheet(s) are required to create a review bundle.");
  }
  // The bundle is source-free and collision-free by construction: PNG images only,
  // unique names, and never written into a directory covered by the build hash.
  const images = refComparisonPath && existsSync(refComparisonPath) ? [...gpuSheets, refComparisonPath] : gpuSheets;
  const notPng = images.find((p) => !isPng(p));
  if (notPng) throw new Error(`Review bundle images must be PNG files: ${path.basename(notPng)}`);
  const names = [...gpuSheets.map((p) => path.basename(p).toLowerCase()), "reference_comparison.png"];
  if (new Set(names).size !== names.length) throw new Error("Review bundle image names must be unique.");
  for (const dir of [effectDir, ...RUNTIME_DIRS.map((d) => path.join(rootDir, d))]) {
    const rel = path.relative(dir, path.resolve(bundleDir));
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      throw new Error(`Review bundle must be written outside ${path.relative(rootDir, dir) || dir}.`);
    }
  }
  const { buildHash } = computeBuildHash(rootDir, effectId);
  const verifyReportPath = reportPath ?? path.join(rootDir, "out", "verify", effectId, "verify_report.json");
  if (!existsSync(verifyReportPath)) {
    throw new Error(`Missing GPU verify_report.json for provenance check at ${verifyReportPath}`);
  }
  const report = JSON.parse(readFileSync(verifyReportPath, "utf8"));
  if (!report || report.ok !== true || report.gpu?.ok !== true) {
    throw new Error("Review bundle requires a passing GPU verify_report.json.");
  }
  if (report.effectId !== effectId) {
    throw new Error(`verify_report.json effectId mismatch (${report.effectId} !== ${effectId}).`);
  }
  if (report.buildHash !== buildHash) {
    throw new Error(`Stale verify_report.json buildHash (${report.buildHash} !== ${buildHash}); re-run verify.`);
  }
  const sheetHashes = report.gpu?.sheetHashes;
  if (!sheetHashes || typeof sheetHashes !== "object") {
    throw new Error("verify_report.json is missing gpu.sheetHashes provenance records.");
  }
  for (const src of gpuSheets) {
    const base = path.basename(src);
    const expected = sheetHashes[base];
    const actual = sha256Hex(readFileSync(src));
    if (!expected || expected !== actual) {
      throw new Error(`GPU sheet "${base}" does not match verify_report.json provenance hash.`);
    }
  }
  mkdirSync(bundleDir, { recursive: true });
  const copied = [];
  for (const src of gpuSheets) {
    const dest = path.join(bundleDir, path.basename(src));
    copyFileSync(src, dest);
    copied.push(dest);
  }
  if (refComparisonPath && existsSync(refComparisonPath)) {
    const dest = path.join(bundleDir, "reference_comparison.png");
    copyFileSync(refComparisonPath, dest);
    copied.push(dest);
  }
  copyFileSync(briefPath, path.join(bundleDir, "brief.json"));
  const reviewDoc = path.join(rootDir, "review.md");
  if (existsSync(reviewDoc)) copyFileSync(reviewDoc, path.join(bundleDir, "review.md"));

  const captureHash = computeCaptureHash(copied);
  const manifest = {
    schema: "vfxi2vcraft/review-bundle/1",
    effectId,
    buildHash,
    captureHash,
    gpuCaptureHash: report.gpu.captureHash ?? null,
    gpuInfo: gpuInfo ?? report.gpu.gpuInfo ?? null,
    metrics: metrics ?? report.gpu.readability ?? null,
    images: copied.map((p) => path.basename(p)),
  };
  writeFileSync(path.join(bundleDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  const template = {
    buildHash,
    captureHash,
    contaminated: false,
    reviewer: { model: "<reviewer-model>", session: "<unique-reviewer-session>" },
    summary: "",
    scores: Object.fromEntries(RUBRIC_CRITERIA.map((k) => [k, { score: 0, note: "" }])),
  };
  writeFileSync(path.join(bundleDir, "verdict.template.json"), JSON.stringify(template, null, 2) + "\n");
  return { bundleDir, buildHash, captureHash, images: manifest.images };
}

export function verifyBundleVerdict({ rootDir, effectId, bundleDir, verdictPath, authorSession = null }) {
  const manifestPath = path.join(bundleDir, "manifest.json");
  const vPath = verdictPath ?? path.join(bundleDir, "verdict.json");
  if (!existsSync(manifestPath)) {
    return { status: "UNVERIFIED", ok: false, reasons: ["Missing bundle manifest.json"] };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const { buildHash } = computeBuildHash(rootDir, effectId);
  const currentImages = (manifest.images || []).map((f) => path.join(bundleDir, f));
  const captureHash = computeCaptureHash(currentImages);
  if (!existsSync(vPath)) {
    return { status: "UNVERIFIED", ok: false, reasons: ["No verdict.json submitted yet."] };
  }
  const verdict = JSON.parse(readFileSync(vPath, "utf8"));
  return evaluateVerdict({
    verdict,
    expectedBuildHash: buildHash,
    expectedCaptureHash: captureHash,
    authorSession,
  });
}
