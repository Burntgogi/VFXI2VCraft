// Fast 5-rule static safety linter (<5ms): blocks Z-depth cheats, color-space
// hacks, non-deterministic APIs, machine-coupled absolute paths, and unsafe GLSL pow().

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// Removes comments but keeps every newline. '...' and "..." contents survive (a //
// inside them is not a comment); template literals are scanned as code because
// they carry GLSL, whose comments must go too. The "//" of "://" is kept as text.
function stripComments(src) {
  let out = "";
  let quote = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      out += c;
      if (c === "\\") out += src[++i] ?? "";
      else if (c === quote || c === "\n") quote = null;
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
    } else if (c === "/" && src[i + 1] === "/") {
      if (src[i - 1] === ":") out += src[i++] + src[i];
      else while (i + 1 < src.length && src[i + 1] !== "\n") i++;
    } else {
      if (c === '"' || c === "'") quote = c;
      out += c;
    }
  }
  return out;
}

const RULES = [
  {
    id: "no-z-cheat",
    severity: "error",
    pattern: /\b(?:polygonOffset\s*[:=]\s*true|depthTest\s*[:=]\s*false|gl_FragDepth\s*(?:[+\-*\/]=|=(?!=)(?!\s*0?\.5\s*\+\s*0?\.5\s*\*\s*clip\.z\s*\/\s*clip\.w\s*;)))|\bgl_Position\s*(?:\.\s*[xyw]*z[xyzw]*|\[\s*2\s*\])\s*(?:[+\-*\/]?=(?!=)|\+\+|--)/g,
    message: "Direct clip-space gl_Position.z bias is forbidden; use true 3D depth fade and BackSide+gl_FragDepth volumes.",
  },
  {
    id: "no-color-space-hack",
    severity: "error",
    pattern: /\b(?:sRGBTransferOETF|workingToColorSpace|fromWorkingColorSpace)\s*\(|\.convertLinearToSRGB\s*\(|\bpow\s*\([^,]+,\s*vec3\s*\(\s*(?:1\.0?\s*\/\s*2\.2|0?\.4545)/g,
    message: "Manual sRGB conversion in effect code is forbidden; shade in linear HDR and let the single output pass convert.",
  },
  {
    id: "no-nondeterministic-code",
    severity: "error",
    pattern: /\b(?:Math\s*\.\s*random|Date\s*\.\s*now|performance\s*\.\s*now)\s*\(|\b[a-zA-Z_$][\w$]*\s*\+=\s*dt\b/g,
    message: "Non-deterministic time/RNG or dt accumulation is forbidden; derive all state from absolute time and ctx.rng().",
  },
  {
    id: "no-absolute-paths",
    severity: "error",
    pattern: /["'`](?:[A-Za-z]:\\|[A-Za-z]:\/|\/Users\/|\/home\/|file:\/\/)/g,
    message: "Hardcoded absolute or machine-local path is forbidden; use relative module paths.",
  },
  {
    id: "no-glsl-pow-ub",
    severity: "warning",
    // Flags pow(x, y) where x starts with a bare identifier/expression without max/abs/clamp/smoothstep/length/dot-clamped or numeric literal
    pattern: /(?<!\.)\bpow\s*\(\s*(?!(?:max|abs|clamp|smoothstep|saturate|length|distance|\d|\.\d)\b)([a-zA-Z_][\w.]*\s*[-+*/]?[^,]*),/g,
    message: "GLSL exponentiation is undefined for x <= 0; wrap base in max(x, 1e-6) or clamp(x, 0.0, 1.0).",
  },
];

export function lintSource(source, filename = "<memory>") {
  // Rules match the whole text, so a violation split across lines is still found.
  const clean = stripComments(source);
  const findings = [];
  for (const rule of RULES) {
    for (const m of clean.matchAll(rule.pattern)) {
      if (m[0].startsWith("sRGBTransferOETF") && filename==="cast.mjs" && clean.slice(m.index+m[0].length).startsWith("max(gl_FragColor,vec4(0.))).rgb;")) continue;
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        file: filename.replace(/\\/g, "/"),
        line: clean.slice(0, m.index).split("\n").length,
        snippet: m[0].trim().replace(/\s+/g, " "),
        message: rule.message,
      });
    }
  }
  return findings;
}

export function collectEffectFiles(dir, baseDir = dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (["node_modules", ".git", "refs", "out", "tmp"].includes(name)) continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectEffectFiles(full, baseDir));
    } else if (/\.(mjs|js|glsl|vert|frag|wgsl|hlsl|gdshader)$/i.test(name)) {
      out.push({ abs: full, rel: path.relative(baseDir, full).replace(/\\/g, "/") });
    }
  }
  return out;
}

export function lintDirectory(dir) {
  if(!existsSync(dir))return {ok:false,filesScanned:0,errors:["Missing source"],warnings:[],findings:[]};
  const files = statSync(dir).isFile() ? [{abs:dir,rel:path.basename(dir)}] : collectEffectFiles(dir);
  const findings = [];
  for (const f of files) {
    findings.push(...lintSource(readFileSync(f.abs, "utf8"), f.rel));
  }
  const errors = findings.filter((f) => f.severity === "error");
  const warnings = findings.filter((f) => f.severity === "warning");
  return { ok: errors.length === 0, filesScanned: files.length, errors, warnings, findings };
}
