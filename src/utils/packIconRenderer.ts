import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BedrockGeometryModel, ProjectFile } from '../types/addon.ts';
import { detectTextureCategory, parseBedrockGeometry } from './bedrockGeometry.ts';
import { tryParseJsonObject } from './bedrockAddonRepair.ts';
import { createSpawnEggPngBase64 } from './pngHelper.ts';

export type SceneryTheme =
  | 'ocean'
  | 'nether_fire'
  | 'forest_meadow'
  | 'cave_crystal'
  | 'end_void'
  | 'snow_ice'
  | 'sky_sunset';

export interface SceneryThemeOption {
  id: SceneryTheme;
  label: string;
  description: string;
}

export const SCENERY_OPTIONS: SceneryThemeOption[] = [
  { id: 'sky_sunset', label: 'Horizonte Dourado', description: 'Céu épico ao entardecer com gramado e nuvens' },
  { id: 'ocean', label: 'Oceano & Recifes', description: 'Águas cristalinas, raios solares e corais' },
  { id: 'forest_meadow', label: 'Floresta Verdejante', description: 'Céu azul, colinas e musgo vibrante' },
  { id: 'nether_fire', label: 'Nether & Magma', description: 'Brasas incandescentes, rocha basáltica e lava' },
  { id: 'cave_crystal', label: 'Caverna de Cristais', description: 'Ardósia profunda com ametista e brilho mineral' },
  { id: 'end_void', label: 'Dimensão do End', description: 'Nebulosa violeta, obsidiana e energia arcana' },
  { id: 'snow_ice', label: 'Picos Glaciais', description: 'Neve ártica, gelo compacto e aurora boreal' },
];

export interface ShowcaseSubjectSelection {
  subjectType: 'entity' | 'block' | 'item' | 'spawn_egg';
  subjectPath: string;
  label: string;
  geoModel?: BedrockGeometryModel;
  texturePath?: string;
  textureBase64?: string;
}

interface RenderableFileLike {
  path: string;
  kind: 'text' | 'binary';
  content?: string;
  binaryBase64?: string;
}

interface SceneryPalette {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  sunColor: string;
  sunGlow: string;
  horizonFar: string;
  horizonNear: string;
  particleColor: string;
  pedestalTopHex: number;
  pedestalSideHex: number;
  accentHex: number;
  hemiSky: number;
  hemiGround: number;
  keyColor: number;
  rimColor: number;
  accentEmissive: number;
}

const SCENERY_PALETTES: Record<SceneryTheme, SceneryPalette> = {
  ocean: {
    skyTop: '#032944',
    skyMid: '#075985',
    skyBottom: '#0ea5e9',
    sunColor: '#bae6fd',
    sunGlow: 'rgba(56, 189, 248, 0.45)',
    horizonFar: '#0c4a6e',
    horizonNear: '#063954',
    particleColor: 'rgba(224, 242, 254, 0.72)',
    pedestalTopHex: 0x38bdf8,
    pedestalSideHex: 0x0f766e,
    accentHex: 0x22d3ee,
    hemiSky: 0x7dd3fc,
    hemiGround: 0x0f172a,
    keyColor: 0xe0f2fe,
    rimColor: 0x22d3ee,
    accentEmissive: 0x0891b2,
  },
  nether_fire: {
    skyTop: '#1c0609',
    skyMid: '#450a0a',
    skyBottom: '#b91c1c',
    sunColor: '#fb923c',
    sunGlow: 'rgba(249, 115, 22, 0.5)',
    horizonFar: '#3b0712',
    horizonNear: '#27050c',
    particleColor: 'rgba(253, 186, 116, 0.85)',
    pedestalTopHex: 0x7f1d1d,
    pedestalSideHex: 0x292524,
    accentHex: 0xf97316,
    hemiSky: 0xfdba74,
    hemiGround: 0x1c1917,
    keyColor: 0xffedd5,
    rimColor: 0xf97316,
    accentEmissive: 0xea580c,
  },
  forest_meadow: {
    skyTop: '#0c4a6e',
    skyMid: '#38bdf8',
    skyBottom: '#bae6fd',
    sunColor: '#fef08a',
    sunGlow: 'rgba(254, 240, 138, 0.48)',
    horizonFar: '#166534',
    horizonNear: '#14532d',
    particleColor: 'rgba(190, 242, 100, 0.75)',
    pedestalTopHex: 0x22c55e,
    pedestalSideHex: 0x78350f,
    accentHex: 0x4ade80,
    hemiSky: 0xbae6fd,
    hemiGround: 0x365314,
    keyColor: 0xfffbeb,
    rimColor: 0x34d399,
    accentEmissive: 0x15803d,
  },
  cave_crystal: {
    skyTop: '#090b16',
    skyMid: '#1e1b4b',
    skyBottom: '#312e81',
    sunColor: '#c084fc',
    sunGlow: 'rgba(168, 85, 247, 0.42)',
    horizonFar: '#17153b',
    horizonNear: '#0f172a',
    particleColor: 'rgba(216, 180, 254, 0.78)',
    pedestalTopHex: 0x334155,
    pedestalSideHex: 0x1e293b,
    accentHex: 0xa855f7,
    hemiSky: 0xc4b5fd,
    hemiGround: 0x0f172a,
    keyColor: 0xf5f3ff,
    rimColor: 0x38bdf8,
    accentEmissive: 0x7e22ce,
  },
  end_void: {
    skyTop: '#05020d',
    skyMid: '#2e1065',
    skyBottom: '#581c87',
    sunColor: '#e9d5ff',
    sunGlow: 'rgba(192, 132, 252, 0.48)',
    horizonFar: '#1e1b4b',
    horizonNear: '#09090b',
    particleColor: 'rgba(232, 121, 249, 0.8)',
    pedestalTopHex: 0xd9f99d,
    pedestalSideHex: 0x1e1b4b,
    accentHex: 0xc026d3,
    hemiSky: 0xd8b4fe,
    hemiGround: 0x09090b,
    keyColor: 0xfaf5ff,
    rimColor: 0xc026d3,
    accentEmissive: 0x9333ea,
  },
  snow_ice: {
    skyTop: '#0f172a',
    skyMid: '#0369a1',
    skyBottom: '#7dd3fc',
    sunColor: '#f0f9ff',
    sunGlow: 'rgba(186, 230, 253, 0.5)',
    horizonFar: '#1e3a5f',
    horizonNear: '#0c2340',
    particleColor: 'rgba(248, 250, 252, 0.88)',
    pedestalTopHex: 0xf1f5f9,
    pedestalSideHex: 0x38bdf8,
    accentHex: 0x7dd3fc,
    hemiSky: 0xe0f2fe,
    hemiGround: 0x1e293b,
    keyColor: 0xffffff,
    rimColor: 0x67e8f9,
    accentEmissive: 0x0284c7,
  },
  sky_sunset: {
    skyTop: '#1e1b4b',
    skyMid: '#be185d',
    skyBottom: '#f59e0b',
    sunColor: '#fef08a',
    sunGlow: 'rgba(251, 191, 36, 0.55)',
    horizonFar: '#4c1d95',
    horizonNear: '#1e1b4b',
    particleColor: 'rgba(254, 240, 138, 0.78)',
    pedestalTopHex: 0x10b981,
    pedestalSideHex: 0x78350f,
    accentHex: 0xfbbf24,
    hemiSky: 0xfde68a,
    hemiGround: 0x1e293b,
    keyColor: 0xfffbeb,
    rimColor: 0x38bdf8,
    accentEmissive: 0xd97706,
  },
};

export function inferSceneryTheme(context: {
  preferredScenery?: string | null;
  subjectPath?: string | null;
  prompt?: string | null;
  addonName?: string | null;
}): SceneryTheme {
  const validThemes = new Set<SceneryTheme>([
    'ocean',
    'nether_fire',
    'forest_meadow',
    'cave_crystal',
    'end_void',
    'snow_ice',
    'sky_sunset',
  ]);
  const pref = (context.preferredScenery ?? '').trim().toLowerCase() as SceneryTheme;
  if (validThemes.has(pref)) return pref;

  const haystack = `${context.addonName ?? ''} ${context.prompt ?? ''} ${context.subjectPath ?? ''}`.toLowerCase();

  if (/ocean|oceano|mar|marinh|golfinho|dolphin|tubar[aã]o|shark|peixe|fish|coral|baleia|whale|tridente|axolotl|tartaruga|aqu[aá]t/.test(haystack)) {
    return 'ocean';
  }
  if (/nether|fogo|fire|lava|magma|drag[aã]o|dragon|inferno|blaze|vulc[aã]o|chama|dem[oô]nio|brasa|rubi/.test(haystack)) {
    return 'nether_fire';
  }
  if (/\bend\b|ender|void|vazio|sombra|shadow|c[oó]smic|astral|obsidiana|obsidian|chorus|roxo/.test(haystack)) {
    return 'end_void';
  }
  if (/gelo|ice|neve|snow|glacial|[aá]rtico|frio|frost|congelad|pinguim|polar/.test(haystack)) {
    return 'snow_ice';
  }
  if (/caverna|cave|min[eé]rio|ore|cristal|crystal|ametista|amethyst|esmeralda|diamante|pedra|subsolo|jade/.test(haystack)) {
    return 'cave_crystal';
  }
  if (/floresta|forest|selva|jungle|[aá]rvore|lobo|raposa|urso|jardim|natureza|planta|goblin/.test(haystack)) {
    return 'forest_meadow';
  }
  return 'sky_sunset';
}

export function createStandardBlockBoxGeometry(size = 1): THREE.BoxGeometry {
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

export function createVoxelItemMesh(img: HTMLImageElement, castShadow = true): THREE.Mesh {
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

      addQuad([x0, y0, halfT], [x1, y0, halfT], [x1, y1, halfT], [x0, y1, halfT], [0, 0, 1], col);
      addQuad([x1, y0, -halfT], [x0, y0, -halfT], [x0, y1, -halfT], [x1, y1, -halfT], [0, 0, -1], col);

      if (getAlpha(x, y - 1) < 20) {
        addQuad([x0, y1, halfT], [x1, y1, halfT], [x1, y1, -halfT], [x0, y1, -halfT], [0, 1, 0], col);
      }
      if (getAlpha(x, y + 1) < 20) {
        addQuad([x0, y0, -halfT], [x1, y0, -halfT], [x1, y0, halfT], [x0, y0, halfT], [0, -1, 0], col);
      }
      if (getAlpha(x - 1, y) < 20) {
        addQuad([x0, y0, -halfT], [x0, y0, halfT], [x0, y1, halfT], [x0, y1, -halfT], [-1, 0, 0], col);
      }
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

export function createMinecraftBoxGeometry(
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
    const eastRect = mapFace(u + d + w, v + d, d, h, mirror);
    const westRect = mapFace(u, v + d, d, h, mirror);
    faces = [
      mirror ? eastRect : westRect,
      mirror ? westRect : eastRect,
      mapFace(u + d, v, w, d, mirror),
      mapFace(u + d + w, v, w, d, mirror),
      mapFace(u + d + w + d, v + d, w, h, mirror),
      mapFace(u + d, v + d, w, h, mirror),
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
      faceRect('west', d, h),
      faceRect('east', d, h),
      faceRect('up', w, d),
      faceRect('down', w, d),
      faceRect('south', w, h),
      faceRect('north', w, h),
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

export function selectImportantShowcaseSubject(
  filesMap: Record<string, RenderableFileLike | ProjectFile>,
  preferredSubjectPath?: string,
): ShowcaseSubjectSelection | null {
  const allFiles = Object.values(filesMap);
  const geoFiles = allFiles.filter((f) => f.kind === 'text' && f.path.endsWith('.geo.json') && f.content);
  const nonIconPngs = allFiles.filter(
    (f) => f.kind === 'binary' && f.path.endsWith('.png') && f.binaryBase64 && !f.path.endsWith('pack_icon.png'),
  );

  const findTextureForSlug = (slug: string, category: 'entity' | 'blocks' | 'items'): RenderableFileLike | undefined => {
    const prefix = `resource_pack/textures/${category}/`;
    const exact = nonIconPngs.find((f) => f.path === `${prefix}${slug}.png`);
    if (exact) return exact;
    const partial = nonIconPngs.find((f) => f.path.startsWith(prefix) && f.path.includes(slug));
    if (partial) return partial;
    return nonIconPngs.find((f) => f.path.startsWith(prefix));
  };

  const resolveEntitySelection = (geoFile: RenderableFileLike): ShowcaseSubjectSelection | null => {
    const parsed = parseBedrockGeometry(geoFile.content ?? '');
    if (!parsed.model) return null;
    const slug = geoFile.path.split('/').pop()?.replace(/\.geo\.json$/i, '') || 'entity';

    // Prefer texture declared in matching client_entity
    let matchedTex: RenderableFileLike | undefined;
    const clientEntFile = allFiles.find(
      (f) => f.kind === 'text' && f.path.startsWith('resource_pack/entity/') && (f.path.includes(slug) || geoFiles.length === 1),
    );
    if (clientEntFile?.content) {
      const ceObj = tryParseJsonObject(clientEntFile.content);
      const ce = ceObj?.['minecraft:client_entity'] as Record<string, unknown> | undefined;
      const desc = ce?.description as Record<string, unknown> | undefined;
      const texMap = desc?.textures as Record<string, unknown> | undefined;
      const firstTexRef = texMap ? Object.values(texMap).find((v): v is string => typeof v === 'string') : undefined;
      if (firstTexRef) {
        const normalized = `resource_pack/${firstTexRef.replace(/^resource_pack\//, '').replace(/\.png$/i, '')}.png`;
        matchedTex = nonIconPngs.find((f) => f.path === normalized);
      }
    }
    if (!matchedTex) {
      matchedTex =
        findTextureForSlug(slug, 'entity') ??
        nonIconPngs.find((f) => detectTextureCategory(f.path) === 'entity');
    }

    return {
      subjectType: 'entity',
      subjectPath: geoFile.path,
      label: slug,
      geoModel: parsed.model,
      texturePath: matchedTex?.path,
      textureBase64: matchedTex?.binaryBase64,
    };
  };

  if (preferredSubjectPath) {
    const cleanPref = preferredSubjectPath.toLowerCase();
    const prefSlug = cleanPref.split('/').pop()?.replace(/\.(entity|geo|render_controllers)?\.(json|png)$/i, '').replace(/\.(json|png)$/i, '') || '';

    const prefGeo = geoFiles.find(
      (f) => f.path.toLowerCase() === cleanPref || (prefSlug && f.path.toLowerCase().includes(prefSlug)),
    );
    if (prefGeo && (cleanPref.includes('entity') || cleanPref.endsWith('.geo.json') || cleanPref.includes('models/'))) {
      const sel = resolveEntitySelection(prefGeo);
      if (sel) return sel;
    }

    if (cleanPref.includes('block')) {
      const blkTex =
        nonIconPngs.find((f) => f.path.toLowerCase() === cleanPref) ??
        findTextureForSlug(prefSlug, 'blocks');
      if (blkTex) {
        return {
          subjectType: 'block',
          subjectPath: blkTex.path,
          label: prefSlug || 'block',
          texturePath: blkTex.path,
          textureBase64: blkTex.binaryBase64,
        };
      }
    }

    if (cleanPref.includes('item')) {
      const itmTex =
        nonIconPngs.find((f) => f.path.toLowerCase() === cleanPref) ??
        findTextureForSlug(prefSlug, 'items');
      if (itmTex) {
        return {
          subjectType: 'item',
          subjectPath: itmTex.path,
          label: prefSlug || 'item',
          texturePath: itmTex.path,
          textureBase64: itmTex.binaryBase64,
        };
      }
    }
  }

  // Priority 1: Entity .geo.json (most visually iconic centerpiece in an add-on)
  if (geoFiles.length > 0) {
    const sel = resolveEntitySelection(geoFiles[0]);
    if (sel) return sel;
  }

  // Priority 2: Custom Block
  const blockTex = nonIconPngs.find(
    (f) => f.path.startsWith('resource_pack/textures/blocks/') || detectTextureCategory(f.path) === 'block',
  );
  if (blockTex) {
    const slug = blockTex.path.split('/').pop()?.replace(/\.png$/i, '') || 'block';
    return {
      subjectType: 'block',
      subjectPath: blockTex.path,
      label: slug,
      texturePath: blockTex.path,
      textureBase64: blockTex.binaryBase64,
    };
  }

  // Priority 3: Custom Item
  const itemTex = nonIconPngs.find(
    (f) => f.path.startsWith('resource_pack/textures/items/') || detectTextureCategory(f.path) === 'item',
  );
  if (itemTex) {
    const slug = itemTex.path.split('/').pop()?.replace(/\.png$/i, '') || 'item';
    return {
      subjectType: 'item',
      subjectPath: itemTex.path,
      label: slug,
      texturePath: itemTex.path,
      textureBase64: itemTex.binaryBase64,
    };
  }

  // Priority 4: Any non-icon PNG (entity skin without geo, spawn egg, etc.)
  const anyPng = nonIconPngs[0];
  if (anyPng) {
    const cat = detectTextureCategory(anyPng.path);
    const slug = anyPng.path.split('/').pop()?.replace(/\.png$/i, '') || 'asset';
    return {
      subjectType: cat === 'spawn_egg' ? 'spawn_egg' : 'item',
      subjectPath: anyPng.path,
      label: slug,
      texturePath: anyPng.path,
      textureBase64: anyPng.binaryBase64,
    };
  }

  return null;
}

function loadImageFromBase64(base64: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/png;base64,${base64}`;
  });
}

function paintSceneryBackdrop(ctx: CanvasRenderingContext2D, size: number, theme: SceneryTheme, palette: SceneryPalette) {
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, palette.skyTop);
  grad.addColorStop(0.58, palette.skyMid);
  grad.addColorStop(1, palette.skyBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Sun / Moon / Portal light glow
  const sunX = size * 0.78;
  const sunY = size * 0.22;
  const glow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, size * 0.42);
  glow.addColorStop(0, palette.sunGlow);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Blocky Minecraft sun/moon square
  const sunSize = Math.round(size * 0.14);
  ctx.fillStyle = palette.sunColor;
  ctx.globalAlpha = 0.92;
  ctx.fillRect(sunX - sunSize / 2, sunY - sunSize / 2, sunSize, sunSize);
  ctx.globalAlpha = 1;

  if (theme === 'ocean') {
    // Underwater caustic light shafts
    ctx.save();
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = 'rgba(186, 230, 253, 0.09)';
      ctx.beginPath();
      const bx = size * (0.12 + i * 0.24);
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx + 26, 0);
      ctx.lineTo(bx - 18, size);
      ctx.lineTo(bx - 42, size);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  } else if (theme === 'end_void' || theme === 'cave_crystal') {
    // Crisp star/crystal specks in upper sky
    ctx.fillStyle = palette.particleColor;
    const coords = [
      [0.12, 0.14], [0.26, 0.09], [0.42, 0.19], [0.55, 0.1], [0.64, 0.25],
      [0.18, 0.31], [0.89, 0.14], [0.91, 0.34], [0.33, 0.28], [0.08, 0.24],
    ];
    for (const [rx, ry] of coords) {
      ctx.fillRect(Math.round(rx * size), Math.round(ry * size), 3, 3);
    }
  } else {
    // Layered blocky clouds
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(size * 0.08, size * 0.16, size * 0.28, 12);
    ctx.fillRect(size * 0.14, size * 0.12, size * 0.16, 8);
    ctx.fillRect(size * 0.45, size * 0.25, size * 0.22, 10);
  }

  // Distant stepped voxel horizon mountains / reef / basalt pillars
  const horizonBaseY = Math.round(size * 0.72);
  const cols = 16;
  const colW = size / cols;
  const heightsFar = [24, 34, 46, 38, 28, 22, 32, 48, 52, 36, 26, 30, 44, 54, 40, 28];
  ctx.fillStyle = palette.horizonFar;
  for (let i = 0; i < cols; i++) {
    const h = heightsFar[i % heightsFar.length];
    ctx.fillRect(Math.floor(i * colW), horizonBaseY - h, Math.ceil(colW) + 1, size - (horizonBaseY - h));
  }

  const heightsNear = [18, 24, 16, 12, 20, 28, 16, 10, 14, 22, 30, 18, 14, 20, 26, 18];
  ctx.fillStyle = palette.horizonNear;
  for (let i = 0; i < cols; i++) {
    const h = heightsNear[i % heightsNear.length];
    ctx.fillRect(Math.floor(i * colW), size * 0.82 - h, Math.ceil(colW) + 1, size);
  }
}

function paintSceneryForeground(ctx: CanvasRenderingContext2D, size: number, palette: SceneryPalette) {
  // Subtle atmospheric motes (bubbles/embers/fireflies/snow)
  const motes = [
    [0.14, 0.68, 4], [0.22, 0.48, 3], [0.82, 0.56, 4], [0.88, 0.74, 3],
    [0.74, 0.38, 3], [0.1, 0.35, 3], [0.46, 0.14, 2], [0.91, 0.26, 3],
  ];
  ctx.fillStyle = palette.particleColor;
  for (const [rx, ry, sz] of motes) {
    ctx.fillRect(Math.round(rx * size), Math.round(ry * size), sz, sz);
  }

  // Soft edge vignette & crisp pixel frame border
  const vig = ctx.createRadialGradient(size / 2, size / 2, size * 0.34, size / 2, size / 2, size * 0.76);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(2,6,23,0.38)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, size - 4, size - 4);
}

function buildPedestalGroup(palette: SceneryPalette, theme: SceneryTheme): THREE.Group {
  const grp = new THREE.Group();

  const topMat = new THREE.MeshStandardMaterial({
    color: palette.pedestalTopHex,
    roughness: 0.82,
    metalness: 0.06,
  });
  const sideMat = new THREE.MeshStandardMaterial({
    color: palette.pedestalSideHex,
    roughness: 0.9,
    metalness: 0.04,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: palette.accentHex,
    emissive: palette.accentEmissive,
    emissiveIntensity: theme === 'nether_fire' || theme === 'cave_crystal' || theme === 'end_void' ? 0.55 : 0.22,
    roughness: 0.45,
    metalness: 0.15,
  });

  // Main upper terrain slab (top surface flush at y = 0)
  const topSlab = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.18, 2.15), topMat);
  topSlab.position.set(0, -0.09, 0);
  topSlab.receiveShadow = true;
  grp.add(topSlab);

  // Lower bedrock/soil step
  const lowerSlab = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.24, 1.85), sideMat);
  lowerSlab.position.set(0, -0.3, 0);
  grp.add(lowerSlab);

  // Corner voxel scenery props (crystals / corals / moss tufts)
  const propOffsets: Array<[number, number, number, number, number, number]> = [
    [-0.86, 0.11, -0.78, 0.24, 0.22, 0.24],
    [0.82, 0.08, -0.84, 0.22, 0.16, 0.22],
    [0.86, 0.13, 0.78, 0.2, 0.26, 0.2],
  ];
  for (const [px, py, pz, sx, sy, sz] of propOffsets) {
    const prop = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), accentMat);
    prop.position.set(px, py, pz);
    prop.castShadow = true;
    grp.add(prop);
  }

  return grp;
}

function buildSubjectGroupFromSpec(params: {
  subjectType: 'entity' | 'block' | 'item' | 'spawn_egg';
  geoModel?: BedrockGeometryModel;
  texture?: THREE.Texture;
  img?: HTMLImageElement;
}): THREE.Group {
  const group = new THREE.Group();

  if (params.subjectType === 'block') {
    const blockGeom = createStandardBlockBoxGeometry(1);
    const blockMat = new THREE.MeshStandardMaterial({
      color: params.texture ? 0xffffff : 0x10b981,
      map: params.texture ?? null,
      roughness: 0.82,
      metalness: 0.06,
      alphaTest: params.texture ? 0.05 : 0,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(blockGeom, blockMat);
    mesh.position.set(0, 0.5, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  }

  if (params.subjectType === 'item' || params.subjectType === 'spawn_egg') {
    if (params.img) {
      const voxelMesh = createVoxelItemMesh(params.img, true);
      group.add(voxelMesh);
      return group;
    }
    const itemGeom = createStandardBlockBoxGeometry(1);
    itemGeom.scale(1, 1, 0.08);
    const itemMat = new THREE.MeshStandardMaterial({
      color: params.subjectType === 'spawn_egg' ? 0x06b6d4 : 0x38bdf8,
      map: params.texture ?? null,
      roughness: 0.65,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(itemGeom, itemMat);
    mesh.position.set(0, 0.6, 0);
    group.add(mesh);
    return group;
  }

  // Entity geometry from .geo.json
  const geoEntry = params.geoModel?.['minecraft:geometry']?.[0];
  if (!geoEntry || !Array.isArray(geoEntry.bones) || geoEntry.bones.length === 0) {
    const fallbackMesh = new THREE.Mesh(
      createStandardBlockBoxGeometry(1),
      new THREE.MeshStandardMaterial({
        color: params.texture ? 0xffffff : 0x38bdf8,
        map: params.texture ?? null,
        roughness: 0.72,
        metalness: 0.08,
      }),
    );
    fallbackMesh.position.set(0, 0.5, 0);
    group.add(fallbackMesh);
    return group;
  }

  const texW = geoEntry.description.texture_width || 64;
  const texH = geoEntry.description.texture_height || 64;

  const material = new THREE.MeshStandardMaterial({
    color: params.texture ? 0xffffff : 0x38bdf8,
    map: params.texture ?? null,
    roughness: 0.72,
    metalness: 0.08,
    alphaTest: params.texture ? 0.1 : 0,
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

    for (const cube of bone.cubes ?? []) {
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
      mesh.castShadow = true;
      mesh.receiveShadow = true;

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
        const cx = ox + sx / 2 - px;
        const cy = oy + sy / 2 - py;
        const cz = oz + sz / 2 - pz;
        mesh.position.set(cx / 16, cy / 16, cz / 16);
        bGroup.add(mesh);
      }
    }

    createdBones.set(bone.name, bGroup);
  }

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
      group.add(grp);
    }
  }

  return group;
}

export async function renderShowcasePackIcon(params: {
  filesMap?: Record<string, RenderableFileLike | ProjectFile>;
  explicitSubject?: ShowcaseSubjectSelection;
  preferredSubjectPath?: string;
  preferredScenery?: string;
  addonName?: string;
  prompt?: string;
  size?: number;
}): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  const size = params.size ?? 256;
  const selection =
    params.explicitSubject ??
    (params.filesMap
      ? selectImportantShowcaseSubject(params.filesMap, params.preferredSubjectPath)
      : null);

  if (!selection) return null;

  const scenery = inferSceneryTheme({
    preferredScenery: params.preferredScenery,
    subjectPath: selection.subjectPath,
    prompt: params.prompt,
    addonName: params.addonName,
  });
  const palette = SCENERY_PALETTES[scenery];

  const effectiveBase64 =
    selection.textureBase64 ||
    (selection.subjectType === 'spawn_egg' ? createSpawnEggPngBase64('#10B981', '#0F172A') : undefined);
  const img = effectiveBase64 ? await loadImageFromBase64(effectiveBase64) : null;

  const compositeCanvas = document.createElement('canvas');
  compositeCanvas.width = size;
  compositeCanvas.height = size;
  const ctx = compositeCanvas.getContext('2d');
  if (!ctx) return null;

  paintSceneryBackdrop(ctx, size, scenery, palette);

  let renderer: THREE.WebGLRenderer | null = null;
  let envRenderTarget: THREE.WebGLRenderTarget | null = null;
  let scene: THREE.Scene | null = null;
  let texture: THREE.Texture | undefined;

  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.setPixelRatio(1);
    renderer.setSize(size, size);
    renderer.setClearColor(0x000000, 0);

    scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(renderer);
    envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRenderTarget.texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(palette.keyColor, 2.0);
    keyLight.position.set(-3.5, 5.5, -4.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(palette.rimColor, 1.1);
    rimLight.position.set(4.5, 2.8, 3.5);
    scene.add(rimLight);

    if (img) {
      texture = new THREE.Texture(img);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.needsUpdate = true;
    }

    const pedestalGroup = buildPedestalGroup(palette, scenery);
    scene.add(pedestalGroup);

    const subjectGroup = buildSubjectGroupFromSpec({
      subjectType: selection.subjectType,
      geoModel: selection.geoModel,
      texture,
      img: img ?? undefined,
    });

    // Normalize subject size and ground it cleanly on the pedestal
    subjectGroup.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(subjectGroup);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.25);
    const normScale = 1.48 / maxDim;
    subjectGroup.scale.setScalar(normScale);

    // Slight heroic tilt for flat voxel items
    if (selection.subjectType === 'item' || selection.subjectType === 'spawn_egg') {
      subjectGroup.rotation.y = THREE.MathUtils.degToRad(24);
    }

    subjectGroup.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(subjectGroup);
    const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
    const hoverLift = selection.subjectType === 'item' || selection.subjectType === 'spawn_egg' ? 0.16 : 0;
    subjectGroup.position.x -= scaledCenter.x;
    subjectGroup.position.z -= scaledCenter.z;
    subjectGroup.position.y += -scaledBox.min.y + hoverLift;
    scene.add(subjectGroup);

    // Contact shadow disc
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.75, 24),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.008;
    scene.add(shadowDisc);

    // Frame camera on negative-Z hero 3/4 side so Bedrock entity fronts (-Z) face the viewer!
    subjectGroup.updateMatrixWorld(true);
    const finalBox = new THREE.Box3().setFromObject(subjectGroup);
    const finalCenter = finalBox.getCenter(new THREE.Vector3());
    const sphere = finalBox.getBoundingSphere(new THREE.Sphere());

    const fov = 38;
    const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 60);
    const target = new THREE.Vector3(finalCenter.x, finalCenter.y - 0.08, finalCenter.z);
    const fitDist = (Math.max(0.88, sphere.radius) / Math.sin(THREE.MathUtils.degToRad(fov / 2))) * 1.24;
    const camDir = new THREE.Vector3(-0.56, 0.32, -0.76).normalize();
    camera.position.copy(target).addScaledVector(camDir, fitDist);
    camera.lookAt(target);

    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, 0, 0, size, size);
  } catch {
    // Clean 2D canvas fallback if WebGL context is unavailable
    if (img) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      const drawSize = Math.round(size * 0.56);
      const dx = Math.round((size - drawSize) / 2);
      const dy = Math.round((size - drawSize) / 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.fillRect(dx + 6, dy + 8, drawSize, drawSize);
      ctx.drawImage(img, dx, dy, drawSize, drawSize);
      ctx.restore();
    }
  } finally {
    if (texture) texture.dispose();
    if (scene) {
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
      scene.environment = null;
      scene.clear();
    }
    if (envRenderTarget) envRenderTarget.dispose();
    if (renderer) {
      try {
        const gl = renderer.getContext();
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // ignore
      }
      renderer.dispose();
    }
  }

  paintSceneryForeground(ctx, size, palette);

  const dataUrl = compositeCanvas.toDataURL('image/png');
  return dataUrl.replace(/^data:image\/png;base64,/, '');
}
