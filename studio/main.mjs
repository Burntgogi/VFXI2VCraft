import * as T from "three";
import { createStage, createHostEffect } from "/three/stage.mjs";
const $ = (s) => document.querySelector(s),
  q = new URLSearchParams(location.search);
const renderer = new T.WebGLRenderer({ canvas: $("canvas"), preserveDrawingBuffer: true });
renderer.debug.onShaderError = (gl, p, v, f) => {
  throw Error(gl.getProgramInfoLog(p) + gl.getShaderInfoLog(v) + gl.getShaderInfoLog(f));
};
renderer.setSize(+q.get("width") || 1280, +q.get("height") || 720, false);
const stage = createStage(renderer),
  briefs = await (await fetch("/effects")).json();
for (const b of briefs) $("#effect").add(new Option(b.name, b.id));
const b = briefs.find((x) => x.id === q.get("effect")) ?? briefs[0];
$("#effect").value = b.id;
$("#effect").onchange = () => (location.search = "?effect=" + $("#effect").value);
for (const c of b.cameras) $("#camera").add(new Option(c, c));
const base = "/effects/" + b.id + "/",
  { createEffect } = await import(base + "effect.mjs");
import { createEffectContext } from "/core/ctx.mjs";
let fx,
  ctx,
  playing = false;
function rebuild() {
  fx?.dispose();
  if (ctx?.resources.stats().alive.total) throw Error("Leaked GPU resources");
  ctx = createEffectContext({ seed: b.seed, depthTexture: stage.depthTexture });
  fx = createEffect(ctx);
  return { ...renderer.info.memory };
}
rebuild();
for (const { id } of fx.layers) {
  const row = document.createElement("div");
  row.innerHTML = "<span></span><input type=checkbox class=solo><input type=checkbox class=mute>";
  row.firstChild.textContent = id;
  $("article").append(row);
}
const checked = (c) =>
  [...document.querySelectorAll("." + c + ":checked")].map((x) => x.parentElement.firstChild.textContent);
const time = $("#time");
time.max = b.duration;
function seek(t, inputs = {}) {
  time.value = t;
  $("output").value = t.toFixed(3) + " s";
  fx.setLOD(inputs.lod ?? +$("#lod").value);
  stage.render(fx, t, {
    camera: $("#camera").value,
    reaction: $("#reaction").value,
    victims: T.MathUtils.clamp(Math.round(+$("#victims").value), 0, 128),
    hitbox: $("#hitbox").checked,
    layerOverrides: { solo: checked("solo"), mute: checked("mute") },
    ...inputs,
  });
  const stats = fx.getStats();
  $("#stats").textContent = `${stats.activeDraws} draws · ${stats.activeTriangles} tris · ${stats.instances} instances · ${stats.raymarchSteps} steps · ${stats.lobes} lobes`;
  return stats;
}
document.oninput = () => seek(+time.value);
let last = 0;
function tick(now) {
  if (!playing) return;
  seek((+time.value + (now - (last ?? now)) / 1000) % b.duration);
  last = now;
  requestAnimationFrame(tick);
}
$("#play").onclick = () => {
  playing = !playing;
  $("#play").textContent = playing ? "Pause" : "Play";
  last = null;
  if (playing) requestAnimationFrame(tick);
};
// Compile and exercise both direct host paths independently of the HDR compositor.
function checkHost(colorSpace, times) {
  const direct = new T.WebGLRenderer({ preserveDrawingBuffer: true });
  direct.setSize(320, 180);
  direct.debug.onShaderError = renderer.debug.onShaderError;
  direct.outputColorSpace = colorSpace === "linear" ? T.LinearSRGBColorSpace : T.SRGBColorSpace;
  direct.toneMapping = colorSpace === "linear" ? T.NoToneMapping : T.ACESFilmicToneMapping;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, 16/9, .05, 100);
  camera.position.set(-4,6,10);
  camera.lookAt(0,1,0);
  const host = createHostEffect(createEffect, { scene, renderer:direct, colorSpace, seed:b.seed });
  let statsMatch=true;
  function draw(t) {
    host.sample(t, { camera, victims:3, reaction:"barrier_break" });
    direct.render(scene,camera);
    const stats=host.getStats();
    statsMatch &&= stats.activeDraws===direct.info.render.calls && stats.activeTriangles===direct.info.render.triangles;
    return direct.domElement.toDataURL();
  }
  try {
    const frames = times.map(draw);
    const deterministic = times.every((_,i) => draw(times.at(-1-i)) === frames.at(-1-i));
    // Render from the box center with both projections and repeat after a quality switch.
    let inside=true,centerOpacity=null;
    host.sample(b.impactSec+.22);
    const box=host.group.children.find(m=>m.visible&&m.material?.side===T.BackSide&&m.geometry?.type==="BoxGeometry");
    if(box){
      const ortho=new T.OrthographicCamera(-.4,.4,.225,-.225,.05,100);
      if(host.getStats().lobes){
        // Isolate the volume from shaft, sparks and floor. Sample the exact
        // axial pixel on an odd-sized transparent target at impact + 220 ms.
        const target=new T.WebGLRenderTarget(9,9),pixel=new Uint8Array(4);
        try {
          host.sample(b.impactSec+.22,{layerOverrides:{solo:[box.name]}});
          const center=box.getWorldPosition(new T.Vector3());
          ortho.position.copy(center);
          ortho.position.y+=10;
          ortho.up.set(0,0,-1);
          ortho.lookAt(center);
          direct.setClearAlpha(0);
          direct.setRenderTarget(target);
          direct.render(scene,ortho);
          direct.readRenderTargetPixels(target,4,4,1,1,pixel);
          centerOpacity=pixel[3]/255;
        } finally {
          direct.setRenderTarget(null);
          direct.setClearAlpha(1);
          target.dispose();
          host.sample(b.impactSec+.22);
        }
      }
      for(const c of [camera,ortho]){
        box.getWorldPosition(c.position);
        c.lookAt(c.position.clone().add(new T.Vector3(.1,.15,-1)));
        const close=()=>{
          direct.render(scene,c);
          return direct.domElement.toDataURL();
        };
        const image=close();
        host.setLOD(3);
        close();
        host.setLOD(0);
        inside &&= close()===image;
      }
    }
    host.dispose();
    const { geometries, textures } = direct.info.memory;
    return { deterministic, statsMatch, inside, centerOpacity, geometries, textures, frames:frames.length, ok:(centerOpacity===null||centerOpacity>.6) && inside && statsMatch && deterministic && !geometries && !textures };
  } finally {
    host.dispose();
    direct.dispose();
    direct.forceContextLoss();
  }
}

function getGpuInfo() {
  const gl = renderer.getContext(),
    ext = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    renderer: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    version: gl.getParameter(gl.VERSION),
  };
}
seek(b.impactSec);
window.__VFX_STUDIO__ = { ready: true, seek, rebuild, checkHost, getGpuInfo, getLayers: () => fx.layers };
