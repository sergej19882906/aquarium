import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';

/* ===================== CAUSTICS ===================== */
const causticsVert = `
varying vec2 vUv; varying vec3 vWP;
void main(){
  vUv=uv;
  vec4 w=modelMatrix*vec4(position,1.);
  vWP=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;

const causticsFrag = `
uniform float uTime;
varying vec2 vUv; varying vec3 vWP;
vec3 m289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec2 m289(vec2 x){return x-floor(x*(1./289.))*289.;}
vec3 perm(vec3 x){return m289(((x*34.)+1.)*x);}
float sn(vec2 v){
  const vec4 C=vec4(.211324865,.366025404,-.577350269,.024390244);
  vec2 i=floor(v+dot(v,C.yy));vec2 x0=v-i+dot(i,C.xx);
  vec2 i1=(x0.x>x0.y)?vec2(1,0):vec2(0,1);
  vec4 x12=x0.xyxy+C.xxzz;x12.xy-=i1;i=m289(i);
  vec3 p=perm(perm(i.y+vec3(0,i1.y,1))+i.x+vec3(0,i1.x,1));
  vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.);
  m=m*m;m=m*m;
  vec3 x=2.*fract(p*C.www)-1.;vec3 h=abs(x)-.5;
  vec3 ox=floor(x+.5);vec3 a0=x-ox;
  m*=1.79284291400159-.85373472095314*(a0*a0+h*h);
  vec3 g;g.x=a0.x*x0.x+h.x*x0.y;g.yz=a0.yz*x12.xz+h.yz*x12.yw;
  return 130.*dot(m,g);
}
float caustic(vec2 p,float t){
  float c=0.;float s=1.;
  for(int i=0;i<3;i++){vec2 q=p*s;float a=sn(q+t*.3);float b=sn(q*1.3-t*.2+5.);
  c+=pow(abs(sin(a*3.14159)*sin(b*3.14159)),4.)/s;s*=2.;}return c;
}
void main(){
  vec2 p=vWP.xz*.8;float t=uTime*.4;
  float c=(caustic(p,t)+caustic(p+3.7,t+1.5))*.5;
  c=pow(c,1.5)*2.;
  vec3 col=vec3(.77,.58,.42)+vec3(.4,.7,.9)*c;
  col+=sn(vWP.xz*40.)*.03;
  float d=length(vUv-.5)*1.4;col*=1.-d*.3;
  gl_FragColor=vec4(col,1.);
}`;

/* ===================== WATER SURFACE ===================== */
const waterVert = `
varying vec2 vUv;varying vec3 vWP;varying vec3 vN;
uniform float uTime;
void main(){
  vUv=uv;vec3 p=position;
  p.z+=sin(p.x*3.+uTime*1.2)*cos(p.y*2.+uTime*.8)*.015;
  p.z+=sin(p.x*5.-uTime*1.8)*sin(p.y*4.+uTime*1.1)*.008;
  p.z+=cos(p.x*7.+p.y*6.+uTime*2.5)*.004;
  vec4 w=modelMatrix*vec4(p,1.);vWP=w.xyz;
  vN=normalize(normalMatrix*normal);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const waterFrag = `
varying vec2 vUv;varying vec3 vWP;varying vec3 vN;
uniform float uTime;uniform vec3 uCam;
void main(){
  vec3 vd=normalize(uCam-vWP);
  float fr=pow(1.-max(dot(vd,vec3(0,1,0)),0.),3.);
  vec3 c=mix(vec3(0,.15,.3),vec3(.1,.5,.7),.5);
  c=mix(c,vec3(.4,.6,.8),fr*.6);
  vec3 ld=normalize(vec3(.5,1,.3));vec3 hd=normalize(ld+vd);
  float sp=pow(max(dot(vec3(0,1,0),hd),0.),128.);
  c+=vec3(1,.95,.8)*sp*.8;
  gl_FragColor=vec4(c,.25+fr*.5+sp*.3);
}`;

/* ===================== GOD RAYS ===================== */
const grVert=`varying vec2 vUv;varying float vF;void main(){vUv=uv;vF=1.-uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const grFrag=`varying vec2 vUv;varying float vF;uniform float uTime;uniform float uSeed;
void main(){float r=smoothstep(0.,.5,vUv.x)*smoothstep(1.,.5,vUv.x);float f=pow(vF,1.5);
float fl=.7+.3*sin(uTime*1.5+uSeed*6.28);vec3 c=vec3(.5,.8,1.)*r*f*fl;
gl_FragColor=vec4(c,r*f*.12*fl);}`;

/* ===================== COLOR CORRECTION ===================== */
const CCShader={
  uniforms:{tDiffuse:{value:null},uV:{value:.4},uT:{value:0}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`uniform sampler2D tDiffuse;uniform float uV;uniform float uT;varying vec2 vUv;
  void main(){vec4 c=texture2D(tDiffuse,vUv);float d=length(vUv-.5)*1.4;
  c.rgb*=mix(.3,1.,smoothstep(.8,.3,d*uV+.2));
  c.rgb=mix(c.rgb,c.rgb*vec3(.85,.95,1.1),.15);
  float g=fract(sin(dot(vUv*uT*100.,vec2(12.9898,78.233)))*43758.5453);
  c.rgb+=(g-.5)*.015;c.rgb=pow(c.rgb,vec3(1.05));gl_FragColor=c;}`
};

/* ================================================================
   REALISTIC FISH MODELS — specific aquarium species
   ================================================================ */

/** Creates a fish body using custom BufferGeometry */
function makeBody(
  length: number, height: number, width: number,
  profileFn: (t: number) => { ry: number; rz: number }
): THREE.BufferGeometry {
  const segL = 24, segR = 12;
  const verts: number[] = [], idx: number[] = [], uvs: number[] = [];

  for (let i = 0; i <= segL; i++) {
    const t = i / segL;
    const x = (t - 0.45) * length;
    const { ry, rz } = profileFn(t);
    for (let j = 0; j <= segR; j++) {
      const a = (j / segR) * Math.PI * 2;
      verts.push(x, Math.sin(a) * ry, Math.cos(a) * rz);
      uvs.push(t, j / segR);
    }
  }
  for (let i = 0; i < segL; i++) {
    for (let j = 0; j < segR; j++) {
      const a = i * (segR + 1) + j;
      const b = a + segR + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Fin shape */
function makeFin(w: number, h: number, curve = 0.3): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(w * 0.3, h * (0.5 + curve), w * 0.7, h * (0.8 + curve * 0.5), w, h * 0.3);
  shape.bezierCurveTo(w * 0.8, h * 0.1, w * 0.3, -h * 0.1, 0, 0);
  const geo = new THREE.ShapeGeometry(shape, 8);
  return geo;
}

/** Tail fin */
function makeTail(w: number, h: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(w * 0.3, h * 0.8, w * 0.8, h, w, h * 0.6);
  shape.bezierCurveTo(w * 0.6, h * 0.1, w * 0.6, -h * 0.1, w, -h * 0.6);
  shape.bezierCurveTo(w * 0.8, -h, w * 0.3, -h * 0.8, 0, 0);
  return new THREE.ShapeGeometry(shape, 10);
}

/* ---------- SPECIES DEFINITIONS ---------- */

interface FishSpecies {
  buildBody: () => THREE.BufferGeometry;
  bodyColor: number;
  accentColor: number;
  stripeColor?: number;
  stripePattern?: 'horizontal' | 'vertical' | 'neon' | 'none' | 'spotted';
  scale: number;
  tailH: number;
  tailW: number;
  dorsalH: number;
  analH: number;
  pectoralW: number;
  eyeSize: number;
  speed: [number, number];
  preferredDepth?: number; // 0 = top, 0.5 = middle, 1 = bottom
}

const SPECIES: Record<string, FishSpecies> = {
  // Neon Tetra — small, with bright blue-red stripe
  neon: {
    buildBody: () => makeBody(1, 0.35, 0.25, (t) => {
      const r = Math.sin(t * Math.PI) * 0.9;
      const nose = t < 0.15 ? t / 0.15 : 1;
      const tail = t > 0.7 ? 1 - (t - 0.7) / 0.3 * 0.6 : 1;
      return { ry: r * nose * tail * 0.5, rz: r * nose * tail * 0.35 };
    }),
    bodyColor: 0xccbb88,
    accentColor: 0x1144ff,
    stripeColor: 0xff2200,
    stripePattern: 'neon',
    scale: 0.12,
    tailH: 0.15, tailW: 0.12,
    dorsalH: 0.08, analH: 0.06,
    pectoralW: 0.06, eyeSize: 0.035,
    speed: [0.4, 0.7],
    preferredDepth: 0.3, // top-middle
  },

  // Guppy — small body, huge flowing tail
  guppy: {
    buildBody: () => makeBody(1, 0.3, 0.22, (t) => {
      const r = Math.sin(t * Math.PI) * 0.85;
      const nose = t < 0.2 ? t / 0.2 : 1;
      const tail = t > 0.6 ? 1 - (t - 0.6) / 0.4 * 0.5 : 1;
      return { ry: r * nose * tail * 0.5, rz: r * nose * tail * 0.4 };
    }),
    bodyColor: 0x6699aa,
    accentColor: 0xff6600,
    stripePattern: 'none',
    scale: 0.1,
    tailH: 0.25, tailW: 0.22,
    dorsalH: 0.1, analH: 0.08,
    pectoralW: 0.05, eyeSize: 0.03,
    speed: [0.3, 0.5],
    preferredDepth: 0.2, // near top
  },

  // Angelfish — tall, flat, triangular body
  angelfish: {
    buildBody: () => makeBody(1, 0.9, 0.15, (t) => {
      // Tall and flat
      const belly = Math.sin(t * Math.PI);
      const top = t > 0.2 && t < 0.6 ? Math.sin((t - 0.2) / 0.4 * Math.PI) * 0.6 : 0;
      const bottom = t > 0.2 && t < 0.6 ? Math.sin((t - 0.2) / 0.4 * Math.PI) * 0.7 : 0;
      const nose = t < 0.15 ? t / 0.15 : 1;
      const tail = t > 0.7 ? 1 - (t - 0.7) / 0.3 * 0.7 : 1;
      return {
        ry: (belly * 0.5 + top) * nose * tail,
        rz: belly * 0.25 * nose * tail
      };
    }),
    bodyColor: 0xccccdd,
    accentColor: 0x222233,
    stripePattern: 'vertical',
    scale: 0.2,
    tailH: 0.2, tailW: 0.15,
    dorsalH: 0.35, analH: 0.3,
    pectoralW: 0.08, eyeSize: 0.035,
    speed: [0.2, 0.4],
    preferredDepth: 0.5, // middle
  },

  // Discus — round, flat, colorful
  discus: {
    buildBody: () => makeBody(1, 0.85, 0.12, (t) => {
      const r = Math.sin(t * Math.PI);
      const nose = t < 0.2 ? Math.pow(t / 0.2, 0.5) : 1;
      const tail = t > 0.75 ? 1 - (t - 0.75) / 0.25 * 0.5 : 1;
      return { ry: r * nose * tail * 0.55, rz: r * nose * tail * 0.22 };
    }),
    bodyColor: 0xdd8833,
    accentColor: 0xcc3322,
    stripePattern: 'vertical',
    scale: 0.22,
    tailH: 0.18, tailW: 0.14,
    dorsalH: 0.25, analH: 0.25,
    pectoralW: 0.07, eyeSize: 0.03,
    speed: [0.15, 0.35],
    preferredDepth: 0.6, // middle-bottom
  },

  // Zebra Danio — slender with horizontal stripes
  danio: {
    buildBody: () => makeBody(1, 0.28, 0.2, (t) => {
      const r = Math.sin(t * Math.PI) * 0.8;
      const nose = t < 0.15 ? t / 0.15 : 1;
      const tail = t > 0.7 ? 1 - (t - 0.7) / 0.3 * 0.5 : 1;
      return { ry: r * nose * tail * 0.45, rz: r * nose * tail * 0.35 };
    }),
    bodyColor: 0xddcc66,
    accentColor: 0x112244,
    stripePattern: 'horizontal',
    scale: 0.1,
    tailH: 0.12, tailW: 0.1,
    dorsalH: 0.06, analH: 0.06,
    pectoralW: 0.05, eyeSize: 0.025,
    speed: [0.5, 0.8],
    preferredDepth: 0.25, // near top
  },

  // Tiger Barb — oval, with vertical bars
  barb: {
    buildBody: () => makeBody(1, 0.4, 0.28, (t) => {
      const r = Math.sin(t * Math.PI) * 0.9;
      const nose = t < 0.15 ? t / 0.15 : 1;
      const tail = t > 0.7 ? 1 - (t - 0.7) / 0.3 * 0.55 : 1;
      return { ry: r * nose * tail * 0.5, rz: r * nose * tail * 0.38 };
    }),
    bodyColor: 0xdd7722,
    accentColor: 0x111111,
    stripePattern: 'vertical',
    scale: 0.11,
    tailH: 0.14, tailW: 0.1,
    dorsalH: 0.1, analH: 0.08,
    pectoralW: 0.06, eyeSize: 0.028,
    speed: [0.4, 0.7],
    preferredDepth: 0.45, // middle
  },

  // Swordtail — with elongated lower tail ray
  swordtail: {
    buildBody: () => makeBody(1, 0.35, 0.22, (t) => {
      const r = Math.sin(t * Math.PI) * 0.85;
      const nose = t < 0.18 ? t / 0.18 : 1;
      const tail = t > 0.65 ? 1 - (t - 0.65) / 0.35 * 0.5 : 1;
      return { ry: r * nose * tail * 0.48, rz: r * nose * tail * 0.35 };
    }),
    bodyColor: 0x88aa44,
    accentColor: 0xcc4422,
    stripePattern: 'none',
    scale: 0.13,
    tailH: 0.2, tailW: 0.18,
    dorsalH: 0.1, analH: 0.07,
    pectoralW: 0.06, eyeSize: 0.03,
    speed: [0.35, 0.6],
    preferredDepth: 0.4, // middle-top
  },

  // Cardinal tetra — similar to neon but red body
  cardinal: {
    buildBody: () => makeBody(1, 0.32, 0.22, (t) => {
      const r = Math.sin(t * Math.PI) * 0.85;
      const nose = t < 0.15 ? t / 0.15 : 1;
      const tail = t > 0.7 ? 1 - (t - 0.7) / 0.3 * 0.55 : 1;
      return { ry: r * nose * tail * 0.45, rz: r * nose * tail * 0.32 };
    }),
    bodyColor: 0xcc9977,
    accentColor: 0x0066ff,
    stripeColor: 0xee1100,
    stripePattern: 'neon',
    scale: 0.1,
    tailH: 0.12, tailW: 0.1,
    dorsalH: 0.06, analH: 0.06,
    pectoralW: 0.05, eyeSize: 0.025,
    speed: [0.4, 0.65],
    preferredDepth: 0.35, // middle-top
  },
};

/* ---------- BUILD A FISH MESH ---------- */

function buildFish(species: FishSpecies): THREE.Group {
  const g = new THREE.Group();
  const s = species.scale;
  const bodyGeo = species.buildBody();

  // Body material — single-sided, with iridescent scales
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: species.bodyColor,
    metalness: 0.4,
    roughness: 0.15,
    clearcoat: 0.8,
    clearcoatRoughness: 0.05,
    envMapIntensity: 2.0,
    sheen: 1.0,
    sheenRoughness: 0.2,
    sheenColor: new THREE.Color(0x88ccff),
    side: THREE.FrontSide,
  });

  // Apply stripe/colour patterns via vertex colors
  const pos = bodyGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const baseCol = new THREE.Color(species.bodyColor);
  const accCol = new THREE.Color(species.accentColor);
  const strCol = species.stripeColor ? new THREE.Color(species.stripeColor) : accCol.clone();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x / (s * 2) + 0.45); // approx 0..1 along body
    const angle = Math.atan2(y, z);
    let c = baseCol.clone();

    if (species.stripePattern === 'vertical') {
      const stripe = Math.sin(u * 25) > 0.3 ? 1 : 0;
      c.lerp(accCol, stripe * 0.7);
    } else if (species.stripePattern === 'horizontal') {
      const stripe = Math.sin(y / s * 30) > 0.2 ? 1 : 0;
      c.lerp(accCol, stripe * 0.7);
    } else if (species.stripePattern === 'neon') {
      // Bright stripe along the middle
      const stripeY = Math.abs(y / s);
      if (stripeY < 0.15) {
        c.copy(strCol);
      } else if (stripeY < 0.25) {
        c.lerp(baseCol, (stripeY - 0.15) / 0.1);
      }
      // Iridescent shimmer
      const shimmer = Math.sin(angle * 4 + u * 10) * 0.08;
      c.r += shimmer; c.g += shimmer; c.b += shimmer;
    }

    // Belly lighter
    if (y < 0) {
      c.lerp(new THREE.Color(0xeeeeee), Math.abs(y / s) * 0.3);
    }

    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  bodyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  bodyMat.vertexColors = true;

  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  g.add(body);

  // Fin material — semi-transparent, single side
  const finMat = new THREE.MeshPhysicalMaterial({
    color: species.accentColor,
    metalness: 0.0,
    roughness: 0.3,
    transparent: true,
    opacity: 0.55,
    side: THREE.FrontSide,
    depthWrite: false,
  });

  // Tail
  const tailGeo = makeTail(species.tailW * s * 8, species.tailH * s * 8);
  const tail = new THREE.Mesh(tailGeo, finMat);
  tail.position.set(-s * 3.8, 0, 0);
  tail.rotation.y = Math.PI / 2;
  tail.name = 'tail';
  g.add(tail);

  // Dorsal fin
  const dorsalGeo = makeFin(s * 4, species.dorsalH * s * 8);
  const dorsal = new THREE.Mesh(dorsalGeo, finMat);
  dorsal.position.set(s * 0.5, s * 2.2, 0);
  dorsal.rotation.y = Math.PI / 2;
  dorsal.name = 'dorsal';
  g.add(dorsal);

  // Anal fin
  const analGeo = makeFin(s * 3, species.analH * s * 8);
  const anal = new THREE.Mesh(analGeo, finMat);
  anal.position.set(-s * 0.5, -s * 2, 0);
  anal.rotation.y = Math.PI / 2;
  anal.rotation.z = Math.PI;
  g.add(anal);

  // Pectoral fins
  for (const side of [-1, 1]) {
    const pGeo = makeFin(s * 2.5, s * 2);
    const pFin = new THREE.Mesh(pGeo, finMat);
    pFin.position.set(s * 1.5, -s * 0.5, side * s * 1.5);
    pFin.rotation.x = side * 0.4;
    pFin.rotation.y = side * 0.3;
    pFin.name = side > 0 ? 'pecR' : 'pecL';
    g.add(pFin);
  }

  // Eyes — single mesh per eye with proper layering
  const eyeGeo = new THREE.SphereGeometry(species.eyeSize * s * 4, 8, 8);
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xeeeedd, roughness: 0.2, metalness: 0.1 });
  const pupilGeo = new THREE.SphereGeometry(species.eyeSize * s * 2.5, 8, 8);
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.05, metalness: 0.5 });

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeWhiteMat);
    eye.position.set(s * 3, s * 0.5, side * s * 1.2);
    g.add(eye);
    const pupil = new THREE.Mesh(pupilGeo, pupilMat);
    pupil.position.set(s * 3.2, s * 0.5, side * s * 1.35);
    g.add(pupil);
  }

  // Mouth — small dark indent
  const mouthGeo = new THREE.SphereGeometry(s * 0.4, 6, 4, 0, Math.PI);
  const mouthMat = new THREE.MeshBasicMaterial({ color: 0x331111 });
  const mouth = new THREE.Mesh(mouthGeo, mouthMat);
  mouth.position.set(s * 4, -s * 0.2, 0);
  mouth.rotation.y = Math.PI / 2;
  mouth.scale.set(0.5, 0.3, 0.5);
  g.add(mouth);

  return g;
}

/* ================================================================
   REALISTIC AQUARIUM PLANTS
   ================================================================ */

/** Vallisneria — long ribbon-like leaves */
function makeVallisneria(pos: THREE.Vector3, leafCount: number, height: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.leaves = [];
  g.userData.type = 'vallisneria';

  for (let i = 0; i < leafCount; i++) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3((Math.random() - 0.5) * 0.1, height * 0.3, (Math.random() - 0.5) * 0.05),
      new THREE.Vector3((Math.random() - 0.5) * 0.15, height * 0.6, (Math.random() - 0.5) * 0.1),
      new THREE.Vector3((Math.random() - 0.5) * 0.2, height, (Math.random() - 0.5) * 0.15),
    ]);
    const geo = new THREE.TubeGeometry(curve, 12, 0.008 + Math.random() * 0.005, 4, false);
    const hue = 0.28 + Math.random() * 0.06;
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setHSL(hue, 0.7, 0.25 + Math.random() * 0.1),
      roughness: 0.6,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 0.9,
    });
    const leaf = new THREE.Mesh(geo, mat);
    leaf.position.copy(pos);
    leaf.position.x += (Math.random() - 0.5) * 0.08;
    leaf.position.z += (Math.random() - 0.5) * 0.08;
    leaf.userData.phase = Math.random() * Math.PI * 2;
    leaf.userData.speed = 0.5 + Math.random() * 0.5;
    leaf.userData.amplitude = 0.03 + Math.random() * 0.03;
    g.userData.leaves.push(leaf);
    g.add(leaf);
  }
  return g;
}

/** Amazon Sword (Echinodorus) — broad leaves on stems */
function makeAmazonSword(pos: THREE.Vector3, leafCount: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.leaves = [];
  g.userData.type = 'amazon';

  for (let i = 0; i < leafCount; i++) {
    const angle = (i / leafCount) * Math.PI * 2 + Math.random() * 0.3;
    const stemH = 0.4 + Math.random() * 0.6;
    const leafW = 0.08 + Math.random() * 0.06;
    const leafH = 0.2 + Math.random() * 0.15;

    // Stem
    const stemCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(Math.cos(angle) * 0.05, stemH * 0.6, Math.sin(angle) * 0.05),
      new THREE.Vector3(Math.cos(angle) * 0.1, stemH, Math.sin(angle) * 0.1)
    );
    const stemGeo = new THREE.TubeGeometry(stemCurve, 6, 0.006, 4, false);
    const stemMat = new THREE.MeshPhysicalMaterial({
      color: 0x2d5a1e,
      roughness: 0.7,
    });
    const stem = new THREE.Mesh(stemGeo, stemMat);

    // Leaf blade — elliptical shape
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(leafW, leafH * 0.3, leafW * 0.8, leafH * 0.7, 0, leafH);
    shape.bezierCurveTo(-leafW * 0.8, leafH * 0.7, -leafW, leafH * 0.3, 0, 0);
    const leafGeo = new THREE.ShapeGeometry(shape, 8);
    const hue = 0.3 + Math.random() * 0.05;
    const leafMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setHSL(hue, 0.65, 0.22 + Math.random() * 0.08),
      roughness: 0.5,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(Math.cos(angle) * 0.1, stemH, Math.sin(angle) * 0.1);
    leaf.rotation.x = -0.3 - Math.random() * 0.4;
    leaf.rotation.y = angle;
    leaf.userData.phase = Math.random() * Math.PI * 2;
    leaf.userData.speed = 0.4 + Math.random() * 0.3;
    leaf.userData.amplitude = 0.02 + Math.random() * 0.02;

    stem.add(leaf);
    stem.position.copy(pos);
    g.userData.leaves.push(stem);
    g.add(stem);
  }
  return g;
}

/** Elodea / Anacharis — stem with whorls of small leaves */
function makeElodea(pos: THREE.Vector3, height: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.leaves = [];
  g.userData.type = 'elodea';

  // Main stem
  const stemPts = [];
  const segs = 8;
  for (let i = 0; i <= segs; i++) {
    stemPts.push(new THREE.Vector3(
      (Math.random() - 0.5) * 0.03,
      (i / segs) * height,
      (Math.random() - 0.5) * 0.03
    ));
  }
  const stemCurve = new THREE.CatmullRomCurve3(stemPts);
  const stemGeo = new THREE.TubeGeometry(stemCurve, 12, 0.008, 4, false);
  const stemMat = new THREE.MeshPhysicalMaterial({ color: 0x3a6b2a, roughness: 0.7 });
  const stem = new THREE.Mesh(stemGeo, stemMat);
  stem.position.copy(pos);
  g.add(stem);

  // Whorls of leaves along stem
  const whorlCount = Math.floor(height / 0.08);
  for (let w = 0; w < whorlCount; w++) {
    const t = (w + 1) / (whorlCount + 1);
    const stemPos = stemCurve.getPointAt(t);
    const leavesPerWhorl = 3 + Math.floor(Math.random() * 3);

    for (let l = 0; l < leavesPerWhorl; l++) {
      const la = (l / leavesPerWhorl) * Math.PI * 2;
      const leafLen = 0.04 + Math.random() * 0.03;
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.bezierCurveTo(0.008, leafLen * 0.4, 0.006, leafLen * 0.8, 0, leafLen);
      shape.bezierCurveTo(-0.006, leafLen * 0.8, -0.008, leafLen * 0.4, 0, 0);
      const lGeo = new THREE.ShapeGeometry(shape, 4);
      const hue = 0.28 + Math.random() * 0.05;
      const lMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setHSL(hue, 0.6, 0.3 + Math.random() * 0.1),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        roughness: 0.5,
      });
      const leaf = new THREE.Mesh(lGeo, lMat);
      leaf.position.set(
        pos.x + stemPos.x + Math.cos(la) * 0.01,
        pos.y + stemPos.y,
        pos.z + stemPos.z + Math.sin(la) * 0.01
      );
      leaf.rotation.z = Math.cos(la) * 1.2;
      leaf.rotation.x = Math.sin(la) * 1.2;
      leaf.userData.phase = Math.random() * Math.PI * 2;
      leaf.userData.speed = 0.6 + Math.random() * 0.4;
      leaf.userData.amplitude = 0.02;
      g.userData.leaves.push(leaf);
      g.add(leaf);
    }
  }
  return g;
}

/** Java Fern — broad, branching leaves */
function makeJavaFern(pos: THREE.Vector3, leafCount: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.leaves = [];
  g.userData.type = 'javafern';

  for (let i = 0; i < leafCount; i++) {
    const angle = (i / leafCount) * Math.PI * 2 + Math.random() * 0.5;
    const leafLen = 0.25 + Math.random() * 0.2;

    // Main leaf shape — elongated with pointed tip
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(0.025, leafLen * 0.2, 0.03, leafLen * 0.5, 0.015, leafLen * 0.8);
    shape.bezierCurveTo(0.005, leafLen * 0.95, 0, leafLen, 0, leafLen);
    shape.bezierCurveTo(0, leafLen, -0.005, leafLen * 0.95, -0.015, leafLen * 0.8);
    shape.bezierCurveTo(-0.03, leafLen * 0.5, -0.025, leafLen * 0.2, 0, 0);

    const lGeo = new THREE.ShapeGeometry(shape, 8);
    const hue = 0.3 + Math.random() * 0.04;
    const lMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setHSL(hue, 0.55, 0.2 + Math.random() * 0.08),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      roughness: 0.5,
    });
    const leaf = new THREE.Mesh(lGeo, lMat);
    leaf.position.copy(pos);
    leaf.position.x += Math.cos(angle) * 0.03;
    leaf.position.z += Math.sin(angle) * 0.03;
    leaf.rotation.y = angle;
    leaf.rotation.x = -0.4 - Math.random() * 0.5;
    leaf.userData.phase = Math.random() * Math.PI * 2;
    leaf.userData.speed = 0.3 + Math.random() * 0.3;
    leaf.userData.amplitude = 0.015;
    g.userData.leaves.push(leaf);
    g.add(leaf);

    // Small plantlets on leaf tips (java fern characteristic)
    if (Math.random() > 0.5) {
      const plantlet = new THREE.Mesh(
        new THREE.SphereGeometry(0.01, 4, 4),
        new THREE.MeshPhysicalMaterial({ color: 0x2a5a1a, roughness: 0.7 })
      );
      plantlet.position.set(0, leafLen, 0);
      leaf.add(plantlet);
    }
  }
  return g;
}

/** Hornwort (Ceratophyllum) — thin needle-like leaves along stem */
function makeHornwort(pos: THREE.Vector3, height: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.leaves = [];
  g.userData.type = 'hornwort';

  // Main stem
  const stemPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    stemPts.push(new THREE.Vector3(
      (Math.random() - 0.5) * 0.02,
      (i / 10) * height,
      (Math.random() - 0.5) * 0.02
    ));
  }
  const stemCurve = new THREE.CatmullRomCurve3(stemPts);
  const stemGeo = new THREE.TubeGeometry(stemCurve, 16, 0.005, 4, false);
  const stemMat = new THREE.MeshPhysicalMaterial({ color: 0x2a5a1a, roughness: 0.7 });
  const stem = new THREE.Mesh(stemGeo, stemMat);
  stem.position.copy(pos);
  g.add(stem);

  // Needle-like leaves in whorls
  const whorlCount = Math.floor(height / 0.04);
  for (let w = 0; w < whorlCount; w++) {
    const t = (w + 1) / (whorlCount + 1);
    const sp = stemCurve.getPointAt(Math.min(t, 1));
    const needleCount = 6 + Math.floor(Math.random() * 4);

    for (let n = 0; n < needleCount; n++) {
      const na = (n / needleCount) * Math.PI * 2;
      const nLen = 0.02 + Math.random() * 0.02;
      const nGeo = new THREE.CylinderGeometry(0.001, 0.003, nLen, 3);
      const nMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color().setHSL(0.3, 0.5, 0.25 + Math.random() * 0.1),
        roughness: 0.6,
      });
      const needle = new THREE.Mesh(nGeo, nMat);
      needle.position.set(
        pos.x + sp.x + Math.cos(na) * 0.008,
        pos.y + sp.y,
        pos.z + sp.z + Math.sin(na) * 0.008
      );
      needle.rotation.z = Math.cos(na) * 1.3;
      needle.rotation.x = Math.sin(na) * 1.3;
      needle.userData.phase = Math.random() * Math.PI * 2;
      needle.userData.speed = 0.8 + Math.random() * 0.5;
      needle.userData.amplitude = 0.015;
      g.userData.leaves.push(needle);
      g.add(needle);
    }
  }
  return g;
}

/* ================================================================
   FISH AI
   ================================================================ */

class FishAI {
  mesh: THREE.Group;
  velocity = new THREE.Vector3();
  target = new THREE.Vector3();
  speed: number;
  wanderTimer: number;
  minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number;
  tailPhase: number;
  swimFreq: number;
  baseY: number;
  vOff: number;
  preferredDepth: number; // 0 = top, 0.5 = middle, 1 = bottom

  constructor(mesh: THREE.Group, sp: FishSpecies, tw: number, th: number, td: number) {
    this.mesh = mesh;
    this.speed = sp.speed[0] + Math.random() * (sp.speed[1] - sp.speed[0]);
    this.tailPhase = Math.random() * Math.PI * 2;
    this.swimFreq = 4 + Math.random() * 3;
    this.vOff = Math.random() * Math.PI * 2;
    this.wanderTimer = Math.random() * 5;
    this.preferredDepth = sp.preferredDepth || 0.5;

    const wt = th / 2 - 0.3;
    const wb = -th / 2 + 0.4;
    const m = 0.5;
    this.minX = -tw / 2 + m; this.maxX = tw / 2 - m;
    this.minY = wb; this.maxY = wt;
    this.minZ = -td / 2 + m; this.maxZ = td / 2 - m;

    // Start at preferred depth
    const depthRange = 0.3; // fish stay within 30% of their preferred zone
    const centerY = this.maxY - (this.maxY - this.minY) * this.preferredDepth;
    const yRange = (this.maxY - this.minY) * depthRange;
    
    const sx = this.minX + Math.random() * (this.maxX - this.minX);
    const sy = centerY + (Math.random() - 0.5) * yRange;
    const sz = this.minZ + Math.random() * (this.maxZ - this.minZ);
    this.mesh.position.set(sx, sy, sz);
    this.baseY = sy;
    this.target.copy(this.mesh.position);
    this.velocity.set((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3);
  }

  update(time: number, dt: number, all: FishAI[]) {
    this.wanderTimer -= dt;

    // STRONG separation — fish never overlap
    const sep = new THREE.Vector3();
    for (const o of all) {
      if (o === this) continue;
      const d = this.mesh.position.distanceTo(o.mesh.position);
      const minDist = 0.6; // minimum distance between fish
      if (d < minDist) {
        const force = new THREE.Vector3().subVectors(this.mesh.position, o.mesh.position);
        const strength = Math.pow((minDist - d) / minDist, 2) * 8; // strong repulsion
        force.normalize().multiplyScalar(strength);
        sep.add(force);
      }
    }

    if (this.wanderTimer <= 0) {
      this.target.set(
        this.minX + Math.random() * (this.maxX - this.minX),
        this.minY + Math.random() * (this.maxY - this.minY),
        this.minZ + Math.random() * (this.maxZ - this.minZ)
      );
      this.wanderTimer = 2 + Math.random() * 5;
    }

    const steer = new THREE.Vector3().subVectors(this.target, this.mesh.position).normalize().multiplyScalar(this.speed * 0.5);
    steer.add(sep.multiplyScalar(5)); // strong separation force
    this.velocity.lerp(steer, 0.03);
    this.velocity.clampLength(0, this.speed);

    this.mesh.position.add(this.velocity.clone().multiplyScalar(Math.min(dt * 30, 0.1)));

    // Boundaries
    this.mesh.position.x = THREE.MathUtils.clamp(this.mesh.position.x, this.minX, this.maxX);
    this.mesh.position.y = THREE.MathUtils.clamp(this.mesh.position.y, this.minY, this.maxY);
    this.mesh.position.z = THREE.MathUtils.clamp(this.mesh.position.z, this.minZ, this.maxZ);

    this.baseY += (this.mesh.position.y - this.baseY) * 0.05;
    this.baseY = THREE.MathUtils.clamp(this.baseY, this.minY + 0.05, this.maxY - 0.05);
    this.mesh.position.y = THREE.MathUtils.clamp(this.baseY + Math.sin(time * 1.2 + this.vOff) * 0.03, this.minY, this.maxY);

    // Orientation
    if (this.velocity.length() > 0.005) {
      const ta = Math.atan2(this.velocity.x, this.velocity.z);
      let ad = ta - this.mesh.rotation.y;
      while (ad > Math.PI) ad -= Math.PI * 2;
      while (ad < -Math.PI) ad += Math.PI * 2;
      this.mesh.rotation.y += ad * 0.05;
      this.mesh.rotation.z = THREE.MathUtils.clamp(-ad * 0.2, -0.3, 0.3);
    }

    // Tail & fin animation
    this.tailPhase += dt * this.swimFreq * (1 + this.velocity.length() * 2);
    const wag = Math.sin(this.tailPhase) * 0.35 * (0.5 + this.velocity.length());

    this.mesh.children.forEach(ch => {
      if (ch.name === 'tail') ch.rotation.y = Math.PI / 2 + wag;
      if (ch.name === 'pecR') ch.rotation.x = 0.4 + Math.sin(this.tailPhase * 1.5) * 0.15;
      if (ch.name === 'pecL') ch.rotation.x = -0.4 - Math.sin(this.tailPhase * 1.5) * 0.15;
    });
  }
}

/* ================================================================
   BUBBLE SYSTEM
   ================================================================ */

class Bubbles {
  group = new THREE.Group();
  list: { m: THREE.Mesh; v: THREE.Vector3; w: number; ws: number }[] = [];
  spawn: THREE.Vector3;
  timer = 0;
  maxY: number;

  constructor(spawn: THREE.Vector3, maxY: number) {
    this.spawn = spawn;
    this.maxY = maxY;
  }

  update(time: number, dt: number) {
    this.timer += dt;
    if (this.timer > 0.08 && this.list.length < 40) {
      this.timer = 0;
      const sz = 0.008 + Math.random() * 0.02;
      const geo = new THREE.SphereGeometry(sz, 6, 6);
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff, transmission: 0.9, thickness: 0.3, ior: 1.33,
        transparent: true, opacity: 0.35, roughness: 0, clearcoat: 1,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(this.spawn);
      m.position.x += (Math.random() - 0.5) * 0.08;
      m.position.z += (Math.random() - 0.5) * 0.08;
      this.group.add(m);
      this.list.push({
        m, v: new THREE.Vector3((Math.random() - 0.5) * 0.002, 0.006 + Math.random() * 0.012, (Math.random() - 0.5) * 0.002),
        w: Math.random() * Math.PI * 2, ws: 2 + Math.random() * 3,
      });
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const b = this.list[i];
      b.m.position.add(b.v);
      b.m.position.x += Math.sin(time * b.ws + b.w) * 0.001;
      b.m.position.z += Math.cos(time * b.ws + b.w) * 0.001;
      if (b.m.position.y > this.maxY - 0.2) {
        this.group.remove(b.m);
        b.m.geometry.dispose();
        (b.m.material as THREE.Material).dispose();
        this.list.splice(i, 1);
      }
    }
  }
}

/* ================================================================
   MAIN APP
   ================================================================ */

function App() {
  const ref = useRef<HTMLDivElement>(null);
  const af = useRef(0);

  useEffect(() => {
    if (!ref.current) return;
    const c = ref.current;

    // Renderer
    const R = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    R.setSize(innerWidth, innerHeight);
    R.setPixelRatio(Math.min(devicePixelRatio, 2));
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 1.0;
    R.shadowMap.enabled = true;
    R.shadowMap.type = THREE.PCFSoftShadowMap;
    c.appendChild(R.domElement);

    // Scene
    const S = new THREE.Scene();
    S.background = new THREE.Color(0x050a15);
    S.fog = new THREE.FogExp2(0x0a2040, 0.06);

    // Camera
    const cam = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
    cam.position.set(0, 0.5, 5.5);
    cam.lookAt(0, 0, 0);

    // Env map
    const pmrem = new THREE.PMREMGenerator(R);
    const es = new THREE.Scene();
    es.background = new THREE.Color(0x1a4060);
    es.add(new THREE.HemisphereLight(0x88ccff, 0x002244, 2));
    S.environment = pmrem.fromScene(es).texture;
    pmrem.dispose();

    // Tank
    const TW = 6, TH = 3.5, TD = 3.5;

    // Lights
    const dl = new THREE.DirectionalLight(0xffeedd, 2.5);
    dl.position.set(1, 6, 2); dl.castShadow = true;
    dl.shadow.mapSize.set(2048, 2048);
    dl.shadow.camera.left = -4; dl.shadow.camera.right = 4;
    dl.shadow.camera.top = 4; dl.shadow.camera.bottom = -4;
    dl.shadow.bias = -0.001;
    S.add(dl);

    S.add(new THREE.HemisphereLight(0x4488cc, 0x002211, 0.8));

    const pl1 = new THREE.PointLight(0x2266cc, 2, 8); pl1.position.set(-1, 1, 2); S.add(pl1);
    const pl2 = new THREE.PointLight(0xffaa44, 0.8, 6); pl2.position.set(2, -0.5, 1); S.add(pl2);
    
    // Additional lights for realism
    const pl3 = new THREE.PointLight(0x44aaff, 1.5, 10); pl3.position.set(0, 2, 0); S.add(pl3);
    const pl4 = new THREE.PointLight(0x66ddff, 1.0, 8); pl4.position.set(-2, 0, -1); S.add(pl4);
    const pl5 = new THREE.PointLight(0xffcc88, 0.6, 6); pl5.position.set(1, -1, 1.5); S.add(pl5);

    const sl = new THREE.SpotLight(0x88ccff, 3, 15, Math.PI / 6, 0.5, 1);
    sl.position.set(0, 5, 0); sl.target.position.set(0, -2, 0);
    sl.castShadow = true; S.add(sl); S.add(sl.target);

    // Glass
    const gm = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, transmission: 0.95, thickness: 0.8, ior: 1.5,
      transparent: true, opacity: 0.25, roughness: 0, clearcoat: 1, side: THREE.FrontSide,
    });
    const panels = [
      { g: new THREE.BoxGeometry(TW, TH, 0.06), p: [0, 0, TD / 2] },
      { g: new THREE.BoxGeometry(TW, TH, 0.06), p: [0, 0, -TD / 2] },
      { g: new THREE.BoxGeometry(0.06, TH, TD), p: [-TW / 2, 0, 0] },
      { g: new THREE.BoxGeometry(0.06, TH, TD), p: [TW / 2, 0, 0] },
    ];
    panels.forEach(({ g: geo, p }) => {
      const m = new THREE.Mesh(geo, gm.clone());
      m.position.set(p[0], p[1], p[2]); S.add(m);
    });

    // Bottom
    const bm = new THREE.MeshPhysicalMaterial({ color: 0x1a1a2e, roughness: 0.3, metalness: 0.8 });
    const bot = new THREE.Mesh(new THREE.BoxGeometry(TW + 0.2, 0.1, TD + 0.2), bm);
    bot.position.y = -TH / 2 - 0.05; bot.receiveShadow = true; S.add(bot);

    // Rim
    const rm = new THREE.MeshPhysicalMaterial({ color: 0x111111, metalness: 0.9, roughness: 0.1 });
    [[TW + 0.3, 0.12, 0.15, 0, TH / 2 + 0.06, TD / 2],
     [TW + 0.3, 0.12, 0.15, 0, TH / 2 + 0.06, -TD / 2],
     [0.15, 0.12, TD + 0.3, -TW / 2, TH / 2 + 0.06, 0],
     [0.15, 0.12, TD + 0.3, TW / 2, TH / 2 + 0.06, 0]
    ].forEach(([w, h, d, x, y, z]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rm);
      m.position.set(x, y, z); S.add(m);
    });

    // Sand with caustics
    const sg = new THREE.PlaneGeometry(TW - 0.3, TD - 0.3, 128, 128);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      sp.setZ(i, Math.sin(sp.getX(i) * 2) * 0.02 + Math.cos(sp.getY(i) * 3) * 0.015 + Math.random() * 0.005);
    }
    sg.computeVertexNormals();
    const sm = new THREE.ShaderMaterial({
      vertexShader: causticsVert, fragmentShader: causticsFrag,
      uniforms: { uTime: { value: 0 } },
    });
    const sand = new THREE.Mesh(sg, sm);
    sand.rotation.x = -Math.PI / 2; sand.position.y = -TH / 2 + 0.12;
    sand.receiveShadow = true; S.add(sand);

    // Rocks
    const rockColors = [0x4a4a4a, 0x5a5040, 0x3a3a3a, 0x554a3a];
    for (let i = 0; i < 8; i++) {
      const sz = 0.15 + Math.random() * 0.3;
      const geo = new THREE.IcosahedronGeometry(sz, 2);
      const p = geo.attributes.position;
      for (let j = 0; j < p.count; j++) {
        const n = 0.7 + Math.random() * 0.6;
        p.setX(j, p.getX(j) * n); p.setY(j, p.getY(j) * (0.5 + Math.random() * 0.5)); p.setZ(j, p.getZ(j) * n);
      }
      geo.computeVertexNormals();
      const mat = new THREE.MeshPhysicalMaterial({
        color: rockColors[i % rockColors.length], roughness: 0.85, metalness: 0.05,
      });
      const rock = new THREE.Mesh(geo, mat);
      rock.position.set((Math.random() - 0.5) * (TW - 1), -TH / 2 + 0.12 + sz * 0.3, (Math.random() - 0.5) * (TD - 0.5));
      rock.rotation.set(Math.random(), Math.random(), Math.random());
      rock.castShadow = true; rock.receiveShadow = true; S.add(rock);
    }

    // Driftwood
    const wc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.5, -TH / 2 + 0.2, -0.3),
      new THREE.Vector3(-0.5, -TH / 2 + 0.35, 0),
      new THREE.Vector3(0.5, -TH / 2 + 0.25, 0.2),
      new THREE.Vector3(1.2, -TH / 2 + 0.4, -0.1),
    ]);
    const wm = new THREE.MeshPhysicalMaterial({ color: 0x4a3020, roughness: 0.9 });
    const wood = new THREE.Mesh(new THREE.TubeGeometry(wc, 20, 0.06, 8, false), wm);
    wood.castShadow = true; S.add(wood);

    // ====== REALISTIC PLANTS ======
    const plants: THREE.Group[] = [];

    // Vallisneria — background tall grass
    for (let i = 0; i < 5; i++) {
      const p = makeVallisneria(
        new THREE.Vector3(-TW / 2 + 0.5 + Math.random() * 0.3, -TH / 2 + 0.12, -TD / 2 + 0.3 + Math.random() * (TD - 0.6)),
        8 + Math.floor(Math.random() * 6),
        1.0 + Math.random() * 1.2
      );
      plants.push(p); S.add(p);
    }

    // Amazon Sword — center-left
    for (let i = 0; i < 3; i++) {
      const p = makeAmazonSword(
        new THREE.Vector3(-1 + Math.random() * 0.5, -TH / 2 + 0.12, (Math.random() - 0.5) * 1.5),
        6 + Math.floor(Math.random() * 4)
      );
      plants.push(p); S.add(p);
    }

    // Elodea — tall stems
    for (let i = 0; i < 4; i++) {
      const p = makeElodea(
        new THREE.Vector3(TW / 2 - 0.8 + Math.random() * 0.3, -TH / 2 + 0.12, (Math.random() - 0.5) * (TD - 1)),
        1.0 + Math.random() * 1.5
      );
      plants.push(p); S.add(p);
    }

    // Java Fern — attached to driftwood
    for (let i = 0; i < 3; i++) {
      const p = makeJavaFern(
        new THREE.Vector3(-0.5 + Math.random() * 1.5, -TH / 2 + 0.3 + Math.random() * 0.2, (Math.random() - 0.5) * 0.5),
        5 + Math.floor(Math.random() * 4)
      );
      plants.push(p); S.add(p);
    }

    // Hornwort — bushy background
    for (let i = 0; i < 3; i++) {
      const p = makeHornwort(
        new THREE.Vector3((Math.random() - 0.5) * (TW - 2), -TH / 2 + 0.12, -TD / 2 + 0.4 + Math.random() * 0.3),
        1.2 + Math.random() * 1.0
      );
      plants.push(p); S.add(p);
    }

    // Water surface
    const wg = new THREE.PlaneGeometry(TW - 0.2, TD - 0.2, 128, 128);
    const wm2 = new THREE.ShaderMaterial({
      vertexShader: waterVert, fragmentShader: waterFrag,
      uniforms: { uTime: { value: 0 }, uCam: { value: cam.position } },
      transparent: true, side: THREE.FrontSide, depthWrite: false,
    });
    const water = new THREE.Mesh(wg, wm2);
    water.rotation.x = -Math.PI / 2; water.position.y = TH / 2 - 0.1; S.add(water);

    // Water volume — semi-transparent box for underwater effect
    const waterVolumeGeo = new THREE.BoxGeometry(TW - 0.15, TH - 0.25, TD - 0.15);
    const waterVolumeMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a5577,
      transparent: true,
      opacity: 0.08,
      roughness: 0.0,
      metalness: 0.0,
      transmission: 0.95,
      thickness: 2.0,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const waterVolume = new THREE.Mesh(waterVolumeGeo, waterVolumeMat);
    waterVolume.position.y = 0;
    S.add(waterVolume);

    // God rays
    const rays: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const rg = new THREE.PlaneGeometry(0.2 + Math.random() * 0.4, TH * 0.85);
      const rm2 = new THREE.ShaderMaterial({
        vertexShader: grVert, fragmentShader: grFrag,
        uniforms: { uTime: { value: 0 }, uSeed: { value: Math.random() } },
        transparent: true, side: THREE.FrontSide, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const ray = new THREE.Mesh(rg, rm2);
      ray.position.set((Math.random() - 0.5) * TW * 0.6, 0, (Math.random() - 0.5) * TD * 0.3);
      ray.rotation.y = Math.random() * Math.PI;
      rays.push(ray); S.add(ray);
    }

    // ====== FISH ======
    const fishAIs: FishAI[] = [];

    // Stock the tank with specific species — reduced count for less crowding
    const stock: { species: string; count: number }[] = [
      { species: 'neon', count: 4 },       // School of neon tetras
      { species: 'cardinal', count: 3 },    // Cardinal tetras
      { species: 'danio', count: 3 },       // Zebra danios
      { species: 'guppy', count: 2 },       // Guppies
      { species: 'angelfish', count: 2 },   // Pair of angelfish
      { species: 'barb', count: 3 },        // Tiger barbs
      { species: 'discus', count: 1 },      // Discus
      { species: 'swordtail', count: 2 },   // Swordtails
    ];

    stock.forEach(({ species: spName, count }) => {
      const sp = SPECIES[spName];
      for (let i = 0; i < count; i++) {
        const mesh = buildFish(sp);
        S.add(mesh);
        fishAIs.push(new FishAI(mesh, sp, TW, TH, TD));
      }
    });

    // Bubbles
    const bubbles = new Bubbles(new THREE.Vector3(-2, -TH / 2 + 0.2, 0.5), TH);
    S.add(bubbles.group);

    // Air stone
    const as = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 0.04, 12),
      new THREE.MeshPhysicalMaterial({ color: 0x666666, roughness: 0.9 })
    );
    as.position.set(-2, -TH / 2 + 0.13, 0.5); S.add(as);

    // Floating particles
    const pCount = 250;
    const pGeo = new THREE.BufferGeometry();
    const pPos = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      pPos[i * 3] = (Math.random() - 0.5) * TW * 0.9;
      pPos[i * 3 + 1] = (Math.random() - 0.5) * TH * 0.8;
      pPos[i * 3 + 2] = (Math.random() - 0.5) * TD * 0.9;
    }
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
      color: 0xaaddee, size: 0.01, transparent: true, opacity: 0.25,
      blending: THREE.AdditiveBlending, sizeAttenuation: true,
    }));
    S.add(particles);

    // Post-processing
    const comp = new EffectComposer(R);
    comp.addPass(new RenderPass(S, cam));
    comp.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.2, 0.3, 0.9));
    const cc = new ShaderPass(CCShader);
    comp.addPass(cc);
    const fxaa = new ShaderPass(FXAAShader);
    fxaa.uniforms['resolution'].value.set(1 / innerWidth, 1 / innerHeight);
    comp.addPass(fxaa);

    // Mouse
    let mx = 0, my = 0;
    const onMM = (e: MouseEvent) => { mx = (e.clientX / innerWidth - 0.5) * 2; my = (e.clientY / innerHeight - 0.5) * 2; };
    addEventListener('mousemove', onMM);

    // Animate
    const clock = new THREE.Clock();
    const animate = () => {
      af.current = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();

      // Camera
      cam.position.x += (mx * 1.5 - cam.position.x) * 0.02 + Math.sin(t * 0.3) * 0.003;
      cam.position.y += (0.5 - my * 0.5 - cam.position.y) * 0.02 + Math.cos(t * 0.2) * 0.002;
      cam.lookAt(0, 0, 0);

      // Shaders
      sm.uniforms.uTime.value = t;
      wm2.uniforms.uTime.value = t;
      wm2.uniforms.uCam.value.copy(cam.position);
      rays.forEach(r => { (r.material as THREE.ShaderMaterial).uniforms.uTime.value = t; });
      cc.uniforms['uT'].value = t;

      // Fish
      fishAIs.forEach(f => f.update(t, dt, fishAIs));

      // Bubbles
      bubbles.update(t, dt);

      // Plants sway
      plants.forEach(plant => {
        const leaves = plant.userData.leaves as THREE.Mesh[] | undefined;
        if (!leaves) return;
        leaves.forEach(leaf => {
          const ph = leaf.userData.phase as number;
          const sp2 = leaf.userData.speed as number;
          const am = leaf.userData.amplitude as number;
          leaf.rotation.z = Math.sin(t * sp2 + ph) * am;
          leaf.rotation.x += Math.cos(t * sp2 * 0.7 + ph) * am * 0.3 * dt;
        });
      });

      // Particles
      const pa = particles.geometry.attributes.position.array as Float32Array;
      for (let i = 0; i < pCount; i++) {
        pa[i * 3] += Math.sin(t * 0.3 + i * 0.1) * 0.0002;
        pa[i * 3 + 1] += Math.sin(t * 0.2 + i * 0.15) * 0.00015;
        pa[i * 3 + 2] += Math.cos(t * 0.25 + i * 0.12) * 0.0002;
      }
      particles.geometry.attributes.position.needsUpdate = true;

      // Lights
      sl.position.x = Math.sin(t * 0.4) * 1.5;
      sl.position.z = Math.cos(t * 0.3) * 1;
      pl1.intensity = 2 + Math.sin(t * 1.5) * 0.5;

      comp.render();
    };
    animate();

    // Resize
    const onR = () => {
      cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
      R.setSize(innerWidth, innerHeight); comp.setSize(innerWidth, innerHeight);
      fxaa.uniforms['resolution'].value.set(1 / innerWidth, 1 / innerHeight);
    };
    addEventListener('resize', onR);

    return () => {
      cancelAnimationFrame(af.current);
      removeEventListener('resize', onR);
      removeEventListener('mousemove', onMM);
      R.dispose(); comp.dispose();
      c.removeChild(R.domElement);
    };
  }, []);

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: '#000' }}>
      <div ref={ref} style={{ width: '100%', height: '100%' }} />
      <div style={{
        position: 'absolute', bottom: 20, left: '50%', transform: 'translateX(-50%)',
        color: 'rgba(150,200,255,0.5)', fontFamily: 'system-ui', fontSize: 13,
        letterSpacing: 2, textTransform: 'uppercase' as const, pointerEvents: 'none' as const,
        textShadow: '0 0 20px rgba(0,100,200,0.5)',
      }}>
        Move mouse to explore
      </div>
    </div>
  );
}

export default App;
