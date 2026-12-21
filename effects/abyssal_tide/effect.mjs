// SPDX-License-Identifier: LicenseRef-Serio-Permissive-1.2
import * as T from "three";
import { cast, boxRay } from "../../three/cast.mjs";
import { uniforms, noiseField, softDepth, luminous } from "../../three/primitives.mjs";
import * as shader from "./shaders.mjs";

function spiral() {
  const vertices = [];
  for (let i = 0; i < 7; i++) {
    const points = Array.from({ length: 60 }, (_, j) => {
      const v = j / 59,
        angle = i * 2.4 + v * 5,
        r = 0.38 + 0.68 * v;
      return new T.Vector3(Math.cos(angle) * r, v * (1.1 + 0.19 * i), Math.sin(angle) * r);
    });

    const tube = new T.TubeGeometry(new T.CatmullRomCurve3(points), 20, 0.008 + i * 0.001, 3);
    const a = tube.attributes.position;
    for (const j of tube.index.array) vertices.push(a.getX(j), a.getY(j), a.getZ(j));
  }
  return new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
}
export function createEffect(ctx) {
  const S = ctx.smoothstep,
    group = new T.Group(),
    field = noiseField(ctx.seed);
  const aqua = new T.Color(0.045, 2.1, 1.85),
    dummy = new T.Object3D();
  const light = { position: [0, 1.4, 0], color: [0.02, 0.73, 0.79], distance: 7, intensity: 0 };
  function material(vertexShader, fragmentShader, blending = T.AdditiveBlending) {
    return new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      blending,
      uniforms: uniforms({ field, time: 0, fade: 1, growth: 0, split: 0, collapse: 0 }),
      side: T.DoubleSide,
      forceSinglePass: true,
      transparent: true,
      depthWrite: false,
    });
  }
  function planes(n, x = 1, y = 1) {
    const g = new T.InstancedBufferGeometry(),
      base = new T.PlaneGeometry(1, 1, x, y);
    g.index = base.index;
    g.attributes = base.attributes;
    g.instanceCount = n;
    return g;
  }
  const bed = new T.Mesh(
    new T.PlaneGeometry(4.8, 4.8).rotateX(-Math.PI / 2),
    material(shader.surface, shader.floor),
  );
  bed.position.y = 0.018;
  const vortex = new T.Mesh(spiral(), luminous(aqua));
  const wave = softDepth(
    new T.Mesh(planes(2, 18, 16), material(shader.waveVertex, shader.waveFragment, T.NormalBlending)),
    ctx,
  );
  const ward = new T.InstancedMesh(
    new T.PlaneGeometry(2, 2, 2, 2),
    material(shader.wardVertex, shader.wardFragment),
    128,
  );
  function batch(key, n) {
    const g = planes(n),
      rand = ctx.rng(key);
    g.setAttribute("rnd", new T.InstancedBufferAttribute(Float32Array.from({ length: 4 * n }, rand), 4));
    return new T.Mesh(g, material(shader.drops, shader.foam));
  }
  const foam = batch("foam", 320),
    spray = batch("spray", 320);
  foam.material.defines = { CREST: 1 };
  const mist = new T.Mesh(
    new T.BoxGeometry(2, 2, 2),
    material(
      "varying vec3 exitPoint;void main(){exitPoint=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      boxRay + shader.mist,
      T.NormalBlending,
    ),
  );
  mist.material.uniforms.steps = { value: 28 };
  group.add(bed, vortex, wave, ward, foam, spray, mist);
  group.children.forEach((m, i) => (m.renderOrder = i + 2));
  const layers = [
    ["floor_caustics", 0.02, 2.7],
    ["caster_vortex", 0, 1.09],
    ["breaker_wave", 0.27, 1.75],
    ["defensive_ward", 0.55, 1.84],
    ["crest_foam", 0.38, 1.63],
    ["spray_droplets", 1.02, 2.42],
    ["sea_mist", 0.5, 2.62],
  ];
  const authoredCount = layers.length;
  function quality(lod) {
    mist.material.uniforms.steps.value = [28, 22, 16, 12][lod];
    foam.geometry.instanceCount = spray.geometry.instanceCount = [320, 240, 160, 96][lod];
  }
  function update(t, f, local, r) {
    const size = r / 2.15,
      caster = local(f.caster),
      yaw = Math.atan2(caster.z, -caster.x);
    const growth = S(0.27, 0.78, t),
      split = S(0.91, 1.16, t),
      collapse = S(1.18, 1.73, t);
    for (let i = 0; i < authoredCount; i++) {
      const m = group.children[i],
        u = ctx.phaseU(t, layers[i][1], layers[i][2]);
      m.visible = u >= 0;
      const a = Math.max(0, Math.min(1, u * 8, (1 - u) * 6));
      if (m === vortex) {
        vortex.position.copy(caster);
        vortex.rotation.y = t * 7;
        vortex.scale.setScalar(0.45 + 0.55 * a);
        vortex.material.opacity = a * 0.38;
        vortex.material.color.copy(aqua).multiplyScalar(f.exposure);
        continue;
      }
      const v = m.material.uniforms;
      v.time.value = t;
      v.fade.value = a;
      v.growth.value = growth;
      v.split.value = split;
      v.collapse.value = collapse;
      if (m === ward) continue;
      m.scale.setScalar(size);
      if (m === bed) v.fade.value *= 0.5 + 0.65 * S(0.52, 1.1, t);
      if (m === wave || m === foam)
        m.position.copy(caster).multiplyScalar(0.9 - 0.82 * S(0.27, 1.18, t) - 0.45 * S(1.1, 1.78, t));
      if (m === wave || m === foam || m === spray) m.rotation.y = yaw;
      if (m === foam) v.fade.value *= 0.65;
      if (m === mist) {
        const reach = size * (1.4 + 2 * S(0.5, 1.8, t));
        m.scale.set(reach, 0.42 * size, reach);
        m.position.y = 0.12 * size;
        v.fade.value *= 0.21 * (1 - S(1.6, 2.62, t));
      }
    }
    ward.count = 0;
    if (ward.visible)
      for (const v of f.victims) {
        if (v.reaction === "evade" || v.reaction === "hit") continue;
        const size = v.reaction === "guard" ? 1 : 1 - S(1.28, 1.54, t);
        dummy.position.copy(local(v.position));
        dummy.position.y += 1.02;
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(size);
        dummy.updateMatrix();
        ward.setMatrixAt(ward.count++, dummy.matrix);
      }
    if (ward.count) {
      ward.instanceMatrix.clearUpdateRanges();
      ward.instanceMatrix.addUpdateRange(0, 16 * ward.count);
      ward.instanceMatrix.needsUpdate = true;
    }

    ward.visible = ward.count > 0;
    light.intensity = 0.85 + 1.4 * Math.exp(-Math.abs(t - 1.1) * 7);
    return { casterAim: S(0, 0.36, t) * (1 - S(1.1, 1.94, t)) };
  }
  return cast(ctx, group, layers, mist, bed, field, light, {
    radius: 2.15,
    impact: 1.1,
    end: 1.5,
    duration: 2.7,
    gain: 0.9,
    restoreStart: 0.2,
    restoreEnd: 0.72,
    flash: 0,
    tint: aqua,
    update,
    quality,
  });
}
