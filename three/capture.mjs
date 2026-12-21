// Zero-dependency Node 22 CDP headless Chrome/Edge WebGL2 capture & GPU determinism verifier.
// Discovers system Chromium/Chrome/Edge dynamically (or via VFXI2VCRAFT_BROWSER) ? never hardcodes user paths.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// Windows install roots come from the environment, so no drive letter is assumed.
const winRoots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
const BROWSER_CANDIDATES = {
  win32: ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].flatMap((exe) =>
    winRoots.map((root) => path.join(root, exe)),
  ),
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"],
};

export function discoverBrowser(explicitPath) {
  const candidates = [];
  if (explicitPath) candidates.push(explicitPath);
  if (process.env.VFXI2VCRAFT_BROWSER) candidates.push(process.env.VFXI2VCRAFT_BROWSER);
  const platformList = BROWSER_CANDIDATES[process.platform] || BROWSER_CANDIDATES.linux;
  candidates.push(...platformList);
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.ws = null;
  }

  async connect(timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), timeoutMs);
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", (err) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${err?.message || "unknown"}`));
      });
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej, timer: t } = this.pending.get(msg.id);
            clearTimeout(t);
            this.pending.delete(msg.id);
            if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
            else res(msg.result);
          }
        } catch {
          // Ignore malformed events
        }
      });
    });
  }

  send(method, params = {}, timeoutMs = 20000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error("CDP closed"));
    }
    this.pending.clear();
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

export async function openCaptureSession(
  url,
  { browserPath = discoverBrowser(), browserArgs = [], width = 1280, height = 720, timeoutMs = 20000 } = {},
) {
  if (!browserPath) throw Error("No Chromium browser");
  const userDataDir = mkdtempSync(path.join(tmpdir(), "vfxi2vcraft-cdp-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",

    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "about:blank",
  ];

  const proc = spawn(browserPath, [...browserArgs,...args], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  const exited = new Promise((resolve) => proc.once("close", resolve));
  let client;
  async function close() {
    await client?.send("Browser.close", {}, 1500).catch(() => {});
    client?.close();
    if ((await Promise.race([exited.then(() => true), delay(3000, false, { ref: false })])) === false) {
      proc.kill();
      await exited;
    }
    for (let i = 0; ; i++) {
      try {
        rmSync(userDataDir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (i === 15) throw e;
        await delay(100);
      }
    }
  }
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Chrome startup timeout")), timeoutMs);
      proc.once("close",()=>{
        clearTimeout(timer);
        reject(Error("Browser exited before CDP startup"));
      });
      let log = "";
      proc.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      proc.stderr.on("data", (data) => {
        log = (log + data).slice(-2000);
        const m = log.match(/DevTools listening on ws:\/\/([^/]+)\//);
        if (m) {
          clearTimeout(timer);
          resolve("http://" + m[1]);
        }
      });
    });
    let tabs;
    for (let attempt = 0; attempt < 50; attempt++) {
      tabs = await fetch(endpoint + "/json/list", { signal: AbortSignal.timeout(1000) })
        .then((r) => r.json())
        .catch(() => []);
      if (tabs.some((t) => t.type === "page")) break;
      await delay(50);
    }
    if (!tabs.some((t) => t.type === "page")) throw Error("Chrome did not expose a page target");
    client = new CdpClient(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
    await client.connect();
    let error;
    client.ws.addEventListener("message", (e) => {
      if (e.data.includes("Runtime.exceptionThrown")) {
        const d = JSON.parse(e.data).params?.exceptionDetails;
        if (d) error = Error(d.exception?.description ?? d.text);
      }
    });
    await client.send("Runtime.enable");
    async function evaluate(expression) {
      if (error) throw error;
      const r = await client.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    }
    const page = new URL(url);
    page.searchParams.set("width", width);
    page.searchParams.set("height", height);
    await client.send("Page.navigate", { url: page.href });
    for (let waited = 0; !(await evaluate("window.__VFX_STUDIO__?.ready")); waited += 50) {
      if (waited >= timeoutMs) throw Error("Studio startup timeout");
      await delay(50);
    }
    return {
      evaluate,
      close,
      async capture(t, inputs) {
        const result = await evaluate(
          "(__VFX_STUDIO__.seek(" +
            JSON.stringify(t) +
            "," +
            JSON.stringify(inputs) +
            '),document.querySelector("canvas").toDataURL())',
        );
        return decodePng(Buffer.from(result.split(",")[1], "base64"));
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { decodePng, encodePng, createCanvas, blitCanvas } from "./png.mjs";
import { startStudioServer } from "../studio/server.mjs";
import { CAMERA_PRESETS } from "../core/contract.mjs";

function difference(a, b) {
  let maxDiff = 0,
    changedPixels = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
      Math.abs(a[i + 3] - b[i + 3]),
    );
    if (d) changedPixels++;
    maxDiff = Math.max(maxDiff, d);
  }
  return { maxDiff, changedPixels };
}
// Actor contrast against the clean background, discounted by the ON/OFF change.
// Palette ratios use only pixels materially changed by the effect.
function metrics(on, off, bg) {
  let mask = 0,
    retained = 0,
    white = 0,
    changed = 0,
    purple = 0,
    orange = 0;
  for (let i = 0; i < on.length; i += 4) {
    const dist = (a, b) => Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k])));
    const contrast = dist(off, bg),
      delta = dist(on, off);
    if (contrast > 24) {
      mask++;
      if (delta < Math.max(40, contrast * 0.8)) retained++;
    }
    const r = on[i],
      g = on[i + 1],
      b = on[i + 2];
    if (Math.min(r, g, b) > 245) white++;
    if (delta < 24) continue;
    changed++;
    if (b > 110 && b > g * 1.18 && r > g * 1.14) purple++;
    if (r > 135 && r > g * 1.24 && g > b * 1.25) orange++;
  }
  return {
    whitePixels: white,
    maskPixels: mask,
    changedPixels: changed,
    silhouetteRetention: retained / Math.max(mask, 1),
    whiteoutFrac: (white * 4) / on.length,
    purpleBleedFrac: purple / Math.max(1, changed),
    orangeBleedFrac: orange / Math.max(1, changed),
  };
}
export async function verifyEffectOnGpu({ rootDir, effectId, brief, outDir, width = 640, height = 360 }) {
  const start = process.hrtime.bigint(),
    server = await startStudioServer({ rootDir, port: 0 });
  let session;
  const result = {};
  try {
    mkdirSync(outDir, { recursive: true });
    session = await openCaptureSession(server.url + "?effect=" + encodeURIComponent(effectId), { width, height });
    const { capture, evaluate } = session;
    result.gpuInfo = await evaluate("__VFX_STUDIO__.getGpuInfo()");
    const impact = brief.impactSec,
      times = brief.beats ?? [
        0.1,
        impact * 0.45,
        impact * 0.8,
        impact,
        impact + 0.15,
        impact + 0.4,
        impact + 0.8,
        brief.duration - 0.2,
      ];
    const cameras = [...CAMERA_PRESETS],
      keys = [times[2] ?? times[0], impact, times.find(t => Math.abs(t-impact-.22)<1e-6) ?? times[4] ?? impact],
      records = [],
      hash = createHash("sha256");
    result.sheetHashes = {};
    function sheet(name, frames, cols) {
      const canvas = createCanvas(width * cols, height * Math.ceil(frames.length / cols));
      frames.forEach((f, i) => blitCanvas(canvas, f, (i % cols) * width, Math.floor(i / cols) * height));
      const file = path.join(outDir, name + ".png");
      const png = encodePng(canvas);
      writeFileSync(file, png);
      result.sheetHashes[path.basename(file)] = createHash("sha256").update(png).digest("hex");
      return file;
    }
    for (const camera of cameras)
      for (const t of camera === "iso" ? times : keys) {
        const frame = await capture(t, { camera });
        hash.update(frame.data);
        records.push({ camera, t, frame });
      }
    result.captureHash = hash.digest("hex");
    const frameAt = (camera, t) => records.find((r) => r.camera === camera && r.t === t).frame;
    result.sheets = {
      iso: sheet(
        "gpu_sheet_iso",
        times.map((t) => frameAt("iso", t)),
        4,
      ),
      cameras: sheet(
        "gpu_cameras",
        cameras.flatMap((c) => keys.map((t) => frameAt(c, t))),
        3,
      ),
    };
    if (brief.blockoutMute) {
      const frames = [];
      for (const camera of cameras)
        for (const t of keys.slice(0, 2))
          frames.push(await capture(t, { camera, layerOverrides: { mute: brief.blockoutMute } }));
      result.sheets.blockout = sheet("gpu_blockout", frames, 2);
    }
    result.readability = {};
    const samples = { midMotion: keys[0], impact };
    for (const t of times) {
      if (t !== impact && t !== keys[0]) samples[(t > impact ? "late_" : "early_") + t] = t;
    }
    for (const [name, t] of Object.entries(samples)) {
      const off = await capture(t, { hideEffect: true }),
        bg = await capture(t, { hideEffect: true, hideActors: true });
      result.readability[name] = metrics(frameAt("iso", t).data, off.data, bg.data);
    }
    result.restoration = {offMaskChanged:0,covered:0,changed:0};
    for(const camera of cameras)for(const t of new Set([impact,keys[2]])){
      const on=frameAt(camera,t).data;
      const off=(await capture(t,{camera,disableRestore:true})).data;
      const mask=(await capture(t,{camera,showMask:true})).data;
      for(let i=0;i<on.length;i+=4){
        if(mask[i])result.restoration.covered++;
        if(on[i]===off[i]&&on[i+1]===off[i+1]&&on[i+2]===off[i+2])continue;
        result.restoration.changed++;
        if(!mask[i])result.restoration.offMaskChanged++;
      }
    }
    result.lodStats = [];
    for (const lod of [0,1,2,3]) {
      const frames = [];
      for (const t of times) frames.push({ t, ...await evaluate(`__VFX_STUDIO__.seek(${t},{lod:${lod}})`) });
      result.lodStats.push(frames);
    }
    for (const {camera,t} of [...records]) for(const lod of [1,2,3]) {
      records.push({camera,t,lod,frame:await capture(t,{camera,lod})});
    }
    const before = await evaluate("__VFX_STUDIO__.rebuild()");
    const determinism = { maxDiff: 0, changedPixels: 0, cameras: {}, lods: {} };
    for (const { camera, t, frame, lod = 0 } of records.reverse()) {
      const d = difference(frame.data, (await capture(t, { camera, lod })).data);
      const row = (determinism.cameras[camera] ??= { frames: 0, maxDiff: 0, changedPixels: 0 });
      const level = (determinism.lods[lod] ??= { frames:0, maxDiff:0, changedPixels:0 });
      row.frames++;
      level.frames++;
      for (const o of [row, level, determinism]) {
        o.maxDiff = Math.max(o.maxDiff, d.maxDiff);
        o.changedPixels += d.changedPixels;
      }
    }
    const after = await evaluate("__VFX_STUDIO__.rebuild()");
    result.memory = { before, after, stable: after.textures === before.textures && after.geometries === before.geometries };
    result.hosts = {};
    for (const mode of ["linear", "srgb"]) {
      result.hosts[mode] = await evaluate(`__VFX_STUDIO__.checkHost("${mode}",${JSON.stringify(times)})`);
    }
    result.determinism = determinism;
    result.ok =
      result.restoration.covered>0 && result.restoration.changed>0 && result.restoration.offMaskChanged===0 &&
      result.memory.stable && result.hosts.linear.ok && result.hosts.srgb.ok &&
      !determinism.maxDiff &&
      !determinism.changedPixels &&
      !/swiftshader|llvmpipe/i.test(result.gpuInfo.renderer) &&
      Object.values(result.readability).every(
        (m) =>
          m.silhouetteRetention>=.75 && m.whiteoutFrac<=.01 && m.maskPixels && m.changedPixels && Object.entries(brief.paletteLimits ?? {}).every(([k, v]) => m[k] <= v),
      );
  } finally {
    try {
      await session?.close();
    } finally {
      await server.close();
    }
  }
  return { ...result, elapsedMs: Number((process.hrtime.bigint() - start) / 1000000n) };
}
