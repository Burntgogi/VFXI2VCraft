import * as T from "three";

const floorFragment = `
varying vec3 world;
uniform vec3 source[4], energy[4], target;
float hash(vec2 p){
 vec3 v=fract(p.xyx*.1031);
 v+=dot(v,v.yzx+33.33);
 return fract((v.x+v.y)*v.z);
}
float noise(vec2 p){
 vec2 b=floor(p), f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),mix(hash(b+vec2(0,1)),hash(b+1.),f.x),f.y);
}
void main(){
 vec2 p=world.xz;
 float grain=noise(p*27.)*.38+noise(p*9.)*.34+noise(p*2.6)*.28;
 vec2 rel=p-target.xz;
 float r=length(rel);
 float cell=1.4;
 vec2 gp=p/cell;
 vec2 gdist=abs(fract(gp+.5)-.5);
 vec2 grid=gdist/max(fwidth(gp),vec2(.0001));
 float lines=1.-smoothstep(.05,.95,min(grid.x,grid.y));
 // Subtle distance tick marks along the main axes near the arena center.
 float tickX=(1.-smoothstep(.05,1.,grid.y))*step(.02,abs(fract(gp.x*6.+.5)-.5))*step(.85,abs(fract(gp.x*6.+.5)-.5));
 float tickZ=(1.-smoothstep(.05,1.,grid.x))*step(.02,abs(fract(gp.y*6.+.5)-.5))*step(.85,abs(fract(gp.y*6.+.5)-.5));
 float ticks=max(tickX,tickZ)*(1.-smoothstep(3.5,8.,length(p)))*.42;
 float zone=1.-smoothstep(.0,1.15,abs(r-2.55)/max(fwidth(r),.0001));
 float zoneOuter=1.-smoothstep(.0,1.05,abs(r-3.05)/max(fwidth(r),.0001));
 vec3 base=vec3(.023,.024,.041)*(.64+grain*.68+.14*hash(floor(gp)));
 vec3 color=base+vec3(.036,.039,.058)*(lines*.28+ticks+zone*.16+zoneOuter*.09);
 vec3 eye=isOrthographic?vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z):normalize(cameraPosition-world);
 vec3 refl=reflect(-eye,vec3(0,1,0));
 for(int i=0;i<4;i++){
   vec3 d=source[i]-world;
   float dist=length(d);
   float falloff=1./(.52+dot(d,d));
   float spec=max(dot(d/max(.001,dist),refl),0.);
   float sheen=(.42*pow(max(spec,1e-6),10.)+1.65*pow(max(spec,1e-6),64.))*(.35+.65*grain*grain)/(1.+dist*.55);
   color+=energy[i]*(.048*falloff+sheen*.43);
 }
 color=mix(vec3(.006,.006,.013),color,1.-smoothstep(3.8,11.6,length(p)));
 gl_FragColor=vec4(color,1.);
}`;

export function contactShadow(size) {
  const shadow = new T.Mesh(
    new T.PlaneGeometry(size * 2, size * 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 v; void main(){ v=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 v;void main(){
      float r=dot(v,v);
      gl_FragColor=vec4(.001,.001,.005,.8*exp(-4.5*r)+.19*exp(-20.*r));
    }`,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.003;
  return shadow;
}

export function arena(scene) {
  scene.background = new T.Color(0x080812);
  const source = Array.from({ length: 4 }, () => new T.Vector3());
  const energy = source.map(() => new T.Color());
  const target = new T.Vector3();
  const floor = new T.Mesh(
    new T.PlaneGeometry(54, 54),
    new T.ShaderMaterial({
      uniforms: { source: { value: source }, energy: { value: energy }, target: { value: target } },
      vertexShader: `varying vec3 world;void main(){
      world=(modelMatrix*vec4(position,1.)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    }`,
      fragmentShader: floorFragment,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const stone = new T.MeshStandardMaterial({ color: 0x2a2c3a, roughness: 0.78, metalness: 0.16 });
  const edge = new T.MeshStandardMaterial({ color: 0x3b3e52, roughness: 0.68, metalness: 0.24 });
  for (const [x, z] of [
    [-3.75, -3.55],
    [5.85, -2.15],
  ]) {
    const shadow = contactShadow(1.3);
    shadow.position.set(x, 0.003, z);
    scene.add(shadow);
    for (const [radius, y, h, mat] of [
      [0.44, 0.12, 0.24, stone],
      [0.4, 0.26, 0.04, edge],
      [0.34, 1.32, 2.08, stone],
      [0.355, 2.38, 0.04, edge],
      [0.31, 2.42, 0.05, stone],
    ]) {
      const pillar = new T.Mesh(new T.CylinderGeometry(radius * 0.94, radius, h, 4), mat);
      pillar.scale.y = 0.86;
      pillar.position.set(x, y * 0.86, z);
      pillar.rotation.y = Math.PI / 4 + 0.16;
      scene.add(pillar);
    }
  }
  const key = new T.DirectionalLight(0xc9d7f5, 1.18),
    rim = new T.DirectionalLight(0x9eaef5, 1.9);
  key.position.set(-3.2, 6.2, 4.4);
  rim.position.set(2.4, 3.4, -5.2);
  // Area glow approximations for active emissive operators between authored light cues.
  const spill = new T.PointLight(0xffffff, 0, 8, 2);
  const spill2 = new T.PointLight(0xffffff, 0, 7, 2);
  scene.add(key, rim, new T.HemisphereLight(0x7a80ad, 0x2f2547, 0.68), spill, spill2);
  return (lights = [], center) => {
    target.fromArray(center);
    for (let i = 0; i < 4; i++) {
      const l = lights[i],
        lamp = [spill, spill2][i];
      energy[i].setRGB(0, 0, 0);
      if (l) {
        source[i].fromArray(l.position);
        energy[i].fromArray(l.color).multiplyScalar(l.intensity);
      }
      if (lamp) {
        lamp.position.copy(source[i]);
        lamp.color.copy(energy[i]);
        lamp.distance = l?.distance ?? 7;
        lamp.intensity = l ? 1 : 0;
      }
    }
  };
}
