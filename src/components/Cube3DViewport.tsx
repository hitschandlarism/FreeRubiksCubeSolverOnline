import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { coordToFaceIndex, faceIndexToCoord, parseMove } from '../cube/engine';
import { COLOR_META, CubeSize, CubeState, FaceId, StickerColor } from '../cube/types';

export interface Cube3DHandle {
  animateMove: (move: string, durationMs?: number) => Promise<void>;
  resetCamera: () => void;
  focusFace: (face: FaceId) => void;
}

interface Cube3DViewportProps {
  state: CubeState;
  size: CubeSize;
  showLabels?: boolean;
  paintMode?: boolean;
  activePaintColor?: StickerColor;
  onStickerPaint?: (face: FaceId, idx: number, color: StickerColor) => void;
  highlightMove?: string | null;
  className?: string;
}

const FACE_NORMALS: Record<FaceId, THREE.Vector3> = {
  U: new THREE.Vector3(0, 1, 0),
  D: new THREE.Vector3(0, -1, 0),
  F: new THREE.Vector3(0, 0, 1),
  B: new THREE.Vector3(0, 0, -1),
  R: new THREE.Vector3(1, 0, 0),
  L: new THREE.Vector3(-1, 0, 0),
};

const CAMERA_PRESETS: Record<FaceId | 'default', THREE.Vector3> = {
  default: new THREE.Vector3(5.2, 4.1, 5.6),
  U: new THREE.Vector3(0.1, 7.6, 2.2),
  D: new THREE.Vector3(0.1, -7.6, 2.2),
  F: new THREE.Vector3(0.8, 1.4, 7.5),
  B: new THREE.Vector3(-0.8, 1.4, -7.5),
  R: new THREE.Vector3(7.5, 1.4, 0.8),
  L: new THREE.Vector3(-7.5, 1.4, 0.8),
};

const _targetVec = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createStickerLabelTexture(color: StickerColor, showLabel: boolean, maxAniso: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const meta = COLOR_META[color];

  ctx.fillStyle = meta.hex;
  ctx.fillRect(0, 0, size, size);

  // Subtle satin center vignette for realistic molded tile appearance
  const grad = ctx.createRadialGradient(size * 0.42, size * 0.36, 6, size * 0.5, size * 0.5, size * 0.72);
  grad.addColorStop(0, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  if (showLabel) {
    ctx.fillStyle = color === 'W' ? 'rgba(15,23,42,0.52)' : color === 'Y' ? 'rgba(66,32,6,0.58)' : 'rgba(255,255,255,0.82)';
    ctx.font = '700 42px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.label, size / 2, size / 2 + 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, maxAniso || 1);
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 16, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(17, 24, 39, 0.24)');
  g.addColorStop(0.52, 'rgba(17, 24, 39, 0.08)');
  g.addColorStop(1, 'rgba(17, 24, 39, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface CubieEntry {
  group: THREE.Group;
  coord: [number, number, number];
  stickers: { mesh: THREE.Mesh; face: FaceId; idx: number }[];
}

export const Cube3DViewport = forwardRef<Cube3DHandle, Cube3DViewportProps>(function Cube3DViewport(
  {
    state,
    size,
    showLabels = false,
    paintMode = false,
    activePaintColor = 'W',
    onStickerPaint,
    highlightMove = null,
    className = '',
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const propsRef = useRef({ state, size, showLabels, paintMode, activePaintColor, onStickerPaint, highlightMove });
  propsRef.current = { state, size, showLabels, paintMode, activePaintColor, onStickerPaint, highlightMove };

  const sceneApiRef = useRef<{
    rebuildCube: (s: CubeState, labels: boolean) => void;
    syncColors: (s: CubeState, labels: boolean) => void;
    animateMove: (move: string, durationMs?: number) => Promise<void>;
    resetCamera: () => void;
    focusFace: (face: FaceId) => void;
    requestRender: () => void;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    animateMove: (move: string, durationMs = 260) => {
      if (!sceneApiRef.current) return Promise.resolve();
      return sceneApiRef.current.animateMove(move, durationMs);
    },
    resetCamera: () => {
      sceneApiRef.current?.resetCamera();
    },
    focusFace: (face: FaceId) => {
      sceneApiRef.current?.focusFace(face);
    },
  }));

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 480;

    const scene = new THREE.Scene();
    scene.background = null;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    camera.position.copy(CAMERA_PRESETS.default);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Studio environment reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    // 3-point balanced warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xf1f5f9, 0xcbd5e1, 0.92);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.55);
    keyLight.position.set(7.5, 11, 8.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.camera.left = -4.5;
    keyLight.shadow.camera.right = 4.5;
    keyLight.shadow.camera.top = 4.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.72);
    rimLight.position.set(-7, 4, -8);
    scene.add(rimLight);

    const bottomFill = new THREE.DirectionalLight(0xe2e8f0, 0.38);
    bottomFill.position.set(0, -6, 3);
    scene.add(bottomFill);

    // Subtle grounded contact shadow beneath cube
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(5.6, 5.6);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -2.35;
    scene.add(shadowPlane);

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 4.2;
    controls.maxDistance = 12.5;
    controls.target.set(0, 0, 0);

    // Cube hierarchy
    const cubeRoot = new THREE.Group();
    scene.add(cubeRoot);

    const pivotGroup = new THREE.Group();
    cubeRoot.add(pivotGroup);

    // Shared material cache
    const bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0x181b22,
      roughness: 0.68,
      metalness: 0.06,
    });

    const coreMaterial = new THREE.MeshStandardMaterial({
      color: 0x2a2f3a,
      roughness: 0.45,
      metalness: 0.25,
    });

    // Directional 3D ring arrow showing the exact rotation direction of the next move
    const highlightArrowGroup = new THREE.Group();
    highlightArrowGroup.visible = false;
    cubeRoot.add(highlightArrowGroup);

    const ringRadius = 1.98;
    const arcSpan = Math.PI * 0.72;
    const arcTube = 0.052;
    const highlightArrowMat = new THREE.MeshBasicMaterial({
      color: 0x1d4ed8,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const highlightGlowMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const arrowArcGeo = new THREE.TorusGeometry(ringRadius, arcTube, 12, 48, arcSpan);
    const arrowGlowGeo = new THREE.TorusGeometry(ringRadius, arcTube * 1.95, 10, 48, Math.PI * 2);
    const arrowConeGeo = new THREE.ConeGeometry(0.145, 0.34, 18);

    const glowRingMesh = new THREE.Mesh(arrowGlowGeo, highlightGlowMat);
    highlightArrowGroup.add(glowRingMesh);

    const arcPairs: {
      arc: THREE.Mesh;
      cone: THREE.Mesh;
      secondCone: THREE.Mesh;
      baseAngle: number;
    }[] = [];

    for (const baseAngle of [0, Math.PI]) {
      const arc = new THREE.Mesh(arrowArcGeo, highlightArrowMat);
      const cone = new THREE.Mesh(arrowConeGeo, highlightArrowMat);
      const secondCone = new THREE.Mesh(arrowConeGeo, highlightArrowMat);
      highlightArrowGroup.add(arc, cone, secondCone);
      arcPairs.push({ arc, cone, secondCone, baseAngle });
    }

    function updateHighlightArrow() {
      const hl = propsRef.current.highlightMove;
      if (!hl || activeAnim) {
        highlightArrowGroup.visible = false;
        return;
      }
      try {
        const info = parseMove(hl);
        const n = FACE_NORMALS[info.face];
        const isCCW = info.turns === 3;
        const isDouble = info.turns === 2;
        const offsetDist = propsRef.current.size === 2 ? 1.12 : 1.56;

        highlightArrowGroup.visible = true;
        highlightArrowGroup.scale.setScalar(propsRef.current.size === 2 ? 0.8 : 1);
        highlightArrowGroup.position.copy(n).multiplyScalar(offsetDist);
        highlightArrowGroup.lookAt(n.x * 5, n.y * 5, n.z * 5);

        for (const pair of arcPairs) {
          const tipAngle = pair.baseAngle + Math.PI * 0.45;
          // Arc connects cleanly to the trailing side of the arrowhead
          pair.arc.rotation.z = isCCW ? tipAngle - arcSpan : tipAngle;

          // Default ConeGeometry tip points +Y; tangent at angle θ is (-sin θ, cos θ) for CCW
          const coneRot = isCCW ? tipAngle : tipAngle + Math.PI;
          pair.cone.position.set(
            Math.cos(tipAngle) * ringRadius,
            Math.sin(tipAngle) * ringRadius,
            0
          );
          pair.cone.rotation.set(0, 0, coneRot);

          // Show a second trailing chevron cone on 180° half-turns (R2, U2, F2, ...)
          pair.secondCone.visible = isDouble;
          if (isDouble) {
            const trailAngle = tipAngle + 0.22; // trailing clockwise behind tipAngle
            pair.secondCone.position.set(
              Math.cos(trailAngle) * ringRadius,
              Math.sin(trailAngle) * ringRadius,
              0
            );
            pair.secondCone.rotation.set(0, 0, trailAngle + Math.PI);
          }
        }
      } catch {
        highlightArrowGroup.visible = false;
      }
    }

    const stickerMatCache = new Map<string, THREE.MeshPhysicalMaterial>();
    const stickerTexCache = new Map<string, THREE.CanvasTexture>();

    const getStickerMat = (color: StickerColor, labels: boolean) => {
      const key = `${color}:${labels ? '1' : '0'}`;
      let mat = stickerMatCache.get(key);
      if (!mat) {
        let tex = stickerTexCache.get(key);
        if (!tex) {
          tex = createStickerLabelTexture(color, labels, maxAniso);
          stickerTexCache.set(key, tex);
        }
        mat = new THREE.MeshPhysicalMaterial({
          map: tex,
          roughness: color === 'W' ? 0.22 : 0.24,
          metalness: 0.02,
          clearcoat: 0.36,
          clearcoatRoughness: 0.22,
        });
        stickerMatCache.set(key, mat);
      }
      return mat;
    };

    let cubies: CubieEntry[] = [];
    let clickableMeshes: THREE.Mesh[] = [];
    let coreMesh: THREE.Mesh | null = null;
    let bodyGeo: RoundedBoxGeometry | null = null;
    let stickerGeo: RoundedBoxGeometry | null = null;
    let coreGeo: THREE.SphereGeometry | null = null;
    let builtSize: CubeSize | null = null;

    // Animation state
    let activeAnim: {
      face: FaceId;
      axis: THREE.Vector3;
      targetAngle: number;
      startTime: number;
      durationMs: number;
      members: CubieEntry[];
      resolve: () => void;
    } | null = null;

    let cameraTargetPos: THREE.Vector3 | null = null;
    let lastTime = performance.now();

    // Coalesced on-demand renderer with software WebGL pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || !gl.fenceSync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        let needsMore = false;

        // Smooth camera preset transition
        if (cameraTargetPos) {
          const factor = 1 - Math.exp(-7 * Math.max(delta, 0.016));
          camera.position.lerp(cameraTargetPos, factor);
          if (camera.position.distanceTo(cameraTargetPos) < 0.03) {
            camera.position.copy(cameraTargetPos);
            cameraTargetPos = null;
          } else {
            needsMore = true;
          }
        }

        // Layer rotation animation
        if (activeAnim) {
          const elapsed = now - activeAnim.startTime;
          const t = Math.min(1, elapsed / activeAnim.durationMs);
          // Smooth cubic ease-out
          const eased = 1 - Math.pow(1 - t, 3);
          const angle = activeAnim.targetAngle * eased;
          pivotGroup.setRotationFromAxisAngle(activeAnim.axis, angle);

          if (t >= 1) {
            const finished = activeAnim;
            activeAnim = null;
            // Re-parent cubies back to cubeRoot at exact rest transforms
            for (const m of finished.members) {
              cubeRoot.add(m.group);
            }
            pivotGroup.rotation.set(0, 0, 0);
            pivotGroup.updateMatrixWorld(true);
            positionCubies(propsRef.current.state.size);
            finished.resolve();
          }
          needsMore = true;
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMore) requestRender();
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    function positionCubies(n: CubeSize) {
      const pitch = n === 2 ? 1.24 : 1.0;
      const half = (n - 1) / 2;
      for (const c of cubies) {
        c.group.position.set(
          (c.coord[0] - half) * pitch,
          (c.coord[1] - half) * pitch,
          (c.coord[2] - half) * pitch
        );
        c.group.rotation.set(0, 0, 0);
        c.group.updateMatrix();
      }
    }

    function clearCube() {
      for (const c of cubies) {
        cubeRoot.remove(c.group);
        pivotGroup.remove(c.group);
      }
      cubies = [];
      clickableMeshes = [];
      if (coreMesh) {
        cubeRoot.remove(coreMesh);
        coreMesh = null;
      }
      bodyGeo?.dispose();
      stickerGeo?.dispose();
      coreGeo?.dispose();
      bodyGeo = null;
      stickerGeo = null;
      coreGeo = null;
    }

    function rebuildCube(cubeState: CubeState, labels: boolean) {
      const n = cubeState.size;
      clearCube();
      builtSize = n;

      const pitch = n === 2 ? 1.24 : 1.0;
      const bodySize = n === 2 ? 1.19 : 0.96;
      const tileSize = n === 2 ? 1.03 : 0.83;
      const tileDepth = 0.05;
      const half = (n - 1) / 2;

      bodyGeo = new RoundedBoxGeometry(bodySize, bodySize, bodySize, 3, n === 2 ? 0.14 : 0.11);
      stickerGeo = new RoundedBoxGeometry(tileSize, tileSize, tileDepth, 2, 0.02);
      coreGeo = new THREE.SphereGeometry(n === 2 ? 0.86 : 1.12, 24, 24);
      coreMesh = new THREE.Mesh(coreGeo, coreMaterial);
      cubeRoot.add(coreMesh);

      const m = n - 1;
      for (let x = 0; x < n; x++) {
        for (let y = 0; y < n; y++) {
          for (let z = 0; z < n; z++) {
            // Skip invisible interior core cubie on 3x3
            if (n === 3 && x === 1 && y === 1 && z === 1) continue;

            const group = new THREE.Group();
            group.position.set((x - half) * pitch, (y - half) * pitch, (z - half) * pitch);

            const bodyMesh = new THREE.Mesh(bodyGeo, bodyMaterial);
            bodyMesh.castShadow = !isSoftwareGl;
            bodyMesh.receiveShadow = !isSoftwareGl;
            group.add(bodyMesh);

            const stickers: { mesh: THREE.Mesh; face: FaceId; idx: number }[] = [];
            const offset = bodySize / 2 + 0.008;

            const addSticker = (face: FaceId, rx: number, ry: number, px: number, py: number, pz: number) => {
              const idx = coordToFaceIndex(n, face, x, y, z);
              const col = cubeState.faces[face][idx];
              const sm = new THREE.Mesh(stickerGeo!, getStickerMat(col, labels));
              sm.position.set(px, py, pz);
              sm.rotation.set(rx, ry, 0);
              sm.userData = { face, idx };
              sm.layers.enable(1);
              group.add(sm);
              stickers.push({ mesh: sm, face, idx });
              clickableMeshes.push(sm);
            };

            if (y === m) addSticker('U', -Math.PI / 2, 0, 0, offset, 0);
            if (y === 0) addSticker('D', Math.PI / 2, 0, 0, -offset, 0);
            if (z === m) addSticker('F', 0, 0, 0, 0, offset);
            if (z === 0) addSticker('B', 0, Math.PI, 0, 0, -offset);
            if (x === m) addSticker('R', 0, Math.PI / 2, offset, 0, 0);
            if (x === 0) addSticker('L', 0, -Math.PI / 2, -offset, 0, 0);

            cubeRoot.add(group);
            cubies.push({ group, coord: [x, y, z], stickers });
          }
        }
      }
      updateHighlightArrow();
      requestRender();
    }

    function syncColors(cubeState: CubeState, labels: boolean) {
      if (builtSize !== cubeState.size) {
        rebuildCube(cubeState, labels);
        return;
      }
      for (const c of cubies) {
        for (const s of c.stickers) {
          const color = cubeState.faces[s.face][s.idx];
          const mat = getStickerMat(color, labels);
          if (s.mesh.material !== mat) {
            s.mesh.material = mat;
          }
        }
      }
      updateHighlightArrow();
      requestRender();
    }

    function animateMove(move: string, durationMs = 260): Promise<void> {
      return new Promise((resolve) => {
        if (activeAnim) {
          // Immediately complete previous anim if rapid-firing
          const prev = activeAnim;
          activeAnim = null;
          for (const m of prev.members) cubeRoot.add(m.group);
          pivotGroup.rotation.set(0, 0, 0);
          positionCubies(propsRef.current.state.size);
          syncColors(propsRef.current.state, propsRef.current.showLabels);
          prev.resolve();
        }

        const info = parseMove(move);
        const n = propsRef.current.state.size;
        const mMax = n - 1;
        const members = cubies.filter((c) => {
          const [cx, cy, cz] = c.coord;
          switch (info.face) {
            case 'U': return cy === mMax;
            case 'D': return cy === 0;
            case 'F': return cz === mMax;
            case 'B': return cz === 0;
            case 'R': return cx === mMax;
            case 'L': return cx === 0;
          }
        });

        // Clockwise when looking straight at face = -90° around outward face normal
        const turnsSigned = info.turns === 1 ? -1 : info.turns === 3 ? 1 : -2;
        const targetAngle = (Math.PI / 2) * turnsSigned;
        const axis = FACE_NORMALS[info.face];

        pivotGroup.rotation.set(0, 0, 0);
        for (const member of members) {
          pivotGroup.add(member.group);
        }

        highlightArrowGroup.visible = false;
        activeAnim = {
          face: info.face,
          axis,
          targetAngle,
          startTime: performance.now(),
          durationMs: info.turns === 2 ? durationMs * 1.25 : durationMs,
          members,
          resolve,
        };
        requestRender();
      });
    }

    function resetCamera() {
      cameraTargetPos = CAMERA_PRESETS.default.clone();
      controls.target.set(0, 0, 0);
      requestRender();
    }

    function focusFace(face: FaceId) {
      cameraTargetPos = CAMERA_PRESETS[face].clone();
      controls.target.set(0, 0, 0);
      requestRender();
    }

    // Cancel scripted camera transition when user interacts
    const onControlStart = () => {
      cameraTargetPos = null;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    // Raycast click handler for 3D sticker painting
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!propsRef.current.paintMode || !propsRef.current.onStickerPaint) return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 6) return; // drag orbit, not a click

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0].object;
        const { face, idx } = hit.userData as { face: FaceId; idx: number };
        // Lock center sticker on 3x3 unless user explicitly changes it via net
        const n = propsRef.current.state.size;
        if (n === 3 && idx === 4) return;
        propsRef.current.onStickerPaint(face, idx, propsRef.current.activePaintColor);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // WebGL context loss/restore guards
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Resize observer
    const ro = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    // Build initial cube
    rebuildCube(propsRef.current.state, propsRef.current.showLabels);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    sceneApiRef.current = {
      rebuildCube,
      syncColors,
      animateMove,
      resetCamera,
      focusFace,
      requestRender,
    };

    // Keep unused import guard satisfied
    void faceIndexToCoord;
    void _targetVec;

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      clearCube();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      arrowArcGeo.dispose();
      arrowGlowGeo.dispose();
      arrowConeGeo.dispose();
      highlightArrowMat.dispose();
      highlightGlowMat.dispose();
      bodyMaterial.dispose();
      coreMaterial.dispose();
      stickerMatCache.forEach((m) => m.dispose());
      stickerTexCache.forEach((t) => t.dispose());
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneApiRef.current = null;
    };
  }, []);

  // Sync cube state / size / label toggles without remounting WebGL
  useEffect(() => {
    sceneApiRef.current?.syncColors(state, showLabels);
  }, [state, size, showLabels, highlightMove]);

  return (
    <div className={`relative w-full h-full overflow-hidden cube-stage-bg select-none ${className}`}>
      <div
        ref={mountRef}
        className={`w-full h-full ${paintMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
        aria-label={`Interactive 3D ${size}×${size} Rubik's cube viewport`}
      />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#F5F6F8] text-[#111318] p-6 text-center">
          <div>
            <p className="font-semibold text-base">3D viewport paused</p>
            <p className="text-sm text-[#5B6270] mt-1">
              Graphics context was reset. Use the 2D Cube Net or refresh to restore 3D view.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});
