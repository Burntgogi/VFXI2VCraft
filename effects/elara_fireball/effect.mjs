import * as T from "three";
import { cast, boxRay } from "../../three/cast.mjs";

const levels = [
  // samples, lobes, filaments, sparks, rocks, jets, smoke, tongues
  [56, 13, 15, 220, 50, 17, 25, 16],
  [40, 11, 10, 148, 34, 13, 18, 12],
  [28, 9, 7, 96, 22, 9, 12, 8],
  [18, 7, 4, 54, 12, 6, 7, 4],
];
const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b);

// A periodic vector potential. Central differences give a curl field on the torus.
// Alpha is a separate scalar density channel. No simulation or texture updates.
const fields = new Map();
function bake(rand) {
  const field = new Float32Array(32768 * 4);
  const index = (x, y, z) => 4 * ((x & 31) + 32 * (y & 31) + 1024 * (z & 31));
  for (const n of [4, 8, 16, 32]) {
    const data = new Float32Array(4 * n ** 3);
    for (let i = 0; i < data.length; i++) data[i] = rand() - 0.5;
    for (let i = 0; i < 32768; i++) {
      const x = ((i & 31) * n) / 32,
        y = (((i >> 5) & 31) * n) / 32,
        z = ((i >> 10) * n) / 32;
      const a = smooth(0, 1, x % 1),
        b = smooth(0, 1, y % 1),
        c = smooth(0, 1, z % 1);
      for (let j = 0; j < 8; j++) {
        const dx = j & 1,
          dy = (j >> 1) & 1,
          dz = j >> 2;
        const k = 4 * ((((x + dx) % n) | 0) + n * (((y + dy) % n) | 0) + n * n * (((z + dz) % n) | 0));
        const w = ((dx ? a : 1 - a) * (dy ? b : 1 - b) * (dz ? c : 1 - c) * 4) / n;
        for (let h = 0; h < 4; h++) field[i * 4 + h] += data[k + h] * w;
      }
    }
  }
  const bytes = new Uint8ClampedArray(field.length);
  for (let i = 0; i < 32768; i++) {
    const x = i & 31,
      y = (i >> 5) & 31,
      z = i >> 10;
    const xp = index(x + 1, y, z),
      xm = index(x - 1, y, z),
      yp = index(x, y + 1, z),
      ym = index(x, y - 1, z),
      zp = index(x, y, z + 1),
      zm = index(x, y, z - 1),
      j = 4 * i;
    bytes[j] = 128 + 245 * (field[yp + 2] - field[ym + 2] - (field[zp + 1] - field[zm + 1]));
    bytes[j + 1] = 128 + 245 * (field[zp] - field[zm] - (field[xp + 2] - field[xm + 2]));
    bytes[j + 2] = 128 + 245 * (field[xp + 1] - field[xm + 1] - (field[yp] - field[ym]));
    bytes[j + 3] = 128 + 192 * field[j + 3];
  }
  return new Uint8Array(bytes.buffer);
}
function eddies({ seed, rng }) {
  if (!fields.has(seed)) {
    if (fields.size >= 16) fields.delete(fields.keys().next().value);
    fields.set(seed, bake(rng("eddies")));
  }
  const tex = new T.Data3DTexture(fields.get(seed).slice(), 32, 32, 32);
  tex.format = T.RGBAFormat;
  tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping;
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const common = `
uniform highp sampler3D uFog;
uniform float t,age,r,seed,flight,energy;
uniform int lod;
uniform vec3 orb,start,hit,caster,gold,coal,ember;
vec4 field(vec3 p){return texture(uFog,p)-.5;}
float sat(float x){return clamp(x,0.,1.);}
float sq(float x){return x*x;}
const float PI=3.14159265;
`;
const cells = `
vec3 hash3(vec3 p){
 p=fract(p*vec3(.1031,.1030,.0973)+seed);
 p+=dot(p,p.yxz+33.33);
 return fract((p.xxy+p.yxx)*p.zyx);
}
float fault(vec3 p){
 vec2 f=vec2(9.);
 for(int i=0;i<27;i++){
  vec3 o=vec3(i%3,(i/3)%3,i/9)-1.;
  vec3 d=o+.14+.72*hash3(floor(p)+o)-fract(p);
  float h=dot(d,d);
  f=vec2(min(f.x,h),min(f.y,max(f.x,h)));
 }
 return sqrt(f.y)-sqrt(f.x);
}
`;
const vertex = `
varying vec3 v,eye;
void main(){
 v=position;
 eye=(inverse(modelViewMatrix)*vec4(0,0,0,1)).xyz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const sphere = `
varying vec3 v,eye;
void main(){
 vec3 p=normalize(v);
 vec4 n=field(p*.65+vec3(0,-t*.7,0));
 float gap=fault(p*1.29+.133*n.xyz+vec3(0,0,t*.95));
 float charge=1.-smoothstep(.26,.36,t);
 float h=exp(-gap*12.);
 float rim=pow(max(0.,1.-sat(dot(p,normalize(eye-v)))),3.);
 vec3 rock=mix(coal,ember,sat(.15+.34*p.y+n.w*.63+h*.56+charge*.45));
 vec3 c=rock+vec3(.083,.012,.002)+ember*(rim*.55+.04+charge*.40);
 c+=gold*(h*1.12+.32*rim+charge*(.36+1.6*n.w)) + vec3(.8,.62,.2)*exp(-gap*24.);
 c+=charge*gold*.68*exp(-3.*dot(v.xy,v.xy));
 // Incandescent seams flare before the ground ring breaks free.
 float ignite=smoothstep(.60,.67,t);
 c+=ignite*(gold*(.038+1.01*h+.19*rim)+vec3(.71,.44,.13)*exp(-gap*18.));
 gl_FragColor=vec4(c,1.);
}`;
const volume = `
varying vec3 v,eye;
${boxRay}
uniform vec4 lobes[13];
uniform int steps,count;
void main(){
 vec3 entry,rd;
 float span;
 raySegment(v,entry,rd,span);
 float ds=span/float(steps);
 vec3 p=entry+rd*(.5*ds);
 vec4 sum=vec4(0.);
 vec3 front=v;
 float crust=smoothstep(.19,.32,age)*(1.-smoothstep(.40,.50,age));
 float cool=smoothstep(.62,.86,age);
 float kick=smoothstep(.40,.46,age)*(1.-smoothstep(.48,.64,age));
 for(int i=0;i<56;i++,p+=rd*ds){
  if(i>=steps)break;
  if(dot(p,p)>1.05)continue;
  // Advect the skin along the radial roll, independently of lobe centres.
  vec3 adv=p-vec3(0,age*1.42,0)-vec3(p.x,0.,p.z)*(.41*sin(7.*age));
  vec4 n=field(adv*.56);
  vec4 m=field(adv*1.7+.08*n.xyz);
  vec3 w=p+.057*n.xyz+.026*m.xyz;
  float d=5.,next=5.;
  vec3 face=vec3(0);
  for(int j=0;j<13;j++){
   if(j>=count)break;
   vec3 delta=w-lobes[j].xyz;
   float f=length(delta)-lobes[j].w;
   next=min(next,max(f,d));
   if(f<d){d=f;face=delta;}
  }
  float fill=-d+.056*n.w+.032*m.w;
  if(fill<-.045)continue;
  if(sum.a<.07)front=p;
  float gap=fault(3.2*w+n.xyz*.16-vec3(0.,age*1.3,0.));
  float joint=exp(-max(0.,next-d)*21.);
  float seams=exp(-gap*10.);
  float core=exp(-6.*dot(w.xz,w.xz))*smoothstep(.1,.65,w.y);
  float heat=1.08*joint+.47*seams+core*.51+max(0.,fill-.04)*4.+.19*m.w;
  float shell=crust*smoothstep(.13,.61,length(w.xz));
  heat=heat*(1.-.91*cool)*(1.-.41*shell)+.115*kick+.28*(1.-smoothstep(.08,.16,age));
  heat+=seams*(.12+.17*crust);
  vec3 normal=normalize(face+.021*m.xyz);
  float side=.5+.5*dot(normal,normalize(vec3(-.35,1.,.35)));
  vec3 soot=mix(vec3(.055,.026,.031),coal,side+.46*n.w);
  vec3 rock=mix(soot,ember,.27*side*side+.28*n.w+.34*heat);
  vec3 fire=mix(ember*1.34,gold*1.31,smoothstep(.39,1.02,heat));
  vec3 color=mix(rock,fire,smoothstep(.22,.77,heat))+vec3(.38,.29,.17)*smoothstep(.93,1.55,heat);
  vec3 basalt=vec3(.065,.057,.068)+(.085+.15*m.w+.12*n.w)*side;
  color=mix(color,basalt,shell*(1.-smoothstep(.27,.50,heat))*.98);
  color=mix(color,soot,cool*.73);
  float density=smoothstep(-.043,.044,fill)*mix(48.,12.,cool);
  float a=1.-exp(-ds*density);
  sum+=(1.-sum.a)*vec4(color*a,a);
  if(sum.a>.988)break;
 }
 if(sum.a<.006)discard;
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(front,1.);
 gl_FragDepth=.5+.5*clip.z/clip.w;
 gl_FragColor=vec4(sum.rgb/sum.a,sum.a*smoothstep(0.,.056,age)*(1.-smoothstep(.715,.865,age)));
}`;
const floorFS = `
varying vec3 v;
void main(){
 vec2 p=v.xz*1.38;
 float dist=length(p);
 float snap=1.-pow(max(0.,1.-sat((age-.08)/.16)),3.);
 float wave=.32+.15*smoothstep(0.,.08,age)+.53*snap;
 if(dist>max(wave+.04,1.31))discard;
 vec4 n=field(vec3(p*.66,.2));
 vec4 m=field(vec3(p*2.1,.5));
 vec2 w=p+.066*n.xy;
 if(lod<3)w+=.027*m.zw;
 if(lod<2)w+=.010*field(vec3(6.*p,.6)).xy;
 vec2 q=w*(4.34-dist*1.16);
 float gap=fault(vec3(q,.41));
 float aa=max(.008,fwidth(gap)*.46);
 float line=1.-smoothstep(.011,.023+aa*.94,gap);
 float reach=smoothstep(-.12,.08,min(.21+snap*.84,1.04)-dist+.29*n.w+.21*m.w);
 float heat=1.-smoothstep(.95,2.13,age+.54*dist+.34*n.w);
 float glow=heat*(1.-smoothstep(.75,1.05,dist+.26*m.w));
 float stain=(1.-smoothstep(.56,.98,dist+.25*n.w+.14*m.w))*.91;
 vec3 basalt=vec3(.068,.036,.034)+vec3(.155,.093,.062)*(.5+n.w+m.w);
 vec3 c=mix(basalt,vec3(.021,.009,.012),line);
 c+=glow*(ember*.73*exp(-gap*6.)+line*mix(ember,gold*1.38,glow*glow));
 float rim=exp(-abs(dist-wave)*111.)+.38*exp(-abs(dist-wave)*25.);
 float pulse=(1.-smoothstep(.30,.61,age))*smoothstep(0.,.028,age);
 rim+=.41*exp(-abs(dist-wave+.05)*20.)*step(dist,wave);
 rim+=.24*exp(-abs(dist-wave+.084)*139.)*snap;
 float a=reach*max(stain,max(line,.54*exp(-gap*8.)))*(1.-smoothstep(1.69,1.98,age));
 vec3 rgb=c*a+pulse*(rim*gold*.77+vec3(.31,.079,.007)*step(dist,wave)*(1.-.7*snap));
 gl_FragColor=vec4(rgb,max(a,pulse*min(1.,rim*.54)));
}`;

// Camera-facing strips extruded in view space; all vertices sample the same analytic path.
const sweepVS = `
varying vec2 st;
void main(){
 st=uv*2.-1.;
 vec4 mv=modelViewMatrix*vec4(orb,1.);
 mv.xy+=st*.73*length(modelMatrix[0].xyz);
 gl_Position=projectionMatrix*mv;
}`;
const sweepFS = `
uniform mat4 modelViewMatrix;
varying vec2 st;

void main(){
 vec2 dir=normalize((modelViewMatrix*vec4(hit-start,0.)).xy+1e-6);
 vec2 q=vec2(dot(st,dir),dot(st,vec2(-dir.y,dir.x)));
 float theta=atan(q.y,q.x);
 float sweep=smoothstep(.32,.376,t)*(1.-smoothstep(.38,.51,t));
 float d=abs(length(q)-(.60+.21*flight+.03*sin(theta*6.-t*32.)+.07*field(vec3(q,t)).w));
 float a=exp(-d*29.)+.34*exp(-d*8.);
 float wing=smoothstep(-.56,.51,q.x+.39*cos(theta-31.*t));
 gl_FragColor=vec4(gold*1.79,sweep*a*wing);
}`;
const ribbons = `
attribute vec4 aSeed;
varying vec2 st;
varying float power;
vec3 path(float u){
 float k=float(gl_InstanceID);
 if(t<.32){
   float a=12.4*u-6.*t-65.*t*t+floor(k/5.)*1.24+.3*aSeed.x;
   float width=(1.11+.23*aSeed.w)*(1.-.61*pow(max(0.,t/.32),2.))*(1.-pow(max(0.,u),4.));
   vec3 p=caster+vec3(cos(a)*width,-.06+u*1.35+.33*sin(a*1.4+k*.013)+aSeed.y*.19,sin(a)*width*.8);
   return mix(p,orb,max(smoothstep(.56,1.,u),smoothstep(.212,.32,t)));
 }
 float a=u*3.87-.43+floor(mod(k,2.))*PI+(.78-flight)*.56+.25*(aSeed.z-.5);
 vec3 dir=normalize(orb-start+vec3(.0001,0,0));
 vec3 across=normalize(cross(dir,vec3(0.,1.,.0001)));
 vec3 up=cross(across,dir);
 return mix(start-.26*dir*flight,orb,u)+(.365+.073*aSeed.x)*pow(max(0.,max(.00001,sin(PI*sat(u)))),.72)*min(1.,flight*3.)*(1.-smoothstep(.48,.98,flight))*(up*cos(a)+across*sin(a));
}
void main(){
 float u=uv.x;
 st=vec2(u,uv.y*2.-1.);
 vec4 p=modelViewMatrix*vec4(path(u),1.);
 vec2 tangent=(modelViewMatrix*vec4(path(u+.002)-path(u-.002),0.)).xy;
 float w=t<.32?.019+.051*aSeed.y:((gl_InstanceID<2?.079:.016)*(1.-smoothstep(.50,.97,flight)));
 power=(t<.32?.66:gl_InstanceID<2?1.15:.128)*energy*(.83+.18*sin(19.*u+aSeed.z*6.-t*15.));
 p.xy+=normalize(vec2(-tangent.y,tangent.x)+.000001)*w*length(modelMatrix[0].xyz)*st.y*(.1+sin(PI*u));
 gl_Position=projectionMatrix*p;
}`;
const ribbonFS = `
varying vec2 st;
varying float power;
void main(){
 float d=abs(st.y);
 if(t>=.32){
  vec3 band=mix(vec3(1.14,.41,.03),gold*1.63,exp(-d*2.5));
  gl_FragColor=vec4(band,sat(power*(1.-smoothstep(.21,.97,d))*1.48*smoothstep(0.,.27,st.x)));return;
 }
 vec3 c=gold*(1.2*exp(-d*6.)+.29*exp(-d*2.))+vec3(.53,.48,.27)*exp(-d*16.);
 gl_FragColor=vec4(c,power*smoothstep(0.,.14,st.x)*(1.-smoothstep(.91,1.,st.x)));
}`;

import { particleVertex, particleFragment, debrisVertex, debrisFragment } from "./particles.mjs";

export function createEffect(ctx) {
  const { palette = {} } = ctx;
  const group = new T.Group(),
    start = new T.Vector3(),
    hit = new T.Vector3(0, 0.69, 0);
  const caster = new T.Vector3(),
    aim = new T.Vector3();
  const previous = [];
  let previousPer;
  let r = 1.93;
  const orb = start.clone(),
    fog = eddies(ctx);
  const rand = ctx.rng("furnace");
  const lobes = Array.from({ length: 13 }, () => new T.Vector4());
  const color = (key, fallback) => new T.Color(palette[key] ?? fallback);
  const values = {
    start,
    hit,
    orb,
    caster,
    r,

    lobes,
    t: 0,
    age: 0,
    seed: rand(),
    flight: 0,
    energy: 0,
    gold: color("gold", 0xffb833),
    coal: color("coal", 0x531713),
    ember: color("ember", 0xe33908),
    lod: 0,
    count: 0,
    steps: 0,
    uFog: fog,
  };
  const uniforms = Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }]));
  function layer(name, geometry, vs, fs, order, mode = T.NormalBlending, defines = {}) {
    const material = new T.ShaderMaterial({
      uniforms,
      vertexShader: common + vs,
      fragmentShader: common + fs,
      defines,
      transparent: order > 0,
      depthWrite: order === 0,
      blending: mode,
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  }
  const ball = layer("Basalt seed", new T.SphereGeometry(1, 32, 20), vertex, cells + sphere, 0);
  const cloud = layer("Furnace", new T.BoxGeometry(2, 2, 2), vertex, cells + volume, 5);
  cloud.material.side = T.BackSide;
  const floor = layer("Fracture", new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), vertex, cells + floorFS, 1);
  floor.material.premultipliedAlpha = true;
  floor.position.set(hit.x, 0.012, hit.z);
  floor.scale.setScalar(1.38 * r);
  const instanced = [];
  function batch(name, base, vs, fs, order, mode, key) {
    const stream = ctx.rng(name);
    const geo = new T.InstancedBufferGeometry();
    geo.index = base.index;
    for (const [k, attr] of Object.entries(base.attributes)) geo.setAttribute(k, attr);
    const data = Float32Array.from(
      { length: (key === "FLAME" ? 128 * 8 : levels[0][instanced.length + 2]) * 4 },
      () => stream(),
    );
    geo.setAttribute("aSeed", new T.InstancedBufferAttribute(data, 4));
    instanced.push(geo);
    const mesh = layer(name, geo, vs, fs, order, mode, key ? { [key]: 1 } : {});
    if (order) {
      mesh.material.side = T.DoubleSide;
      mesh.material.forceSinglePass = true;
    }
    return mesh;
  }
  const add = T.AdditiveBlending;
  const sweep = layer("Launch crescent", new T.PlaneGeometry(), sweepVS, sweepFS, 2, add);
  const strands = batch("Filaments", new T.PlaneGeometry(1, 1, 112, 1), ribbons, ribbonFS, 3, add);
  const sprites = (key, order) =>
    batch(
      key,
      new T.PlaneGeometry(),
      particleVertex,
      particleFragment,
      order,
      key === "SMOKE" || key === "SPIKE" ? T.NormalBlending : add,
      key,
    );
  const sparks = sprites("SPARK", 8);
  const rocks = batch("Ejecta", new T.BoxGeometry(), debrisVertex, debrisFragment, 0, T.NormalBlending);
  const jets = sprites("SPIKE", 4),
    smoke = sprites("SMOKE", 6),
    flames = sprites("FLAME", 7);
  flames.userData.actorEmission = true;
  const light = {
    position: [0, 0, 0],
    color: [1, 0.45, 0.09],
    intensity: 0,
    distance: 3,
  };

  function setLOD(lod) {
    const [steps, count, ...counts] = levels[lod];
    uniforms.lod.value = lod;
    uniforms.steps.value = steps;
    uniforms.count.value = count;
    instanced.forEach((g, i) => (g.instanceCount = counts[i]));
  }
  function evaluate(seconds) {
    const t = T.MathUtils.clamp(seconds, 0, 2.6),
      age = Math.max(0, t - 0.62);
    const f = T.MathUtils.clamp((t - 0.32) / 0.3, 0, 1);
    const wind = smooth(0.208, 0.32, t);
    const energy =
      smooth(0, 0.09, t) *
      (1 - smooth(0.465, 0.599, t)) *
      (t < 0.32 ? 1 - smooth(0.256, 0.32, t) : smooth(0.32, 0.452, t));
    uniforms.t.value = t;
    uniforms.age.value = age;
    uniforms.flight.value = f;
    uniforms.energy.value = energy;
    orb.copy(start).lerp(hit, 1 - (1 - f) ** 1.84);
    orb.y += 0.275 * Math.sin(f * Math.PI) + 0.32 * (1 - wind) * smooth(0, 0.18, t);
    ball.position.copy(orb);
    ball.scale.setScalar(
      (0.28 + 0.119 * smooth(0.24, 0.42, t) + 0.24 * smooth(0.62, 0.67, t) - 0.34 * smooth(0.67, 0.7, t)) *
        smooth(0, 0.207, t),
    );
    strands.material.blending = t < 0.32 ? T.AdditiveBlending : T.NormalBlending;
    sweep.visible = t > 0.32 && t < 0.51;
    ball.visible = t > 0 && t < 0.7;
    strands.visible = t > 0 && t < 0.6;
    floor.visible = age > 0 && t < 2.6;
    sparks.visible = t > 0 && t < 2.58;
    rocks.visible = t > 0.745 && t < 1.71;
    jets.visible = t > 0.7 && t < 1.28;
    cloud.visible = age > 0 && age < 0.865;
    smoke.visible = t > 1.215 && t < 2.57;
    flames.visible = t > 0.83 && t < 2.48;

    // Resolve each beat from cast time. A short overshoot follows the inward pull.
    const roll = 1 - (1 - smooth(0.7, 0.9, t)) ** 1.6;
    const crest = smooth(0.845, 1.02, t);
    const pull = smooth(1.02, 1.08, t);
    const rebound = smooth(1.108, 1.205, t) - smooth(1.205, 1.35, t);
    const collapse = smooth(1.35, 1.485, t);
    const span =
      (0.3 + 0.159 * smooth(0.62, 0.7, t) + 0.236 * roll + 0.033 * crest - 0.286 * pull + 0.072 * rebound) * r;
    cloud.position.set(
      hit.x - 0.115 * roll - 0.094 * (crest - pull),
      hit.y - 0.105 * roll + 0.056 * crest - 0.38 * collapse,
      hit.z,
    );
    cloud.scale.set(
      span * (1 - 0.18 * collapse),
      span * (1 + 0.09 * roll) * (1 - 0.89 * collapse),
      span * (1 - 0.18 * collapse),
    );
    lobes[0].set(0, 0.102 + 0.155 * roll, 0.054, 0.51 - 0.074 * roll - 0.035 * pull);
    for (let i = 1; i < 13; i++) {
      const j = [0, 0, 2, 4, 6, 1, 5, 3, 7, 8, 9, 10, 11][i];
      const top = j >= 8;
      const a = j * (top ? Math.PI / 2 : Math.PI / 4) + 0.05 + 0.19 * roll + 0.19 * crest - 0.16 * pull;
      const dist = (top ? 0.413 : 0.54) * (0.62 + 0.38 * roll - 0.19 * pull);
      const y = (top ? 0.14 : -0.144) + 0.091 * Math.sin(i * 4 + age * 10) + 0.05 * crest;
      lobes[i].set(
        dist * Math.cos(a),
        y,
        dist * Math.sin(a),
        (top ? 0.3 : 0.341) + 0.046 * Math.cos(i * 2.8 + age * 8),
      );
    }
    (t < 0.62 ? orb : hit).toArray(light.position);
    light.intensity =
      t < 0.62
        ? smooth(0, 0.18, t) * (0.92 + 0.52 * wind + 0.23 * Math.sin(t * 54) * (1 - wind))
        : (1.48 + 0.48 * (1 - pull) * smooth(0.36, 0.405, age) + 0.48 * rebound) *
          Math.exp(-age * 1.64) *
          (1 - smooth(1.21, 1.98, age));
    light.distance = t < 0.62 ? 3.1 : 2.24 * r;
    return group;
  }
  const anchors = new T.InstancedBufferAttribute(new Float32Array(128 * 8 * 3), 3);
  flames.geometry.setAttribute("anchor", anchors);
  const seeds = flames.geometry.attributes.aSeed;
  function update(t, f, local, radius) {
    r = uniforms.r.value = radius;
    floor.scale.setScalar(1.38 * r);
    caster.copy(local(f.caster));
    start.copy(
      f.casterTip
        ? local(f.casterTip)
        : start.copy(caster).addScaledVector(aim.copy(caster).setY(0).normalize(), -0.48),
    );
    if (!f.casterTip) start.y += 1.15;

    const per = levels[uniforms.lod.value][7] / 2;
    let n = 0,
      dirty = previousPer !== per,
      index = 0;
    for (const victim of f.victims) {
      const p = local(victim.position);
      const old = (previous[index++] ??= { position: new T.Vector3() });
      if (previousPer === per && old.id === victim.id && old.position.equals(p)) {
        n += per;
        continue;
      }
      dirty = true;
      old.id = victim.id;
      old.position.copy(p);
      const random = ctx.rng("flame:" + victim.id);
      for (let i = 0; i < per; i++) {
        anchors.setXYZ(n, p.x, p.y, p.z);
        seeds.setXYZW(n++, random(), random(), random(), random());
      }
    }
    previous.length = index;
    previousPer = per;
    if (dirty && n) anchors.needsUpdate = seeds.needsUpdate = true;
    flames.geometry.instanceCount = n;
    evaluate(t);
    flames.visible &&= n > 0;
    return { casterAim: smooth(0, 0.18, t) * (1 - smooth(0.67, 1.32, t)) };
  }
  return cast(
    ctx,
    group,
    [
      ["projectile", 0, 0.7],
      ["pyroclast", 0.62, 1.485],
      ["crater", 0.62, 2.6],
      ["sweep", 0.32, 0.51],
      ["filaments", 0, 0.6],
      ["shower", 0, 2.58],
      ["basalt", 0.745, 1.71],
      ["jets", 0.7, 1.28],
      ["smoke", 1.215, 2.57],
      ["flames", 0.83, 2.48],
    ],
    cloud,
    floor,
    fog,
    light,
    {
      radius: 1.93,
      impact: 0.62,
      end: 1.02,
      duration: 2.6,
      gain: 0.6,
      restoreStart: 0.32,
      tint: new T.Color(1.6, 0.51, 0.06),
      flash: 0.018,
      update,
      quality: setLOD,
    },
  );
}
