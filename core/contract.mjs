// Minimal gameplay & visual contract + strict GPU-only PASS verdict rules.

export const CAMERA_PRESETS = Object.freeze(["iso", "topdown", "orbit", "shoulder"]);

export const RUBRIC_CRITERIA = Object.freeze([
  "silhouette_readability",
  "anatomy_clarity",
  "impact_timing",
  "hitbox_honesty",
  "intent_match",
  "shape_language",
  "color_value",
  "motion_continuity",
  "camera_robustness",
]);

export function validateBrief(brief) {
  const errors = [];
  if (!brief || typeof brief !== "object" || Array.isArray(brief)) {
    return { ok: false, errors: ["brief must be a JSON object"] };
  }
  if (!/^[a-z0-9_]+$/.test(String(brief.id || ""))) {
    errors.push("brief.id must match ^[a-z0-9_]+$");
  }
  if (typeof brief.name !== "string" || !brief.name.trim()) {
    errors.push("brief.name must be a non-empty string");
  }
  if (!Number.isFinite(brief.duration) || brief.duration <= 0 || brief.duration > 30) {
    errors.push("brief.duration must be in (0, 30] seconds");
  }
  if (!Number.isFinite(brief.impactSec) || brief.impactSec <= 0 || brief.impactSec >= brief.duration) {
    errors.push("brief.impactSec must be strictly inside (0, duration)");
  }
  if (!Number.isFinite(brief.hitboxRadius) || brief.hitboxRadius <= 0) {
    errors.push("brief.hitboxRadius must be > 0");
  }
  if (!Array.isArray(brief.beats) || !brief.beats.includes(brief.impactSec) ||
      !brief.beats.every(t=>Number.isFinite(t)&&t>=0&&t<=brief.duration))
    errors.push("brief.beats must include impactSec and contain finite times in range");
  if (!Number.isInteger(brief.seed) || brief.seed<0 || brief.seed>0xffffffff) errors.push("Invalid seed");
  if (brief.paletteLimits !== undefined && (!brief.paletteLimits || typeof brief.paletteLimits!=="object" ||
      Array.isArray(brief.paletteLimits) || Object.entries(brief.paletteLimits).some(([key,x])=>
        !["purpleBleedFrac","orangeBleedFrac"].includes(key)||!Number.isFinite(x)||x<0||x>1)))
    errors.push("Invalid palette limits");
  const tr = brief.targetRange;
  if (
    !tr ||
    !Number.isInteger(tr.min) ||
    !Number.isInteger(tr.max) ||
    tr.min < 0 ||
    tr.max < tr.min ||
    tr.max > 128
  ) {
    errors.push("brief.targetRange must satisfy 0 <= min <= max <= 128 (integers)");
  }
  const v = brief.visual;
  if (!v || typeof v.primary !== "string" || !v.primary.trim()) {
    errors.push("brief.visual.primary must describe the main visual form");
  }
  if (v && v.avoid !== undefined && !Array.isArray(v.avoid)) {
    errors.push("brief.visual.avoid must be an array of strings");
  }
  if (
    !Array.isArray(brief.cameras) ||
    brief.cameras.length < 2 ||
    new Set(brief.cameras).size !== brief.cameras.length ||
    !brief.cameras.every((c) => CAMERA_PRESETS.includes(c))
  ) {
    errors.push(`brief.cameras must list at least 2 unique presets from [${CAMERA_PRESETS.join(", ")}]`);
  }
  return { ok: errors.length === 0, errors };
}

export function validateEffectInstance(inst, brief) {
  const errors = [];
  if (!inst || typeof inst !== "object") {
    return { ok: false, errors: ["createEffect(ctx) must return an object"] };
  }
  for (const method of ["setLOD", "getStats"]) {
    if (typeof inst[method] !== "function") errors.push(`effect.${method}() is required`);
  }
  if (typeof inst.sample !== "function") errors.push("effect.sample(time, frame) function is required");
  if (typeof inst.dispose !== "function") errors.push("effect.dispose() function is required");
  if (!inst.group) errors.push("effect.group (THREE.Group/Object3D) is required");
  if (!Array.isArray(inst.layers) || inst.layers.length === 0) {
    errors.push("effect.layers must be a non-empty layer manifest array");
  } else {
    const seen = new Set();
    for (const l of inst.layers) {
      if (!l || typeof l.id !== "string" || !l.id.trim()) {
        errors.push("every layer must have a non-empty string id");
        continue;
      }
      if (seen.has(l.id)) errors.push(`duplicate layer id: ${l.id}`);
      seen.add(l.id);
      if (!Number.isFinite(l.start) || !Number.isFinite(l.end) || l.start < 0 || l.end <= l.start) {
        errors.push(`layer "${l.id}" must satisfy 0 <= start < end`);
      }
      if (brief && Number.isFinite(brief.duration) && l.end > brief.duration + 1e-6) {
        errors.push(`layer "${l.id}" end (${l.end}) exceeds brief.duration (${brief.duration})`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

// Strict verdict evaluation: NEVER returns PASS without a real GPU captureHash
// bound to the exact current buildHash.
export function evaluateVerdict({
  verdict,
  expectedBuildHash,
  expectedCaptureHash,
  authorSession = null,
} = {}) {
  const reasons = [];
  if (!expectedCaptureHash || typeof expectedCaptureHash !== "string") {
    return {
      status: "UNVERIFIED",
      ok: false,
      total: 0,
      reasons: ["No real GPU capture hash exists; proxy or uncaptured builds can never PASS."],
    };
  }
  if (!expectedBuildHash || typeof expectedBuildHash !== "string") {
    return { status: "UNVERIFIED", ok: false, total: 0, reasons: ["No current build hash to bind the verdict to."] };
  }
  if (!verdict || typeof verdict !== "object") {
    return { status: "UNVERIFIED", ok: false, total: 0, reasons: ["Missing verdict object."] };
  }
  if (verdict.contaminated !== false) {
    reasons.push("Reviewer did not attest contaminated: false.");
  }
  if (verdict.buildHash !== expectedBuildHash) {
    reasons.push(`Stale buildHash (verdict=${verdict.buildHash}, current=${expectedBuildHash}).`);
  }
  if (verdict.captureHash !== expectedCaptureHash) {
    reasons.push(`Stale captureHash (verdict=${verdict.captureHash}, current=${expectedCaptureHash}).`);
  }
  if (!verdict.reviewer?.model || !verdict.reviewer?.session) {
    reasons.push("Reviewer model and session identity are required.");
  } else if (authorSession && verdict.reviewer.session === authorSession) {
    reasons.push("Reviewer session matches author session.");
  }

  let total = 0;
  let minScore = 3;
  for (const key of RUBRIC_CRITERIA) {
    const entry = verdict.scores?.[key];
    const score = typeof entry === "number" ? entry : entry?.score;
    if (!Number.isInteger(score) || score < 0 || score > 3) {
      reasons.push(`Score for "${key}" must be an integer 0..3.`);
      continue;
    }
    if (score < 3 && (!entry?.note || typeof entry.note !== "string" || !entry.note.trim())) {
      reasons.push(`Score < 3 on "${key}" requires a concrete visual defect note.`);
    }
    total += score;
    if (score < minScore) minScore = score;
  }

  if (reasons.length > 0) {
    const isStale = reasons.some((r) => r.startsWith("Stale "));
    return { status: isStale ? "UNVERIFIED" : "FAIL", ok: false, total, minScore, reasons };
  }
  if (total < 20 || minScore < 2) {
    return {
      status: "FAIL",
      ok: false,
      total,
      minScore,
      reasons: [`Rubric below bar: total=${total} (need >=20), min=${minScore} (need >=2).`],
    };
  }
  return { status: "PASS", ok: true, total, minScore, reasons: [] };
}
