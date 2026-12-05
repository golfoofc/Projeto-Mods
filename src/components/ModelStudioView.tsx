import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Box,
  Camera,
  Download,
  Eye,
  Grid,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { AddonProject, BedrockGeometryModel, ProjectFile } from '../types/addon';
import {
  collectAllUvRects,
  createBlockGeometry,
  createDefaultEntityGeometry,
  createDolphinGeometry,
  createItemSpriteGeometry,
  createSpawnEggGeometry,
  detectTextureCategory,
  parseBedrockGeometry,
  type TextureCategory,
} from '../utils/bedrockGeometry';
import { createSpawnEggPngBase64 } from '../utils/pngHelper';
import { normalizeProjectPath } from '../utils/pathUtils';
import { postJson } from '../utils/apiClient';
import {
  renderShowcasePackIcon,
  SCENERY_OPTIONS,
  type SceneryTheme,
} from '../utils/packIconRenderer';
import { CustomSelect } from './common/CustomSelect';

interface ModelStudioViewProps {
  project: AddonProject | null;
  activeModel?: string;
  allowFallback?: boolean;
  lowPerformanceMode: boolean;
  initialFilePath?: string | null;
  onSaveFile: (path: string, file: ProjectFile) => void;
}

export { detectTextureCategory, type TextureCategory };

export const VIRTUAL_SPAWN_EGG = 'virtual:spawn_egg';
export const VIRTUAL_FULL_BLOCK = 'virtual:full_block';
export const VIRTUAL_ITEM_SPRITE = 'virtual:item_sprite';
export const VIRTUAL_DOLPHIN = 'virtual:dolphin';

function detectSoftwareWebGL(): boolean {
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

function createStandardBlockBoxGeometry(size = 1): THREE.BoxGeometry {
  const geom = new THREE.BoxGeometry(size, size, size);
  const uvAttr = geom.attributes.uv;
  for (let f = 0; f < 6; f++) {
    const base = f * 4;
    uvAttr.setXY(base + 0, 0, 1);
    uvAttr.setXY(base + 1, 1, 1);
    uvAttr.setXY(base + 2, 0, 0);
    uvAttr.setXY(base + 3, 1, 0);
  }
  uvAttr.needsUpdate = true;
  return geom;
}

function createVoxelItemMesh(img: HTMLImageElement, castShadow = true): THREE.Mesh {
  const w = img.naturalWidth || img.width || 16;
  const h = img.naturalHeight || img.height || 16;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.Mesh();
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const thickness = 1 / 16;
  const halfT = thickness / 2;
  const pixelSize = 1 / Math.max(w, h);

  const getAlpha = (px: number, py: number): number => {
    if (px < 0 || px >= w || py < 0 || py >= h) return 0;
    return data[(py * w + px) * 4 + 3];
  };

  const addQuad = (
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    p4: [number, number, number],
    norm: [number, number, number],
    col: [number, number, number],
  ) => {
    positions.push(...p1, ...p2, ...p3);
    normals.push(...norm, ...norm, ...norm);
    colors.push(...col, ...col, ...col);

    positions.push(...p1, ...p3, ...p4);
    normals.push(...norm, ...norm, ...norm);
    colors.push(...col, ...col, ...col);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      if (a < 20) continue;

      const r = data[idx] / 255;
      const g = data[idx + 1] / 255;
      const b = data[idx + 2] / 255;
      const col: [number, number, number] = [r, g, b];

      const x0 = (x - w / 2) * pixelSize;
      const x1 = x0 + pixelSize;
      const y1 = (h / 2 - y) * pixelSize + 0.6;
      const y0 = y1 - pixelSize;

      // Front face (+Z)
      addQuad([x0, y0, halfT], [x1, y0, halfT], [x1, y1, halfT], [x0, y1, halfT], [0, 0, 1], col);

      // Back face (-Z)
      addQuad([x1, y0, -halfT], [x0, y0, -halfT], [x0, y1, -halfT], [x1, y1, -halfT], [0, 0, -1], col);

      // Top edge (+Y)
      if (getAlpha(x, y - 1) < 20) {
        addQuad([x0, y1, halfT], [x1, y1, halfT], [x1, y1, -halfT], [x0, y1, -halfT], [0, 1, 0], col);
      }

      // Bottom edge (-Y)
      if (getAlpha(x, y + 1) < 20) {
        addQuad([x0, y0, -halfT], [x1, y0, -halfT], [x1, y0, halfT], [x0, y0, halfT], [0, -1, 0], col);
      }

      // Left edge (-X)
      if (getAlpha(x - 1, y) < 20) {
        addQuad([x0, y0, -halfT], [x0, y0, halfT], [x0, y1, halfT], [x0, y1, -halfT], [-1, 0, 0], col);
      }

      // Right edge (+X)
      if (getAlpha(x + 1, y) < 20) {
        addQuad([x1, y0, halfT], [x1, y0, -halfT], [x1, y1, -halfT], [x1, y1, halfT], [1, 0, 0], col);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.65,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = castShadow;
  return mesh;
}

function createMinecraftBoxGeometry(
  size: [number, number, number],
  uvSpec: number[] | Record<string, { uv?: number[]; uv_size?: number[] }>,
  texW: number,
  texH: number,
  inflate = 0,
  mirror = false,
): THREE.BoxGeometry {
  const [w, h, d] = size;
  const geom = new THREE.BoxGeometry(
    Math.max(0.01, (w + inflate * 2) / 16),
    Math.max(0.01, (h + inflate * 2) / 16),
    Math.max(0.01, (d + inflate * 2) / 16),
  );

  const mapFace = (
    px: number,
    py: number,
    pw: number,
    ph: number,
    flipX = false,
  ): [number, number, number, number] => {
    const u0 = px / texW;
    const u1 = (px + pw) / texW;
    const v1 = 1 - py / texH;
    const v0 = 1 - (py + ph) / texH;
    return flipX ? [u1, v0, u0, v1] : [u0, v0, u1, v1];
  };

  let faces: Array<[number, number, number, number]>;
  if (Array.isArray(uvSpec)) {
    const [u, v] = [Number(uvSpec[0]) || 0, Number(uvSpec[1]) || 0];
    // Three.js BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z
    // In Bedrock UV unwrap facing -Z (North), +X touches the Left edge of -Z (W: u..u+d),
    // and -X touches the Right edge of -Z (E: u+d+w..u+d+w+d).
    const eastRect = mapFace(u + d + w, v + d, d, h, mirror);
    const westRect = mapFace(u, v + d, d, h, mirror);
    faces = [
      mirror ? eastRect : westRect, // +X
      mirror ? westRect : eastRect, // -X
      mapFace(u + d, v, w, d, mirror), // +Y
      mapFace(u + d + w, v, w, d, mirror), // -Y
      mapFace(u + d + w + d, v + d, w, h, mirror), // +Z
      mapFace(u + d, v + d, w, h, mirror), // -Z
    ];
  } else {
    const faceRect = (key: string, defW: number, defH: number): [number, number, number, number] => {
      const f = uvSpec?.[key];
      if (!f || !Array.isArray(f.uv)) return [0, 0, 0, 0];
      const fx = Number(f.uv[0]) || 0;
      const fy = Number(f.uv[1]) || 0;
      const fw = Number(f.uv_size?.[0] ?? defW);
      const fh = Number(f.uv_size?.[1] ?? defH);
      return mapFace(fx, fy, fw, fh, mirror);
    };
    faces = [
      faceRect('west', d, h), // +X
      faceRect('east', d, h), // -X
      faceRect('up', w, d), // +Y
      faceRect('down', w, d), // -Y
      faceRect('south', w, h), // +Z
      faceRect('north', w, h), // -Z
    ];
  }

  const uvAttr = geom.attributes.uv;
  for (let f = 0; f < 6; f++) {
    const [u0, v0, u1, v1] = faces[f];
    const base = f * 4;
    uvAttr.setXY(base + 0, u0, v1);
    uvAttr.setXY(base + 1, u1, v1);
    uvAttr.setXY(base + 2, u0, v0);
    uvAttr.setXY(base + 3, u1, v0);
  }
  uvAttr.needsUpdate = true;
  return geom;
}

export const ModelStudioView: React.FC<ModelStudioViewProps> = ({
  project,
  activeModel,
  allowFallback,
  lowPerformanceMode,
  initialFilePath,
  onSaveFile,
}) => {
  const geoPaths = useMemo(
    () =>
      project
        ? Object.keys(project.files)
            .filter((p) => p.endsWith('.geo.json'))
            .sort((a, b) => (project.files[b]?.updatedAt ?? 0) - (project.files[a]?.updatedAt ?? 0))
        : [],
    [project],
  );
  const pngPaths = useMemo(
    () =>
      project
        ? Object.keys(project.files)
            .filter((p) => p.endsWith('.png'))
            .sort((a, b) => (project.files[b]?.updatedAt ?? 0) - (project.files[a]?.updatedAt ?? 0))
        : [],
    [project],
  );

  const findMatchingTextureForGeo = (geoPath: string): string => {
    const base = geoPath.split('/').pop()?.replace(/\.geo\.json$/i, '') ?? '';
    if (base) {
      const exactMatch = pngPaths.find((p) => p.includes('/textures/entity/') && p.endsWith(`/${base}.png`));
      if (exactMatch) return exactMatch;
    }
    return (
      pngPaths.find((p) => p.includes('/textures/entity/')) ||
      pngPaths.find((p) => p.includes('/textures/') && !p.endsWith('pack_icon.png')) ||
      pngPaths[0] ||
      ''
    );
  };

  const preferredDefaultTex = useMemo(
    () => findMatchingTextureForGeo(geoPaths[0] || ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pngPaths, geoPaths],
  );

  const [selectedGeoPath, setSelectedGeoPath] = useState<string>(
    initialFilePath && initialFilePath.endsWith('.geo.json')
      ? initialFilePath
      : geoPaths[0] || 'resource_pack/models/entity/custom_model.geo.json',
  );
  const [selectedTexPath, setSelectedTexPath] = useState<string>(preferredDefaultTex);
  const lastProjectIdRef = useRef<string | null>(project?.id ?? null);
  const lastKnownTopGeoRef = useRef<string>(geoPaths[0] || '');
  const [model, setModel] = useState<BedrockGeometryModel>(() => createDefaultEntityGeometry());
  const [selectedBoneIdx, setSelectedBoneIdx] = useState(0);
  const [selectedCubeIdx, setSelectedCubeIdx] = useState(0);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [showUvModal, setShowUvModal] = useState(false);
  const [animatePreview, setAnimatePreview] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [iconScenery, setIconScenery] = useState<SceneryTheme>('sky_sunset');
  const [renderingIcon, setRenderingIcon] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const uvCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneStateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    modelGroup: THREE.Group;
    grid: THREE.GridHelper;
    axes: THREE.AxesHelper;
    boneGroups: Map<string, THREE.Group>;
    requestRender: () => void;
    renderImmediate: () => void;
    isSoftwareGl: boolean;
  } | null>(null);

  const isItemOrBlockRef = useRef(false);
  const animateRef = useRef(animatePreview);
  animateRef.current = animatePreview;

  const handleSelectModel = (newGeoPath: string) => {
    setSelectedGeoPath(newGeoPath);
    setSelectedBoneIdx(0);
    setSelectedCubeIdx(0);

    if (newGeoPath === VIRTUAL_SPAWN_EGG) {
      setModel(createSpawnEggGeometry());
      const eggTex = pngPaths.find((p) => detectTextureCategory(p) === 'spawn_egg');
      if (eggTex) setSelectedTexPath(eggTex);
      setStatusMsg('🥚 Visualizando Ovo de Invocação 3D.');
    } else if (newGeoPath === VIRTUAL_FULL_BLOCK) {
      setModel(createBlockGeometry());
      const blockTex = pngPaths.find((p) => detectTextureCategory(p) === 'block');
      if (blockTex) setSelectedTexPath(blockTex);
      setStatusMsg('🧱 Visualizando Bloco 3D (Cubo 16x16x16).');
    } else if (newGeoPath === VIRTUAL_ITEM_SPRITE) {
      setModel(createItemSpriteGeometry());
      const itemTex = pngPaths.find((p) => detectTextureCategory(p) === 'item');
      if (itemTex) setSelectedTexPath(itemTex);
      setStatusMsg('🗡️ Visualizando Item 3D Extrudado (Voxel).');
    } else if (newGeoPath === VIRTUAL_DOLPHIN) {
      setModel(createDolphinGeometry('geometry.friendly_dolphin'));
      const dolphinTex = pngPaths.find((p) => p.includes('golfinho') || p.includes('dolphin'));
      if (dolphinTex) setSelectedTexPath(dolphinTex);
      setStatusMsg('🐬 Visualizando Golfinho Bedrock.');
    } else {
      const f = project?.files[newGeoPath];
      if (f?.content) {
        const parsed = parseBedrockGeometry(f.content);
        if (parsed.model) {
          setModel(parsed.model);
        }
      }
      const matchTex = findMatchingTextureForGeo(newGeoPath);
      if (matchTex) setSelectedTexPath(matchTex);
    }
  };

  const handleSelectTexture = (newTexPath: string) => {
    setSelectedTexPath(newTexPath);
    if (!newTexPath) return;

    const category = detectTextureCategory(newTexPath);
    if (category === 'spawn_egg') {
      setSelectedGeoPath(VIRTUAL_SPAWN_EGG);
      setModel(createSpawnEggGeometry());
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
      setStatusMsg('🥚 Textura de Ovo de Invocação: forma 3D de Ovo ativada.');
    } else if (category === 'block') {
      setSelectedGeoPath(VIRTUAL_FULL_BLOCK);
      setModel(createBlockGeometry());
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
      setStatusMsg('🧱 Textura de Bloco: forma 3D de Bloco (Cubo 16x16x16) ativada.');
    } else if (category === 'item') {
      setSelectedGeoPath(VIRTUAL_ITEM_SPRITE);
      setModel(createItemSpriteGeometry());
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
      setStatusMsg('🗡️ Textura de Item: forma 3D de Item Voxel ativada.');
    } else if (category === 'entity') {
      const base = newTexPath.split('/').pop()?.replace(/\.png$/i, '') || '';
      const matchingGeo = geoPaths.find(
        (g) => g.includes(base) || (base.includes('golfinho') && g.includes('golfinho')),
      );
      if (matchingGeo) {
        handleSelectModel(matchingGeo);
      } else if (selectedGeoPath.startsWith('virtual:') && selectedGeoPath !== VIRTUAL_DOLPHIN) {
        handleSelectModel(geoPaths[0] || VIRTUAL_DOLPHIN);
      }
      setStatusMsg('🐬 Textura de Entidade: modelo de criatura/golfinho ativado.');
    }
  };

  // Load selected geo.json from project when selection or newest generated model changes
  useEffect(() => {
    if (!project) return;
    if (selectedGeoPath.startsWith('virtual:')) return;
    if (initialFilePath && initialFilePath.endsWith('.geo.json')) {
      setSelectedGeoPath(initialFilePath);
      setSelectedTexPath(findMatchingTextureForGeo(initialFilePath));
      return;
    }
    const newestGeo = geoPaths[0] || '';
    if (newestGeo && newestGeo !== lastKnownTopGeoRef.current) {
      lastKnownTopGeoRef.current = newestGeo;
      setSelectedGeoPath(newestGeo);
      setSelectedTexPath(findMatchingTextureForGeo(newestGeo));
      return;
    }
    if (!project.files[selectedGeoPath] && geoPaths.length > 0) {
      setSelectedGeoPath(geoPaths[0]);
      setSelectedTexPath(findMatchingTextureForGeo(geoPaths[0]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFilePath, project, geoPaths, selectedGeoPath]);

  const selectedGeoContent =
    project && !selectedGeoPath.startsWith('virtual:')
      ? project.files[selectedGeoPath]?.content ?? null
      : null;

  useEffect(() => {
    if (!selectedGeoContent || selectedGeoPath.startsWith('virtual:')) return;
    const parsed = parseBedrockGeometry(selectedGeoContent);
    if (parsed.model) {
      setModel(parsed.model);
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
    }
  }, [selectedGeoContent, selectedGeoPath]);

  useEffect(() => {
    const currentId = project?.id ?? null;
    if (lastProjectIdRef.current !== currentId) {
      lastProjectIdRef.current = currentId;
      lastKnownTopGeoRef.current = geoPaths[0] || '';
      setSelectedTexPath(preferredDefaultTex);
      return;
    }
    if (selectedTexPath !== '' && !pngPaths.includes(selectedTexPath)) {
      setSelectedTexPath(preferredDefaultTex);
    }
  }, [project?.id, geoPaths, pngPaths, selectedTexPath, preferredDefaultTex]);

  // Initialize Three.js renderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl && !lowPerformanceMode,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(
      isSoftwareGl || lowPerformanceMode ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    renderer.shadowMap.enabled = !isSoftwareGl && !lowPerformanceMode;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 420;
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0e14);
    scene.fog = new THREE.Fog(0x0b0e14, 12, 32);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRenderTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(2.6, 2.1, 3.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.8, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1;
    controls.maxDistance = 16;
    controls.update();

    // 3-point lighting with warm/cool contrast
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.9);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.8);
    keyLight.position.set(4, 7, 5);
    if (!isSoftwareGl && !lowPerformanceMode) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.7);
    rimLight.position.set(-4, 3, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(8, 16, 0x334155, 0x1e293b);
    scene.add(grid);

    const axes = new THREE.AxesHelper(1.5);
    axes.position.y = 0.01;
    scene.add(axes);

    // Contact grounding shadow disc
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 24),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.005;
    scene.add(shadowDisc);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let animStart = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 50);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      let attempts = 0;
      const poll = () => {
        attempts += 1;
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED && attempts < 10) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 40);
        }
      };
      frameId = window.setTimeout(poll, 8);
    };

    const requestRender = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        controls.update();

        if (animateRef.current) {
          const t = (performance.now() - animStart) * 0.003;
          if (isItemOrBlockRef.current) {
            if (sceneStateRef.current?.modelGroup) {
              sceneStateRef.current.modelGroup.rotation.y = t * 0.8;
              sceneStateRef.current.modelGroup.position.y = Math.sin(t * 2) * 0.04;
            }
          } else {
            if (sceneStateRef.current?.modelGroup) {
              sceneStateRef.current.modelGroup.position.y = 0;
              sceneStateRef.current.modelGroup.rotation.y = 0;
            }
            sceneStateRef.current?.boneGroups.forEach((grp, boneName) => {
              const lower = boneName.toLowerCase();
              if (lower.includes('head')) {
                grp.rotation.y = Math.sin(t) * 0.25;
              } else if (lower.includes('tail')) {
                grp.rotation.x = Math.sin(t * 2) * 0.28;
              } else if (lower.includes('left_fin') || lower.includes('left_leg')) {
                grp.rotation.x = Math.sin(t * 1.5) * 0.35;
              } else if (lower.includes('right_fin') || lower.includes('right_leg')) {
                grp.rotation.x = -Math.sin(t * 1.5) * 0.35;
              }
            });
          }
        }

        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty || animateRef.current) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    controls.addEventListener('change', requestRender);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    const renderImmediate = () => {
      controls.update();
      renderer.render(scene, camera);
    };

    sceneStateRef.current = {
      renderer,
      scene,
      camera,
      controls,
      modelGroup,
      grid,
      axes,
      boneGroups: new Map(),
      requestRender,
      renderImmediate,
      isSoftwareGl,
    };

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });
      (grid as THREE.GridHelper & { dispose?: () => void }).dispose?.();
      (axes as THREE.AxesHelper & { dispose?: () => void }).dispose?.();
      envRenderTarget.dispose();
      scene.environment = null;
      scene.clear();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      sceneStateRef.current = null;
    };
  }, [lowPerformanceMode]);

  const selectedTexBase64 =
    project && selectedTexPath ? project.files[selectedTexPath]?.binaryBase64 ?? '' : '';

  // Rebuild 3D geometry when model or texture changes
  useEffect(() => {
    const state = sceneStateRef.current;
    if (!state) return;

    const geoEntry = model['minecraft:geometry']?.[0];
    if (!geoEntry) return;

    const texW = geoEntry.description.texture_width || 64;
    const texH = geoEntry.description.texture_height || 64;

    let cancelled = false;

    const buildMeshes = (texture?: THREE.Texture, imgElement?: HTMLImageElement) => {
      if (cancelled) return;

      // Dispose old meshes atomically right before replacing them
      state.modelGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry.dispose();
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material.dispose();
        }
      });
      state.modelGroup.clear();
      state.boneGroups.clear();

      const isSpawnEgg =
        selectedGeoPath === VIRTUAL_SPAWN_EGG ||
        geoEntry.description.identifier === 'geometry.spawn_egg';

      const isFullBlock =
        selectedGeoPath === VIRTUAL_FULL_BLOCK ||
        geoEntry.description.identifier === 'geometry.full_block';

      const isItemSprite =
        selectedGeoPath === VIRTUAL_ITEM_SPRITE ||
        geoEntry.description.identifier === 'geometry.item_sprite';

      isItemOrBlockRef.current = isSpawnEgg || isFullBlock || isItemSprite;

      if (isFullBlock) {
        const blockGeom = createStandardBlockBoxGeometry(1);
        const blockMat = new THREE.MeshStandardMaterial({
          color: texture ? 0xffffff : 0x10b981,
          map: texture ?? null,
          roughness: 0.85,
          metalness: 0.05,
          alphaTest: texture ? 0.05 : 0,
          side: THREE.DoubleSide,
        });
        const blockMesh = new THREE.Mesh(blockGeom, blockMat);
        blockMesh.position.set(0, 0.5, 0);
        blockMesh.castShadow = !state.isSoftwareGl && !lowPerformanceMode;
        blockMesh.receiveShadow = !state.isSoftwareGl && !lowPerformanceMode;
        state.modelGroup.add(blockMesh);

        state.renderImmediate();
        state.requestRender();
        return;
      }

      if (isSpawnEgg || isItemSprite) {
        if (imgElement) {
          const voxelMesh = createVoxelItemMesh(imgElement, !state.isSoftwareGl && !lowPerformanceMode);
          state.modelGroup.add(voxelMesh);
        } else {
          const itemGeom = createStandardBlockBoxGeometry(1);
          itemGeom.scale(1, 1, 0.0625);
          const itemMat = new THREE.MeshStandardMaterial({
            color: isSpawnEgg ? 0x06b6d4 : 0x38bdf8,
            map: texture ?? null,
            roughness: 0.65,
            metalness: 0.08,
            side: THREE.DoubleSide,
          });
          const itemMesh = new THREE.Mesh(itemGeom, itemMat);
          itemMesh.position.set(0, 0.6, 0);
          state.modelGroup.add(itemMesh);
        }

        state.renderImmediate();
        state.requestRender();
        return;
      }

      const material = new THREE.MeshStandardMaterial({
        color: texture ? 0xffffff : 0x38bdf8,
        map: texture ?? null,
        roughness: 0.72,
        metalness: 0.08,
        alphaTest: texture ? 0.1 : 0,
        side: THREE.DoubleSide,
      });

      const createdBones = new Map<string, THREE.Group>();

      for (const bone of geoEntry.bones) {
        const bGroup = new THREE.Group();
        bGroup.name = bone.name;
        const [px, py, pz] = bone.pivot ?? [0, 0, 0];
        bGroup.position.set(px / 16, py / 16, pz / 16);
        if (bone.rotation) {
          bGroup.rotation.set(
            THREE.MathUtils.degToRad(bone.rotation[0]),
            THREE.MathUtils.degToRad(bone.rotation[1]),
            THREE.MathUtils.degToRad(bone.rotation[2]),
          );
        }

        (bone.cubes ?? []).forEach((cube, cIdx) => {
          const [ox, oy, oz] = cube.origin;
          const [sx, sy, sz] = cube.size;
          const uvSpec = Array.isArray(cube.uv) || (cube.uv && typeof cube.uv === 'object') ? cube.uv : [0, 0];
          const boxGeom = createMinecraftBoxGeometry(
            [sx, sy, sz],
            uvSpec as number[] | Record<string, { uv?: number[]; uv_size?: number[] }>,
            texW,
            texH,
            cube.inflate ?? 0,
            Boolean(cube.mirror),
          );
          const mesh = new THREE.Mesh(boxGeom, material);
          mesh.castShadow = !state.isSoftwareGl && !lowPerformanceMode;
          mesh.receiveShadow = !state.isSoftwareGl && !lowPerformanceMode;

          if (geoEntry.bones[selectedBoneIdx]?.name === bone.name && cIdx === selectedCubeIdx) {
            const wire = new THREE.LineSegments(
              new THREE.EdgesGeometry(boxGeom),
              new THREE.LineBasicMaterial({ color: 0x10b981 }),
            );
            mesh.add(wire);
          }

          if (cube.rotation && cube.rotation.length === 3) {
            const cubePivot = cube.pivot ?? bone.pivot ?? [0, 0, 0];
            const pivotGrp = new THREE.Group();
            pivotGrp.position.set(
              (cubePivot[0] - px) / 16,
              (cubePivot[1] - py) / 16,
              (cubePivot[2] - pz) / 16,
            );
            pivotGrp.rotation.set(
              THREE.MathUtils.degToRad(cube.rotation[0]),
              THREE.MathUtils.degToRad(cube.rotation[1]),
              THREE.MathUtils.degToRad(cube.rotation[2]),
            );
            mesh.position.set(
              (ox + sx / 2 - cubePivot[0]) / 16,
              (oy + sy / 2 - cubePivot[1]) / 16,
              (oz + sz / 2 - cubePivot[2]) / 16,
            );
            pivotGrp.add(mesh);
            bGroup.add(pivotGrp);
          } else {
            // Center of cube relative to bone pivot
            const cx = ox + sx / 2 - px;
            const cy = oy + sy / 2 - py;
            const cz = oz + sz / 2 - pz;
            mesh.position.set(cx / 16, cy / 16, cz / 16);
            bGroup.add(mesh);
          }
        });

        createdBones.set(bone.name, bGroup);
        state.boneGroups.set(bone.name, bGroup);
      }

      // Attach hierarchy
      for (const bone of geoEntry.bones) {
        const grp = createdBones.get(bone.name);
        if (!grp) continue;
        if (bone.parent && createdBones.has(bone.parent)) {
          const parentBone = geoEntry.bones.find((b) => b.name === bone.parent);
          const parentGrp = createdBones.get(bone.parent)!;
          if (parentBone) {
            grp.position.set(
              (bone.pivot[0] - parentBone.pivot[0]) / 16,
              (bone.pivot[1] - parentBone.pivot[1]) / 16,
              (bone.pivot[2] - parentBone.pivot[2]) / 16,
            );
          }
          parentGrp.add(grp);
        } else {
          state.modelGroup.add(grp);
        }
      }

      state.renderImmediate();
      state.requestRender();
    };

    const effectiveTexBase64 =
      selectedTexBase64 ||
      (selectedGeoPath === VIRTUAL_SPAWN_EGG ||
      geoEntry.description.identifier === 'geometry.spawn_egg' ||
      (selectedTexPath !== '' && detectTextureCategory(selectedTexPath) === 'spawn_egg')
        ? createSpawnEggPngBase64('#10B981', '#0F172A')
        : '');

    if (effectiveTexBase64) {
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const texture = new THREE.Texture(img);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.needsUpdate = true;
        buildMeshes(texture, img);
      };
      img.onerror = () => {
        if (!cancelled) buildMeshes();
      };
      img.src = `data:image/png;base64,${effectiveTexBase64}`;
    } else {
      buildMeshes();
    }

    return () => {
      cancelled = true;
    };
  }, [
    model,
    selectedGeoPath,
    selectedTexPath,
    selectedTexBase64,
    selectedBoneIdx,
    selectedCubeIdx,
    lowPerformanceMode,
  ]);

  useEffect(() => {
    const state = sceneStateRef.current;
    if (!state) return;
    state.grid.visible = showGrid;
    state.axes.visible = showAxes;
    state.requestRender();
  }, [showGrid, showAxes]);

  useEffect(() => {
    if (animatePreview && !lowPerformanceMode) {
      sceneStateRef.current?.requestRender();
    }
  }, [animatePreview, lowPerformanceMode]);

  // Draw 2D UV map overlay
  useEffect(() => {
    if (!showUvModal || !uvCanvasRef.current) return;
    const canvas = uvCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const geoEntry = model['minecraft:geometry']?.[0];
    if (!geoEntry) return;
    const texW = geoEntry.description.texture_width || 64;
    const texH = geoEntry.description.texture_height || 64;
    const scale = 4;
    canvas.width = texW * scale;
    canvas.height = texH * scale;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const drawOverlay = () => {
      const rects = collectAllUvRects(geoEntry.bones);
      rects.forEach((r) => {
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 1;
        ctx.strokeRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
      });
    };

    const texFile = project && selectedTexPath ? project.files[selectedTexPath] : null;
    if (texFile?.binaryBase64) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        drawOverlay();
      };
      img.src = `data:image/png;base64,${texFile.binaryBase64}`;
    } else {
      ctx.fillStyle = '#0E131C';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      drawOverlay();
    }
  }, [showUvModal, model, project, selectedTexPath]);

  const geoEntry = model['minecraft:geometry']?.[0];
  const bones = geoEntry?.bones ?? [];
  const activeBone = bones[selectedBoneIdx] ?? bones[0];
  const activeCube = activeBone?.cubes?.[selectedCubeIdx];

  const updateModel = (updater: (draft: BedrockGeometryModel) => void) => {
    const clone = structuredClone(model);
    updater(clone);
    setModel(clone);
  };

  const handleSaveToProject = () => {
    if (!project) return;
    let targetPath = selectedGeoPath;
    if (targetPath.startsWith('virtual:')) {
      const slug = targetPath.replace('virtual:', '');
      if (slug === 'spawn_egg') {
        targetPath = 'resource_pack/models/items/spawn_egg.geo.json';
      } else if (slug === 'full_block') {
        targetPath = 'resource_pack/models/blocks/full_block.geo.json';
      } else if (slug === 'item_sprite') {
        targetPath = 'resource_pack/models/items/item_sprite.geo.json';
      } else if (slug === 'dolphin') {
        targetPath = 'resource_pack/models/entity/golfinho.geo.json';
      } else {
        targetPath = `resource_pack/models/entity/${slug}.geo.json`;
      }
    }
    const cleanPath = normalizeProjectPath(
      targetPath.endsWith('.geo.json') ? targetPath : `${targetPath}.geo.json`,
    );
    onSaveFile(cleanPath, {
      path: cleanPath,
      kind: 'text',
      content: JSON.stringify(model, null, 2),
      mimeType: 'application/json',
      updatedAt: Date.now(),
      userModified: true,
    });
    setStatusMsg(`Modelo salvo em ${cleanPath}`);
  };

  const handleExportGeo = () => {
    const blob = new Blob([JSON.stringify(model, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${geoEntry?.description.identifier.replace(/[^a-z0-9_.-]/gi, '_') || 'model'}.geo.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportGeo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseBedrockGeometry(text);
    if (parsed.model) {
      setModel(parsed.model);
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
      setStatusMsg(`Geometria "${file.name}" carregada no visualizador.`);
    } else {
      setStatusMsg(`Erro ao importar geometria: ${parsed.error}`);
    }
  };

  const handleAiGenerateGeometry = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setStatusMsg(null);
    try {
      const data = await postJson<{ geometry: BedrockGeometryModel }>('/api/ai/generate-model', {
        prompt: aiPrompt.trim(),
        identifier: geoEntry?.description.identifier || 'geometry.ai_model',
        textureWidth: geoEntry?.description.texture_width || 64,
        textureHeight: geoEntry?.description.texture_height || 64,
        modelId: activeModel,
        allowFallback,
      });
      setModel(data.geometry);
      setSelectedBoneIdx(0);
      setSelectedCubeIdx(0);
      setStatusMsg('Geometria gerada pela IA de Modelagem! Salve no projeto quando desejar.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erro ao gerar geometria com IA.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRenderAsPackIcon = async () => {
    if (!project) return;
    setRenderingIcon(true);
    setStatusMsg(null);
    try {
      const subjectType =
        selectedGeoPath === VIRTUAL_FULL_BLOCK
          ? 'block'
          : selectedGeoPath === VIRTUAL_SPAWN_EGG
            ? 'spawn_egg'
            : selectedGeoPath === VIRTUAL_ITEM_SPRITE
              ? 'item'
              : 'entity';
      const effectiveTex =
        selectedTexBase64 ||
        (subjectType === 'spawn_egg' ? createSpawnEggPngBase64('#10B981', '#0F172A') : undefined);
      const base64 = await renderShowcasePackIcon({
        explicitSubject: {
          subjectType,
          subjectPath: selectedGeoPath,
          label: geoEntry?.description.identifier || project.name,
          geoModel: subjectType === 'entity' ? model : undefined,
          texturePath: selectedTexPath || undefined,
          textureBase64: effectiveTex,
        },
        preferredScenery: iconScenery,
        addonName: project.name,
        prompt: project.description,
      });
      if (!base64) {
        setStatusMsg('Não foi possível renderizar a foto 3D do modelo atual.');
        return;
      }
      const now = Date.now();
      const hasBp = Object.keys(project.files).some((p) => p.startsWith('behavior_pack/'));
      const hasRp = Object.keys(project.files).some((p) => p.startsWith('resource_pack/'));
      if (hasRp || !hasBp) {
        onSaveFile('resource_pack/pack_icon.png', {
          path: 'resource_pack/pack_icon.png',
          kind: 'binary',
          binaryBase64: base64,
          mimeType: 'image/png',
          updatedAt: now,
          userModified: true,
        });
      }
      if (hasBp) {
        onSaveFile('behavior_pack/pack_icon.png', {
          path: 'behavior_pack/pack_icon.png',
          kind: 'binary',
          binaryBase64: base64,
          mimeType: 'image/png',
          updatedAt: now,
          userModified: true,
        });
      }
      setStatusMsg('Foto do mod (pack_icon.png) renderizada em 3D com cenário!');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erro ao renderizar foto 3D do mod.');
    } finally {
      setRenderingIcon(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">
            Estúdio de Modelos 3D (Minecraft Bedrock)
          </h1>
          <p className="mt-1 text-xs text-amber-300/90">
            Pré-visualização 3D via Three.js: valida visualmente ossos, cubos e UV, mas não comprova execução dentro do Minecraft real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectModel(VIRTUAL_DOLPHIN)}
            className={`min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              selectedGeoPath === VIRTUAL_DOLPHIN ||
              model['minecraft:geometry']?.[0]?.description?.identifier.includes('dolphin')
                ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                : 'border-[#232B3B] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638]'
            }`}
          >
            🐬 Golfinho
          </button>
          <button
            type="button"
            onClick={() => handleSelectModel(VIRTUAL_SPAWN_EGG)}
            className={`min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              selectedGeoPath === VIRTUAL_SPAWN_EGG
                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                : 'border-[#232B3B] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638]'
            }`}
          >
            🥚 Ovo (Spawn Egg)
          </button>
          <button
            type="button"
            onClick={() => handleSelectModel(VIRTUAL_FULL_BLOCK)}
            className={`min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              selectedGeoPath === VIRTUAL_FULL_BLOCK
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                : 'border-[#232B3B] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638]'
            }`}
          >
            🧱 Bloco (16x16)
          </button>
          <button
            type="button"
            onClick={() => handleSelectModel(VIRTUAL_ITEM_SPRITE)}
            className={`min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              selectedGeoPath === VIRTUAL_ITEM_SPRITE
                ? 'border-purple-500/50 bg-purple-500/20 text-purple-200'
                : 'border-[#232B3B] bg-[#171D2B] text-slate-200 hover:bg-[#1E2638]'
            }`}
          >
            🗡️ Item 3D
          </button>
          <label className="flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]">
            <Upload className="h-3.5 w-3.5" />
            <span>Importar .geo.json</span>
            <input type="file" accept=".json,.geo.json" onChange={handleImportGeo} className="hidden" />
          </label>
          <button
            type="button"
            onClick={handleExportGeo}
            className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar .geo.json</span>
          </button>
          {project && (
            <button
              type="button"
              onClick={handleSaveToProject}
              className="flex min-h-[38px] items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Box className="h-3.5 w-3.5" />
              <span>Salvar no Projeto</span>
            </button>
          )}
        </div>
      </div>

      {/* AI Generator Bar */}
      <div className="flex flex-col gap-2 rounded-lg border border-[#232B3B] bg-[#121722] p-3 sm:flex-row sm:items-center">
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder="Descreva uma geometria 3D para a IA modelar (ex: tartaruga marinha com casco e nadadeiras)..."
          className="flex-1 rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
        />
        <button
          type="button"
          onClick={handleAiGenerateGeometry}
          disabled={aiLoading}
          className="flex min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
          <span>Gerar Geometria com IA</span>
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 animate-fade-in">
          {statusMsg}
        </div>
      )}

      {/* Main Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 3D Viewport + Bottom Toolbar */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[#232B3B] bg-[#0B0E14] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232B3B] bg-[#121722] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-[220px]">
                <CustomSelect
                  ariaLabel="Selecionar modelo 3D ou geometria"
                  value={selectedGeoPath}
                  onChange={(val) => handleSelectModel(val)}
                  options={[
                    { value: VIRTUAL_DOLPHIN, label: '🐬 Golfinho', subtitle: 'geometry.friendly_dolphin' },
                    { value: VIRTUAL_SPAWN_EGG, label: '🥚 Ovo de Invocação', subtitle: 'Spawn Egg 3D' },
                    { value: VIRTUAL_FULL_BLOCK, label: '🧱 Bloco Cubo', subtitle: '16x16x16' },
                    { value: VIRTUAL_ITEM_SPRITE, label: '🗡️ Item Voxel 3D', subtitle: 'Sprite 3D' },
                    ...geoPaths.map((p) => ({
                      value: p,
                      label: `📁 ${p.split('/').pop()}`,
                      subtitle: p,
                    })),
                  ]}
                />
              </div>

              {project && pngPaths.length > 0 && (
                <div className="w-[200px]">
                  <CustomSelect
                    ariaLabel="Aplicar textura PNG ao modelo"
                    value={selectedTexPath}
                    onChange={(val) => handleSelectTexture(val)}
                    options={[
                      { value: '', label: 'Sem textura (sólido)', subtitle: 'Renderização padrão' },
                      ...pngPaths.map((p) => {
                        const cat = detectTextureCategory(p);
                        const badge =
                          cat === 'spawn_egg'
                            ? '🥚 '
                            : cat === 'block'
                            ? '🧱 '
                            : cat === 'item'
                            ? '🗡️ '
                            : '🐬 ';
                        return {
                          value: p,
                          label: `${badge}${p.replace('resource_pack/textures/', '')}`,
                          subtitle: cat,
                        };
                      }),
                    ]}
                  />
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                aria-label="Alternar grade"
                className={`min-h-[34px] rounded border px-2.5 py-1 text-xs ${
                  showGrid
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#232B3B] bg-[#171D2B] text-slate-400'
                }`}
              >
                <Grid className="inline h-3.5 w-3.5 mr-1" />
                Grade
              </button>
              <button
                type="button"
                onClick={() => setShowAxes((v) => !v)}
                aria-label="Alternar eixos"
                className={`min-h-[34px] rounded border px-2.5 py-1 text-xs ${
                  showAxes
                    ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                    : 'border-[#232B3B] bg-[#171D2B] text-slate-400'
                }`}
              >
                Eixos
              </button>
              <button
                type="button"
                onClick={() => setShowUvModal((v) => !v)}
                className={`min-h-[34px] rounded border px-2.5 py-1 text-xs ${
                  showUvModal
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#232B3B] bg-[#171D2B] text-slate-300'
                }`}
              >
                <Eye className="inline h-3.5 w-3.5 mr-1" />
                Mapa UV
              </button>
              <button
                type="button"
                disabled={lowPerformanceMode}
                onClick={() => setAnimatePreview((v) => !v)}
                className={`min-h-[34px] rounded border px-2.5 py-1 text-xs disabled:opacity-40 ${
                  animatePreview
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#232B3B] bg-[#171D2B] text-slate-300'
                }`}
              >
                {animatePreview ? <Square className="inline h-3 w-3 mr-1" /> : <Play className="inline h-3 w-3 mr-1" />}
                Animar
              </button>
            </div>
          </div>

          <div className="relative h-[360px] w-full sm:h-[440px]">
            <div ref={mountRef} data-testid="threejs-viewport" className="h-full w-full touch-none" />
            {contextLost && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0B0E14]/90 text-xs text-amber-300 animate-fade-in">
                Contexto WebGL perdido temporariamente. Aguardando restauração...
              </div>
            )}
          </div>

          {project && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#232B3B] bg-[#121722] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-slate-400">Cenário da Foto:</span>
                <div className="w-[195px]">
                  <CustomSelect
                    ariaLabel="Escolher cenário da foto 3D do mod"
                    value={iconScenery}
                    onChange={(val) => setIconScenery(val as SceneryTheme)}
                    options={SCENERY_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                      subtitle: opt.description,
                    }))}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleRenderAsPackIcon}
                disabled={renderingIcon}
                className="flex min-h-[36px] items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {renderingIcon ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
                <span>{renderingIcon ? 'Renderizando 3D...' : 'Usar como Foto do Mod (3D)'}</span>
              </button>
            </div>
          )}

          {showUvModal && (
            <div className="border-t border-[#232B3B] bg-[#121722] p-3 animate-fade-in">
              <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
                <span>
                  Prévia UV ({geoEntry?.description.texture_width}x{geoEntry?.description.texture_height} px)
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  Arraste no viewport para orbitar · Pinça/Scroll para zoom
                </span>
              </div>
              <div className="overflow-auto">
                <canvas
                  ref={uvCanvasRef}
                  className="max-h-56 rounded border border-[#232B3B] alpha-checkerboard"
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Hierarchy & Properties Inspector */}
        <div className="space-y-4 lg:col-span-5">
          {/* Geometry Header */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
            <h2 className="text-xs font-semibold text-slate-200">Configuração da Geometria</h2>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-400">Identificador</label>
                <input
                  type="text"
                  value={geoEntry?.description.identifier ?? ''}
                  onChange={(e) =>
                    updateModel((d) => {
                      d['minecraft:geometry'][0].description.identifier = e.target.value;
                    })
                  }
                  className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Largura da textura</label>
                <input
                  type="number"
                  value={geoEntry?.description.texture_width ?? 64}
                  onChange={(e) =>
                    updateModel((d) => {
                      d['minecraft:geometry'][0].description.texture_width = Math.max(
                        16,
                        Number(e.target.value) || 64,
                      );
                    })
                  }
                  className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400">Altura da textura</label>
                <input
                  type="number"
                  value={geoEntry?.description.texture_height ?? 64}
                  onChange={(e) =>
                    updateModel((d) => {
                      d['minecraft:geometry'][0].description.texture_height = Math.max(
                        16,
                        Number(e.target.value) || 64,
                      );
                    })
                  }
                  className="mt-1 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
            </div>
          </section>

          {/* Bones & Cubes Tree */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-200">Hierarquia de Ossos e Cubos</h2>
              <button
                type="button"
                onClick={() =>
                  updateModel((d) => {
                    const list = d['minecraft:geometry'][0].bones;
                    list.push({
                      name: `bone_${list.length + 1}`,
                      parent: list[0]?.name,
                      pivot: [0, 0, 0],
                      cubes: [{ origin: [-2, 0, -2], size: [4, 4, 4], uv: [0, 0] }],
                    });
                    setSelectedBoneIdx(list.length - 1);
                    setSelectedCubeIdx(0);
                  })
                }
                className="flex items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2 py-1 text-[11px] text-emerald-300 hover:bg-[#1E2638]"
              >
                <Plus className="h-3 w-3" />
                Osso
              </button>
            </div>

            <div className="max-h-40 space-y-1 overflow-y-auto">
              {bones.map((bone, bIdx) => (
                <div key={`${bone.name}-${bIdx}`} className="rounded border border-[#232B3B] bg-[#0E131C] p-2">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBoneIdx(bIdx);
                        setSelectedCubeIdx(0);
                      }}
                      className={`text-left font-mono text-xs font-medium ${
                        bIdx === selectedBoneIdx ? 'text-emerald-400' : 'text-slate-200'
                      }`}
                    >
                      {bone.name}
                      {bone.parent ? ` ← ${bone.parent}` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateModel((d) => {
                          const target = d['minecraft:geometry'][0].bones[bIdx];
                          target.cubes = target.cubes ?? [];
                          target.cubes.push({ origin: [-2, 0, -2], size: [4, 4, 4], uv: [0, 0] });
                          setSelectedBoneIdx(bIdx);
                          setSelectedCubeIdx(target.cubes.length - 1);
                        })
                      }
                      className="text-[11px] text-sky-400 hover:text-sky-300"
                    >
                      + Cubo
                    </button>
                  </div>

                  {(bone.cubes ?? []).length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {(bone.cubes ?? []).map((_, cIdx) => (
                        <button
                          key={cIdx}
                          type="button"
                          onClick={() => {
                            setSelectedBoneIdx(bIdx);
                            setSelectedCubeIdx(cIdx);
                          }}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                            bIdx === selectedBoneIdx && cIdx === selectedCubeIdx
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                              : 'border-[#232B3B] bg-[#121722] text-slate-400'
                          }`}
                        >
                          Cubo #{cIdx + 1}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Active Bone & Cube Properties */}
          {activeBone && (
            <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4 space-y-3">
              <h2 className="text-xs font-semibold text-slate-200">
                Propriedades: <span className="font-mono text-emerald-400">{activeBone.name}</span>
              </h2>

              <div className="grid grid-cols-3 gap-2">
                {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                  <div key={axis}>
                    <label className="block text-[11px] text-slate-400">Pivô {axis}</label>
                    <input
                      type="number"
                      step="0.5"
                      value={activeBone.pivot[idx]}
                      onChange={(e) =>
                        updateModel((d) => {
                          d['minecraft:geometry'][0].bones[selectedBoneIdx].pivot[idx] =
                            Number(e.target.value) || 0;
                        })
                      }
                      className="mt-0.5 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['Rot X', 'Rot Y', 'Rot Z'] as const).map((label, idx) => (
                  <div key={label}>
                    <label className="block text-[11px] text-slate-400">{label}</label>
                    <input
                      type="number"
                      step="5"
                      value={activeBone.rotation?.[idx] ?? 0}
                      onChange={(e) =>
                        updateModel((d) => {
                          const b = d['minecraft:geometry'][0].bones[selectedBoneIdx];
                          b.rotation = b.rotation ?? [0, 0, 0];
                          b.rotation[idx] = Number(e.target.value) || 0;
                        })
                      }
                      className="mt-0.5 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100"
                    />
                  </div>
                ))}
              </div>

              {activeCube && (
                <div className="border-t border-[#232B3B] pt-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-sky-300">
                      Cubo #{selectedCubeIdx + 1}
                    </span>
                    <button
                      type="button"
                      aria-label="Excluir cubo selecionado"
                      onClick={() =>
                        updateModel((d) => {
                          d['minecraft:geometry'][0].bones[selectedBoneIdx].cubes?.splice(
                            selectedCubeIdx,
                            1,
                          );
                          setSelectedCubeIdx(0);
                        })
                      }
                      className="text-xs text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="inline h-3.5 w-3.5 mr-1" />
                      Remover Cubo
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(['Orig X', 'Orig Y', 'Orig Z'] as const).map((label, idx) => (
                      <div key={label}>
                        <label className="block text-[11px] text-slate-400">{label}</label>
                        <input
                          type="number"
                          step="0.5"
                          value={activeCube.origin[idx]}
                          onChange={(e) =>
                            updateModel((d) => {
                              d['minecraft:geometry'][0].bones[selectedBoneIdx].cubes![
                                selectedCubeIdx
                              ].origin[idx] = Number(e.target.value) || 0;
                            })
                          }
                          className="mt-0.5 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {(['Larg', 'Alt', 'Prof'] as const).map((label, idx) => (
                      <div key={label}>
                        <label className="block text-[11px] text-slate-400">{label}</label>
                        <input
                          type="number"
                          min="0.5"
                          step="0.5"
                          value={activeCube.size[idx]}
                          onChange={(e) =>
                            updateModel((d) => {
                              d['minecraft:geometry'][0].bones[selectedBoneIdx].cubes![
                                selectedCubeIdx
                              ].size[idx] = Math.max(0.5, Number(e.target.value) || 1);
                            })
                          }
                          className="mt-0.5 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(['UV X', 'UV Y'] as const).map((label, idx) => (
                      <div key={label}>
                        <label className="block text-[11px] text-slate-400">{label}</label>
                        <input
                          type="number"
                          min="0"
                          value={Array.isArray(activeCube.uv) ? activeCube.uv[idx] : 0}
                          onChange={(e) =>
                            updateModel((d) => {
                              const c =
                                d['minecraft:geometry'][0].bones[selectedBoneIdx].cubes![
                                  selectedCubeIdx
                                ];
                              if (!Array.isArray(c.uv)) c.uv = [0, 0];
                              c.uv[idx] = Math.max(0, Math.round(Number(e.target.value) || 0));
                            })
                          }
                          className="mt-0.5 w-full rounded border border-[#232B3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
