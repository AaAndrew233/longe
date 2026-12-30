// longe.io 首屏：节气山水前的一张漆案。开始时案上只有一位 Agent，
// 跟它说过的话落进漆面，变成笔记、技能、应用升起来，山色跟着换四季，一年后案上满了。
// 画面只由两个数算出来：p 是走到一年里的哪儿（0 刚打开，1 一年后），t 是钟。
// 所以拖动时间轴、停在任意一刻，看到的都是同一个画面。
import { paintFace, paintSeal } from './paint.js';

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

// 案上的东西。at 是它在一年里出现的时刻，say 是当时跟 Agent 说的那句话。
export const THINGS = [
  { id: 'agent', name: 'Longe Agent', note: '案上最早只有它', at: -1, kind: 'agent', w: 1.72, h: 0.86 },
  { id: 'rules', name: '规矩', note: '原话存下，新会话也带着', say: '以后报价都写含税价', at: 0.09, kind: 'rules', w: 1.14, h: 1.02 },
  { id: 'notes', name: '拾页', note: '一段回答，连同出处收进来', say: '这段讲得好，收着', at: 0.19, kind: 'notes', w: 2.75, h: 1.12 },
  { id: 'skills', name: '技能库', note: '输入 / 就能用', say: '验收照这个单子过', at: 0.29, kind: 'skills', w: 1.98, h: 1.34 },
  { id: 'weekly', name: '周报', note: '做到第三次，留成一款应用', say: '周报，又来了', at: 0.39, kind: 'slab', w: 1.72, h: 2.3 },
  { id: 'read', name: '灯下', note: '划的线自己进笔记', say: '这本放手边', at: 0.49, kind: 'slab', w: 1.62, h: 2.36 },
  { id: 'todo', name: '待办', note: '自己做的，随时能改', say: '帮我记一下', at: 0.59, kind: 'slab', w: 1.42, h: 1.62 },
  { id: 'book', name: '书稿', note: '改了哪句，一眼看得到', say: '第三章接着写', at: 0.69, kind: 'slab', w: 1.72, h: 2.5 },
  { id: 'quote', name: '报价单', note: '用上了那条规矩', say: '出个报价单', at: 0.79, kind: 'slab', w: 1.66, h: 2.26 },
  { id: 'seal', name: '印', note: '都是你的', at: 0.9, kind: 'seal', w: 0.4, h: 0.66 },
];
const FLY = 0.085; // 一句话从 Agent 飞到落点要走多久
const RISE = 0.1; // 一样东西从漆面升起来要多久
const FRONT = 2.35; // 案沿
const BACK = -4.6;
const BG = -34; // 画挂在多远

// —— 摆法。横屏和竖屏各一套，单位是场景里的长度 ——
const WIDE = {
  agent: [0, 1.42, 0], rules: [-1.86, 1.2, 0.14], notes: [-3.92, 0.62, 0.13], skills: [3.5, 0.72, -0.15],
  weekly: [0.55, -1.5, -0.02], read: [-4.2, -2.1, 0.2], todo: [4.75, -1.7, -0.26], book: [-1.78, -1.95, 0.08],
  quote: [2.78, -2.0, -0.12], seal: [1.5, 1.5, -0.3],
};
const TALL = {
  agent: [0, 1.42, 0], rules: [-1.72, 0.98, 0.2], notes: [-0.98, -0.62, 0.1], skills: [1.72, -0.5, -0.16],
  weekly: [0.1, -2.9, 0], read: [-2.5, -3.5, 0.2], todo: [2.42, -2.35, -0.24], book: [-1.32, -3.25, 0.08],
  quote: [1.42, -3.3, -0.1], seal: [1.45, 1.45, -0.3],
};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

function camera(eye, target, fov, aspect) {
  const f = unit(sub(target, eye));
  const r = unit(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const k = Math.tan(fov / 2);
  const near = 0.5;
  const far = 60;
  const a = (far + near) / (near - far);
  const b = (2 * far * near) / (near - far);
  const row = (v, s) => [v[0] * s, v[1] * s, v[2] * s, -dot(v, eye) * s];
  const X = row(r, 1 / (aspect * k));
  const Y = row(u, 1 / k);
  const F = row(f, 1);
  const vp = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    vp[i * 4] = X[i];
    vp[i * 4 + 1] = Y[i];
    vp[i * 4 + 2] = -F[i] * a + (i === 3 ? b : 0);
    vp[i * 4 + 3] = F[i];
  }
  return { eye, f, r: r.map((v) => v * k * aspect), u: u.map((v) => v * k), vp, k, aspect };
}

// —— 着色器 ——
const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;
const FULL = HEAD + `
out vec2 v;
void main(){ v=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(v*2.-1.,0.,1.); }`;

// 挂在远处的那张画：两季之间像墨一样洇开，山脚有云
const ART = `
uniform sampler2D uArtA,uArtB,uNoise;
uniform float uTurn,uT,uColdA,uColdB,uSway;
uniform vec4 uBg;   // 世界里的宽、高，画心横坐标，顶边高度
uniform vec4 uSun;  // 位置、半径、浓淡
uniform vec3 uEye;
float fbm(vec2 p){
  return texture(uNoise,p).r*.5+texture(uNoise,p*2.03+.17).g*.27+texture(uNoise,p*4.1+.31).b*.15+texture(uNoise,p*8.3+.7).a*.08;
}
float soft(vec2 p){ return texture(uNoise,p*.5).r*.62+texture(uNoise,p*1.13+.37).g*.38; }
vec3 tone(vec3 c,float cold){
  float l=dot(c,vec3(.3,.59,.11));
  c=mix(vec3(l),c,1.12);
  vec3 warm=vec3(1.055,1.075,1.115), cool=vec3(1.085,1.08,1.075);
  c*=mix(warm,cool,cold);
  return c+(1.-c)*smoothstep(.62,1.,l)*.34;
}
vec3 mistTone(float cold){ return mix(vec3(.965,.945,.905),vec3(.925,.932,.948),cold); }
vec3 painting(vec2 uv,float lod){
  float near=smoothstep(.2,.1,uv.x)+smoothstep(.81,.9,uv.x);
  uv.x+=uSway*(near*.014-.004);
  vec2 q=clamp(uv,vec2(.002),vec2(.998));
  vec3 a=tone(textureLod(uArtA,q,lod).rgb,uColdA);
  float cold=uColdA;
  if(uTurn>0.){
    float g=soft(q*vec2(.62,.40))*1.1-.10+(fbm(q*vec2(1.7,1.))-.5)*.16+abs(q.x-.5)*.24;
    float m=smoothstep(g-.16,g+.16,uTurn*1.5-.25);
    vec3 b=tone(textureLod(uArtB,q,lod).rgb,uColdB);
    a=mix(a,b,m); a*=1.-.5*m*(1.-m)*(1.-smoothstep(.35,.85,dot(a,vec3(.333))));
    cold=mix(uColdA,uColdB,smoothstep(.2,.8,uTurn));
  }
  // 日轮
  vec2 d=(uv-uSun.xy)*vec2(1.7778,1.);
  float r=length(d);
  float disc=smoothstep(uSun.z,uSun.z-.0035-.004*lod,r);
  float veil=.72+.28*fbm(uv*vec2(2.,5.)+vec2(uT*.004,0.));
  a=mix(a,vec3(.80,.30,.20),disc*uSun.w*veil*smoothstep(uSun.y+uSun.z*1.5,uSun.y-uSun.z*.4,uv.y));
  a=mix(a,vec3(.93,.60,.47),exp(-max(r-uSun.z,0.)*26.)*.16*uSun.w);
  // 云
  float n=soft(vec2(uv.x*.34+uT*.0026,uv.y*.30-uT*.0007));
  float low=smoothstep(.50,.74,uv.y+(n-.5)*.26);
  float band=smoothstep(.15,.0,abs(uv.y-.47-(n-.5)*.12))*smoothstep(.46,.80,soft(vec2(uv.x*.42-uT*.0022,uv.y*.5+.4)))*.55;
  return mix(a,mistTone(cold),clamp(low*.9+band,0.,1.));
}
vec2 onArt(vec3 from,vec3 ray){
  float k=(${BG.toFixed(1)}-from.z)/min(ray.z,-.02);
  vec2 w=from.xy+ray.xy*k;
  return vec2(w.x/uBg.x+uBg.z,(uBg.w-w.y)/uBg.y);
}`;

const SKY = HEAD + ART + `
in vec2 v; out vec4 o;
uniform vec3 uF,uR,uU;
void main(){
  vec3 ray=uF+(v.x*2.-1.)*uR+(v.y*2.-1.)*uU;
  vec3 c=painting(onArt(uEye,ray),0.);
  // 案后沿上浮着一层雾，和案面上的雾接成一片
  vec3 h=uEye+ray*((${BACK.toFixed(1)}-uEye.z)/min(ray.z,-.02));
  float n=soft(vec2(h.x*.013+uT*.0022,.21+h.y*.02));
  float m=smoothstep(1.25+(n-.5)*2.6,-.15,h.y);
  o=vec4(mix(c,mistTone(mix(uColdA,uColdB,uTurn)),m*m*.98),1.);
}`;

const THING_V = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aU;
uniform mat4 uVP; uniform vec4 uPlace; uniform vec3 uTurnBy; uniform float uFlip;
out vec3 vW,vN; out vec2 vU; flat out int vM;
void main(){
  // uTurnBy：绕竖轴的角度 sin、cos，和往后仰的角度
  vec3 p=aP,n=aN;
  float cs=cos(uTurnBy.z),sn=sin(uTurnBy.z);
  p.yz=vec2(p.y*cs-p.z*sn,p.y*sn+p.z*cs); n.yz=vec2(n.y*cs-n.z*sn,n.y*sn+n.z*cs);
  p=vec3(p.x*uTurnBy.y+p.z*uTurnBy.x,p.y,-p.x*uTurnBy.x+p.z*uTurnBy.y);
  n=vec3(n.x*uTurnBy.y+n.z*uTurnBy.x,n.y,-n.x*uTurnBy.x+n.z*uTurnBy.y);
  vW=p*uPlace.w+uPlace.xyz; vN=n; vU=aU.xy; vM=int(aU.z+.5);
  gl_Position=uVP*vec4(vW.x,vW.y*uFlip,vW.z,1.);
}`;
const THING_F = HEAD + `
in vec3 vW,vN; in vec2 vU; flat in int vM; out vec4 o;
uniform sampler2D uFace,uNoise; uniform vec3 uEye,uSky,uEdge; uniform float uFlip,uInk,uWet,uGlow,uLift;
void main(){
  if(vW.y<.0015) discard;
  vec3 N=normalize(vN),V=normalize(vec3(uEye.x,uEye.y*uFlip,uEye.z)-vW);
  vec3 L=normalize(vec3(-.20,.52,.83));
  float dif=max(dot(N,L),0.);
  vec3 amb=mix(vec3(.16,.155,.15),uSky,N.y*.5+.5);
  vec3 alb,c;
  float rim=pow(1.-max(dot(N,V),0.),4.);
  if(vM==0){
    alb=texture(uFace,vU).rgb;
    float n=texture(uNoise,vU*vec2(.55,.8)).r;
    vec3 blank=vec3(.972,.956,.922);
    alb=mix(blank,alb,smoothstep(n-.12,n+.12,uInk*1.24-.12));
    c=alb*(amb*.74+dif*.70);
    c+=uSky*rim*.10;
  } else if(vM==1){
    alb=uEdge;
    c=alb*(amb*.80+dif*.80)+uSky*rim*.30;
  } else if(vM==2){
    float g=texture(uNoise,vec2(vW.x*.35,vW.y*3.1+vW.z*2.)).g;
    alb=mix(vec3(.17,.085,.055),vec3(.27,.14,.09),g);
    c=alb*(amb*.9+dif*1.0)+uSky*(pow(max(dot(reflect(-L,N),V),0.),26.)*.26+rim*.16);
  } else if(vM==3){
    alb=texture(uFace,vU).rgb;
    c=alb*(amb*.5+dif*.6+.14);
    float lum=smoothstep(.34,.62,alb.g)*smoothstep(-.02,.06,alb.g-alb.r);
    c+=vec3(.40,.86,.76)*lum*uGlow*.55+uSky*rim*.22;
  } else {
    alb=texture(uFace,vU).rgb;
    c=alb*(amb*.75+dif*1.0)+uSky*(pow(max(dot(reflect(-L,N),V),0.),34.)*.5+rim*.22);
  }
  c+=uLift*.035;
  // 刚出漆面的地方还是湿的
  c=mix(c,vec3(.055,.06,.066),exp(-max(vW.y,0.)*9.)*uWet*.9);
  o=vec4(c,1.);
}`;

const DESK_V = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; uniform mat4 uVP; out vec3 vW,vN;
void main(){ vW=aP; vN=aN; gl_Position=uVP*vec4(aP,1.); }`;
const N_THINGS = THINGS.length;
const DESK_F = HEAD + ART + `
in vec3 vW,vN; out vec4 o;
uniform sampler2D uBack; uniform vec2 uRes; uniform vec3 uSky;
uniform vec4 uRip[${N_THINGS}];   // 落点 x、z，几岁，多强
uniform vec4 uFoot[${N_THINGS}];  // 底座：x、z、半宽、半深
uniform vec4 uStand[${N_THINGS}]; // sin、cos、站稳了没有
uniform vec3 uAgent;              // 青光：x、z、强弱
float hash(float n){ return fract(sin(n*91.3458)*47453.5453); }
vec3 shell(float h,float look){ return vec3(.70,.76,.74)+vec3(.15,.09,.12)*cos(6.2832*(h*.6+look*1.4+vec3(.02,.36,.60))); }
float row(float x,float z,float at,float step,float r0,out float id){
  id=floor(x/step); float f=(fract(x/step)-.5)*step;
  float r=r0*(.75+.5*hash(id+at*17.)); vec2 d=vec2(f,z-at); float w=max(fwidth(x),fwidth(z));
  return smoothstep(r+w*.8,r-w*.5,length(d));
}
void main(){
  vec3 N=normalize(vN),I=normalize(vW-uEye);
  vec3 base=vec3(.078,.082,.088);
  if(N.y<.02){ // 案的立面，一直接到下一屏
    float d=-vW.y;
    vec3 c=mix(vec3(.128,.134,.142),vec3(.0902,.0980,.1059),smoothstep(0.,.55,d));
    float id; float s=row(vW.x,-vW.y,.135,.108,.0135,id);
    vec3 pearl=shell(hash(id),I.x*2.+vW.x*.12);
    c=mix(c,pearl,s*(.30+.55*hash(id+3.)));
    o=vec4(c,1.); return;
  }
  float top=smoothstep(.9,1.,N.y);
  for(int i=0;i<${N_THINGS};i++){
    vec4 r=uRip[i]; if(r.w<=0.) continue;
    vec2 q=vW.xz-r.xy; float l=length(q)+1e-4,f=r.z*3.1;
    float a=exp(-pow((l-f)*1.15,2.))*exp(-r.z*1.5)*r.w;
    N.xz+=q/l*sin((l-f)*10.)*a*.085*top;
  }
  N=normalize(N);
  vec3 R=reflect(I,N);
  R.y=abs(R.y);
  vec3 env=painting(onArt(vW,R),3.2);
  vec2 s=gl_FragCoord.xy/uRes+vec2(N.x*.35,N.z*.30)*top;
  vec4 m=vec4(0.);
  m+=textureLod(uBack,s,.4)*.26;
  m+=textureLod(uBack,s+vec2(0.,.0022),1.2)*.2+textureLod(uBack,s-vec2(0.,.0022),1.2)*.2;
  m+=textureLod(uBack,s+vec2(.0012,.0060),2.1)*.17+textureLod(uBack,s-vec2(.0012,.0060),2.1)*.17;
  float c0=max(dot(-I,N),0.);
  float F=.045+.955*pow(1.-c0,5.);
  float grain=fbm(vW.xz*vec2(.21,.5))-.5;
  float ao=1.;
  for(int i=0;i<${N_THINGS};i++){
    vec4 ft=uFoot[i],st=uStand[i]; if(st.z<=0.) continue;
    vec2 q=vW.xz-ft.xy; q=vec2(q.x*st.y-q.y*st.x,q.x*st.x+q.y*st.y);
    float d=length(max(abs(q)-ft.zw,0.));
    ao*=1.-st.z*.62*exp(-d*7.);
  }
  vec3 col=base*(1.+grain*.35)*ao;
  float far=smoothstep(-1.2,${BACK.toFixed(1)},vW.z);
  col+=env*(1.-m.a)*clamp(F*mix(.52,.95,far),0.,.8)*mix(1.,ao,.6);
  col+=m.rgb*clamp(F*1.25+.10,0.,.74);
  col+=vec3(.16,.42,.37)*exp(-dot(vW.xz-uAgent.xy,vW.xz-uAgent.xy)*1.5)*uAgent.z*.34;
  float fog=smoothstep(-1.5,${(BACK + 0.1).toFixed(2)},vW.z+(soft(vec2(vW.x*.013+uT*.0022,.21+vW.z*.012))-.5)*2.4*smoothstep(${BACK.toFixed(1)},-3.6,vW.z)); fog*=fog;
  col=mix(col,mistTone(mix(uColdA,uColdB,uTurn)),fog*.98);
  o=vec4(col,1.);
}`;

// 雪、花瓣、雨、落叶
const BITS_V = HEAD + `
layout(location=0) in vec4 aS;
uniform mat4 uVP; uniform float uT,uPx; uniform vec4 uKind; out float vK,vR; out float vA;
void main(){
  float kind=floor(aS.w*4.); vK=kind;
  float w=kind<1.?uKind.x:kind<2.?uKind.y:kind<3.?uKind.z:uKind.w;
  float q=fract(aS.w*4.);
  float fall=kind<1.?.34:kind<2.?4.6:kind<3.?.50:.42;
  fall*=.7+.6*q;
  float t=uT*fall+aS.y*9.;
  float y=6.6-mod(t,6.8);
  float x=(aS.x-.5)*19.+sin(uT*(.35+q*.5)+aS.z*40.)*(kind==1.?0.:.55)+(kind==1.?-(6.6-y)*.12:(6.6-y)*.10);
  float z=mix(-9.,2.2,aS.z);
  gl_Position=uVP*vec4(x,y,z,1.);
  float s=kind<1.?.11:kind<2.?.42:kind<3.?.15:.066;
  gl_PointSize=clamp(uPx*s*(.6+.8*q)/gl_Position.w,1.,90.);
  vR=aS.z*30.+uT*(kind==1.?0.:(q-.5)*2.4);
  vA=w*smoothstep(6.6,5.4,y)*smoothstep(.0,.25,y)*mix(1.,.55,smoothstep(-1.,2.,z));
  if(w<=.003) gl_Position=vec4(9.);
}`;
const BITS_F = HEAD + `
in float vK,vR,vA; out vec4 o;
void main(){
  vec2 p=gl_PointCoord*2.-1.; float a; vec3 c;
  if(vK>=1.&&vK<2.){ // 雨
    float x=p.x-(-p.y)*-.12; a=smoothstep(.05,.0,abs(x))*smoothstep(1.,.2,abs(p.y))*.34; c=vec3(.42,.52,.52);
  } else if(vK>=3.){ // 雪
    a=smoothstep(1.,.25,length(p))*.92; c=vec3(1.);
  } else {
    float cs=cos(vR),sn=sin(vR); p=mat2(cs,-sn,sn,cs)*p; float flat_=.42+.4*abs(sin(vR*1.7));
    p.y/=flat_;
    if(vK<1.){ a=smoothstep(1.,.86,length(p*vec2(1.1,1.35))); c=mix(vec3(.96,.80,.77),vec3(.90,.62,.60),p.x*.5+.5); a*=.85; }
    else { float r=length(p*vec2(1.,1.7)); a=smoothstep(1.,.88,r+.28*abs(p.x)*abs(p.x)); c=mix(vec3(.74,.26,.13),vec3(.86,.55,.20),fract(vR*3.7)); a*=.88; }
  }
  o=vec4(c,1.)*a*vA;
}`;

const POST = HEAD + `
in vec2 v; out vec4 o; uniform sampler2D uScene,uNoise; uniform float uOpen,uAspect,uT; uniform vec3 uPaper;
void main(){
  vec3 c=texture(uScene,v).rgb;
  if(uOpen<1.){
    vec2 q=(v-vec2(.5,.40))*vec2(uAspect,1.);
    float n=texture(uNoise,v*vec2(uAspect,1.)*.42).r*.55+texture(uNoise,v*vec2(uAspect,1.)*1.1+.3).g*.3+texture(uNoise,v*vec2(uAspect,1.)*3.1).b*.15;
    float reach=uOpen*(1.25+uAspect*.62);
    float m=smoothstep(-.02,.20,reach-length(q)-(n-.5)*1.15);
    float rim=m*(1.-m)*4.;
    c=mix(uPaper,c,m); c*=1.-rim*vec3(.20,.17,.14);
  }
  vec2 g=gl_FragCoord.xy;
  float k=fract(sin(dot(g,vec2(12.9898,78.233)))*43758.5453);
  c+=(k-.5)*.012;
  o=vec4(c,1.);
}`;

// —— 几何：带倒角的圆角板，别的都由它拼 ——
class Mesh {
  v = [];
  i = [];
  put(p, n, u, m) {
    this.v.push(...p, ...n, ...u, m);
    return this.v.length / 9 - 1;
  }
  // 站在地上的一块板：宽 w、高 h、厚 d、圆角 r。at 把局部坐标变成物体坐标
  slab(w, h, d, r, { at = (p) => p, turn = (n) => n, uv = [0, 0, 1, 1], face = 0, side = 1, bevel = 0.018 } = {}) {
    const ring = (inset, z, normal) => {
      const out = [];
      const rr = Math.max(r - inset, 0.001);
      const seg = 7;
      for (const [cx, cy, a0] of [[w / 2 - r, h - r, 0], [-w / 2 + r, h - r, 1], [-w / 2 + r, r, 2], [w / 2 - r, r, 3]]) {
        for (let k = 0; k <= seg; k++) {
          const a = ((a0 + k / seg) * Math.PI) / 2;
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          out.push([[x, y, z], normal ?? [Math.cos(a), Math.sin(a), 0]]);
        }
      }
      return out;
    };
    const uvOf = ([x, y]) => [mix(uv[0], uv[2], x / w + 0.5), mix(uv[3], uv[1], y / h)];
    const add = (list, m) => list.map(([p, n]) => this.put(at(p), turn(n), uvOf(p), m));
    const inner = ring(bevel, d / 2, [0, 0, 1]);
    const centre = this.put(at([0, h / 2, d / 2]), turn([0, 0, 1]), uvOf([0, h / 2]), face);
    const f = add(inner, face);
    f.forEach((a, k) => this.i.push(centre, a, f[(k + 1) % f.length]));
    const strips = [ring(bevel, d / 2, [0, 0, 1]), ring(0, d / 2 - bevel), ring(0, -d / 2 + bevel), ring(bevel, -d / 2, [0, 0, -1])].map((l) => add(l, side));
    for (let s = 0; s < 3; s++) {
      const a = strips[s];
      const b = strips[s + 1];
      a.forEach((_, k) => {
        const n = (k + 1) % a.length;
        this.i.push(a[k], b[k], a[n], a[n], b[k], b[n]);
      });
    }
    // 背面：竹简和经折会露出来
    const back = this.put(at([0, h / 2, -d / 2]), turn([0, 0, -1]), uvOf([0, h / 2]), side);
    const bk = add(ring(bevel, -d / 2, [0, 0, -1]), side);
    bk.forEach((a, k) => this.i.push(back, bk[(k + 1) % bk.length], a));
    return this;
  }
}
const spin = (a, x = 0, y = 0, z = 0) => {
  const s = Math.sin(a);
  const c = Math.cos(a);
  return {
    at: (p) => [p[0] * c + p[2] * s + x, p[1] + y, -p[0] * s + p[2] * c + z],
    turn: (n) => [n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c],
  };
};

function shape(thing) {
  const { kind, w, h } = thing;
  const m = new Mesh();
  if (kind === 'slab' || kind === 'agent') {
    const lift = kind === 'agent' ? 0.05 : 0.07;
    const dark = kind === 'agent';
    m.slab(w * (dark ? 0.6 : 0.62), 0.11, dark ? 0.3 : 0.4, 0.035, { face: 2, side: 2 });
    m.slab(w, h, dark ? 0.075 : 0.085, 0.085, { ...spin(0, 0, lift, 0), face: dark ? 3 : 0, side: dark ? 2 : 1 });
  } else if (kind === 'rules') {
    const n = 3;
    m.slab(w * 1.02, 0.12, 0.34, 0.035, { face: 2, side: 2 });
    for (let i = 0; i < n; i++) {
      const x = ((i - (n - 1) / 2) * w) / n;
      m.slab(w / n - 0.05, h - 0.06 - [0, 0.13, 0.2][i], 0.03, 0.025, {
        ...spin([0.08, -0.05, -0.12][i], x, 0.06, [0.03, -0.03, 0.04][i]),
        uv: [i / n, 0, (i + 1) / n, 1 - [0, 0.13, 0.2][i] / h], bevel: 0.008,
      });
    }
  } else if (kind === 'notes') {
    const n = 7;
    const fold = 0.52;
    const pw = w / n;
    const step = pw * Math.cos(fold);
    for (let i = 0; i < n; i++) {
      const s = i % 2 ? 1 : -1;
      m.slab(pw, h, 0.014, 0.004, { ...spin(s * fold, (i - (n - 1) / 2) * step, 0, 0), uv: [i / n, 0, (i + 1) / n, 1], bevel: 0.003, side: i ? 1 : 2 });
    }
  } else if (kind === 'skills') {
    const n = 9;
    const pw = w / n;
    for (let i = 0; i < n; i++) {
      const u = i - (n - 1) / 2;
      const z = 0.13 * Math.sin(i * 0.95 + 0.4);
      const slope = Math.atan(0.13 * 0.95 * Math.cos(i * 0.95 + 0.4) * 4.4);
      m.slab(pw - 0.012, h, 0.032, 0.02, { ...spin(-slope, u * pw * 0.97, 0, z), uv: [i / n, 0, (i + 1) / n, 1], bevel: 0.007 });
    }
  } else if (kind === 'seal') {
    m.slab(w, h, w, 0.05, { uv: [0, -0.32, 1, 1.33], face: 4, side: 4, bevel: 0.03 });
  }
  return m;
}

export class Hero {
  constructor(canvas, art, sealImage) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.canvas = canvas;
    this.hover = THINGS.map(() => 0);
    this.look = [0, 0];
    this.programs = {
      sky: this.link(FULL, SKY), thing: this.link(THING_V, THING_F), desk: this.link(DESK_V, DESK_F),
      bits: this.link(BITS_V, BITS_F), post: this.link(FULL, POST),
    };
    this.empty = gl.createVertexArray();
    this.noise = this.noiseTexture();
    this.art = SEASONS.map((_, i) => (art[i] ? this.texture(art[i], true) : null));
    this.faces = THINGS.map((thing) => {
      if (thing.kind === 'seal') return this.texture(paintSeal(sealImage, 256), true);
      const scale = Math.min(4, (innerWidth > 900 ? 1.75 : 1.4) * Math.min(2, devicePixelRatio || 1) + 0.6);
      return this.texture(paintFace(thing.kind === 'slab' ? thing.id : thing.kind, thing.w * 100, thing.h * 100, scale), true);
    });
    this.meshes = THINGS.map((thing) => this.upload(shape(thing)));
    this.desk = this.deskMesh();
    this.bits = this.bitsBuffer(420);
    this.size();
  }

  link(vs, fs) {
    const gl = this.gl;
    const make = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    const at = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      at[name] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  }

  texture(source, mips) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }

  // 四季的画一张一张到，哪张到了补哪张
  setArt(i, image) {
    this.art[i] = this.texture(image, true);
  }

  // 走到这一刻要用的画到齐了没有
  ready(term, rest) {
    const { a, b } = this.season(term, rest);
    return !!(this.art[a] && this.art[b]);
  }

  noiseTexture() {
    const gl = this.gl;
    const n = 256;
    let seed = 7331;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const cells = 32;
    const grid = Array.from({ length: 4 }, () => Float32Array.from({ length: cells * cells }, random));
    const data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * cells;
        const fy = (y / n) * cells;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const ease = (k) => k * k * k * (k * (k * 6 - 15) + 10);
        const sx = ease(fx - ix);
        const sy = ease(fy - iy);
        const jx = (ix + 1) % cells;
        const jy = (iy + 1) % cells;
        for (let c = 0; c < 4; c++) {
          const g = grid[c];
          const v = mix(mix(g[iy * cells + ix], g[iy * cells + jx], sx), mix(g[jy * cells + ix], g[jy * cells + jx], sx), sy);
          data[(y * n + x) * 4 + c] = v * 255;
        }
      }
    }
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }

  upload(mesh) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.v), gl.STATIC_DRAW);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(k);
      gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 36, k * 12);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.i), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, n: mesh.i.length };
  }

  deskMesh() {
    const m = { v: [], i: [] };
    const X = 40;
    const r = 0.075;
    const profile = [[BACK, 0, [0, 1, 0]], [FRONT - r, 0, [0, 1, 0]]];
    for (let k = 1; k <= 7; k++) {
      const a = (k / 7) * (Math.PI / 2);
      profile.push([FRONT - r + Math.sin(a) * r, -r + Math.cos(a) * r, [0, Math.cos(a), Math.sin(a)]]);
    }
    profile.push([FRONT, -14, [0, 0, 1]]);
    for (const [z, y, n] of profile) for (const x of [-X, X]) m.v.push(x, y, z, ...n, 0, 0, 0);
    for (let k = 0; k < profile.length - 1; k++) {
      const a = k * 2;
      m.i.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    return this.upload(m);
  }

  bitsBuffer(n) {
    const gl = this.gl;
    let seed = 991;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    const data = [];
    // 春 40、夏 110、秋 36，其余是雪
    for (let i = 0; i < n; i++) {
      const kind = i < 40 ? 0 : i < 150 ? 1 : i < 186 ? 2 : 3;
      data.push(random(), random(), random(), (kind + 0.02 + random() * 0.96) / 4);
    }
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, n };
  }

  size() {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    for (const t of this.targets ?? []) t();
    this.targets = [];
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const target = (tw, th, multi, mips) => {
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      const made = [];
      const depth = gl.createRenderbuffer();
      made.push(() => gl.deleteRenderbuffer(depth));
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      if (multi) {
        const color = gl.createRenderbuffer();
        made.push(() => gl.deleteRenderbuffer(color));
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, tw, th);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, color);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, tw, th);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
        this.targets.push(() => made.forEach((f) => f()), () => gl.deleteFramebuffer(fbo));
        return { fbo, w: tw, h: th };
      }
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, tw, th);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      const tex = gl.createTexture();
      made.push(() => gl.deleteTexture(tex));
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, mips ? Math.floor(Math.log2(Math.max(tw, th))) + 1 : 1, gl.RGBA8, tw, th);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.targets.push(() => made.forEach((f) => f()), () => gl.deleteFramebuffer(fbo));
      return { fbo, tex, w: tw, h: th };
    };
    this.back = target(Math.max(2, w >> 1), Math.max(2, h >> 1), false, true);
    this.multi = target(w, h, true);
    this.flat = target(w, h, false);
  }

  // —— 摆放：给定 p，算出每样东西此刻的样子 ——
  stage(p) {
    const aspect = this.w / this.h;
    const tall = aspect < 0.95;
    const wide = clamp((aspect - 0.95) / 0.65);
    const settle = smooth(-0.04, 0.24, p);
    let eye;
    let target;
    let fov;
    let scale;
    let spread;
    if (tall) {
      eye = [0, mix(3.7, 4.7, settle), mix(12.2, 16.2, settle)];
      target = [0, mix(1.2, 1.62, settle), 0];
      fov = 0.70;
      scale = clamp(aspect / 0.46, 0.92, 1.35) * 0.86;
      spread = scale;
    } else {
      eye = [0, mix(3.3, 4.5, settle), mix(10.4, 13.2, settle)];
      target = [0, mix(1.2, 1.5, settle), 0];
      fov = 0.525;
      scale = mix(0.66, 1, wide);
      spread = scale * mix(1, 1.1, clamp((aspect - 1.6) / 0.6));
    }
    eye = [eye[0] + this.look[0] * 0.62, eye[1] + this.look[1] * 0.24, eye[2]];
    const cam = camera(eye, [target[0] + this.look[0] * 0.12, target[1], target[2]], fov, aspect);
    const place = tall ? TALL : WIDE;
    const things = THINGS.map((thing, i) => {
      const [x, z, ry] = place[thing.id];
      const age = p - thing.at;
      const k = thing.at < 0 ? 1 : clamp(age / RISE);
      const rise = 1 - Math.pow(1 - k, 3) + Math.sin(k * Math.PI) * 0.05;
      const h = thing.h * scale;
      const seal = thing.kind === 'seal';
      const s = scale;
      const up = this.hover[i] * 0.13;
      return {
        i, thing, x: x * spread, z, ry: ry + this.look[0] * 0.03, s,
        // 印是从上面盖下来的，别的都从漆面里升起来
        y: seal ? (1 - Math.pow(k, 3)) * 2.4 : -(h + 0.2) * (1 - rise) + up,
        on: thing.at < 0 || age > 0, k, age,
        // 纸上的字慢慢显出来；竹简本来就刻好了
        ink: thing.at < 0 || thing.kind === 'skills' ? 1 : clamp((age - RISE * 0.18) / (RISE * 0.8)),
        wet: thing.at < 0 || seal ? 0 : 1 - smooth(RISE * 0.9, RISE * 2.1, age), h,
      };
    });
    return { cam, things, tall, scale };
  }

  project(cam, [x, y, z]) {
    const m = cam.vp;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * 0.5 + 0.5, 0.5 - ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5, w];
  }

  // 一年走到哪一季：两张画，和洇到了几成。rest 到 1 时停在一个节气上，画也停在一季里
  season(term, rest = 0) {
    const at = ((term % 24) + 24) % 24;
    // 立春 2、立夏 8、立秋 14、立冬 20，换画从前一个节气里开始
    const half = 0.85;
    for (const [i, start] of [2, 8, 14, 20].entries()) {
      const d = at - start + 0.5;
      if (Math.abs(d) < half) {
        const k = (d + half) / (2 * half);
        return { a: (i + 3) % 4, b: i, k: mix(k, k < 0.5 ? 0 : 1, rest) };
      }
    }
    const i = at < 2 || at >= 20 ? 3 : at < 8 ? 0 : at < 14 ? 1 : 2;
    return { a: i, b: i, k: 0 };
  }

  draw({ p, t, term, open = 1, paper = [0.98, 0.973, 0.953] }) {
    const gl = this.gl;
    this.size();
    const { cam, things, tall, scale } = this.stage(p);
    this.shown = { cam, things };
    const { a, b, k } = this.season(term, smooth(0.95, 1, p));
    const cold = (i) => (i === 3 ? 1 : 0);
    const chill = mix(cold(a), cold(b), k);
    const sky = [mix(0.99, 0.93, chill), mix(0.965, 0.945, chill), mix(0.92, 0.98, chill)];
    const kind = [0, 0, 0, 0];
    kind[a] += 1 - k;
    kind[b] += k;

    // 画要铺满视野
    const far = cam.eye[2] - BG;
    const seenH = 2 * far * cam.k;
    const seenW = seenH * cam.aspect;
    const artH = Math.max(seenH * (tall ? 0.86 : 1.02), (seenW * 1.05) / 1.7778);
    const artW = artH * 1.7778;
    const midY = cam.eye[1] + (cam.f[1] / -cam.f[2]) * far;
    const topY = midY + seenH * 0.5 * (tall ? 0.93 : 1.0) + (artH - seenH) * (tall ? 0 : 0.35) + seenH * (tall ? 0.02 : 0.075);
    const bg = [artW, artH, tall ? 0.335 : 0.5, topY];
    const day = (((term % 6) + 6) % 6) / 6;
    const sun = tall ? [0.43, 0.30, 0.03, 0.8] : [0.772 + 0.02 * Math.sin(day * 6.283), 0.30 - 0.02 * Math.cos(day * 6.283), 0.027, 0.74];

    const unitOf = (program, name, unit, tex) => {
      if (!program.at[name]) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(program.at[name], unit);
    };
    const artUniforms = (g) => {
      unitOf(g, 'uArtA', 0, this.art[a]);
      unitOf(g, 'uArtB', 1, this.art[b]);
      unitOf(g, 'uNoise', 2, this.noise);
      gl.uniform1f(g.at.uTurn, k);
      gl.uniform1f(g.at.uT, t);
      gl.uniform1f(g.at.uColdA, cold(a));
      gl.uniform1f(g.at.uColdB, cold(b));
      gl.uniform1f(g.at.uSway, this.look[0]);
      gl.uniform4fv(g.at.uBg, bg);
      gl.uniform4fv(g.at.uSun, sun);
      gl.uniform3fv(g.at.uEye, cam.eye);
    };
    const drawThings = (flip) => {
      const g = this.programs.thing;
      gl.useProgram(g.p);
      gl.uniformMatrix4fv(g.at.uVP, false, cam.vp);
      gl.uniform3fv(g.at.uEye, cam.eye);
      gl.uniform3fv(g.at.uSky, sky);
      gl.uniform1f(g.at.uFlip, flip);
      unitOf(g, 'uNoise', 2, this.noise);
      const busy = things.reduce((m, o) => Math.max(m, o.thing.say && o.age > -FLY && o.age < 0.02 ? 1 : 0), 0);
      this.busy = mix(this.busy ?? 0, busy, 0.12);
      for (const o of things) {
        if (!o.on) continue;
        unitOf(g, 'uFace', 3, this.faces[o.i]);
        gl.uniform4f(g.at.uPlace, o.x, o.y, o.z, o.s);
        gl.uniform3f(g.at.uTurnBy, Math.sin(o.ry), Math.cos(o.ry), o.thing.kind === 'slab' ? -0.055 : o.thing.kind === 'agent' ? -0.12 : 0);
        gl.uniform3fv(g.at.uEdge, o.thing.kind === 'skills' ? [0.72, 0.58, 0.36] : [0.93, 0.905, 0.855]);
        gl.uniform1f(g.at.uInk, o.ink);
        gl.uniform1f(g.at.uWet, o.wet);
        gl.uniform1f(g.at.uGlow, 0.55 + 0.25 * Math.sin(t * 1.7) + this.busy * 0.7);
        gl.uniform1f(g.at.uLift, this.hover[o.i]);
        gl.bindVertexArray(this.meshes[o.i].vao);
        gl.drawElements(gl.TRIANGLES, this.meshes[o.i].n, gl.UNSIGNED_SHORT, 0);
      }
    };

    // 一、倒影
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.back.fbo);
    gl.viewport(0, 0, this.back.w, this.back.h);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    drawThings(-1);
    gl.bindTexture(gl.TEXTURE_2D, this.back.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // 二、画、案、案上的东西
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.multi.fbo);
    gl.viewport(0, 0, this.w, this.h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    let g = this.programs.sky;
    gl.useProgram(g.p);
    artUniforms(g);
    gl.uniform3fv(g.at.uF, cam.f);
    gl.uniform3fv(g.at.uR, cam.r);
    gl.uniform3fv(g.at.uU, cam.u);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.DEPTH_TEST);
    g = this.programs.desk;
    gl.useProgram(g.p);
    artUniforms(g);
    unitOf(g, 'uBack', 4, this.back.tex);
    gl.uniformMatrix4fv(g.at.uVP, false, cam.vp);
    gl.uniform2f(g.at.uRes, this.w, this.h);
    const rip = [];
    const foot = [];
    const stand = [];
    for (const o of things) {
      // 话落下来的那一下起第一圈，东西升起来时接着晃
      const age = (o.age + 0.012) * 9.5;
      rip.push(o.x, o.z, age, o.thing.say && age > 0 && age < 5 ? 1 : o.thing.kind === 'seal' && o.age > RISE * 0.9 && o.age < 0.5 ? 0.0 : 0);
      const { w, kind: type } = o.thing;
      const half = { slab: [w * 0.31, 0.2], agent: [w * 0.3, 0.15], rules: [w * 0.5, 0.17], notes: [w * 0.42, 0.1], skills: [w * 0.47, 0.12], seal: [0.2, 0.2] }[type];
      foot.push(o.x, o.z, half[0] * scale, half[1] * scale);
      stand.push(Math.sin(o.ry), Math.cos(o.ry), o.on ? (type === 'seal' ? Math.pow(o.k, 6) : clamp(o.k * 1.5)) : 0, 0);
    }
    gl.uniform4fv(g.at.uRip, rip);
    gl.uniform4fv(g.at.uFoot, foot);
    gl.uniform4fv(g.at.uStand, stand);
    gl.uniform3f(g.at.uAgent, things[0].x, things[0].z + 0.35, 0.5 + 0.14 * Math.sin(t * 1.7) + (this.busy ?? 0) * 0.7);
    gl.bindVertexArray(this.desk.vao);
    gl.drawElements(gl.TRIANGLES, this.desk.n, gl.UNSIGNED_SHORT, 0);
    drawThings(1);

    // 三、雪、花、雨、叶
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    g = this.programs.bits;
    gl.useProgram(g.p);
    gl.uniformMatrix4fv(g.at.uVP, false, cam.vp);
    gl.uniform1f(g.at.uT, t);
    gl.uniform1f(g.at.uPx, this.h / (2 * cam.k));
    gl.uniform4fv(g.at.uKind, kind);
    gl.bindVertexArray(this.bits.vao);
    gl.drawArrays(gl.POINTS, 0, this.bits.n);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.multi.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.flat.fbo);
    gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    // 四、开场像墨在纸上洇开
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    g = this.programs.post;
    gl.useProgram(g.p);
    unitOf(g, 'uScene', 0, this.flat.tex);
    unitOf(g, 'uNoise', 2, this.noise);
    gl.uniform1f(g.at.uOpen, open);
    gl.uniform1f(g.at.uAspect, cam.aspect);
    gl.uniform1f(g.at.uT, t);
    gl.uniform3fv(g.at.uPaper, paper);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // 正在飞的那几句话：画面上的位置和浓淡
  words() {
    if (!this.shown) return [];
    const { cam, things } = this.shown;
    const from = things[0];
    return things.filter((o) => o.thing.say).map((o) => {
      const k = (o.age + FLY) / FLY;
      if (k <= 0 || k >= 1) return { id: o.thing.id, a: 0 };
      const e = k * k * (3 - 2 * k);
      const start = [from.x, from.h + 0.28, from.z];
      const end = [o.x, 0.02, o.z];
      const top = 1.5;
      const at = [mix(start[0], end[0], e), mix(start[1], end[1], e) + Math.sin(Math.PI * e) * top * (1 - e * 0.4), mix(start[2], end[2], e)];
      const [x, y, w] = this.project(cam, at);
      return { id: o.thing.id, x, y, s: (13 / w) * (1 - smooth(0.8, 1, k) * 0.45), a: smooth(0, 0.16, k) * (1 - smooth(0.86, 1, k)) };
    });
  }

  // 每样东西在屏幕上占的框，给鼠标用
  boxes() {
    if (!this.shown) return [];
    const { cam, things } = this.shown;
    return things.filter((o) => o.on && o.k > 0.6).map((o) => {
      const half = (o.thing.w * o.s) / 2 * Math.cos(o.ry);
      const a = this.project(cam, [o.x - half, o.h + 0.06, o.z]);
      const b = this.project(cam, [o.x + half, 0, o.z]);
      return { i: o.i, thing: o.thing, z: o.z, l: Math.min(a[0], b[0]), r: Math.max(a[0], b[0]), t: a[1], b: b[1] };
    }).sort((p, q) => q.z - p.z);
  }
}
