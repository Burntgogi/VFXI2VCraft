import * as T from "three";
import { clampLOD, effectFrame } from "../core/ctx.mjs";
import { ring, softDepth, depthGLSL } from "./primitives.mjs";

// Trace backwards from the box exit in local units. Both truncations use eye-space z.
export const boxRay =
  depthGLSL +
  `
uniform mat4 modelViewMatrix,projectionMatrix;
void raySegment(vec3 exitPoint,out vec3 origin,out vec3 direction,out float span){
 vec3 view=(modelViewMatrix*vec4(exitPoint,1.)).xyz;
 vec3 back=isOrtho?vec3(0,0,1):-normalize(view);
 vec3 delta=mat3(inverse(modelViewMatrix))*back;
 float speed=length(delta);
 direction=-delta/speed;
 vec3 distances=(1.+sign(direction)*exitPoint)/max(abs(direction),vec3(1e-9));
 float front=min(min(distances.x,min(distances.y,distances.z)),(-cameraNear-view.z)*speed/back.z);
 float rear=max(0.,-depthGap()*speed/back.z);
 if(front<=rear)discard;
 origin=exitPoint-front*direction;
 span=front-rear;
}`;

export function cast(ctx, group, manifest, volume, floor, texture, light, options) {
  const { radius, impact, duration, gain, update, quality } = options;
  if (manifest.length !== group.children.length) throw Error("Layer manifest length mismatch");
  const boundaryStart = options.boundaryStart ?? (impact > 0.32 ? 0.32 : impact * 0.5);
  if (!Number.isFinite(boundaryStart) || boundaryStart < 0 || boundaryStart >= impact) {
    throw RangeError(`boundaryStart (${boundaryStart}) must satisfy 0 <= boundaryStart < impact (${impact})`);
  }
  const boundary = ring(ctx, options.tint, 0.007);
  group.add(boundary);
  manifest.push(["boundary", boundaryStart, impact]);
  const exposureUniforms = new Set();
  const layers = manifest.map(([id, start, end], i) => {
    const mesh = group.children[i];
    mesh.name = id;
    mesh.frustumCulled = false;
    // Keep equal-depth opaque ties independent of host material creation order.
    if (!mesh.material.transparent) mesh.renderOrder = 1;
    const m = mesh.material;
    if (!m.isShaderMaterial && ctx.colorSpace === "linear") {
      m.toneMapped = false;
      m.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <colorspace_fragment>",
          "gl_FragColor.rgb=sRGBTransferOETF(max(gl_FragColor,vec4(0.))).rgb;",
        );
      };
    }
    if (m.isShaderMaterial) {
      m.toneMapped = ctx.colorSpace === "srgb";
      m.uniforms.uExposure ??= { value: 1 };
      exposureUniforms.add(m.uniforms.uExposure);
      m.uniforms.opacity = { value: 1 };
      m.fragmentShader = `uniform float uExposure,opacity;
#define main shadeCast
${m.fragmentShader}
#undef main
void main(){
 shadeCast();
 gl_FragColor.rgb*=uExposure;
 ${mesh === floor ? "gl_FragColor*=opacity;" : ""}
 ${m.toneMapped ? "#include <tonemapping_fragment>\n #include <colorspace_fragment>" : "gl_FragColor.rgb=sRGBTransferOETF(max(gl_FragColor,vec4(0.))).rgb;"}
}`;
    }
    return { id, start, end };
  });
  volume.material.side = T.BackSide;
  softDepth(volume, ctx);
  ctx.resources.track(texture);
  ctx.resources.trackTree(group);
  let lod = ctx.lod,
    last,
    generation = 0;
  const vectors = [],
    lightPosition = new T.Vector3();
  let cursor, scale, lastTip;
  const cloneActors = (f) => ({
    caster: [...f.caster],
    target: [...f.target],
    victims: f.victims.map((v) => ({ ...v, position: [...v.position] })),
  });
  function local(p) {
    const v = (vectors[cursor++] ??= new T.Vector3());
    return v.fromArray(p).sub(group.position).divideScalar(scale);
  }
  function sample(time, inputs) {
    return render(time, effectFrame(ctx, inputs, radius));
  }
  function render(time, f) {
    const token = ++generation;
    lastTip = null;
    if (f.layerOverrides) {
      const { solo = [], mute = [] } = f.layerOverrides;
      f.layerOverrides = { solo: [...solo], mute: [...mute] };
    }
    const t = Number.isFinite(time) ? ctx.clamp(time, 0, duration) : 0;
    last = [time, f];
    group.position.fromArray(f.target);
    group.scale.setScalar(f.worldScale);
    cursor = 0;
    scale = f.worldScale;
    const r = f.hitboxRadius / f.worldScale;
    const state = update(t, f, local, r);
    boundary.scale.setScalar(r);
    boundary.position.y = 0.025;
    boundary.visible = t >= boundaryStart && t < impact;
    boundary.material.opacity = 0.68;
    boundary.material.color.copy(options.tint).multiplyScalar(f.exposure);
    const u = floor.material.uniforms;
    u.opacity.value = f.decalOpacity;
    for (const u of exposureUniforms) u.value = f.exposure;
    const visible = f.layerOverrides && ctx.resolveVisibleLayers(layers, f.layerOverrides);
    for (const mesh of group.children)
      mesh.visible &&= t > 0 && t < duration && (!visible || visible.has(mesh.name));
    const active = group.children.some((m) => m.visible);
    const position = lightPosition
      .fromArray(light.position)
      .multiplyScalar(f.worldScale)
      .add(group.position)
      .toArray();
    const pulse = Math.exp(-Math.abs(t - impact) * 10);
    return {
      ...state,
      actors: cloneActors(f),
      onTip:
        state.onTip &&
        ((value) => {
          if (token !== generation) return;
          state.onTip(value);
          lastTip = Array.isArray(value)
            ? [...value]
            : value && typeof value === "object" && "x" in value
              ? [value.x, value.y, value.z]
              : structuredClone(value);
        }),
      hitbox: t >= impact && t < options.end ? { radius: f.hitboxRadius } : null,
      lights: active
        ? [
            {
              ...light,
              position,
              color: [...light.color],
              intensity: light.intensity * f.exposure,
              distance: light.distance * f.worldScale,
            },
          ]
        : [],
      readability: {
        restoreGain: active
          ? gain *
            ctx.smoothstep(options.restoreStart, options.restoreEnd ?? impact, t) *
            (1 - ctx.smoothstep(duration - 0.2, duration, t))
          : 0,
      },
      postFx: { flash: active ? pulse * options.flash : 0, shake: active ? 0.052 * pulse * Math.sin(t * 85) : 0 },
    };
  }
  function setLOD(value) {
    const next = clampLOD(value);
    if (last && next === lod) return;
    lod = next;
    quality(lod);
    if (last) {
      const tip = lastTip;
      const state = render(...last);
      if (tip) state.onTip(tip);
    }
  }
  setLOD(lod);
  sample(0, {});
  function getStats() {
    let activeDraws = 0,
      activeTriangles = 0,
      instances = 0;
    group.traverseVisible((m) => {
      const g = m.geometry;
      const n = m.isInstancedMesh ? m.count : g?.instanceCount;
      if (!g || !m.material.visible || n === 0) return;
      activeDraws++;
      instances += n ?? 0;
      activeTriangles += ((g.index ?? g.attributes.position).count / 3) * (n ?? 1);
    });
    const u = volume.material.uniforms;
    return {
      lod,
      activeDraws,
      activeTriangles,
      instances,
      raymarchSteps: volume.visible ? u.steps.value : 0,
      lobes: volume.visible ? ((u.count ?? u.lobes)?.value ?? 0) : 0,
    };
  }
  return {
    group,
    layers,
    sample,
    setLOD,
    getStats,
    dispose() {
      last = null;
      group.removeFromParent();
      ctx.resources.dispose();
    },
  };
}
