import { useEffect, useRef } from 'react';
import * as THREE from 'three';

// ============= SHADERS =============

const waterVertexShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  uniform float uTime;
  
  void main() {
    vUv = uv;
    vec3 pos = position;
    // Water surface waves
    float wave1 = sin(pos.x * 2.0 + uTime * 1.5) * 0.02;
    float wave2 = sin(pos.y * 3.0 + uTime * 2.0) * 0.015;
    float wave3 = cos(pos.x * 1.5 + pos.y * 2.5 + uTime * 1.8) * 0.01;
    pos.z += wave1 + wave2 + wave3;
    
    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPosition = worldPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const waterFragmentShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  uniform float uTime;
  
  void main() {
    vec3 waterColor = vec3(0.0, 0.35, 0.55);
    vec3 deepColor = vec3(0.0, 0.1, 0.2);
    
    float depth = smoothstep(0.0, 1.0, 1.0 - vUv.y);
    vec3 color = mix(waterColor, deepColor, depth * 0.5);
    
    // Caustic-like pattern on surface
    float caustic = sin(vUv.x * 20.0 + uTime * 2.0) * sin(vUv.y * 20.0 + uTime * 1.5);
    caustic = pow(abs(caustic), 3.0) * 0.3;
    color += vec3(caustic * 0.5, caustic * 0.8, caustic);
    
    // Fresnel effect
    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    float fresnel = pow(1.0 - max(dot(viewDir, vNormal), 0.0), 3.0);
    color += vec3(0.1, 0.2, 0.3) * fresnel;
    
    float alpha = 0.35 + fresnel * 0.4;
    gl_FragColor = vec4(color, alpha);
  }
`;

const glassVertexShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const glassFragmentShader = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  uniform float uTime;
  
  void main() {
    float fresnel = pow(1.0 - max(dot(vViewDir, vNormal), 0.0), 4.0);
    
    vec3 glassColor = vec3(0.7, 0.85, 0.9);
    vec3 reflectionColor = vec3(0.3, 0.5, 0.7);
    
    vec3 color = mix(glassColor * 0.1, reflectionColor, fresnel * 0.6);
    
    // Subtle reflections
    float reflection = fresnel * 0.3;
    color += vec3(reflection);
    
    // Edge highlight
    float edge = 1.0 - smoothstep(0.0, 0.05, min(vUv.x, min(vUv.y, min(1.0-vUv.x, 1.0-vUv.y))));
    color += vec3(0.2, 0.3, 0.4) * edge;
    
    float alpha = 0.08 + fresnel * 0.35 + edge * 0.3;
    gl_FragColor = vec4(color, alpha);
  }
`;

const godRayVertexShader = `
  varying vec2 vUv;
  varying float vIntensity;
  uniform float uTime;
  
  void main() {
    vUv = uv;
    vIntensity = 1.0 - uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const godRayFragmentShader = `
  varying vec2 vUv;
  varying float vIntensity;
  uniform float uTime;
  
  void main() {
    float ray = smoothstep(0.3, 0.7, vUv.x) * smoothstep(0.7, 0.3, vUv.x);
    float fade = pow(vIntensity, 2.0);
    float flicker = 0.8 + 0.2 * sin(uTime * 2.0 + vUv.y * 5.0);
    
    vec3 color = vec3(0.4, 0.7, 0.9) * ray * fade * flicker;
    float alpha = ray * fade * 0.15 * flicker;
    
    gl_FragColor = vec4(color, alpha);
  }
`;

// ============= FISH CLASS =============

class Fish {
  mesh: THREE.Group;
  speed: number;
  turnSpeed: number;
  targetPosition: THREE.Vector3;
  bounds: { x: number; y: number; z: number };
  tailBone: THREE.Mesh;
  bodyMesh: THREE.Mesh;
  phase: number;
  swimFrequency: number;
  verticalPhase: number;

  constructor(color: THREE.Color, size: number, bounds: { x: number; y: number; z: number }) {
    this.mesh = new THREE.Group();
    this.speed = 0.3 + Math.random() * 0.5;
    this.turnSpeed = 0.02 + Math.random() * 0.02;
    this.phase = Math.random() * Math.PI * 2;
    this.swimFrequency = 3 + Math.random() * 2;
    this.verticalPhase = Math.random() * Math.PI * 2;
    this.bounds = bounds;

    // Body
    const bodyGeometry = new THREE.SphereGeometry(size, 16, 12);
    bodyGeometry.scale(2.0, 0.8, 0.7);
    const bodyMaterial = new THREE.MeshPhysicalMaterial({
      color: color,
      metalness: 0.3,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.5,
    });
    this.bodyMesh = new THREE.Mesh(bodyGeometry, bodyMaterial);
    this.mesh.add(this.bodyMesh);

    // Tail
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0);
    tailShape.quadraticCurveTo(size * 0.8, size * 0.6, size * 1.2, size * 0.8);
    tailShape.lineTo(size * 0.8, 0);
    tailShape.lineTo(size * 1.2, -size * 0.8);
    tailShape.quadraticCurveTo(size * 0.8, -size * 0.6, 0, 0);
    
    const tailGeometry = new THREE.ShapeGeometry(tailShape);
    const tailMaterial = new THREE.MeshPhysicalMaterial({
      color: color.clone().multiplyScalar(0.8),
      metalness: 0.2,
      roughness: 0.3,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    this.tailBone = new THREE.Mesh(tailGeometry, tailMaterial);
    this.tailBone.position.set(-size * 1.8, 0, 0);
    this.tailBone.rotation.y = Math.PI / 2;
    this.mesh.add(this.tailBone);

    // Dorsal fin
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(0, 0);
    dorsalShape.quadraticCurveTo(size * 0.3, size * 0.6, size * 0.8, size * 0.1);
    dorsalShape.lineTo(0, 0);
    const dorsalGeometry = new THREE.ShapeGeometry(dorsalShape);
    const dorsalMaterial = new THREE.MeshPhysicalMaterial({
      color: color.clone().multiplyScalar(0.7),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7,
    });
    const dorsalFin = new THREE.Mesh(dorsalGeometry, dorsalMaterial);
    dorsalFin.position.set(0, size * 0.6, 0);
    dorsalFin.rotation.y = Math.PI / 2;
    this.mesh.add(dorsalFin);

    // Eye
    const eyeGeometry = new THREE.SphereGeometry(size * 0.15, 8, 8);
    const eyeMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x111111,
      metalness: 0.8,
      roughness: 0.1,
    });
    const eyeL = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eyeL.position.set(size * 1.2, size * 0.2, size * 0.4);
    this.mesh.add(eyeL);
    const eyeR = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eyeR.position.set(size * 1.2, size * 0.2, -size * 0.4);
    this.mesh.add(eyeR);

    // Eye whites
    const eyeWhiteGeo = new THREE.SphereGeometry(size * 0.2, 8, 8);
    const eyeWhiteMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.3 });
    const eyeWhiteL = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
    eyeWhiteL.position.set(size * 1.1, size * 0.2, size * 0.38);
    this.mesh.add(eyeWhiteL);
    const eyeWhiteR = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
    eyeWhiteR.position.set(size * 1.1, size * 0.2, -size * 0.38);
    this.mesh.add(eyeWhiteR);

    // Pectoral fins
    const pectoralShape = new THREE.Shape();
    pectoralShape.moveTo(0, 0);
    pectoralShape.quadraticCurveTo(size * 0.4, -size * 0.3, size * 0.6, 0);
    pectoralShape.quadraticCurveTo(size * 0.3, size * 0.1, 0, 0);
    const pectoralGeo = new THREE.ShapeGeometry(pectoralShape);
    const pectoralMat = new THREE.MeshPhysicalMaterial({
      color: color.clone().multiplyScalar(0.9),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.6,
    });
    const pectoralL = new THREE.Mesh(pectoralGeo, pectoralMat);
    pectoralL.position.set(size * 0.5, -size * 0.3, size * 0.4);
    pectoralL.rotation.x = -0.5;
    this.mesh.add(pectoralL);
    const pectoralR = new THREE.Mesh(pectoralGeo, pectoralMat);
    pectoralR.position.set(size * 0.5, -size * 0.3, -size * 0.4);
    pectoralR.rotation.x = 0.5;
    this.mesh.add(pectoralR);

    // Random initial position
    this.targetPosition = new THREE.Vector3(
      (Math.random() - 0.5) * bounds.x * 0.8,
      (Math.random() - 0.5) * bounds.y * 0.6 + bounds.y * 0.3,
      (Math.random() - 0.5) * bounds.z * 0.8
    );
    this.mesh.position.copy(this.targetPosition);
  }

  update(time: number) {
    // Swimming motion
    this.phase += 0.05;
    
    // Tail wagging
    this.tailBone.rotation.y = Math.PI / 2 + Math.sin(time * this.swimFrequency + this.phase) * 0.4;

    // Body undulation
    this.bodyMesh.rotation.y = Math.sin(time * this.swimFrequency + this.phase) * 0.05;

    // Move towards target
    const direction = new THREE.Vector3().subVectors(this.targetPosition, this.mesh.position);
    const distance = direction.length();

    if (distance < 0.5) {
      // Pick new target
      this.targetPosition.set(
        (Math.random() - 0.5) * this.bounds.x * 0.8,
        Math.random() * this.bounds.y * 0.6 + this.bounds.y * 0.2,
        (Math.random() - 0.5) * this.bounds.z * 0.8
      );
    }

    direction.normalize();
    this.mesh.position.add(direction.multiplyScalar(this.speed * 0.02));

    // Vertical bobbing
    this.mesh.position.y += Math.sin(time * 1.5 + this.verticalPhase) * 0.002;

    // Face direction of movement
    const angle = Math.atan2(direction.z, direction.x);
    this.mesh.rotation.y = -angle + Math.PI / 2;

    // Slight body roll
    this.mesh.rotation.z = Math.sin(time * this.swimFrequency + this.phase) * 0.05;
  }
}

// ============= BUBBLE SYSTEM =============

class BubbleSystem {
  particles: THREE.Points;
  velocities: Float32Array;
  positions: Float32Array;
  sizes: Float32Array;
  count: number;
  bounds: { x: number; y: number; z: number };

  constructor(count: number, bounds: { x: number; y: number; z: number }) {
    this.count = count;
    this.bounds = bounds;
    
    const geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.resetBubble(i);
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));

    const material = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.05,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });

    this.particles = new THREE.Points(geometry, material);
  }

  resetBubble(i: number) {
    const i3 = i * 3;
    this.positions[i3] = (Math.random() - 0.5) * this.bounds.x * 0.6;
    this.positions[i3 + 1] = -this.bounds.y * 0.4;
    this.positions[i3 + 2] = (Math.random() - 0.5) * this.bounds.z * 0.6;
    
    this.velocities[i3] = (Math.random() - 0.5) * 0.002;
    this.velocities[i3 + 1] = 0.005 + Math.random() * 0.01;
    this.velocities[i3 + 2] = (Math.random() - 0.5) * 0.002;
    
    this.sizes[i] = 0.02 + Math.random() * 0.06;
  }

  update(time: number) {
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      
      // Rise up
      this.positions[i3] += this.velocities[i3] + Math.sin(time * 2 + i) * 0.001;
      this.positions[i3 + 1] += this.velocities[i3 + 1];
      this.positions[i3 + 2] += this.velocities[i3 + 2] + Math.cos(time * 2 + i) * 0.001;

      // Reset when reaching top
      if (this.positions[i3 + 1] > this.bounds.y * 0.45) {
        this.resetBubble(i);
      }
    }

    this.particles.geometry.attributes.position.needsUpdate = true;
  }
}

// ============= SEAWEED =============

class Seaweed {
  mesh: THREE.Group;
  segments: THREE.Mesh[];
  segmentCount: number;
  phase: number;
  swaySpeed: number;
  swayAmount: number;

  constructor(position: THREE.Vector3, height: number, color: THREE.Color) {
    this.mesh = new THREE.Group();
    this.segments = [];
    this.segmentCount = 8;
    this.phase = Math.random() * Math.PI * 2;
    this.swaySpeed = 0.5 + Math.random() * 0.5;
    this.swayAmount = 0.05 + Math.random() * 0.05;

    const segmentHeight = height / this.segmentCount;

    for (let i = 0; i < this.segmentCount; i++) {
      const width = 0.08 * (1 - i / this.segmentCount * 0.5);
      const geo = new THREE.PlaneGeometry(width, segmentHeight, 1, 4);
      const mat = new THREE.MeshPhysicalMaterial({
        color: color.clone().lerp(new THREE.Color(0x00ff44), i / this.segmentCount * 0.3),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
        roughness: 0.6,
      });
      const segment = new THREE.Mesh(geo, mat);
      segment.position.y = i * segmentHeight;
      this.segments.push(segment);
      this.mesh.add(segment);
    }

    this.mesh.position.copy(position);
  }

  update(time: number) {
    for (let i = 0; i < this.segments.length; i++) {
      const factor = (i + 1) / this.segmentCount;
      const sway = Math.sin(time * this.swaySpeed + this.phase + i * 0.3) * this.swayAmount * factor;
      this.segments[i].rotation.z = sway;
      this.segments[i].rotation.x = Math.sin(time * this.swaySpeed * 0.7 + this.phase + i * 0.2) * this.swayAmount * factor * 0.5;
    }
  }
}

// ============= MAIN APP =============

function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<number>(0);

  useEffect(() => {
    if (!containerRef.current) return;

    // Scene setup
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a1628);
    scene.fog = new THREE.FogExp2(0x0a2040, 0.08);

    const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 1, 6);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    containerRef.current.appendChild(renderer.domElement);

    // Tank dimensions
    const tankWidth = 6;
    const tankHeight = 4;
    const tankDepth = 4;
    const bounds = { x: tankWidth, y: tankHeight, z: tankDepth };

    // ============= LIGHTING =============
    
    // Main overhead light (sunlight through water)
    const mainLight = new THREE.DirectionalLight(0x88ccff, 2.0);
    mainLight.position.set(0, 5, 2);
    mainLight.castShadow = true;
    mainLight.shadow.mapSize.width = 2048;
    mainLight.shadow.mapSize.height = 2048;
    mainLight.shadow.camera.near = 0.5;
    mainLight.shadow.camera.far = 20;
    mainLight.shadow.camera.left = -5;
    mainLight.shadow.camera.right = 5;
    mainLight.shadow.camera.top = 5;
    mainLight.shadow.camera.bottom = -5;
    scene.add(mainLight);

    // Ambient light (water ambient)
    const ambientLight = new THREE.AmbientLight(0x1a3a5c, 0.8);
    scene.add(ambientLight);

    // Blue fill light
    const fillLight = new THREE.PointLight(0x4488cc, 1.5, 15);
    fillLight.position.set(-2, 2, 3);
    scene.add(fillLight);

    // Warm accent light
    const accentLight = new THREE.PointLight(0xffaa44, 0.5, 10);
    accentLight.position.set(2, -1, 2);
    scene.add(accentLight);

    // Caustic light (animated)
    const causticLight = new THREE.SpotLight(0x66aaff, 2, 20, Math.PI / 4, 0.5);
    causticLight.position.set(0, 5, 0);
    causticLight.target.position.set(0, -2, 0);
    scene.add(causticLight);
    scene.add(causticLight.target);

    // ============= GLASS TANK =============
    
    const glassMaterial = new THREE.ShaderMaterial({
      vertexShader: glassVertexShader,
      fragmentShader: glassFragmentShader,
      uniforms: {
        uTime: { value: 0 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Front glass
    const frontGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(tankWidth, tankHeight),
      glassMaterial.clone()
    );
    frontGlass.position.z = tankDepth / 2;
    scene.add(frontGlass);

    // Back glass
    const backGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(tankWidth, tankHeight),
      glassMaterial.clone()
    );
    backGlass.position.z = -tankDepth / 2;
    backGlass.rotation.y = Math.PI;
    scene.add(backGlass);

    // Left glass
    const leftGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(tankDepth, tankHeight),
      glassMaterial.clone()
    );
    leftGlass.position.x = -tankWidth / 2;
    leftGlass.rotation.y = Math.PI / 2;
    scene.add(leftGlass);

    // Right glass
    const rightGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(tankDepth, tankHeight),
      glassMaterial.clone()
    );
    rightGlass.position.x = tankWidth / 2;
    rightGlass.rotation.y = -Math.PI / 2;
    scene.add(rightGlass);

    // Tank frame (edges)
    const frameMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x1a1a2e,
      metalness: 0.9,
      roughness: 0.2,
    });
    
    const frameThickness = 0.08;
    const edges = [
      // Bottom edges
      { pos: [0, -tankHeight/2, tankDepth/2], scale: [tankWidth + frameThickness, frameThickness, frameThickness] },
      { pos: [0, -tankHeight/2, -tankDepth/2], scale: [tankWidth + frameThickness, frameThickness, frameThickness] },
      { pos: [-tankWidth/2, -tankHeight/2, 0], scale: [frameThickness, frameThickness, tankDepth + frameThickness] },
      { pos: [tankWidth/2, -tankHeight/2, 0], scale: [frameThickness, frameThickness, tankDepth + frameThickness] },
      // Top edges
      { pos: [0, tankHeight/2, tankDepth/2], scale: [tankWidth + frameThickness, frameThickness, frameThickness] },
      { pos: [0, tankHeight/2, -tankDepth/2], scale: [tankWidth + frameThickness, frameThickness, frameThickness] },
      { pos: [-tankWidth/2, tankHeight/2, 0], scale: [frameThickness, frameThickness, tankDepth + frameThickness] },
      { pos: [tankWidth/2, tankHeight/2, 0], scale: [frameThickness, frameThickness, tankDepth + frameThickness] },
      // Vertical edges
      { pos: [-tankWidth/2, 0, tankDepth/2], scale: [frameThickness, tankHeight, frameThickness] },
      { pos: [tankWidth/2, 0, tankDepth/2], scale: [frameThickness, tankHeight, frameThickness] },
      { pos: [-tankWidth/2, 0, -tankDepth/2], scale: [frameThickness, tankHeight, frameThickness] },
      { pos: [tankWidth/2, 0, -tankDepth/2], scale: [frameThickness, tankHeight, frameThickness] },
    ];

    edges.forEach(edge => {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mesh = new THREE.Mesh(geo, frameMaterial);
      mesh.position.set(edge.pos[0], edge.pos[1], edge.pos[2]);
      mesh.scale.set(edge.scale[0], edge.scale[1], edge.scale[2]);
      mesh.castShadow = true;
      scene.add(mesh);
    });

    // ============= SAND BOTTOM =============
    
    const sandGeometry = new THREE.PlaneGeometry(tankWidth - 0.2, tankDepth - 0.2, 64, 64);
    const sandPositions = sandGeometry.attributes.position;
    for (let i = 0; i < sandPositions.count; i++) {
      const x = sandPositions.getX(i);
      const y = sandPositions.getY(i);
      sandPositions.setZ(i, 
        Math.sin(x * 3) * 0.02 + 
        Math.cos(y * 4) * 0.015 + 
        Math.random() * 0.01
      );
    }
    sandGeometry.computeVertexNormals();
    
    const sandMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xd4a574,
      roughness: 0.9,
      metalness: 0.0,
    });
    const sand = new THREE.Mesh(sandGeometry, sandMaterial);
    sand.rotation.x = -Math.PI / 2;
    sand.position.y = -tankHeight / 2 + 0.1;
    sand.receiveShadow = true;
    scene.add(sand);

    // ============= ROCKS =============
    
    const rockMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x4a4a4a,
      roughness: 0.8,
      metalness: 0.1,
    });

    for (let i = 0; i < 8; i++) {
      const rockGeo = new THREE.DodecahedronGeometry(0.15 + Math.random() * 0.3, 1);
      // Deform rock
      const rockPositions = rockGeo.attributes.position;
      for (let j = 0; j < rockPositions.count; j++) {
        rockPositions.setX(j, rockPositions.getX(j) * (0.7 + Math.random() * 0.6));
        rockPositions.setY(j, rockPositions.getY(j) * (0.5 + Math.random() * 0.5));
        rockPositions.setZ(j, rockPositions.getZ(j) * (0.7 + Math.random() * 0.6));
      }
      rockGeo.computeVertexNormals();
      
      const rock = new THREE.Mesh(rockGeo, rockMaterial.clone());
      rock.material.color.setHSL(0.05 + Math.random() * 0.1, 0.1 + Math.random() * 0.2, 0.2 + Math.random() * 0.2);
      rock.position.set(
        (Math.random() - 0.5) * (tankWidth - 1),
        -tankHeight / 2 + 0.2 + Math.random() * 0.1,
        (Math.random() - 0.5) * (tankDepth - 1)
      );
      rock.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      rock.castShadow = true;
      rock.receiveShadow = true;
      scene.add(rock);
    }

    // ============= SEAWEED =============
    
    const seaweeds: Seaweed[] = [];
    const seaweedColors = [
      new THREE.Color(0x1a6b1a),
      new THREE.Color(0x2d8b2d),
      new THREE.Color(0x0d5b0d),
      new THREE.Color(0x3a9b3a),
      new THREE.Color(0x1a7b4a),
    ];

    for (let i = 0; i < 12; i++) {
      const color = seaweedColors[Math.floor(Math.random() * seaweedColors.length)];
      const height = 0.8 + Math.random() * 1.5;
      const pos = new THREE.Vector3(
        (Math.random() - 0.5) * (tankWidth - 1),
        -tankHeight / 2 + 0.15,
        (Math.random() - 0.5) * (tankDepth - 0.5)
      );
      const seaweed = new Seaweed(pos, height, color);
      seaweeds.push(seaweed);
      scene.add(seaweed.mesh);
    }

    // ============= CORAL =============
    
    for (let i = 0; i < 5; i++) {
      const coralGroup = new THREE.Group();
      const coralColor = new THREE.Color().setHSL(Math.random() * 0.1 + 0.95, 0.8, 0.5);
      
      // Branch coral
      const branches = 3 + Math.floor(Math.random() * 4);
      for (let b = 0; b < branches; b++) {
        const height = 0.3 + Math.random() * 0.5;
        const geo = new THREE.CylinderGeometry(0.02, 0.05, height, 8);
        const mat = new THREE.MeshPhysicalMaterial({
          color: coralColor,
          roughness: 0.7,
          metalness: 0.0,
        });
        const branch = new THREE.Mesh(geo, mat);
        branch.position.set(
          (Math.random() - 0.5) * 0.2,
          height / 2,
          (Math.random() - 0.5) * 0.2
        );
        branch.rotation.x = (Math.random() - 0.5) * 0.4;
        branch.rotation.z = (Math.random() - 0.5) * 0.4;
        
        // Tips
        const tipGeo = new THREE.SphereGeometry(0.04, 8, 8);
        const tip = new THREE.Mesh(tipGeo, mat);
        tip.position.y = height / 2;
        branch.add(tip);
        
        coralGroup.add(branch);
      }
      
      coralGroup.position.set(
        (Math.random() - 0.5) * (tankWidth - 1.5),
        -tankHeight / 2 + 0.15,
        (Math.random() - 0.5) * (tankDepth - 1)
      );
      scene.add(coralGroup);
    }

    // ============= WATER SURFACE =============
    
    const waterGeometry = new THREE.PlaneGeometry(tankWidth - 0.1, tankDepth - 0.1, 64, 64);
    const waterMaterial = new THREE.ShaderMaterial({
      vertexShader: waterVertexShader,
      fragmentShader: waterFragmentShader,
      uniforms: {
        uTime: { value: 0 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const waterSurface = new THREE.Mesh(waterGeometry, waterMaterial);
    waterSurface.rotation.x = -Math.PI / 2;
    waterSurface.position.y = tankHeight / 2 - 0.15;
    scene.add(waterSurface);

    // ============= GOD RAYS =============
    
    const godRays: THREE.Mesh[] = [];
    for (let i = 0; i < 5; i++) {
      const rayGeo = new THREE.PlaneGeometry(0.3 + Math.random() * 0.5, tankHeight * 0.9);
      const rayMat = new THREE.ShaderMaterial({
        vertexShader: godRayVertexShader,
        fragmentShader: godRayFragmentShader,
        uniforms: {
          uTime: { value: 0 },
        },
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ray = new THREE.Mesh(rayGeo, rayMat);
      ray.position.set(
        (Math.random() - 0.5) * tankWidth * 0.7,
        0,
        (Math.random() - 0.5) * tankDepth * 0.3
      );
      ray.rotation.y = Math.random() * Math.PI;
      ray.rotation.z = (Math.random() - 0.5) * 0.2;
      godRays.push(ray);
      scene.add(ray);
    }

    // ============= FISH =============
    
    const fishes: Fish[] = [];
    const fishColors = [
      new THREE.Color(0xff6633), // Clownfish orange
      new THREE.Color(0x3366ff), // Blue tang
      new THREE.Color(0xffcc00), // Yellow tang
      new THREE.Color(0xff3366), // Pink
      new THREE.Color(0x33ccff), // Light blue
      new THREE.Color(0xff9900), // Goldfish
      new THREE.Color(0x9933ff), // Purple
      new THREE.Color(0x00cc66), // Green
    ];

    for (let i = 0; i < 10; i++) {
      const color = fishColors[i % fishColors.length];
      const size = 0.1 + Math.random() * 0.15;
      const fish = new Fish(color, size, bounds);
      fishes.push(fish);
      scene.add(fish.mesh);
    }

    // ============= BUBBLES =============
    
    const bubbleSystem = new BubbleSystem(80, bounds);
    scene.add(bubbleSystem.particles);

    // ============= FLOATING PARTICLES (debris) =============
    
    const particleCount = 200;
    const particleGeo = new THREE.BufferGeometry();
    const particlePositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      particlePositions[i * 3] = (Math.random() - 0.5) * tankWidth * 0.9;
      particlePositions[i * 3 + 1] = (Math.random() - 0.5) * tankHeight * 0.8;
      particlePositions[i * 3 + 2] = (Math.random() - 0.5) * tankDepth * 0.9;
    }
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: 0xaaccdd,
      size: 0.015,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    scene.add(particles);

    // ============= CAMERA CONTROLS (simple orbit) =============
    
    let mouseX = 0;
    let mouseY = 0;
    let targetCameraX = 0;
    let targetCameraY = 1;

    const handleMouseMove = (e: MouseEvent) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('mousemove', handleMouseMove);

    // ============= ANIMATION LOOP =============
    
    const clock = new THREE.Clock();

    const animate = () => {
      animationRef.current = requestAnimationFrame(animate);
      const time = clock.getElapsedTime();

      // Update camera with smooth follow
      targetCameraX = mouseX * 2;
      targetCameraY = 1 - mouseY * 0.5;
      camera.position.x += (targetCameraX - camera.position.x) * 0.02;
      camera.position.y += (targetCameraY - camera.position.y) * 0.02;
      camera.lookAt(0, 0, 0);

      // Update water
      waterMaterial.uniforms.uTime.value = time;

      // Update god rays
      godRays.forEach((ray, i) => {
        (ray.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
        ray.position.x += Math.sin(time * 0.3 + i) * 0.001;
      });

      // Update fish
      fishes.forEach(fish => fish.update(time));

      // Update bubbles
      bubbleSystem.update(time);

      // Update seaweed
      seaweeds.forEach(seaweed => seaweed.update(time));

      // Animate floating particles
      const pPositions = particles.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < particleCount; i++) {
        const i3 = i * 3;
        pPositions.array[i3] += Math.sin(time * 0.5 + i * 0.1) * 0.0005;
        pPositions.array[i3 + 1] += Math.sin(time * 0.3 + i * 0.2) * 0.0003;
        pPositions.array[i3 + 2] += Math.cos(time * 0.4 + i * 0.15) * 0.0005;
      }
      pPositions.needsUpdate = true;

      // Animate caustic light
      causticLight.position.x = Math.sin(time * 0.5) * 2;
      causticLight.position.z = Math.cos(time * 0.7) * 1;

      // Animate fill light
      fillLight.intensity = 1.5 + Math.sin(time * 1.5) * 0.3;

      renderer.render(scene, camera);
    };

    animate();

    // ============= RESIZE =============
    
    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    // Cleanup
    return () => {
      cancelAnimationFrame(animationRef.current);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('mousemove', handleMouseMove);
      renderer.dispose();
      containerRef.current?.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <div style={{
        position: 'absolute',
        bottom: '20px',
        left: '50%',
        transform: 'translateX(-50%)',
        color: 'rgba(255,255,255,0.6)',
        fontFamily: 'system-ui, sans-serif',
        fontSize: '14px',
        textAlign: 'center',
        pointerEvents: 'none',
        textShadow: '0 0 10px rgba(0,100,200,0.5)',
      }}>
        🐠 Move your mouse to look around
      </div>
    </div>
  );
}

export default App;
