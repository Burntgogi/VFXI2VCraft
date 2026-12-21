import * as T from "three";
import { hash3, lcgUint32 as lcgStep } from "../core/ctx.mjs";
function smoothstep01(t) {
  return t * t * (3 - 2 * t);
}
function periodicLattice(size, seed) {
  const arr = new Float32Array(size * size * size);
  let i = 0;
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) arr[i++] = hash3(x, y, z, seed);
  return arr;
}
function samplePeriodic(grid, size, u, v, w) {
  const x = u * size,
    y = v * size,
    z = w * size;
  const x0 = Math.floor(x) % size,
    y0 = Math.floor(y) % size,
    z0 = Math.floor(z) % size;
  const x1 = (x0 + 1) % size,
    y1 = (y0 + 1) % size,
    z1 = (z0 + 1) % size;
  const fx = smoothstep01(x - Math.floor(x)),
    fy = smoothstep01(y - Math.floor(y)),
    fz = smoothstep01(z - Math.floor(z));
  const at = (ix, iy, iz) => grid[(iz * size + iy) * size + ix];
  const c00 = at(x0, y0, z0) * (1 - fx) + at(x1, y0, z0) * fx;
  const c10 = at(x0, y1, z0) * (1 - fx) + at(x1, y1, z0) * fx;
  const c01 = at(x0, y0, z1) * (1 - fx) + at(x1, y0, z1) * fx;
  const c11 = at(x0, y1, z1) * (1 - fx) + at(x1, y1, z1) * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}
export function noiseField(seed) {
  const S = 32;
  const rLo = periodicLattice(4, seed);
  const rHi = periodicLattice(8, lcgStep(seed));
  const gLo = periodicLattice(8, lcgStep(lcgStep(seed)));
  const gHi = periodicLattice(16, lcgStep(lcgStep(lcgStep(seed))));
  const data = new Uint8Array(S ** 3 * 2);
  let i = 0;
  for (let z = 0; z < S; z++)
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const u = x / S,
          v = y / S,
          w = z / S;
        const r = 0.65 * samplePeriodic(rLo, 4, u, v, w) + 0.35 * samplePeriodic(rHi, 8, u, v, w);
        const g = 0.6 * samplePeriodic(gLo, 8, u, v, w) + 0.4 * samplePeriodic(gHi, 16, u, v, w);
        data[i++] = Math.min(255, Math.floor(r * 256));
        data[i++] = Math.min(255, Math.floor(g * 256));
      }
  const texture = new T.Data3DTexture(data, S, S, S);
  texture.format = T.RGFormat;
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export const depthGLSL = `
uniform sampler2D opaqueDepth;
uniform bool hasDepth,isOrtho;
uniform float cameraNear,cameraFar;
uniform vec2 resolution;
float eyeDepth(float d){
 return isOrtho?mix(cameraNear,cameraFar,d):cameraNear*cameraFar/(cameraFar-d*(cameraFar-cameraNear));
}
float depthGap(){
 return hasDepth?eyeDepth(texture2D(opaqueDepth,gl_FragCoord.xy/resolution).r)-eyeDepth(gl_FragCoord.z):1e4;
}`;
export const uniforms = (values) => Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }]));
export function softDepth(mesh, ctx) {
  const u = mesh.material.uniforms;
  Object.assign(
    u,
    uniforms({
      opaqueDepth: ctx.depthTexture,
      hasDepth: !!ctx.depthTexture,
      isOrtho: false,
      cameraNear: 0.05,
      cameraFar: 100,
      resolution: new T.Vector2(),
    }),
  );
  mesh.onBeforeRender = (r, s, c) => {
    u.isOrtho.value = !!c.isOrthographicCamera;
    u.cameraNear.value = c.near;
    u.cameraFar.value = c.far;
    const target = r.getRenderTarget();
    if (target) u.resolution.value.set(target.width, target.height);
    else r.getDrawingBufferSize(u.resolution.value);
  };
  return mesh;
}
export function luminous(color) {
  return new T.MeshBasicMaterial({
    color,
    side: T.DoubleSide,
    // Additive surfaces do not need sorted back/front passes.
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
}
export function ring(ctx, color, width = 0.012) {
  return ctx.resources.track(
    new T.Mesh(new T.RingGeometry(1 - width, 1, 64).rotateX(-Math.PI / 2), luminous(color)),
  );
}
