import * as T from "three";
import { resolveActors, createEffectContext, createResourceTracker } from "../core/ctx.mjs";
import { CAMERA_PRESETS } from "../core/contract.mjs";

import { combatant } from "./rigs.mjs";
import { arena, contactShadow } from "./arena.mjs";

// Host contract: actor.rgb is linear radiance premultiplied by MSAA coverage
// actor.a. Unpremultiply BEFORE applying the same display transform as color.
// Draw opaque occluders with zero RGBA and keep the ordinary depth test.
export const restoreVisibleGLSL = `
vec3 restoreVisible(vec3 color,vec3 lit,float coverage,float gain){
  return mix(color,lit,coverage*clamp(gain,0.,1.));
}`;

function compositor(renderer) {
  const type = renderer.extensions.has("EXT_color_buffer_float") ? T.HalfFloatType : T.UnsignedByteType;
  const hdr = new T.WebGLRenderTarget(1, 1, { type, samples: 4 });
  const actors = new T.WebGLRenderTarget(1, 1, { type, samples: 4, stencilBuffer: true });
  const bloomA = new T.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
  const bloomATmp = bloomA.clone();
  const bloomB = bloomA.clone();
  const bloomBTmp = bloomA.clone();
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const vertexShader = "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
  const blur = new T.ShaderMaterial({
    depthWrite: false,
    vertexShader,
    uniforms: {
      frame: { value: hdr.texture },
      dir: { value: new T.Vector2() },
      extract: { value: true },
    },
    fragmentShader: `varying vec2 vUv;
      uniform sampler2D frame;
      uniform vec2 dir;
      uniform bool extract;
      void main(){
        // 9-tap separable Gaussian with soft knee highlight extraction on the first pass.
        float w[5];
        w[0]=.227027; w[1]=.1945946; w[2]=.1216216; w[3]=.054054; w[4]=.016216;
        vec3 sum=vec3(0.);
        for(int i=-4;i<=4;i++){
          vec3 c=texture2D(frame,vUv+dir*float(i)).rgb;
          if(extract){
            float peak=max(max(c.r,c.g),c.b);
            float soft=clamp(peak-1.35+.4,0.,.8);
            soft=soft*soft/1.6;
            float contrib=max(soft,peak-1.35)/max(.001,peak);
            c*=min(1.,max(0.,contrib));
          }
          sum+=c*w[abs(i)];
        }
        gl_FragColor=vec4(sum,1.);
      }`,
  });
  const compose = new T.ShaderMaterial({
    depthWrite: false,
    vertexShader,
    uniforms: {
      frame: { value: hdr.texture },
      nearGlow: { value: bloomA.texture },
      farGlow: { value: bloomB.texture },
      flash: { value: 0 },
      gain: { value: 0 },
      lit: { value: null },
      showMask: { value: false },
    },
    fragmentShader: `varying vec2 vUv;
      uniform sampler2D frame,nearGlow,farGlow;
      uniform float flash,gain;
      uniform sampler2D lit;
      uniform bool showMask;
      ${restoreVisibleGLSL}
      void main(){
        vec3 base=texture2D(frame,vUv).rgb;
        vec3 near=texture2D(nearGlow,vUv).rgb;
        vec3 far=texture2D(farGlow,vUv).rgb;
        vec3 c=base+.28*near+.44*far;
        c+=flash*(.12+.36*c);
        vec2 p=vUv-.5;
        gl_FragColor=vec4(c*(1.-.54*dot(p,p)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        if(gain>0.){
          vec4 actor=texture2D(lit,vUv);
          float mask=actor.a;
          if(showMask){gl_FragColor=vec4(vec3(mask),1.);return;}
          if(mask>0.){
            vec3 ref=actor.rgb/mask;
            #ifdef TONE_MAPPING
              ref=toneMapping(ref);
            #endif
            gl_FragColor.rgb=restoreVisible(gl_FragColor.rgb,linearToOutputTexel(vec4(ref,1.)).rgb,mask,gain);
          }
        }
      }`,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), blur);
  return {
    hdr,
    actors,
    present(dest, flash, gain = 0, showMask = false) {
      compose.uniforms.gain.value = gain;
      compose.uniforms.lit.value = gain ? actors.texture : null;
      compose.uniforms.showMask.value = showMask;
      quad.material = blur;
      const passes = [
        [hdr, bloomATmp, bloomA, Math.max(1, hdr.width >> 1), Math.max(1, hdr.height >> 1), true, 1.35],
        [bloomA, bloomBTmp, bloomB, Math.max(1, hdr.width >> 2), Math.max(1, hdr.height >> 2), false, 1.85],
      ];
      for (const [src, tmp, out, w, h, extract, spread] of passes) {
        tmp.setSize(w, h);
        out.setSize(w, h);
        blur.uniforms.frame.value = src.texture;
        blur.uniforms.extract.value = extract;
        blur.uniforms.dir.value.set(spread / w, 0);
        renderer.setRenderTarget(tmp);
        renderer.render(quad, screen);
        blur.uniforms.frame.value = tmp.texture;
        blur.uniforms.extract.value = false;
        blur.uniforms.dir.value.set(0, spread / h);
        renderer.setRenderTarget(out);
        renderer.render(quad, screen);
      }
      quad.material = compose;
      compose.uniforms.flash.value = flash;
      renderer.setRenderTarget(dest);
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.render(quad, screen);
    },
    dispose() {
      for (const resource of [quad.geometry, blur, compose, hdr, actors, bloomA, bloomATmp, bloomB, bloomBTmp])
        resource.dispose();
    },
  };
}

function requireStandardDepth(renderer) {
  const caps = renderer?.capabilities;
  if (caps?.logarithmicDepthBuffer || caps?.reversedDepthBuffer)
    throw Error("Volume shaders require a standard WebGL depth buffer");
}

export function createStage(renderer) {
  requireStandardDepth(renderer);
  const scene = new T.Scene();
  const illuminate = arena(scene);
  const caster = combatant(true),
    actors = [],
    casterShadow = contactShadow(0.87);
  const hit = new T.Mesh(
    new T.SphereGeometry(1, 16, 10),
    new T.MeshBasicMaterial({
      wireframe: true,
      transparent: true,
      opacity: 0.36,
      color: 0xffffff,
      depthWrite: false,
    }),
  );
  scene.add(caster, casterShadow, hit);
  const opaque = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1) });
  const post = compositor(renderer);
  // Preserve each occluder's vertex shader (including instanced displacement).
  // Zero/zero blending writes transparent black wherever it wins the depth test.
  const units = new WeakSet(),
    saved = new Map(),
    hidden = [];
  caster.traverse((m) => units.add(m));
  const clear = new T.Color();
  function renderActors(camera) {
    const background = scene.background,
      alpha = renderer.getClearAlpha();
    renderer.getClearColor(clear);
    try {
      scene.background = null;
      renderer.setClearColor(0, 0);
      scene.traverseVisible((m) => {
        if (!m.isMesh) return;
        const mat = m.material;
        if (mat.transparent && !m.userData.actorEmission) {
          hidden.push(m);
          m.visible = false;
          return;
        }
        if (saved.has(mat)) return;
        const {
          blending,
          blendSrc,
          blendDst,
          blendSrcAlpha,
          blendDstAlpha,
          stencilWrite,
          stencilRef,
          stencilZPass,
          stencilFunc,
        } = mat;
        saved.set(mat, {
          blending,
          blendSrc,
          blendDst,
          blendSrcAlpha,
          blendDstAlpha,
          stencilWrite,
          stencilRef,
          stencilZPass,
          stencilFunc,
        });
        mat.stencilWrite = true;
        mat.stencilRef = units.has(m) || mat.transparent ? 1 : 0;
        mat.stencilZPass = T.ReplaceStencilOp;
        if (units.has(m)) return;
        mat.blending = T.CustomBlending;
        mat.blendSrc = mat.blendDst = T.ZeroFactor;
        if (mat.transparent) {
          // Add actor-bound emission only to covered samples, preserving coverage.
          mat.stencilFunc = T.EqualStencilFunc;
          mat.blendSrc = T.SrcAlphaFactor;
          mat.blendDst = mat.blendDstAlpha = T.OneFactor;
          mat.blendSrcAlpha = T.ZeroFactor;
        }
      });
      renderer.setRenderTarget(post.actors);
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      renderer.setClearColor(clear, alpha);
      for (const [mat, props] of saved) Object.assign(mat, props);
      saved.clear();
      for (const m of hidden) m.visible = true;
      hidden.length = 0;
    }
  }
  const perspective = new T.PerspectiveCamera(38, 1, 0.05, 100),
    ortho = new T.OrthographicCamera(-4, 4, 3, -3, 0.05, 100);
  const size = new T.Vector2();
  const cameraPositions = {
    orbit: [7.4, 5.2, 5.4],
    iso: [-4.8, 6.4, 10],
    topdown: [0, 10, 0.001],
    shoulder: [-8, 2.8, 2.4],
  };
  let attached;
  function render(runtime, t, inputs = {}) {
    const preset = inputs.camera ?? "iso";
    if (!CAMERA_PRESETS.includes(preset)) {
      throw new RangeError(`Unknown camera preset "${preset}"; expected one of [${CAMERA_PRESETS.join(", ")}]`);
    }
    const camera = ["iso", "topdown"].includes(preset) ? ortho : perspective;
    const state = runtime.sample(t, inputs) ?? {};
    const { caster: origin, target, victims } = state.actors ?? resolveActors(inputs);
    caster.position.fromArray(origin);
    casterShadow.position.set(origin[0], 0.003, origin[2]);
    caster.rotation.y = Math.atan2(target[0] - origin[0], target[2] - origin[2]);
    caster.visible = casterShadow.visible = !inputs.hideActors;
    caster.aim(state.casterAim ?? 0);
    if (!inputs.casterTip) state.onTip?.(caster.tip());
    while (actors.length < victims.length) {
      // Share the baked suit and shadow resources even for large formations.
      const actor = actors[0]?.actor.clone() ?? combatant(),
        shadow = actors[0]?.shadow.clone() ?? contactShadow(0.82);
      actor.traverse((m) => units.add(m));
      actors.push({ actor, shadow });
      scene.add(actor, shadow);
    }
    actors.forEach(({ actor, shadow }, i) => {
      const v = victims[i];
      actor.visible = shadow.visible = !!v;
      if (!v) return;
      actor.position.fromArray(v.position);
      actor.rotation.set(0, -0.73, 0, "XYZ");
      actor.visible = shadow.visible = !inputs.hideActors;
      if (state.hitbox) {
        if (v.reaction === "evade") actor.position.z += 1.15;
        else actor.rotation.z = v.reaction === "hit" ? -0.24 : 0.12;
      }
      shadow.position.set(actor.position.x, 0.003, actor.position.z);
    });
    hit.position.fromArray(target);
    hit.scale.setScalar(state.hitbox?.radius ?? 0);
    illuminate(inputs.hideEffect ? [] : state.lights, target);

    renderer.getDrawingBufferSize(size);
    const aspect = size.x / size.y;

    const h = Math.max(3.25, 4.4 / aspect);
    ortho.left = -h * aspect;
    ortho.right = h * aspect;
    ortho.top = h;
    ortho.bottom = -h;
    perspective.aspect = aspect;
    camera.position.fromArray(cameraPositions[preset]);
    camera.lookAt((state.postFx?.shake ?? 0) + 0.15, 1.48, 0);
    camera.updateProjectionMatrix();
    if (attached !== runtime.group) {
      attached?.removeFromParent();
      attached = runtime.group;
      scene.add(attached);
    }
    const previous = renderer.getRenderTarget(),
      tone = renderer.toneMapping,
      exposure = renderer.toneMappingExposure,
      space = renderer.outputColorSpace;
    try {
      opaque.setSize(size.x, size.y);
      post.hdr.setSize(size.x, size.y);
      attached.visible = hit.visible = false;
      renderer.setRenderTarget(opaque);
      renderer.render(scene, camera);
      const gain =
        inputs.hideEffect || inputs.hideActors ? 0 : T.MathUtils.clamp(state.readability?.restoreGain || 0, 0, 1);
      attached.visible = !inputs.hideEffect;
      if (gain && !inputs.disableRestore) {
        post.actors.setSize(size.x, size.y);
        renderActors(camera);
      }
      hit.visible = !!(inputs.hitbox && !inputs.hideEffect && state.hitbox);
      renderer.setRenderTarget(post.hdr);
      renderer.render(scene, camera);
      post.present(
        previous,
        inputs.hideEffect ? 0 : (state.postFx?.flash ?? 0),
        inputs.disableRestore ? 0 : gain,
        inputs.showMask,
      );
    } finally {
      renderer.setRenderTarget(previous);
      renderer.toneMapping = tone;
      renderer.toneMappingExposure = exposure;
      renderer.outputColorSpace = space;
      attached.visible = true;
    }
  }
  return {
    scene,
    depthTexture: opaque.depthTexture,
    render,
    dispose() {
      attached?.removeFromParent();
      post.dispose();

      const tracker = createResourceTracker();
      tracker.trackTree(scene);
      tracker.track(opaque);
      tracker.dispose();
    },
  };
}

export function createHostEffect(effectFactory, { renderer, scene, ...options }) {
  requireStandardDepth(renderer);
  const ctx = createEffectContext(options);
  const fx = effectFactory({ ...ctx, renderer, scene });
  scene.add(fx.group);
  return {
    ...fx,
    resources: ctx.resources,
    dispose() {
      fx.group.removeFromParent();
      fx.dispose();
      ctx.resources.dispose();
    },
  };
}
