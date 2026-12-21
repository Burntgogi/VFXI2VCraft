// Instanced primitives, evaluated in local space from the cast clock.
export const particleVertex = `
attribute vec4 aSeed;
varying vec2 st;
varying float power,phase;
attribute vec3 anchor;
void main(){
 vec4 s=aSeed;
 st=uv*2.-1.;
 phase=s.y;
 float a=6.283185*s.x;
 vec3 dir=vec3(cos(a),0.,sin(a));
 vec3 p=hit, vel=vec3(0,1,0);
 float width=.05,len=.1;
 power=1.;
 #ifdef SPARK
  if(t<.32){
   float life=fract(s.z+t*1.68);
   p=orb+dir*(.04+life*(.16+s.w*.79))+vec3(0,(s.y-.34)*1.7*life,0);
   power=sin(life*PI)*energy;
   width=.009+.023*s.w;
   len=width*1.39;
  }else if(t<.62){
   float life=fract(s.z+flight*.6);
   p=mix(orb,start,life)+dir*.43*s.y+vec3(0,(s.w-.5)*1.34*life,0);
   vel=orb-start+dir*.82;
   power=sin(PI*life)*energy*step(.68,s.x);
   width=.012+.01*s.y;
   len=.027+.099*s.y;
  }else if(s.z<.79){
   // Re-use the initial ejection stream after it has faded, with a faster radial impulse.
   bool burst=t>=1.02;
   float u=max(0.,burst?t-1.02-.032*s.w:t-.706-.062*s.w);
   float rate=burst?20.+32.*s.y:4.+11.*s.y;
   float distance=(burst?.70:.38)+rate*u/(1.+(burst?3.9:1.3)*u);
   float slope=(s.w-.43)*(burst?1.45:1.17);
   vel=dir+vec3(0,slope,0);
   p+=r*.5*(vel*distance-vec3(0.,7.*u*u,0.));
   width=(burst?.014:.012)+.014*s.w;
   len=width+(burst?.12+.27*s.y:.118*s.y)/(1.+4.*u);
   power=smoothstep(0.,.024,u)*(1.-smoothstep(.133,burst?.341:.24,u))*smoothstep(0.,.18,p.y);
  }else{
   float u=fract(age*.93+s.w);
   p+=r*.5*(dir*(.11+s.y)+vec3(.16*sin(4.*u+a),u*(1.2+2.*s.y)-.48,.13*cos(u*6.+a)));
   width=.009+.018*s.y;
   len=width*1.5;
   power=sin(PI*u)*smoothstep(.12,.41,age)*(1.-smoothstep(1.17,1.96,age));
  }
 #endif
 #ifdef SPIKE
  float id=float(gl_InstanceID);
  float angle=id*2.4+s.x*.44;
  vec3 axis=vec3(cos(angle)*(1.52+s.z),.69+s.y,1.42*sin(angle));
  if(axis.x>0. && axis.x<1.54 && axis.z<0.) axis.x=-.21;
  if(id<1.)axis=vec3(.07,3.29,-.1);
  if(id==1.)axis=vec3(-2.,1.06,.07);
  if(id==2.)axis=vec3(2.08,1.,.08);
  float force=smoothstep(.08,.173,age)*(1.-smoothstep(.19,.37,age+s.w*.06));
  force+=.75*smoothstep(.415,.52,age)*(1.-smoothstep(.52,.66,age));
  vel=axis*r*.5;
  p+=vel*(.16+.48*force);
  len=.51*force*length((mat3(modelViewMatrix)*vel).xy);
  width=(.094+.121*s.w)*r*.5*force;
  power=force*(id<3.?1.:.77);
 #endif
 #ifdef FLAME
  float u=fract(age*3.4+s.z);
  float side=(gl_InstanceID&1)==0?-1.:1.;
  vec3 right=normalize(vec3(modelViewMatrix[0].x,modelViewMatrix[1].x,modelViewMatrix[2].x));
  vec3 toward=normalize(vec3(modelViewMatrix[0].z,modelViewMatrix[1].z,modelViewMatrix[2].z));
  p=anchor+right*side*(.28+.045*sin(a))+toward*(.19+s.x*.085);
  p.y+=.38+s.w*.59+.13*u;
  width=.044+.064*s.z;
  len=.12+.137*s.y;
  power=sin(PI*u)*smoothstep(.21,.48,age)*(1.-smoothstep(1.15,1.86,age));
 #endif
 #ifdef SMOKE
  float u=fract((age-.19)*.72+s.z);
  p+=r*.5*(dir*s.y*(.3+u)+vec3(.21*sin(a+4.*u),3.42*u-.46,.25*cos(3.*u+a)));
  width=(.30+.69*u)*r*.5;
  len=width*1.25;
  power=sin(u*PI)*smoothstep(.595,.82,age)*(1.-smoothstep(1.15,1.95,age));
 #endif
 vec4 mv=modelViewMatrix*vec4(p,1.);
 vec2 axis2=normalize((mat3(modelViewMatrix)*vel).xy+vec2(.00001));
 float scale=length(modelMatrix[0].xyz);
 #ifndef SPIKE
 len*=scale;
 #endif
 mv.xy+=axis2*len*st.y+vec2(axis2.y,-axis2.x)*width*st.x*scale;
 gl_Position=projectionMatrix*mv;
}`;

export const particleFragment = `
varying vec2 st;
varying float power,phase;
void main(){
 float d=length(st);
 #ifdef SPARK
  gl_FragColor=vec4(mix(gold,ember,.69)*1.85+vec3(.42,.16,.036),power*(1.-smoothstep(.06,.97,d)));
 #endif
 #ifdef SMOKE
  vec3 q=vec3(st*.41+phase,phase+.18*t);
  vec4 n=field(q);
  float f=field(q*2.56+.18*n.xyz).w;
  float cloud=sat(1.-d+.58*n.w+.31*f);
  vec3 c=mix(vec3(.056,.039,.045),vec3(.54,.36,.25),sat(.18+.52*f+.21*st.y+.42*d));
  gl_FragColor=vec4(c,cloud*.56*power*(1.-smoothstep(.67,1.,d)));
 #endif
 #if defined(SPIKE) || defined(FLAME)
  float y=st.y*.5+.5;
  vec4 n=field(vec3(st*vec2(.45,.91)-vec2(0.,2.6*t),phase));
  float x=abs(st.x+.32*n.x+.051*sin(9.*y-26.*t+phase*10.));
  float f=sat(1.-x-y*.98+n.w*.48);
  vec3 c=mix(ember*1.54,gold*1.52,smoothstep(.07,.51,f));
  gl_FragColor=vec4(c,power*smoothstep(0.,.28,f)*smoothstep(0.,.2,y)*(1.-smoothstep(.84,1.,y)));
 #endif
}`;

export const debrisVertex = `
attribute vec4 aSeed;
varying vec3 tint;
mat2 spin(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
void main(){
 float a=aSeed.x*6.283185;
 vec3 dir=vec3(cos(a),0.,sin(a));
 float u=max(0.,age-.125-aSeed.w*.081);
 float vy=2.4+4.3*aSeed.y,g=24.;
 float size=(.048+.125*pow(max(0.,aSeed.z),2.))*r*.5;
 float h=max(0.,hit.y-size*.5);
 float impact=sqrt(vy*vy+2.*g*h);
 float land=(impact+vy)/g;
 float after=max(0.,u-land);
 float y=u<land?h+vy*u-.5*g*u*u:max(0.,.32*impact*after-.5*g*after*after);
 float travel=min(u,land)+.072*(1.-exp(-after*7.));
 vec3 p=hit+dir*(1.06+(4.8+aSeed.w*5.5)*travel)*r*.5;
 p.y=y+.5*size;
 float angle=a+travel*(5.+aSeed.z*12.);
 vec3 v=position,n=normal;
 v.xy=spin(angle)*v.xy; n.xy=spin(angle)*n.xy;
 v.yz=spin(angle*1.7)*v.yz; n.yz=spin(angle*1.7)*n.yz;
 size*=smoothstep(0.,.06,u)*(1.-smoothstep(.49,.88,u));
 tint=vec3(.128,.082,.073)*(.67+.44*n.y)+max(0.,dot(n,-dir))*mix(ember,gold,.29)*.52*(1.-smoothstep(.19,.68,u));
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p+v*size,1.);
}`;
export const debrisFragment = `varying vec3 tint; void main(){gl_FragColor=vec4(tint,1.);}`;
