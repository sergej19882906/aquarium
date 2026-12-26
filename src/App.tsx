import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';

// ============= CAUSTICS SHADER =============
const causticsVertexShader = `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const causticsFragmentShader = `
  uniform float uTime;
  uniform vec3 uBaseColor;
  uniform vec3 uCausticColor;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  
  // Simplex-like noise
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }
  
  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439,
                       -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1;
    i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
    m = m*m;
    m = m*m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }
  
  float caustic(vec2 p, float t) {
    float c = 0.0;
    float scale = 1.0;
    for(int i = 0; i < 3; i++) {
      vec2 q = p * scale;
      float n1 = snoise(q + t * 0.3);
      float n2 = snoise(q * 1.3 - t * 0.2 + 5.0);
      c += pow(abs(sin(n1 * 3.14159) * sin(n2 * 3.14159)), 4.0) / scale;
      scale *= 2.0;
    }
    return c;
  }
  
  void main() {
    vec2 p = vWorldPos.xz * 0.8;
    float t = uTime * 0.4;
    
    float c1 = caustic(p, t);
    float c2 = caustic(p + 3.7, t + 1.5);
    float causticVal = (c1 + c2) * 0.5;
    causticVal = pow(causticVal, 1.5) * 2.0;
    
    vec3 color = uBaseColor + uCausticColor * causticVal;
    
    // Sand grain texture
    float grain = snoise(vWorldPos.xz * 40.0) * 0.03;
    color += grain;
    
    // Vignette from center
    float dist = length(vUv - 0.5) * 1.4;
    color *= 1.0 - dist * 0.3;
    
    gl_FragColor = vec4(color, 1.0);
  }
`;

// ============= WATER VOLUME SHADER =============
const waterVolumeVertexShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec4 vScreenPosition;
  uniform float uTime;
  
  void main() {
    vUv = uv;
    vec3 pos = position;
    
    // Multiple wave layers for realistic water surface
    float wave1 = sin(pos.x * 3.0 + uTime * 1.2) * cos(pos.y * 2.0 + uTime * 0.8) * 0.015;
    float wave2 = sin(pos.x * 5.0 - uTime * 1.8) * sin(pos.y * 4.0 + uTime * 1.1) * 0.008;
    float wave3 = cos(pos.x * 7.0 + pos.y * 6.0 + uTime * 2.5) * 0.004;
    float wave4 = sin(pos.x * 1.5 + uTime * 0.5) * 0.02;
    pos.z += wave1 + wave2 + wave3 + wave4;
    
    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPosition = worldPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    vScreenPosition = projectionMatrix * viewMatrix * worldPos;
    gl_Position = vScreenPosition;
  }
`;

const waterVolumeFragmentShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec4 vScreenPosition;
  uniform float uTime;
  uniform vec3 uCameraPos;
  
  void main() {
    vec3 viewDir = normalize(uCameraPos - vWorldPosition);
    
    // Fresnel
    float fresnel = pow(1.0 - max(dot(viewDir, vec3(0.0, 1.0, 0.0)), 0.0), 3.0);
    
    // Water colors
    vec3 shallowColor = vec3(0.1, 0.5, 0.7);
    vec3 deepColor = vec3(0.0, 0.15, 0.3);
    vec3 skyReflect = vec3(0.4, 0.6, 0.8);
    
    vec3 color = mix(deepColor, shallowColor, 0.5);
    color = mix(color, skyReflect, fresnel * 0.6);
    
    // Specular highlights
    vec3 lightDir = normalize(vec3(0.5, 1.0, 0.3));
    vec3 halfDir = normalize(lightDir + viewDir);
    float spec = pow(max(dot(vec3(0.0, 1.0, 0.0), halfDir), 0.0), 128.0);
    color += vec3(1.0, 0.95, 0.8) * spec * 0.8;
    
    // Secondary specular
    vec3 lightDir2 = normalize(vec3(-0.3, 1.0, -0.5));
    vec3 halfDir2 = normalize(lightDir2 + viewDir);
    float spec2 = pow(max(dot(vec3(0.0, 1.0, 0.0), halfDir2), 0.0), 64.0);
    color += vec3(0.6, 0.8, 1.0) * spec2 * 0.3;
    
    float alpha = 0.25 + fresnel * 0.5 + spec * 0.3;
    gl_FragColor = vec4(color, alpha);
  }
`;

// ============= GOD RAY SHADER =============
const godRayVertexShader = `
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vUv = uv;
    vFade = 1.0 - uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const godRayFragmentShader = `
  varying vec2 vUv;
  varying float vFade;
  uniform float uTime;
  uniform float uSeed;
  
  void main() {
    float ray = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
    float fade = pow(vFade, 1.5);
    float flicker = 0.7 + 0.3 * sin(uTime * 1.5 + uSeed * 6.28);
    float wave = 0.9 + 0.1 * sin(vUv.y * 10.0 + uTime * 2.0 + uSeed * 3.0);
    
    vec3 color = vec3(0.5, 0.8, 1.0) * ray * fade * flicker * wave;
    float alpha = ray * fade * 0.12 * flicker * wave;
    
    gl_FragColor = vec4(color, alpha);
  }
`;

// ============= FINAL COLOR CORRECTION =============
const ColorCorrectionShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.4 },
    uTime: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uTime;
    varying vec2 vUv;
    
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      
      // Vignette
      float dist = length(vUv - 0.5) * 1.4;
      float vig = smoothstep(0.8, 0.3, dist * uVignette + 0.2);
      color.rgb *= mix(0.3, 1.0, vig);
      
      // Subtle blue tint for underwater feel
      color.rgb = mix(color.rgb, color.rgb * vec3(0.85, 0.95, 1.1), 0.15);
      
      // Film grain
      float grain = fract(sin(dot(vUv * uTime * 100.0, vec2(12.9898, 78.233))) * 43758.5453);
      color.rgb += (grain - 0.5) * 0.015;
      
      // Slight contrast boost
      color.rgb = pow(color.rgb, vec3(1.05));
      
      gl_FragColor = color;
    }
  `,
};

// ============= REALISTIC FISH =============

function createFishGeometry(size: number): THREE.BufferGeometry {
  // Create fish body using LatheGeometry for smooth organic shape
  const points: THREE.Vector2[] = [];
  const segments = 20;
  
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    // Fish body profile - teardrop shape
    let radius: number;
    if (t < 0.1) {
      // Nose
      radius = Math.sin(t / 0.1 * Math.PI * 0.5) * 0.4;
    } else if (t < 0.5) {
      // Body - widest part
      const bt = (t - 0.1) / 0.4;
      radius = 0.4 + Math.sin(bt * Math.PI) * 0.15;
    } else if (t < 0.85) {
      // Taper to tail
      const bt = (t - 0.5) / 0.35;
      radius = 0.4 * (1.0 - bt * 0.7);
    } else {
      // Tail base
      const bt = (t - 0.85) / 0.15;
      radius = 0.12 * (1.0 - bt * 0.5);
    }
    points.push(new THREE.Vector2(radius * size, (t - 0.4) * size * 3));
  }
  
  const geometry = new THREE.LatheGeometry(points, 16);
  geometry.rotateZ(Math.PI / 2);
  return geometry;
}

function createFishMesh(color: THREE.Color, accentColor: THREE.Color, size: number): THREE.Group {
  const group = new THREE.Group();
  
  // Body
  const bodyGeo = createFishGeometry(size);
  
  // Create vertex colors for stripe pattern
  const colors = new Float32Array(bodyGeo.attributes.position.count * 3);
  const posAttr = bodyGeo.attributes.position;
  
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    
    // Stripe pattern
    const stripe = Math.sin(x * 15 / size) * 0.5 + 0.5;
    const stripeMask = stripe > 0.7 ? 1.0 : 0.0;
    
    const bodyColor = new THREE.Color().copy(color);
    const stripeColor = new THREE.Color().copy(accentColor);
    const finalColor = bodyColor.lerp(stripeColor, stripeMask * 0.6);
    
    // Iridescent shimmer based on angle
    const angle = Math.atan2(z, y);
    const shimmer = Math.sin(angle * 3 + x * 5 / size) * 0.1;
    
    colors[i * 3] = finalColor.r + shimmer;
    colors[i * 3 + 1] = finalColor.g + shimmer;
    colors[i * 3 + 2] = finalColor.b + shimmer;
  }
  
  bodyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  
  const bodyMat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    metalness: 0.3,
    roughness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 0.9,
    sheen: 1.0,
    sheenRoughness: 0.3,
    sheenColor: new THREE.Color(0x88ccff),
    envMapIntensity: 2.0,
  });
  
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  group.add(body);

  // Tail fin
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.bezierCurveTo(size * 0.3, size * 0.8, size * 0.8, size * 1.0, size * 1.0, size * 0.7);
  tailShape.bezierCurveTo(size * 0.7, size * 0.2, size * 0.7, -size * 0.2, size * 1.0, -size * 0.7);
  tailShape.bezierCurveTo(size * 0.8, -size * 1.0, size * 0.3, -size * 0.8, 0, 0);
  
  const tailGeo = new THREE.ShapeGeometry(tailShape, 12);
  const tailMat = new THREE.MeshPhysicalMaterial({
    color: accentColor,
    metalness: 0.1,
    roughness: 0.3,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
    clearcoat: 0.5,
  });
  const tail = new THREE.Mesh(tailGeo, tailMat);
  tail.position.x = -size * 1.4;
  tail.rotation.y = Math.PI / 2;
  tail.name = 'tail';
  group.add(tail);

  // Dorsal fin
  const dorsalShape = new THREE.Shape();
  dorsalShape.moveTo(0, 0);
  dorsalShape.bezierCurveTo(size * 0.2, size * 0.8, size * 0.6, size * 0.9, size * 0.8, size * 0.3);
  dorsalShape.lineTo(size * 0.6, 0);
  const dorsalGeo = new THREE.ShapeGeometry(dorsalShape, 8);
  const dorsalMat = new THREE.MeshPhysicalMaterial({
    color: accentColor.clone().multiplyScalar(0.8),
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.7,
    clearcoat: 0.5,
  });
  const dorsal = new THREE.Mesh(dorsalGeo, dorsalMat);
  dorsal.position.set(0, size * 0.35, 0);
  dorsal.rotation.y = Math.PI / 2;
  group.add(dorsal);

  // Pectoral fins (side fins)
  for (let side = -1; side <= 1; side += 2) {
    const pShape = new THREE.Shape();
    pShape.moveTo(0, 0);
    pShape.bezierCurveTo(size * 0.3, side * size * 0.1, size * 0.5, side * size * 0.4, size * 0.4, side * size * 0.5);
    pShape.bezierCurveTo(size * 0.2, side * size * 0.3, size * 0.1, side * size * 0.1, 0, 0);
    const pGeo = new THREE.ShapeGeometry(pShape, 8);
    const pFin = new THREE.Mesh(pGeo, dorsalMat.clone());
    pFin.position.set(size * 0.3, -size * 0.1, side * size * 0.3);
    pFin.rotation.x = side * 0.3;
    pFin.name = `pectoral_${side > 0 ? 'r' : 'l'}`;
    group.add(pFin);
  }

  // Anal fin
  const analShape = new THREE.Shape();
  analShape.moveTo(0, 0);
  analShape.bezierCurveTo(-size * 0.2, -size * 0.5, -size * 0.5, -size * 0.6, -size * 0.6, -size * 0.2);
  analShape.lineTo(-size * 0.3, 0);
  const analGeo = new THREE.ShapeGeometry(analShape, 8);
  const analFin = new THREE.Mesh(analGeo, dorsalMat.clone());
  analFin.position.set(-size * 0.3, -size * 0.3, 0);
  analFin.rotation.y = Math.PI / 2;
  group.add(analFin);

  // Eyes
  const eyeWhiteGeo = new THREE.SphereGeometry(size * 0.13, 12, 12);
  const eyeWhiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0.0,
    roughness: 0.1,
    clearcoat: 1.0,
  });
  
  const eyeIrisGeo = new THREE.SphereGeometry(size * 0.09, 12, 12);
  const eyeIrisMat = new THREE.MeshPhysicalMaterial({
    color: 0x111122,
    metalness: 0.8,
    roughness: 0.05,
    clearcoat: 1.0,
  });

  for (let side = -1; side <= 1; side += 2) {
    const eyeWhite = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
    eyeWhite.position.set(size * 0.9, size * 0.1, side * size * 0.28);
    group.add(eyeWhite);
    
    const eyeIris = new THREE.Mesh(eyeIrisGeo, eyeIrisMat);
    eyeIris.position.set(size * 0.95, size * 0.1, side * size * 0.32);
    group.add(eyeIris);
  }

  // Mouth line
  const mouthCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(size * 1.1, -size * 0.05, size * 0.1),
    new THREE.Vector3(size * 1.2, -size * 0.08, 0),
    new THREE.Vector3(size * 1.1, -size * 0.05, -size * 0.1)
  );
  const mouthGeo = new THREE.TubeGeometry(mouthCurve, 8, size * 0.01, 4, false);
  const mouthMat = new THREE.MeshBasicMaterial({ color: 0x220000 });
  const mouth = new THREE.Mesh(mouthGeo, mouthMat);
  group.add(mouth);

  return group;
}

// ============= FISH AI =============

class FishAI {
  mesh: THREE.Group;
  velocity: THREE.Vector3;
  targetPosition: THREE.Vector3;
  speed: number;
  wanderTimer: number;
  // Water boundaries (inside the glass tank)
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
  tailPhase: number;
  swimFreq: number;
  size: number;
  verticalOffset: number;
  baseY: number; // base Y for bobbing

  constructor(mesh: THREE.Group, size: number, tankW: number, tankH: number, tankD: number) {
    this.mesh = mesh;
    this.size = size;
    this.speed = 0.3 + Math.random() * 0.4;
    this.tailPhase = Math.random() * Math.PI * 2;
    this.swimFreq = 4 + Math.random() * 3;
    this.verticalOffset = Math.random() * Math.PI * 2;
    this.wanderTimer = Math.random() * 5;
    
    // Strict bounds inside the tank
    // Water surface is at tankH/2 - 0.1, floor at -tankH/2 + 0.15
    const waterTop = tankH / 2 - 0.25;  // below water surface
    const waterBottom = -tankH / 2 + 0.35; // above sand
    const wallMargin = 0.4;
    
    this.minX = -tankW / 2 + wallMargin;
    this.maxX = tankW / 2 - wallMargin;
    this.minY = waterBottom;
    this.maxY = waterTop;
    this.minZ = -tankD / 2 + wallMargin;
    this.maxZ = tankD / 2 - wallMargin;
    
    // Random start position strictly inside water
    const startX = this.minX + Math.random() * (this.maxX - this.minX);
    const startY = this.minY + Math.random() * (this.maxY - this.minY);
    const startZ = this.minZ + Math.random() * (this.maxZ - this.minZ);
    this.mesh.position.set(startX, startY, startZ);
    this.baseY = startY;
    
    this.velocity = new THREE.Vector3(
      (Math.random() - 0.5) * 0.3,
      0,
      (Math.random() - 0.5) * 0.3
    );
    
    this.targetPosition = this.mesh.position.clone();
  }

  update(time: number, delta: number, allFish: FishAI[]) {
    this.wanderTimer -= delta;
    
    // Separation from other fish
    const separation = new THREE.Vector3();
    for (const other of allFish) {
      if (other === this) continue;
      const dist = this.mesh.position.distanceTo(other.mesh.position);
      if (dist < this.size * 5) {
        const away = new THREE.Vector3().subVectors(this.mesh.position, other.mesh.position);
        away.divideScalar(Math.max(dist * dist, 0.01));
        separation.add(away);
      }
    }
    
    if (this.wanderTimer <= 0) {
      this.targetPosition.set(
        this.minX + Math.random() * (this.maxX - this.minX),
        this.minY + Math.random() * (this.maxY - this.minY),
        this.minZ + Math.random() * (this.maxZ - this.minZ)
      );
      this.wanderTimer = 2 + Math.random() * 5;
    }

    // Seek target
    const toTarget = new THREE.Vector3().subVectors(this.targetPosition, this.mesh.position);
    const dist = toTarget.length();
    
    if (dist < 0.3) {
      this.wanderTimer = 0;
    }
    
    toTarget.normalize().multiplyScalar(this.speed * 0.5);
    
    // Blend velocity
    const steer = toTarget.add(separation.multiplyScalar(2));
    this.velocity.lerp(steer, 0.02);
    this.velocity.clampLength(0, this.speed);
    
    // Apply velocity with capped step size
    const step = this.velocity.clone().multiplyScalar(Math.min(delta * 30, 0.1));
    this.mesh.position.add(step);
    
    // Hard boundary clamping — fish NEVER escape the tank
    this.mesh.position.x = THREE.MathUtils.clamp(this.mesh.position.x, this.minX, this.maxX);
    this.mesh.position.y = THREE.MathUtils.clamp(this.mesh.position.y, this.minY, this.maxY);
    this.mesh.position.z = THREE.MathUtils.clamp(this.mesh.position.z, this.minZ, this.maxZ);
    
    // Smoothly update baseY to track the fish's clamped position
    this.baseY += (this.mesh.position.y - this.baseY) * 0.05;
    this.baseY = THREE.MathUtils.clamp(this.baseY, this.minY + 0.05, this.maxY - 0.05);
    
    // Vertical bobbing (relative to base, not accumulative)
    this.mesh.position.y = this.baseY + Math.sin(time * 1.2 + this.verticalOffset) * 0.04;
    this.mesh.position.y = THREE.MathUtils.clamp(this.mesh.position.y, this.minY, this.maxY);
    
    // Face direction of movement
    if (this.velocity.length() > 0.01) {
      const targetAngle = Math.atan2(this.velocity.x, this.velocity.z);
      let angleDiff = targetAngle - this.mesh.rotation.y;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      this.mesh.rotation.y += angleDiff * 0.05;
      
      // Body roll
      this.mesh.rotation.z = THREE.MathUtils.clamp(-angleDiff * 0.3, -0.4, 0.4);
    }
    
    // Tail animation
    this.tailPhase += delta * this.swimFreq * (1 + this.velocity.length() * 2);
    const tailWag = Math.sin(this.tailPhase) * 0.4 * (0.5 + this.velocity.length());
    
    this.mesh.children.forEach(child => {
      if (child.name === 'tail') {
        child.rotation.y = Math.PI / 2 + tailWag;
      }
      if (child.name === 'pectoral_r' || child.name === 'pectoral_l') {
        const side = child.name === 'pectoral_r' ? 1 : -1;
        child.rotation.x = side * (0.3 + Math.sin(this.tailPhase * 1.5) * 0.2);
      }
    });
  }
}

// ============= BUBBLE SYSTEM =============

class BubbleSystem {
  group: THREE.Group;
  bubbles: { mesh: THREE.Mesh; velocity: THREE.Vector3; wobble: number; wobbleSpeed: number }[];
  spawnPoint: THREE.Vector3;
  spawnRate: number;
  spawnTimer: number;
  bounds: { y: number };
  
  constructor(spawnPoint: THREE.Vector3, bounds: { y: number }) {
    this.group = new THREE.Group();
    this.bubbles = [];
    this.spawnPoint = spawnPoint;
    this.spawnRate = 0.1;
    this.spawnTimer = 0;
    this.bounds = bounds;
  }

  spawnBubble() {
    const size = 0.01 + Math.random() * 0.03;
    const geo = new THREE.SphereGeometry(size, 8, 8);
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.0,
      roughness: 0.0,
      transmission: 0.95,
      thickness: 0.5,
      ior: 1.33,
      transparent: true,
      opacity: 0.4,
      clearcoat: 1.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(this.spawnPoint);
    mesh.position.x += (Math.random() - 0.5) * 0.1;
    mesh.position.z += (Math.random() - 0.5) * 0.1;
    
    this.group.add(mesh);
    this.bubbles.push({
      mesh,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.003,
        0.008 + Math.random() * 0.015,
        (Math.random() - 0.5) * 0.003
      ),
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 2 + Math.random() * 3,
    });
  }

  update(time: number, delta: number) {
    this.spawnTimer += delta;
    if (this.spawnTimer > this.spawnRate) {
      this.spawnTimer = 0;
      if (this.bubbles.length < 50) {
        this.spawnBubble();
      }
    }

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.mesh.position.add(b.velocity);
      b.mesh.position.x += Math.sin(time * b.wobbleSpeed + b.wobble) * 0.002;
      b.mesh.position.z += Math.cos(time * b.wobbleSpeed + b.wobble) * 0.002;
      
      // Grow slightly as they rise
      const scale = 1 + (b.mesh.position.y - this.spawnPoint.y) * 0.3;
      b.mesh.scale.setScalar(Math.max(0.5, scale));
      
      // Remove at surface
      if (b.mesh.position.y > this.bounds.y / 2 - 0.2) {
        this.group.remove(b.mesh);
        b.mesh.geometry.dispose();
        (b.mesh.material as THREE.Material).dispose();
        this.bubbles.splice(i, 1);
      }
    }
  }
}

// ============= SEAWEED =============

class Seaweed {
  mesh: THREE.Group;
  segments: THREE.Mesh[];
  phase: number;
  speed: number;
  amplitude: number;

  constructor(pos: THREE.Vector3, height: number, color: THREE.Color) {
    this.mesh = new THREE.Group();
    this.segments = [];
    this.phase = Math.random() * Math.PI * 2;
    this.speed = 0.8 + Math.random() * 0.5;
    this.amplitude = 0.08 + Math.random() * 0.06;

    const segCount = 10;
    const segH = height / segCount;

    for (let i = 0; i < segCount; i++) {
      const t = i / segCount;
      const width = 0.06 * (1 - t * 0.6) * (1 + Math.sin(t * Math.PI) * 0.3);
      
      // Leaf-like shape
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.bezierCurveTo(width * 0.5, segH * 0.3, width * 0.8, segH * 0.7, width * 0.3, segH);
      shape.bezierCurveTo(-width * 0.1, segH * 0.7, -width * 0.3, segH * 0.3, 0, 0);
      
      const geo = new THREE.ShapeGeometry(shape, 6);
      
      const segColor = color.clone();
      segColor.lerp(new THREE.Color(0x44ff44), t * 0.3);
      
      const mat = new THREE.MeshPhysicalMaterial({
        color: segColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        roughness: 0.6,
        metalness: 0.0,
        clearcoat: 0.3,
      });
      
      const seg = new THREE.Mesh(geo, mat);
      seg.position.y = i * segH;
      seg.rotation.y = Math.random() * 0.5 - 0.25;
      this.segments.push(seg);
      this.mesh.add(seg);
    }

    this.mesh.position.copy(pos);
    this.mesh.rotation.y = Math.random() * Math.PI * 2;
  }

  update(time: number) {
    for (let i = 0; i < this.segments.length; i++) {
      const factor = Math.pow((i + 1) / this.segments.length, 1.5);
      const sway = Math.sin(time * this.speed + this.phase + i * 0.4) * this.amplitude * factor;
      const sway2 = Math.cos(time * this.speed * 0.7 + this.phase + i * 0.3) * this.amplitude * factor * 0.5;
      this.segments[i].rotation.z = sway;
      this.segments[i].rotation.x = sway2;
    }
  }
}

// ============= ANEMONE =============

class Anemone {
  mesh: THREE.Group;
  tentacles: THREE.Mesh[];
  phases: number[];

  constructor(pos: THREE.Vector3, color: THREE.Color) {
    this.mesh = new THREE.Group();
    this.tentacles = [];
    this.phases = [];

    // Base
    const baseGeo = new THREE.CylinderGeometry(0.15, 0.2, 0.1, 16);
    const baseMat = new THREE.MeshPhysicalMaterial({
      color: color.clone().multiplyScalar(0.6),
      roughness: 0.8,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    this.mesh.add(base);

    // Tentacles
    const tentCount = 24;
    for (let i = 0; i < tentCount; i++) {
      const angle = (i / tentCount) * Math.PI * 2;
      const radius = 0.08 + Math.random() * 0.06;
      const height = 0.2 + Math.random() * 0.2;
      
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(Math.cos(angle) * radius, 0.05, Math.sin(angle) * radius),
        new THREE.Vector3(Math.cos(angle) * radius * 2, height * 0.6, Math.sin(angle) * radius * 2),
        new THREE.Vector3(Math.cos(angle) * radius * 2.5, height, Math.sin(angle) * radius * 2.5)
      );
      
      const geo = new THREE.TubeGeometry(curve, 8, 0.012, 6, false);
      const mat = new THREE.MeshPhysicalMaterial({
        color: color.clone().lerp(new THREE.Color(0xffffff), Math.random() * 0.3),
        roughness: 0.4,
        metalness: 0.0,
        clearcoat: 0.8,
        transparent: true,
        opacity: 0.9,
      });
      
      const tentacle = new THREE.Mesh(geo, mat);
      this.tentacles.push(tentacle);
      this.phases.push(Math.random() * Math.PI * 2);
      this.mesh.add(tentacle);
    }

    this.mesh.position.copy(pos);
  }

  update(time: number) {
    for (let i = 0; i < this.tentacles.length; i++) {
      const phase = this.phases[i];
      this.tentacles[i].rotation.x = Math.sin(time * 0.8 + phase) * 0.1;
      this.tentacles[i].rotation.z = Math.cos(time * 0.6 + phase) * 0.1;
    }
  }
}

// ============= MAIN COMPONENT =============

function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number>(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    // ============= RENDERER =============
    const renderer = new THREE.WebGLRenderer({ 
      antialias: true, 
      powerPreference: 'high-performance',
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // ============= SCENE =============
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050a15);
    
    // Underwater fog
    scene.fog = new THREE.FogExp2(0x0a2040, 0.06);

    // ============= CAMERA =============
    const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 0.5, 5.5);
    camera.lookAt(0, 0, 0);

    // ============= ENVIRONMENT MAP (procedural) =============
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x1a4060);
    
    // Add gradient light to env
    const envLight = new THREE.HemisphereLight(0x88ccff, 0x002244, 2);
    envScene.add(envLight);
    const envTexture = pmremGenerator.fromScene(envScene).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    // ============= TANK DIMENSIONS =============
    const TW = 6; // tank width
    const TH = 3.5; // tank height
    const TD = 3.5; // tank depth

    const glassThickness = 0.08;

    // ============= LIGHTING =============
    
    // Main overhead light (simulates room light / sun)
    const mainLight = new THREE.DirectionalLight(0xffeedd, 2.5);
    mainLight.position.set(1, 6, 2);
    mainLight.castShadow = true;
    mainLight.shadow.mapSize.set(2048, 2048);
    mainLight.shadow.camera.near = 0.5;
    mainLight.shadow.camera.far = 15;
    mainLight.shadow.camera.left = -4;
    mainLight.shadow.camera.right = 4;
    mainLight.shadow.camera.top = 4;
    mainLight.shadow.camera.bottom = -4;
    mainLight.shadow.bias = -0.001;
    scene.add(mainLight);

    // Hemisphere light for ambient underwater color
    const hemiLight = new THREE.HemisphereLight(0x4488cc, 0x002211, 0.8);
    scene.add(hemiLight);

    // Point lights for volume
    const blueLight = new THREE.PointLight(0x2266cc, 2, 8);
    blueLight.position.set(-1, 1, 2);
    scene.add(blueLight);

    const warmLight = new THREE.PointLight(0xffaa44, 0.8, 6);
    warmLight.position.set(2, -0.5, 1);
    scene.add(warmLight);

    // Spot light for dramatic caustics
    const spotLight = new THREE.SpotLight(0x88ccff, 3, 15, Math.PI / 6, 0.5, 1);
    spotLight.position.set(0, 5, 0);
    spotLight.target.position.set(0, -2, 0);
    spotLight.castShadow = true;
    scene.add(spotLight);
    scene.add(spotLight.target);

    // ============= GLASS TANK =============
    
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.0,
      roughness: 0.0,
      transmission: 0.95,
      thickness: glassThickness * 10,
      ior: 1.5,
      transparent: true,
      opacity: 0.3,
      clearcoat: 1.0,
      clearcoatRoughness: 0.0,
      envMapIntensity: 1.5,
      side: THREE.DoubleSide,
    });

    // Front panel
    const frontGlass = new THREE.Mesh(
      new THREE.BoxGeometry(TW, TH, glassThickness),
      glassMat
    );
    frontGlass.position.z = TD / 2;
    scene.add(frontGlass);

    // Back panel
    const backGlass = new THREE.Mesh(
      new THREE.BoxGeometry(TW, TH, glassThickness),
      glassMat.clone()
    );
    backGlass.position.z = -TD / 2;
    scene.add(backGlass);

    // Left panel
    const leftGlass = new THREE.Mesh(
      new THREE.BoxGeometry(glassThickness, TH, TD),
      glassMat.clone()
    );
    leftGlass.position.x = -TW / 2;
    scene.add(leftGlass);

    // Right panel
    const rightGlass = new THREE.Mesh(
      new THREE.BoxGeometry(glassThickness, TH, TD),
      glassMat.clone()
    );
    rightGlass.position.x = TW / 2;
    scene.add(rightGlass);

    // Bottom (opaque)
    const bottomMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a1a2e,
      roughness: 0.3,
      metalness: 0.8,
    });
    const bottom = new THREE.Mesh(
      new THREE.BoxGeometry(TW + 0.2, 0.1, TD + 0.2),
      bottomMat
    );
    bottom.position.y = -TH / 2 - 0.05;
    bottom.receiveShadow = true;
    scene.add(bottom);

    // Tank rim (top frame)
    const rimMat = new THREE.MeshPhysicalMaterial({
      color: 0x111111,
      metalness: 0.9,
      roughness: 0.1,
    });
    
    const rimGeos = [
      { geo: new THREE.BoxGeometry(TW + 0.3, 0.12, 0.15), pos: [0, TH/2 + 0.06, TD/2] },
      { geo: new THREE.BoxGeometry(TW + 0.3, 0.12, 0.15), pos: [0, TH/2 + 0.06, -TD/2] },
      { geo: new THREE.BoxGeometry(0.15, 0.12, TD + 0.3), pos: [-TW/2, TH/2 + 0.06, 0] },
      { geo: new THREE.BoxGeometry(0.15, 0.12, TD + 0.3), pos: [TW/2, TH/2 + 0.06, 0] },
    ];
    rimGeos.forEach(r => {
      const mesh = new THREE.Mesh(r.geo, rimMat);
      mesh.position.set(r.pos[0], r.pos[1], r.pos[2]);
      scene.add(mesh);
    });

    // ============= SAND FLOOR WITH CAUSTICS =============
    
    const sandGeo = new THREE.PlaneGeometry(TW - 0.3, TD - 0.3, 128, 128);
    // Add height variation
    const sandPos = sandGeo.attributes.position;
    for (let i = 0; i < sandPos.count; i++) {
      const x = sandPos.getX(i);
      const y = sandPos.getY(i);
      const height = 
        Math.sin(x * 2) * 0.02 + 
        Math.cos(y * 3) * 0.015 +
        Math.sin(x * 5 + y * 4) * 0.008 +
        Math.random() * 0.005;
      sandPos.setZ(i, height);
    }
    sandGeo.computeVertexNormals();

    const sandMat = new THREE.ShaderMaterial({
      vertexShader: causticsVertexShader,
      fragmentShader: causticsFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uBaseColor: { value: new THREE.Color(0xc4956a) },
        uCausticColor: { value: new THREE.Color(0.4, 0.7, 0.9) },
      },
    });
    
    const sand = new THREE.Mesh(sandGeo, sandMat);
    sand.rotation.x = -Math.PI / 2;
    sand.position.y = -TH / 2 + 0.12;
    sand.receiveShadow = true;
    scene.add(sand);

    // ============= ROCKS =============
    
    const createRock = (size: number, color: THREE.Color): THREE.Mesh => {
      const geo = new THREE.IcosahedronGeometry(size, 2);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const noise = 0.7 + Math.random() * 0.6;
        pos.setX(i, pos.getX(i) * noise);
        pos.setY(i, pos.getY(i) * (0.5 + Math.random() * 0.5));
        pos.setZ(i, pos.getZ(i) * noise);
      }
      geo.computeVertexNormals();
      
      const mat = new THREE.MeshPhysicalMaterial({
        color: color,
        roughness: 0.85,
        metalness: 0.05,
        clearcoat: 0.2,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    // Large rocks
    const rockPositions = [
      { x: -2.2, z: -0.5, s: 0.35 },
      { x: -1.8, z: 0.3, s: 0.25 },
      { x: 2.0, z: -0.8, s: 0.4 },
      { x: 1.5, z: 0.5, s: 0.2 },
      { x: 0.5, z: -1.0, s: 0.3 },
      { x: -0.8, z: 0.8, s: 0.15 },
      { x: 2.3, z: 0.2, s: 0.18 },
    ];

    rockPositions.forEach(rp => {
      const rockColor = new THREE.Color().setHSL(
        0.05 + Math.random() * 0.08,
        0.1 + Math.random() * 0.15,
        0.15 + Math.random() * 0.15
      );
      const rock = createRock(rp.s, rockColor);
      rock.position.set(rp.x, -TH/2 + 0.12 + rp.s * 0.3, rp.z);
      rock.rotation.set(Math.random(), Math.random(), Math.random());
      scene.add(rock);
    });

    // ============= DRIFTWOOD =============
    
    const woodCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.5, -TH/2 + 0.2, -0.3),
      new THREE.Vector3(-0.5, -TH/2 + 0.35, 0),
      new THREE.Vector3(0.5, -TH/2 + 0.25, 0.2),
      new THREE.Vector3(1.2, -TH/2 + 0.4, -0.1),
    ]);
    const woodGeo = new THREE.TubeGeometry(woodCurve, 20, 0.06, 8, false);
    const woodMat = new THREE.MeshPhysicalMaterial({
      color: 0x4a3020,
      roughness: 0.9,
      metalness: 0.0,
    });
    const wood = new THREE.Mesh(woodGeo, woodMat);
    wood.castShadow = true;
    scene.add(wood);

    // Branch
    const branchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -TH/2 + 0.3, 0.1),
      new THREE.Vector3(0.2, -TH/2 + 0.7, 0.3),
      new THREE.Vector3(0.1, -TH/2 + 1.0, 0.15),
    ]);
    const branchGeo = new THREE.TubeGeometry(branchCurve, 12, 0.03, 6, false);
    const branch = new THREE.Mesh(branchGeo, woodMat);
    branch.castShadow = true;
    scene.add(branch);

    // ============= SHELLS =============
    
    for (let i = 0; i < 6; i++) {
      const shellGeo = new THREE.SphereGeometry(0.04 + Math.random() * 0.03, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6);
      const shellColor = new THREE.Color().setHSL(0.08 + Math.random() * 0.05, 0.3, 0.7 + Math.random() * 0.2);
      const shellMat = new THREE.MeshPhysicalMaterial({
        color: shellColor,
        roughness: 0.3,
        metalness: 0.2,
        clearcoat: 0.8,
        sheen: 1.0,
        sheenColor: new THREE.Color(0xffddcc),
      });
      const shell = new THREE.Mesh(shellGeo, shellMat);
      shell.position.set(
        (Math.random() - 0.5) * (TW - 1),
        -TH/2 + 0.13,
        (Math.random() - 0.5) * (TD - 0.5)
      );
      shell.rotation.set(Math.random() * 0.3, Math.random() * Math.PI * 2, 0);
      scene.add(shell);
    }

    // ============= SEAWEED =============
    
    const seaweeds: Seaweed[] = [];
    const swColors = [
      new THREE.Color(0x1a6b2a),
      new THREE.Color(0x2d8b3d),
      new THREE.Color(0x0d5b1d),
      new THREE.Color(0x3a9b4a),
      new THREE.Color(0x1a7b5a),
    ];

    for (let i = 0; i < 15; i++) {
      const color = swColors[Math.floor(Math.random() * swColors.length)];
      const height = 0.6 + Math.random() * 1.8;
      const pos = new THREE.Vector3(
        (Math.random() - 0.5) * (TW - 0.8),
        -TH/2 + 0.12,
        (Math.random() - 0.5) * (TD - 0.5)
      );
      const sw = new Seaweed(pos, height, color);
      seaweeds.push(sw);
      scene.add(sw.mesh);
    }

    // ============= ANEMONES =============
    
    const anemones: Anemone[] = [];
    const anemoneColors = [new THREE.Color(0xff4488), new THREE.Color(0x44ff88), new THREE.Color(0xff8844)];
    
    for (let i = 0; i < 3; i++) {
      const anemone = new Anemone(
        new THREE.Vector3(
          (Math.random() - 0.5) * (TW - 2),
          -TH/2 + 0.12,
          (Math.random() - 0.5) * (TD - 1)
        ),
        anemoneColors[i]
      );
      anemones.push(anemone);
      scene.add(anemone.mesh);
    }

    // ============= CORAL =============
    
    for (let i = 0; i < 4; i++) {
      const coralGroup = new THREE.Group();
      const coralHue = Math.random() > 0.5 ? 0.95 + Math.random() * 0.1 : 0.05 + Math.random() * 0.05;
      const coralColor = new THREE.Color().setHSL(coralHue, 0.8, 0.5);
      
      // Brain coral
      const brainGeo = new THREE.SphereGeometry(0.15 + Math.random() * 0.1, 16, 12);
      const bPos = brainGeo.attributes.position;
      for (let j = 0; j < bPos.count; j++) {
        const x = bPos.getX(j);
        const y = bPos.getY(j);
        const z = bPos.getZ(j);
        const noise = Math.sin(x * 15) * Math.cos(z * 15) * 0.02;
        bPos.setX(j, x + noise);
        bPos.setY(j, y * 0.7 + noise);
        bPos.setZ(j, z + noise);
      }
      brainGeo.computeVertexNormals();
      
      const brainMat = new THREE.MeshPhysicalMaterial({
        color: coralColor,
        roughness: 0.7,
        metalness: 0.0,
        clearcoat: 0.4,
      });
      const brain = new THREE.Mesh(brainGeo, brainMat);
      brain.position.y = 0.08;
      coralGroup.add(brain);
      
      // Small branches around
      for (let b = 0; b < 5; b++) {
        const bHeight = 0.1 + Math.random() * 0.15;
        const bGeo = new THREE.CylinderGeometry(0.01, 0.025, bHeight, 6);
        const bMesh = new THREE.Mesh(bGeo, brainMat);
        bMesh.position.set(
          (Math.random() - 0.5) * 0.2,
          bHeight / 2,
          (Math.random() - 0.5) * 0.2
        );
        bMesh.rotation.x = (Math.random() - 0.5) * 0.5;
        bMesh.rotation.z = (Math.random() - 0.5) * 0.5;
        coralGroup.add(bMesh);
      }

      coralGroup.position.set(
        (Math.random() - 0.5) * (TW - 1.5),
        -TH/2 + 0.12,
        (Math.random() - 0.5) * (TD - 1)
      );
      scene.add(coralGroup);
    }

    // ============= WATER SURFACE =============
    
    const waterGeo = new THREE.PlaneGeometry(TW - 0.2, TD - 0.2, 128, 128);
    const waterMat = new THREE.ShaderMaterial({
      vertexShader: waterVolumeVertexShader,
      fragmentShader: waterVolumeFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uCameraPos: { value: camera.position },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const waterSurface = new THREE.Mesh(waterGeo, waterMat);
    waterSurface.rotation.x = -Math.PI / 2;
    waterSurface.position.y = TH / 2 - 0.1;
    scene.add(waterSurface);

    // ============= GOD RAYS =============
    
    const godRays: THREE.Mesh[] = [];
    for (let i = 0; i < 7; i++) {
      const rayW = 0.2 + Math.random() * 0.4;
      const rayH = TH * 0.85;
      const rayGeo = new THREE.PlaneGeometry(rayW, rayH, 1, 16);
      const rayMat = new THREE.ShaderMaterial({
        vertexShader: godRayVertexShader,
        fragmentShader: godRayFragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uSeed: { value: Math.random() },
        },
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ray = new THREE.Mesh(rayGeo, rayMat);
      ray.position.set(
        (Math.random() - 0.5) * TW * 0.6,
        0,
        (Math.random() - 0.5) * TD * 0.3
      );
      ray.rotation.y = Math.random() * Math.PI;
      ray.rotation.z = (Math.random() - 0.5) * 0.15;
      godRays.push(ray);
      scene.add(ray);
    }

    // ============= FISH =============
    
    const fishAIs: FishAI[] = [];
    
    const fishConfigs = [
      { color: new THREE.Color(0xff6622), accent: new THREE.Color(0xffffff), size: 0.12 }, // Clownfish
      { color: new THREE.Color(0x2244ff), accent: new THREE.Color(0x44aaff), size: 0.14 }, // Blue tang
      { color: new THREE.Color(0xffcc00), accent: new THREE.Color(0xff8800), size: 0.13 }, // Yellow tang
      { color: new THREE.Color(0xff2266), accent: new THREE.Color(0xff88aa), size: 0.1 },  // Pink
      { color: new THREE.Color(0x22ccff), accent: new THREE.Color(0x88eeff), size: 0.11 }, // Neon blue
      { color: new THREE.Color(0xff8800), accent: new THREE.Color(0xffdd44), size: 0.15 }, // Goldfish
      { color: new THREE.Color(0x8833ff), accent: new THREE.Color(0xcc88ff), size: 0.1 },  // Purple
      { color: new THREE.Color(0x00cc66), accent: new THREE.Color(0x66ffaa), size: 0.12 }, // Green
      { color: new THREE.Color(0xff4444), accent: new THREE.Color(0xff8866), size: 0.09 }, // Red
      { color: new THREE.Color(0x44dddd), accent: new THREE.Color(0x88ffff), size: 0.11 }, // Teal
      { color: new THREE.Color(0xdd6600), accent: new THREE.Color(0xffaa44), size: 0.13 }, // Orange
      { color: new THREE.Color(0x6644cc), accent: new THREE.Color(0xaa88ff), size: 0.1 },  // Violet
    ];

    fishConfigs.forEach(config => {
      const fishMesh = createFishMesh(config.color, config.accent, config.size);
      scene.add(fishMesh);
      const ai = new FishAI(fishMesh, config.size, TW, TH, TD);
      fishAIs.push(ai);
    });

    // ============= BUBBLE SYSTEM =============
    
    const bubbleSystem = new BubbleSystem(
      new THREE.Vector3(-2, -TH/2 + 0.2, 0.5),
      { y: TH }
    );
    scene.add(bubbleSystem.group);

    // Air stone (bubble source)
    const airStoneGeo = new THREE.CylinderGeometry(0.05, 0.06, 0.04, 12);
    const airStoneMat = new THREE.MeshPhysicalMaterial({
      color: 0x666666,
      roughness: 0.9,
    });
    const airStone = new THREE.Mesh(airStoneGeo, airStoneMat);
    airStone.position.set(-2, -TH/2 + 0.13, 0.5);
    scene.add(airStone);

    // Tube from air stone
    const tubeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2, -TH/2 + 0.13, 0.5),
      new THREE.Vector3(-2.3, -TH/2 + 0.05, 0.8),
      new THREE.Vector3(-TW/2, -TH/2, TD/2),
    ]);
    const tubeGeo = new THREE.TubeGeometry(tubeCurve, 12, 0.015, 6, false);
    const tubeMat = new THREE.MeshPhysicalMaterial({
      color: 0x44aa44,
      roughness: 0.5,
      transparent: true,
      opacity: 0.7,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    scene.add(tube);

    // ============= FLOATING PARTICLES =============
    
    const particleCount = 300;
    const particleGeo = new THREE.BufferGeometry();
    const particlePos = new Float32Array(particleCount * 3);
    const particleSizes = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i++) {
      particlePos[i * 3] = (Math.random() - 0.5) * TW * 0.9;
      particlePos[i * 3 + 1] = (Math.random() - 0.5) * TH * 0.8;
      particlePos[i * 3 + 2] = (Math.random() - 0.5) * TD * 0.9;
      particleSizes[i] = 0.5 + Math.random() * 1.5;
    }
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePos, 3));
    particleGeo.setAttribute('size', new THREE.BufferAttribute(particleSizes, 1));
    
    const particleMat = new THREE.PointsMaterial({
      color: 0xaaddee,
      size: 0.012,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const floatingParticles = new THREE.Points(particleGeo, particleMat);
    scene.add(floatingParticles);

    // ============= POST PROCESSING =============
    
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    // Bloom for underwater glow
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.3,   // strength
      0.4,   // radius
      0.85   // threshold
    );
    composer.addPass(bloomPass);

    // Color correction + vignette + grain
    const colorPass = new ShaderPass(ColorCorrectionShader);
    composer.addPass(colorPass);

    // FXAA
    const fxaaPass = new ShaderPass(FXAAShader);
    fxaaPass.uniforms['resolution'].value.set(1 / window.innerWidth, 1 / window.innerHeight);
    composer.addPass(fxaaPass);

    // ============= CAMERA CONTROLS =============
    
    let mouseX = 0, mouseY = 0;
    const onMouseMove = (e: MouseEvent) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', onMouseMove);

    // ============= ANIMATION =============
    
    const clock = new THREE.Clock();

    const animate = () => {
      animRef.current = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.05);
      const time = clock.getElapsedTime();

      // Smooth camera follow mouse
      const targetX = mouseX * 1.5;
      const targetY = 0.5 - mouseY * 0.5;
      camera.position.x += (targetX - camera.position.x) * 0.02;
      camera.position.y += (targetY - camera.position.y) * 0.02;
      
      // Subtle camera sway
      camera.position.x += Math.sin(time * 0.3) * 0.02;
      camera.position.y += Math.cos(time * 0.2) * 0.01;
      
      camera.lookAt(0, 0, 0);

      // Update shaders
      sandMat.uniforms.uTime.value = time;
      waterMat.uniforms.uTime.value = time;
      waterMat.uniforms.uCameraPos.value.copy(camera.position);
      
      godRays.forEach(ray => {
        (ray.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
      });

      colorPass.uniforms['uTime'].value = time;

      // Update fish
      fishAIs.forEach(fish => fish.update(time, delta, fishAIs));

      // Update bubbles
      bubbleSystem.update(time, delta);

      // Update seaweed
      seaweeds.forEach(sw => sw.update(time));

      // Update anemones
      anemones.forEach(a => a.update(time));

      // Update floating particles
      const pArr = floatingParticles.geometry.attributes.position.array as Float32Array;
      for (let i = 0; i < particleCount; i++) {
        const i3 = i * 3;
        pArr[i3] += Math.sin(time * 0.3 + i * 0.1) * 0.0003;
        pArr[i3 + 1] += Math.sin(time * 0.2 + i * 0.15) * 0.0002;
        pArr[i3 + 2] += Math.cos(time * 0.25 + i * 0.12) * 0.0003;
      }
      floatingParticles.geometry.attributes.position.needsUpdate = true;

      // Animate lights
      spotLight.position.x = Math.sin(time * 0.4) * 1.5;
      spotLight.position.z = Math.cos(time * 0.3) * 1;
      blueLight.intensity = 2 + Math.sin(time * 1.5) * 0.5;

      // Render
      composer.render();
    };

    animate();

    // ============= RESIZE =============
    
    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      composer.setSize(window.innerWidth, window.innerHeight);
      fxaaPass.uniforms['resolution'].value.set(1 / window.innerWidth, 1 / window.innerHeight);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(animRef.current);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onMouseMove);
      renderer.dispose();
      composer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div style={{ width: '100vw', height: '100vh', position: 'relative', overflow: 'hidden', background: '#000' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <div style={{
        position: 'absolute',
        bottom: '20px',
        left: '50%',
        transform: 'translateX(-50%)',
        color: 'rgba(150,200,255,0.5)',
        fontFamily: "'SF Pro Display', system-ui, sans-serif",
        fontSize: '13px',
        letterSpacing: '2px',
        textTransform: 'uppercase',
        pointerEvents: 'none',
        textShadow: '0 0 20px rgba(0,100,200,0.5)',
      }}>
        Move mouse to explore
      </div>
    </div>
  );
}

export default App;
