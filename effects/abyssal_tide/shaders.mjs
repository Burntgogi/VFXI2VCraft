// SPDX-License-Identifier: LicenseRef-Serio-Permissive-1.2
import { depthGLSL } from "../../three/primitives.mjs";
export const surface = `
varying vec2 st;
void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const water = `
uniform float time,fade;
varying vec2 st;
uniform highp sampler3D field;
float swell(vec2 p){
 vec2 n=texture(field,vec3(p,time*.18)).rg;
 return .7*n.r+.3*n.g;
}
float cells(vec2 p){
 vec2 best=vec2(9.);
 for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
 vec2 k=vec2(x,y),id=floor(p)+k;
 vec2 seed=fract(sin(vec2(dot(id,vec2(15.3,72.7)),dot(id,vec2(61.7,9.4))))*4312.);
 vec2 d=k+.5+.38*sin(6.28*seed+time*1.7)-fract(p);
 float r=dot(d,d);
 best=vec2(min(best.x,r),min(best.y,max(best.x,r)));
 }
 return sqrt(best.y)-sqrt(best.x);
}`;
export const floor =
  water +
  `
void main(){
vec2 p=st*2.-1.;
float r=length(p),a=atan(p.y,p.x);
if(r>1.)discard;
float n=swell(p*.82);
float line=cells(p*6.+n*.75);
float spiral=3.*a+12.*r-time*4.+n*2.;
float arms=exp(-abs(sin(spiral*.5))*16.);
float rim=exp(-abs(r-.89)*105.);
vec3 c=vec3(.006,.65,.64)*(.08+1.28*exp(-line*22.)*n+arms*1.28+rim*.6);
gl_FragColor=vec4(c,fade*(1.-smoothstep(.9,1.,r)));
}`;
// Each half sweeps a sloping ramp into a rolled lip. The leading edge
// outruns the foot as the crest pours around the barrier.
export const waveVertex =
  water +
  `
uniform float split,growth,collapse;
varying float wing;
varying vec3 eye;
varying float level;
void main(){
 wing=gl_InstanceID==0?-1.:1.;
 st=uv;
 float u=uv.x,v=uv.y;
 float z=u*2.13;
 float n=swell(vec2(wing*z*.66,v*.8-time*.42));
 float h=(1.-.72*smoothstep(.54,1.,u))*(.92+.16*sin(z*3.+wing*time*4.*smoothstep(0.,.4,z))+.32*(n-.5));
 float angle=max(0.,v-.43)*7.48;
 float x=v<.43?-.8-1.14*(1.-smoothstep(0.,.43,v)):-.8*cos(angle);
 float y=v<.43?1.92*v/.43:1.92+.88*sin(angle);
 float lip=smoothstep(.64,.96,v);
 float rough=(n-.5)*(.22+.62*lip)+.044*sin(z*19.+time*7.+v*6.);
 x+=.76*u*u+.36*sin(wing*z*2.2+time*3.)+rough+split*.86*u;
 y=(y+rough*lip)*growth*h*(1.-collapse);
 z+=split*(1.67+.34*lip)*(1.-u*.53)+.19*lip*sin(4.*z+time*4.)*u+wing*.29*sin(angle)*smoothstep(.0,.78,u);
 vec3 p=vec3(x,y,wing*z);
 level=y;
 vec4 view=modelViewMatrix*vec4(p,1.);
 eye=-view.xyz;
 gl_Position=projectionMatrix*view;
}`;
export const waveFragment =
  water +
  depthGLSL +
  `
varying vec3 eye;
varying float level;
varying float wing;
void main(){
 vec2 flow=vec2(wing*st.x*2.7,st.y-time*.62);
 float n=swell(flow*1.62);
 float grain=swell(flow*vec2(7.,3.)+n*.48);
 float lace=cells(flow*vec2(12.,8.)+grain*1.35);
 vec3 N=normalize(cross(dFdx(eye),dFdy(eye)));
 vec3 V=isOrtho?vec3(0.,0.,1.):normalize(eye);
 float fres=pow(max(1.-abs(dot(N,V)),1e-6),3.);
 float light=smoothstep(.04,2.42,level+.55*(n-.5));
 vec3 c=mix(vec3(.001,.026,.085),vec3(.001,.23,.28),light*light*light);
 c*=.34+1.16*n+.65*grain;
 c+=vec3(.02,.25,.37)*(fres+.42*exp(-lace*33.)*light);
 float veins=swell(flow*vec2(4.,1.7)+.15*grain);
 c+=vec3(.04,.33,.39)*smoothstep(.42,.7,veins)*light;
 float foam=smoothstep(.79,.98,st.y+.29*(grain-.5)+.27*(n-.5));
 c=mix(c,vec3(.57,1.13,1.24),foam*(.48+.52*smoothstep(.3,.56,grain)));
 c+=vec3(.16,.52,.64)*smoothstep(.56,.79,grain)*light;
 gl_FragColor=vec4(c,fade*smoothstep(0.,.15,depthGap())*(.46+.39*light)*(1.-smoothstep(.92,1.,st.x)));
}`;
export const wardVertex = `
varying vec2 st;
void main(){
 st=position.xy;
 vec3 p=vec3(-.52+.33*st.x*st.x+.23*st.y*st.y+.14*st.y,st.y,st.x*.82);
 gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,1.);
}`;
export const wardFragment = `
varying vec2 st;
uniform float fade;
void main(){
 vec2 p=abs(st);
 float edge=max(p.x,.85*p.y+.33*p.x);
 if(edge>1.)discard;
 vec2 q=st*vec2(3.4,4.3),s=vec2(1.,1.732);
 vec2 a=mod(q,s)-s*.5,b=mod(q+s*.5,s)-s*.5;
 vec2 d=abs(dot(a,a)<dot(b,b)?a:b);
 float hex=max(d.x,dot(d,vec2(.5,.866)));
 vec3 gold=vec3(3.2,2.12,.29);
 vec3 c=gold*(exp(-abs(edge-.966)*72.)*2.+.64*exp(-abs(edge-.86)*120.)+.22*smoothstep(.45,.5,hex))+vec3(.012,.095,.11)*(.3+edge);
 gl_FragColor=vec4(c,fade);
}`;

export const drops = `
attribute vec4 rnd;
uniform float time,split,growth,collapse;
varying vec2 st;
void main(){
 st=position.xy*2.;
 float side=(gl_InstanceID&1)==0?-1.:1.;
 vec3 p;
 vec2 size;
 #ifdef CREST
 float u=rnd.x,z=u*2.13;
 float h=(1.-.72*smoothstep(.54,1.,u))*(.92+.16*sin(z*3.+side*time*4.*smoothstep(0.,.4,z)));
 p=vec3(.76*u*u+.36*sin(side*z*2.2+time*3.)+split*.86*u+rnd.z*.63-.17,
   2.8*h*growth*(1.-collapse)+.31*sin(float(gl_InstanceID)+7.*time)*rnd.w,
   side*(z+split*1.67*(1.-.53*u)));
 size=vec2(1.,1.3)*(.018+.058*rnd.y);
 #else
 bool burst=gl_InstanceID%5==0;
 float age=time-(burst?1.07:1.02)-rnd.x*(burst?.07:.46);
 float v=2.+rnd.y*5.3;
 p=vec3(-.48+age*(fract(rnd.z*31.)*4.-1.4),.32+age*(v-6.8*age),
   side*(fract(rnd.y*17.)*.86+age*(.6+rnd.z*3.)));
 size=vec2(1.,burst?6.:2.2)*rnd.w*(burst?.041:.026);
 if(age<0.||p.y<0.)size*=0.;
 #endif
 vec4 mv=modelViewMatrix*vec4(p,1.);
 mv.xy+=st*size*length(modelMatrix[0].xyz);
 gl_Position=projectionMatrix*mv;
}`;
export const foam = `
uniform float fade;
varying vec2 st;
void main(){gl_FragColor=vec4(.68,1.36,1.54,fade*(1.-smoothstep(.18,1.,dot(st,st))));}`;
export const mist = `
varying vec3 exitPoint;
uniform highp sampler3D field;
uniform int steps;
uniform float time,fade;
void main(){
 vec3 p,dir;
 float span;
 raySegment(exitPoint,p,dir,span);
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(p,1.);
 gl_FragDepth=.5+.5*clip.z/clip.w;
 vec3 stepV=dir*span/float(steps);
 float sum=0.;
 for(int i=0;i<28;i++){
   if(i>=steps)break;
   vec3 q=p+stepV*(float(i)+.5);
   vec2 n=texture(field,q*vec3(vec2(1.6,.42),1.6)+vec3(.1,-.26,.07)*time).rg;
   sum+=smoothstep(.27,.7,n.x+.35*n.y-.38*dot(q,q));
 }
 gl_FragColor=vec4(.32,.77,.79,fade*(1.-exp(-sum*span/float(steps))));
}`;
