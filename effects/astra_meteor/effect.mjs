import * as T from "three";
import { cast, boxRay } from "../../three/cast.mjs";
import { lcgUint32 as lcgStep, hash3, resolveTip } from "../../core/ctx.mjs";
const defaults = {
  voidShadow: "#160a2e",
  nebulaMid: "#6a48e0",
  starViolet: "#b387fc",
  starSilver: "#e8f2ff",
  reentryAmber: "#ff9238",
  reentryGold: "#ffe49e",
};
const V = (...a) => new T.Vector3(...a);
const sm = (a, b, t) => T.MathUtils.smoothstep(t, a, b),
  out = (x) => 1 - (1 - x) ** 3;
const ta = Math.PI * 2;
const common = `
uniform float t,R;
uniform vec3 ink,mid,violet,silver,amber,gold;
uniform highp sampler3D field;
varying vec2 q;
float S(float a,float b){return smoothstep(a,b,t);}
float gate(float a,float b,float c,float d){return S(a,b)*(1.-S(c,d));}
float N(vec3 p){return texture(field,p).r;}
float sq(float a){return a*a;}
float band(float d,float w){return exp(-abs(d)/w);}
vec2 rand2(vec2 p){return texture(field,vec3((p+.5)/32.,.5/32.)).rg;}
float fissure(vec2 p){
 vec2 cell=floor(p), f=fract(p);
 float a=9., b=9.;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
  vec2 g=vec2(i,j), d=g+.13+.74*rand2(cell+g)-f;
  float v=dot(d,d); b=min(b,max(v,a)); a=min(v,a);
 }
 return sqrt(b)-sqrt(a);
}
`;
const plane = `varying vec2 q;
void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const card = `varying vec2 q;
void main(){
 q=uv*2.-1.;
 vec4 v=modelViewMatrix[3];v.xy+=position.xy*vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));
 gl_Position=projectionMatrix*v;
}`;
const floorFS = `
void main(){
 vec2 p=q*1.18;
 float d=length(p), a=atan(p.y,p.x);
 float shock=gate(.93,.98,1.27,1.55);
 float edge=1.-.87*pow(1.-clamp((t-.93)/.15,0.,1.),3.);
 float h=d-edge;
 vec3 ring=silver*(2.6*band(h,.008)+.68*band(h+.027,.006))
 +violet*(.8*band(h,.047)+.85*band(h-.024,.003))
 +vec3(.24,.87,1.)*band(h+.046,.005)*(.65+.35*cos(7.*a+19.*t));
 float noise=N(vec3(p*.51,.31))-.5;
 vec2 w=p+.093*(texture(field,vec3(p*.41,.7)).rg-.5)+.014*(texture(field,vec3(p*2.,.7)).rg-.5);
 float g=fissure(w*5.2), branch=fissure(w*10.4+3.);
 float cracks=band(g,.032)+.36*band(branch,.023)*band(g,.21);
 float outer=1.-smoothstep(.48,.94,d+noise*.34);
 float ray=abs(sin(a*9.+sin(a*13.)*.45+noise*.69));
 float rift=band(ray*d,.035)*(1.-smoothstep(.48,1.07,d+.14*sin(19.*a)));
 float etch=gate(1.18,1.48,2.29,2.7)*(1.-smoothstep(.0,.24,d-S(1.4,1.83)));
 float heat=(1.-S(1.97,2.61))*(1.-smoothstep(.23,.85,d+.22*noise));
 vec3 c=mix(1.05*violet+mid*.73,gold*.48+amber*1.5,heat);
 vec3 ground=ink*(.43+.66*noise)+mid*band(g,.16)*.32
 +c*(cracks*1.26+band(g,.105)*.32)+gold*heat*band(d,.14)*1.85;
 float alpha=min(1.,outer*etch*1.32);
 vec3 col=ground*alpha+rift*etch*c*.88*smoothstep(.02,.28,d)+ring*shock;
 float flash=gate(.835,.895,1.01,1.26)*band(d,.168);
 col+=(amber*2.6+gold)*flash;
 float opacity=clamp(alpha+rift*etch+shock*band(h,.055)+flash,0.,1.);
 gl_FragColor=vec4(col,opacity);
}`;
const portalFS = `
void main(){
 float d=length(q),phi=atan(q.y,q.x)+t*11.+d*7.;
 float turb=N(vec3(q*.32,t))-.5;
 float r=d+.03*sin(phi*4.)+.085*turb;
 float swirl=.5+.5*sin(phi*3.+d*14.);
 vec3 c=ink*.19+mid*swirl*smoothstep(.33,.67,r)+violet*band(r-.62,.036)*1.65;
 gl_FragColor=vec4(c,(1.-smoothstep(.59,.91,r))*gate(.378,.427,.49,.615));
}`;
// View-facing emission around the local +Y flight axis. The two tapered
// ribbons are sampled behind the head, with a three-frame launch delay.
const wakeFS = `
uniform mat4 modelViewMatrix;
void main(){
 vec2 projected=normalize(mat3(modelViewMatrix)*vec3(1.49,2.45,-.32)).xy;
 float span=length(projected);
 vec2 axis=span>1e-5?projected/span:vec2(0.,1.);
 vec2 p=vec2(dot(q,vec2(axis.y,-axis.x)),dot(q,axis))*4.;
 p.y/=length(vec2(span,.045));
 if(length(p)>=3.95)discard;
 float x=p.x,y=p.y;
 float f=N(vec3(x*.37,y*.13-t*2.8,1.))-.5;
 float v=N(vec3(x*.82,y*.27-t*3.8,.2))-.5;
 float w=.59-.098*y;
 float u=x/(w+.04)+.13*sin(y*3.-t*11.)+.22*f;
 float k=smoothstep(-.38,.36,y)*(1.-smoothstep(.35,1.15,y/(.3+3.5*S(.49,.8))));
 float rip=.5+.5*sin(23.*u+8.*f+4.*v);
 vec3 c=(mid*1.4+violet)*band(u,.64)*(.8+rip)+(amber*1.46+gold*.31)*band(u+.72,.113)*(.7+rip)
 +violet*band(u-.76,.12)*1.9+silver*band(u+.23,.08)*1.8;
 c+=violet*(band(u-1.21,.044)+band(u+1.4,.042));
 float d=length(vec2(x,min(y,.0)*.89))-.59+f*.068+v*.023+.092*max(0.,y);
 float nose=(1.-smoothstep(-.27,.82,y));
 c=c*k*.58+(amber*1.57*band(d,.061)+gold*1.8*band(d,.016)+amber*.45*band(d,.24))*nose;
 gl_FragColor=vec4(c,gate(.45,.49,.845,.946)*(1.-smoothstep(3.37,3.95,length(p))));
}`;
const crustVS = `
varying vec3 P,F,U;
void main(){
 vec4 local=instanceMatrix*vec4(position,1.);
 P=local.xyz;F=normalize(normalMatrix*mat3(instanceMatrix)*normal);U=position;
 gl_Position=projectionMatrix*modelViewMatrix*local;
}`;
const crustFS = `
varying vec3 P,F,U;
void main(){
 float heat=1.-smoothstep(-.6,.17,P.y);
 vec3 face=abs(U);float border=.5-max(min(face.x,face.y),min(face.z,max(face.x,face.y)));
 float n=N(P*.22);
 vec3 glow=mix(vec3(1.,.094,.94),amber,heat);
 vec3 rock=ink*(.39+n)+violet*.17*max(0.,F.y)+mid*.17*(1.-abs(F.z));
 float seam=band(border,.023);
 float vein=abs(N(P*.137+vec3(.3,.1,.5))-.48+.21*(n-.5));
 float split=band(vein,.017);
 rock+=glow*(1.57*split+.25*band(vein,.067)+.08*seam);
 rock+=amber*(.39*heat);
 rock+=glow*(seam*(.58+heat*1.28)+heat*heat*.8);
 gl_FragColor=vec4(rock,1.);
}`;
const volVS = `
varying vec3 local;
void main(){
 local=position;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const volFS =
  boxRay +
  `
varying vec3 local;
uniform int steps,lobes;
uniform vec4 balls[13];
void main(){
 vec3 entry,dir;
 float span;
 raySegment(local,entry,dir,span);
 float stride=span/float(steps);
 vec3 p=entry+dir*stride*.5,col=vec3(0.),front=entry;
 float trans=1.,mist=S(1.32,1.67),rise=gate(.97,1.125,2.18,2.7);
 for(int i=0;i<40;i++){
  if(i>=steps||trans<.015)break;
  float lobe=1.;
  for(int j=0;j<13;j++){
   if(j>=lobes)break;
   vec4 b=balls[j]; lobe=min(lobe,length(p-b.xyz)-b.w);
  }
  vec3 uv=p*vec3(.22,.15,.22)-vec3(0.,t*.31,0.);
  float n=N(uv)+.51*N(uv*2.24)+.23*N(uv*5.29)-.87;
  float dist=lobe-.235*n;
  float fog=(1.-smoothstep(.46,1.,length(p)))*smoothstep(-.18,.42,n+.13);
  float density=mix(1.-smoothstep(-.076,.021,dist),fog,mist);
  float alpha=1.-exp(-stride*rise*density*mix(19.,.69,mist));
  float vein=abs(n+.19*sin(12.*p.x+7.*p.z)+.065);
  float rim=band(dist+.039,.074);
  float heart=band(length(p.xz),.169);
  vec3 c=ink*.42+mid*(.028+.27*rim+.21*n)+violet*rim*.071;
  c+=mix(violet,gold,smoothstep(.23,.64,N(uv*.47)))*pow(max(0.,rim),1.4)*(band(vein,.023)*3.53+.042);
  float crack=abs(N(uv*.76+vec3(.25))-.5+.16*n);
  c+=mix(violet,amber+gold*.61,smoothstep(-.19,.23,n))*band(crack,.022)*rim*2.77;
  c+=(gold*.88+amber*.5)*heart;
  col+=trans*alpha*mix(c,vec3(.33,.37,.87)+silver*max(n,0.)*.79,mist);
  if(trans>.93)front=p;
  trans*=1.-alpha;
  p+=dir*stride;
 }
 if(trans>=1.)discard;
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(front,1.);
 gl_FragDepth=.5+.5*clip.z/clip.w;
 gl_FragColor=vec4(col/max(1.-trans,.00001),1.-trans);
}`;

// One batch for links, starbursts, sight lines and radial needles.
const glyphVS = `
attribute vec3 startPos,endPos,rgb;
attribute vec2 style;
varying vec2 q;
varying vec3 emission;
varying float kind;
void main(){
 q=uv*2.-1.;kind=style.y;emission=rgb;
 vec4 a=modelViewMatrix*vec4(startPos,1.), b=modelViewMatrix*vec4(endPos,1.);
 vec4 v=mix(a,b,uv.y);
 vec2 direction=b.xy/b.w-a.xy/a.w;
 if(kind<.5)v.xy+=normalize(vec2(direction.y,-direction.x)+1e-8)*q.x*style.x*length(modelMatrix[0].xyz);
 else v.xy+=q*style.x*length(modelMatrix[0].xyz);
 gl_Position=projectionMatrix*v;
}`;
const glyphFS = `
varying vec3 emission;varying float kind;
void main(){
 float r=length(q);
 float w=abs(q.x);
 float k=band(w,.11)*1.5+band(w,.4)*.31;
 if(kind<-.5)k*=pow(max(0.,1.-abs(q.y)),.49);
 if(kind>.5){
   k=band(r,.21)*.59+band(r,.066)*3.8;
   if(kind<1.5)k+=(band(q.x,.032)+band(q.y,.032))*pow(max(0.,1.-r),2.)*1.91;
 }
 gl_FragColor=vec4(emission*k,1.);
}`;
// Stable instance seeds feed absolute-time ballistic and hover curves.
const debrisVS = `
attribute vec4 rnd;
uniform float t,R;
uniform vec3 head;
varying vec3 tint;
varying vec2 q;
uniform vec3 violet,silver,gold,amber;
void main(){
 vec4 e=rnd; float a=e.x*6.283185;
 vec3 ray=vec3(sin(a),0.,cos(a));
 vec3 p;
 float size=1., k=1.;
 q=uv*2.-1.;
 #ifdef ROCK
 float u=clamp((t-.975-e.y*.086)*1.78,0.,1.);
 float h=smoothstep(1.47,1.95,t);
 p=ray*(.18+.77*(1.-pow(max(0.,1.-u),3.)))*R*(.52+e.w*.53);
 p.y=.055+(1.-u)*u*(2.1+4.*e.z)+h*(.25+.81*e.z+.067*sin(6.*t+a));
 size=(.04+.147*pow(max(0.,e.y),2.5))*smoothstep(0.,.18,u)*(1.-smoothstep(2.39,2.7,t));
 float theta=u*7.+a+t;
 mat2 rot=mat2(cos(theta),-sin(theta),sin(theta),cos(theta));
 vec3 v=position*vec3(1.38,.97,.78),n=normal;
 v.xy=rot*v.xy; v.yz=rot*v.yz;n.xy=rot*n.xy;n.yz=rot*n.yz;
 tint=vec3(.086,.048,.155)+violet*max(0.,n.y)*.42+gold*pow(max(0.,dot(-ray,n)),5.)*.69;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p+v*size,1.);
 #else
 tint=mix(violet*1.65,e.w>.67?silver:gold,step(.46,e.y));
 float life=fract(e.z+t*(.57+e.w));
 if(t<.45){
   p=ray*e.w*1.23;p.y=(1.-life)*2.6;
   k=.63*smoothstep(.02,.16,t)*(1.-smoothstep(.3,.4,t));
 }else if(t<.85){
   float d=fract(e.z+2.5*t)*2.55;
   p=head+vec3(.68,1.,-.19)*d+ray*(.46+e.w*.39);
   k=smoothstep(.45,.57,t)*((1.-smoothstep(1.1,2.55,d))*(1.-smoothstep(.813,.85,t)));
 }else{
   float u=clamp((t-.86-e.w*.33)*1.29,0.,1.);
   float h=smoothstep(1.43,1.81,t);
   p=ray*R*(.15+.89*sqrt(e.y))*(1.-pow(max(0.,1.-u),4.));
   p.y=.085+(1.-u)*u*(2.+6.*e.z)+h*(.1+e.z*1.56+.09*sin(t*4.+a));
   k=smoothstep(.0,.14,u)*(1.-smoothstep(2.32,2.7,t));
 }
 k*=.56+.44*sin(14.*t+27.*e.z);
 size=(.014+.049*pow(max(0.,e.w),4.))*k;
 vec4 v=modelViewMatrix*vec4(p,1.);
 v.xy+=q*size*length(modelMatrix[0].xyz);
 gl_Position=projectionMatrix*v;
 #endif
}`;
const dustFS = `varying vec3 tint;void main(){
 float h=max(0.,1.-length(q));
 gl_FragColor=vec4(tint*(h*h*3.+h*exp(-abs(q.x*q.y)*44.)),1.);
}`;
const rockFS = `varying vec3 tint;void main(){gl_FragColor=vec4(tint,1.);}`;

export function createEffect(ctx) {
  const { seed, palette = {} } = ctx;
  let radius = 1.85,
    foes = [];
  const group = new T.Group(),
    tip = V();
  const rand = ctx.rng("crust"),
    bytes = new Uint8Array(32 ** 3 * 2);
  for (let i = 0; i < 32768; i++) {
    bytes[i * 2] = hash3(i % 32, (i >> 5) % 32, i >> 10, seed) * 256;
    bytes[i * 2 + 1] = hash3(i % 32, (i >> 5) % 32, i >> 10, lcgStep(seed)) * 256;
  }
  const tex = new T.Data3DTexture(bytes, 32, 32, 32);
  tex.format = T.RGFormat;
  tex.minFilter = tex.magFilter = T.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping;
  tex.needsUpdate = true;
  const U = (value) => ({ value }),
    balls = Array.from({ length: 13 }, () => new T.Vector4());
  const u = {
    field: U(tex),
    t: U(0),
    R: U(radius),
    head: U(V()),
    steps: U(0),
    lobes: U(0),
    balls: U(balls),
  };
  const colors = { ...defaults, ...palette };
  const [ink, mid, violet, silver, amber, gold] = Object.keys(defaults).map((key, i) => {
    const col = new T.Color(colors[key]);
    u[["ink", "mid", "violet", "silver", "amber", "gold"][i]] = U(col);
    return col;
  });
  function mesh(geometry, vertexShader, fragmentShader, order, blend = T.AdditiveBlending, defines = {}) {
    const m = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        uniforms: u,
        vertexShader,
        fragmentShader: common + fragmentShader,
        defines,
        transparent: blend !== T.NoBlending,
        depthWrite: blend === T.NoBlending,
        blending: blend,
      }),
    );
    m.renderOrder = order;
    m.frustumCulled = false;
    group.add(m);
    return m;
  }
  const flat = () => new T.PlaneGeometry();
  const floor = mesh(flat(), plane, floorFS, 1, T.NormalBlending);
  floor.material.premultipliedAlpha = true;
  floor.rotation.x = -Math.PI / 2;
  floor.scale.setScalar(radius * 2.36);
  floor.position.y = 0.021;
  const portal = mesh(flat(), card, portalFS, 2, T.NormalBlending);
  const wake = mesh(flat(), card, wakeFS, 4);
  const volume = mesh(new T.BoxGeometry(2, 2, 2), volVS, volFS, 3, T.NormalBlending);
  function inst(base, count) {
    const geo = new T.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes = { ...base.attributes };
    geo.instanceCount = count;
    return geo;
  }
  function attr(geo, name, n, count) {
    const a = new T.InstancedBufferAttribute(new Float32Array(n * count), n);
    geo.setAttribute(name, a);
    return a;
  }
  const shell = inst(new T.BoxGeometry(), 76),
    matrices = attr(shell, "instanceMatrix", 16, 76);
  const crust = mesh(shell, "attribute mat4 instanceMatrix;" + crustVS, crustFS, 0, T.NoBlending);
  const transform = new T.Object3D();
  for (let i = 0; i < 76; i++) {
    const ring = Math.floor(i / 12),
      phi = (i * ta) / 12 + 0.31 * ring,
      r = 0.36 * Math.sqrt(1 - ((ring - 2.4) / 4.2) ** 2);
    transform.position.set(Math.cos(phi) * r, (ring - 2.4) * 0.222 + 0.128 * rand(), Math.sin(phi) * r);
    transform.scale.set(0.174 + 0.049 * rand(), 0.225 + ring * rand() * 0.076, 0.168 + rand() * 0.147);
    transform.rotation.set(0.61 * (rand() - 0.5), -phi, 0.54 * (rand() - 0.5));
    transform.updateMatrix();
    transform.matrix.toArray(matrices.array, i * 16);
  }
  const core = mesh(
    new T.IcosahedronGeometry(0.383, 2),
    `varying float localY;void main(){localY=position.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    `varying float localY;void main(){
 float heat=1.-smoothstep(-.23,.18,localY);
 gl_FragColor=vec4(mix(vec3(1.63,.08,1.3),gold*2.5,heat),1.);}`,
    0,
    T.NoBlending,
  );
  const axis = V(0.72, 1, -0.23).normalize(),
    align = new T.Quaternion().setFromUnitVectors(V(0, 1, 0), axis);
  const capacity = 256 + 6 * 128;
  const glyphs = inst(flat(), capacity),
    start = attr(glyphs, "startPos", 3, capacity),
    end = attr(glyphs, "endPos", 3, capacity),
    rgb = attr(glyphs, "rgb", 3, capacity),
    style = attr(glyphs, "style", 2, capacity);
  const lines = mesh(glyphs, glyphVS, glyphFS, 6);
  let count = 0;
  function line(a, b, w, col, k, kind = 0) {
    if (k <= 0) return;
    start.setXYZ(count, a.x, a.y, a.z);
    end.setXYZ(count, b.x, b.y, b.z);
    style.setXY(count, w, kind);
    rgb.setXYZ(count++, col.r * k, col.g * k, col.b * k);
  }
  const star = (p, w, c, k, kind = 1) => line(p, p, w, c, k, kind);
  function particles(n, isRock) {
    const stream = ctx.rng(isRock ? "rocks" : "dust");
    const geometry = inst(isRock ? new T.BoxGeometry() : flat(), n),
      random = attr(geometry, "rnd", 4, n);
    for (let i = 0; i < n; i++) random.setXYZW(i, stream(), stream(), stream(), stream());
    return mesh(
      geometry,
      debrisVS,
      isRock ? rockFS : dustFS,
      isRock ? 0 : 7,
      isRock ? T.NoBlending : T.AdditiveBlending,
      isRock ? { ROCK: 1 } : {},
    );
  }
  const rocks = particles(65, true),
    dust = particles(480, false);
  const needle = ctx.rng("needles");
  const needles = Array.from({ length: 82 }, (_, i) => [
    i * 2.39996 + needle() * 0.3,
    needle(),
    needle(),
    needle(),
  ]);
  const light = {
    position: [0, 0, 0],
    color: [0, 0, 0],
    distance: 3,
    intensity: 0,
  };
  const levels = [
    [40, 12, 480, 65, 82],
    [28, 9, 320, 42, 56],
    [18, 7, 192, 27, 38],
    [10, 5, 96, 14, 24],
  ];
  let quality;
  function setLOD(level) {
    if (!Number.isInteger(level) || !levels[level]) throw new RangeError("LOD 0–3");

    quality = levels[level];
    [u.steps.value, u.lobes.value, dust.geometry.instanceCount, rocks.geometry.instanceCount] = quality;
    u.lobes.value++;
  }

  const scratch = [],
    tint = new T.Color();
  let cursor;
  function point(x, y, z) {
    return (scratch[cursor++] ??= V()).set(x, y, z);
  }
  const stars = [
    [-0.79, 0.02],
    [-0.59, 0.48],
    [0.33, 0.41],
    [0.78, -0.01],
    [0.05, -0.54],
    [-0.03, 0.06],
    [0.48, -0.25],
  ].map(([x, y]) => V(x, y * 0.72, -y * 0.73));
  const points = stars.map(() => V());
  const emberOffsets = Array.from({ length: 6 }, () => V()),
    powers = new Float64Array(6);
  function evaluate(seconds) {
    cursor = 0;
    const t = (u.t.value = T.MathUtils.clamp(seconds, 0, 2.7));
    const S = (a, b) => sm(a, b, t),
      gate = (a, b, c, d) => S(a, b) * (1 - S(c, d));
    count = 0;
    const mark = gate(0.015, 0.135, 0.35, 0.393),
      pinch = gate(0.315, 0.371, 0.377, 0.443);
    const hub = point(0.12, 2.91, -0.22),
      k = (1 - S(0.32, 0.379)) * (0.57 + 0.43 * S(0, 0.14));
    if (mark > 0) {
      for (let i = 0; i < points.length; i++) points[i].copy(stars[i]).multiplyScalar(k).add(hub);
      const blade = tip;
      line(blade, points[0], 0.14, violet, 1.48 * mark);
      line(blade, points[0], 0.055, silver, 1.66 * mark);
      star(blade, 0.39, silver, mark * 1.7);
      for (const [i, j] of [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 6],
        [6, 4],
        [4, 1],
        [0, 5],
        [5, 3],
        [0, 2],
        [5, 4],
      ]) {
        line(points[i], points[j], 0.057, violet, 1.39 * mark);
      }
      points.forEach((p, i) => star(p, 0.29 + 0.03 * Math.sin(i + t * 18), silver, mark * 1.43));
      foes.forEach((p, i) => {
        const foot = point(p.x, p.y, p.z);
        foot.y += 0.035;
        line(points[[0, 4, 6][i % 3]], foot, 0.087, violet, 0.43 * mark);
        line(hub, foot, 0.49, mid, 0.17 * mark);
        star(foot, 0.64, mid, mark * 0.58, 2);
      });
    }
    star(hub, 1.08, silver, 3.7 * pinch);
    const launch = point(1.67, 2.94, -0.39);
    portal.position.copy(hub).lerp(launch, S(0.377, 0.451));
    portal.scale.setScalar(1.62 * gate(0.378, 0.435, 0.48, 0.63));
    portal.visible = t > 0.378 && t < 0.615;
    const travel = T.MathUtils.clamp((t - 0.45) / 0.4, 0, 1);
    const head = u.head.value.copy(launch).lerp(point(0.18, 0.49, -0.07), travel * (0.72 + 0.28 * travel));
    head.y -= 0.41 * S(0.85, 0.95);
    const body = gate(0.45, 0.5, 0.878, 0.979);
    for (const m of [crust, core, wake]) {
      m.visible = body > 0;
      m.position.copy(head);
      m.scale.setScalar(m === wake ? 8 : body);
    }
    crust.quaternion.copy(align);
    crust.rotateY(t * 2.3);
    core.quaternion.copy(align);
    core.scale.y *= 1.62;
    const contact = gate(0.82, 0.9, 0.945, 1.113);
    const focus = point(0, 0.28, 0);
    star(focus, 0.8, gold, contact * 2.42);
    star(focus, 1.58, amber, contact * 1.23, 2);
    floor.visible = t > 0.835 && t < 2.7;
    volume.visible = t > 0.97 && t < 2.7;
    const billow = S(0.976, 1.13) * (1 - 0.49 * S(1.28, 1.49)),
      mist = S(1.32, 1.67);
    const extent = radius * (0.21 + 0.665 * billow + 0.92 * mist);
    volume.scale.set(extent, 1.27 * billow + 0.67 * mist + 0.09, extent);
    volume.position.y = 0.408 * billow + 0.31 * mist;
    balls[0].set(0, 0, 0, 0.46);
    for (let i = quality[1] + 1; i < balls.length; i++) balls[i].set(0, 0, 0, 0);
    for (let i = 0; i < quality[1]; i++) {
      const phi = (ta * i) / quality[1] + 0.48 * t,
        r = 0.463 + 0.055 * Math.sin(i * 7.57);
      balls[i + 1].set(
        r * Math.cos(phi),
        0.074 * Math.sin(i * 8.2 + t * 7),
        r * Math.sin(phi),
        0.352 + 0.063 * Math.cos(i * 3.8 + t * 6),
      );
    }
    const shaft = gate(1, 1.115, 1.276, 1.481);
    const top = point(0, 0.48 + 4.49 * shaft, 0);
    line(focus, top, 0.59, violet, 0.8 * shaft);
    line(focus, top, 0.143, silver, 1.57 * shaft);
    for (let i = 0; i < 7; i++) {
      const x = 0.17 * Math.sin(i * 8 + t * 7);
      line(point(x, 0.4, 0.04), point(x * 1.6, top.y, 0.04), 0.028, i % 2 ? gold : violet, 0.7 * shaft, -1);
    }
    star(point(0, 0.79, 0), 0.83, gold, shaft * 1.35);
    const recoil = gate(1.279, 1.366, 1.39, 1.55),
      peak = gate(1.034, 1.16, 1.27, 1.39);
    if (peak || recoil)
      for (let i = 0; i < quality[4]; i++) {
        const [a, b, c, d] = needles[i],
          r = radius * (0.58 + 0.49 * b);
        const dir = point(Math.sin(a) * r, (0.18 + 1.36 * d) * (0.58 + 0.62 * recoil), Math.cos(a) * r);
        const base = point(0, 0.28, 0);
        const reach = 0.52 + 0.48 * out(S(1.28, 1.48));
        const strength = i % 4 === 0 ? peak : 0;
        line(
          point(0, 0, 0)
            .copy(base)
            .addScaledVector(dir, 0.21 + 0.46 * S(1.33, 1.54)),
          point(0, 0, 0)
            .copy(base)
            .addScaledVector(dir, strength > recoil ? 1 : reach),
          0.017 + 0.036 * c,
          b > 0.5 ? gold : violet,
          (strength * 0.93 + recoil * 1.21) * (0.47 + c),
          -1,
        );
      }
    const embers = gate(0.87, 0.98, 2.15, 2.66);
    if (embers > 0) {
      for (let i = 0; i < 6; i++) {
        const a = i * 2.4 + t * 0.8;
        emberOffsets[i].set(0.4 * Math.cos(a), 0.12 + ((i * 0.41 + t * 0.91) % 1.1), 0.39 * Math.sin(a));
        powers[i] = embers * (1 + 0.64 * Math.sin(a * 4));
      }
      const position = point(0, 0, 0);
      for (const p of foes)
        for (let i = 0; i < 6; i++)
          star(position.addVectors(emberOffsets[i], p), 0.092, i % 2 ? violet : gold, powers[i]);
    }
    lines.visible = count > 0;
    glyphs.instanceCount = count;
    for (const a of [start, end, style, rgb]) {
      a.clearUpdateRanges();
      if (count) {
        a.addUpdateRange(0, count * a.itemSize);
        a.needsUpdate = true;
      }
    }
    rocks.visible = t > 0.975 && t < 2.7;
    dust.visible = t > 0 && t < 2.7;
    const heat = gate(0.45, 0.63, 0.94, 1.29);
    const intensity =
      0.76 * mark +
      1.42 * pinch +
      body * 1.97 +
      2.64 * contact +
      1.68 * shaft +
      0.96 * recoil +
      0.74 * gate(1.34, 1.65, 2.16, 2.7);
    (t < 0.45 ? hub : t < 0.85 ? head : focus).toArray(light.position);
    tint.copy(violet).lerp(amber, heat).toArray(light.color);
    light.intensity = intensity;
    light.distance = 3.66;
  }
  function update(t, f, local, r) {
    radius = u.R.value = r;
    floor.scale.setScalar(radius * 2.36);
    foes.length = f.victims.length;
    for (let i = 0; i < foes.length; i++) foes[i] = local(f.victims[i].position);
    tip.copy(local(f.casterTip ?? f.caster));
    if (!f.casterTip) tip.y += 1.15;
    evaluate(t);
    return {
      casterAim: sm(0, 0.14, t) * (1 - sm(2.32, 2.7, t)),
      onTip(value) {
        if (!lines.visible || t <= 0.015 || t >= 0.393) return;
        tip.copy(local(resolveTip(value, f.caster, f.worldScale)));
        for (let i = 0; i < 3; i++) start.setXYZ(i, tip.x, tip.y, tip.z);
        end.setXYZ(2, tip.x, tip.y, tip.z);
        start.needsUpdate = end.needsUpdate = true;
      },
    };
  }
  return cast(
    ctx,
    group,
    [
      ["coolingCrater", 0.835, 2.7],
      ["portal", 0.378, 0.615],
      ["wake", 0.45, 0.979],
      ["nebula", 0.97, 2.7],
      ["crust", 0.45, 0.979],
      ["core", 0.45, 0.979],
      ["glyphs", 0.015, 2.66],
      ["rocks", 0.975, 2.7],
      ["dust", 0, 2.7],
    ],
    volume,
    floor,
    tex,
    light,
    {
      radius: 1.85,
      impact: 0.85,
      end: 1.22,
      duration: 2.7,
      gain: 0.82,
      restoreStart: 0.45,
      tint: new T.Color(0.6, 0.32, 1.5),
      flash: 0.035,
      update,
      quality: setLOD,
    },
  );
}
