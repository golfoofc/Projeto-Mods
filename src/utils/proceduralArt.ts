import type { BedrockBone } from '../types/addon.ts';
import {
  collectAllUvRects,
  createGeometryForPrompt,
  detectGeometryArchetype,
  type GeometryArchetype,
} from './bedrockGeometry.ts';
import { createPixelGridPngBase64 } from './pngHelper.ts';

export interface ThemePalette {
  name: string;
  primary: string;
  secondary: string;
  highlight: string;
  belly: string;
  outline: string;
  eyeDark: string;
  eyeShine: string;
  accent: string;
}

export function resolveThemePalette(prompt: string, archetype?: GeometryArchetype): ThemePalette {
  const lower = prompt.toLowerCase();

  if (archetype === 'dolphin' || /golfinho|dolphin|oceano|marinho|orca/.test(lower)) {
    if (/rosa|pink|cor-de-rosa|boto/.test(lower)) {
      return {
        name: 'boto_rosa',
        primary: '#F472B6',
        secondary: '#DB2777',
        highlight: '#FBCFE8',
        belly: '#FFF1F2',
        outline: '#831843',
        eyeDark: '#0F172A',
        eyeShine: '#FFFFFF',
        accent: '#38BDF8',
      };
    }
    if (/dourad|gold|solar/.test(lower)) {
      return {
        name: 'golfinho_dourado',
        primary: '#F59E0B',
        secondary: '#B45309',
        highlight: '#FDE68A',
        belly: '#FEF3C7',
        outline: '#78350F',
        eyeDark: '#0F172A',
        eyeShine: '#FFFFFF',
        accent: '#38BDF8',
      };
    }
    return {
      name: 'golfinho_oceanico',
      primary: '#7FA8C9',
      secondary: '#52789A',
      highlight: '#B8D4E8',
      belly: '#EEF6FC',
      outline: '#2B4257',
      eyeDark: '#0B1220',
      eyeShine: '#FFFFFF',
      accent: '#38BDF8',
    };
  }

  if (/rubi|ruby|fogo|fire|chama|magma|lava|vermelh|f[eê]nix|phoenix/.test(lower)) {
    return {
      name: 'rubi_ignis',
      primary: '#EF4444',
      secondary: '#B91C1C',
      highlight: '#FCA5A5',
      belly: '#FDE047',
      outline: '#450A0A',
      eyeDark: '#18181B',
      eyeShine: '#FEF08A',
      accent: '#F97316',
    };
  }

  if (/esmeralda|emerald|floresta|forest|verde|jade|veneno/.test(lower)) {
    return {
      name: 'esmeralda_jade',
      primary: '#10B981',
      secondary: '#047857',
      highlight: '#6EE7B7',
      belly: '#D1FAE5',
      outline: '#022C22',
      eyeDark: '#0B1220',
      eyeShine: '#FFFFFF',
      accent: '#34D399',
    };
  }

  if (/ametista|amethyst|void|vazio|roxo|ender|m[aá]gic|arcano/.test(lower)) {
    return {
      name: 'ametista_arcana',
      primary: '#A855F7',
      secondary: '#7E22CE',
      highlight: '#E9D5FF',
      belly: '#F3E8FF',
      outline: '#3B0764',
      eyeDark: '#09090B',
      eyeShine: '#F0ABFC',
      accent: '#38BDF8',
    };
  }

  if (/gelo|ice|neve|frost|polar|cristal|diamante/.test(lower)) {
    return {
      name: 'cristal_glacial',
      primary: '#38BDF8',
      secondary: '#0284C7',
      highlight: '#BAE6FD',
      belly: '#F0F9FF',
      outline: '#0C4A6E',
      eyeDark: '#0F172A',
      eyeShine: '#FFFFFF',
      accent: '#A5F3FC',
    };
  }

  if (/raposa|fox|tigre|outono|laranja/.test(lower)) {
    return {
      name: 'raposa_solar',
      primary: '#F97316',
      secondary: '#C2410C',
      highlight: '#FDBA74',
      belly: '#FFF7ED',
      outline: '#431407',
      eyeDark: '#09090B',
      eyeShine: '#FFFFFF',
      accent: '#FACC15',
    };
  }

  if (/ouro|gold|sol|real|coroa|dourad/.test(lower)) {
    return {
      name: 'ouro_real',
      primary: '#EAB308',
      secondary: '#A16207',
      highlight: '#FEF08A',
      belly: '#FEFCE8',
      outline: '#422006',
      eyeDark: '#0F172A',
      eyeShine: '#FFFFFF',
      accent: '#38BDF8',
    };
  }

  if (archetype === 'canine') {
    return {
      name: 'lobo_prata',
      primary: '#94A3B8',
      secondary: '#64748B',
      highlight: '#CBD5E1',
      belly: '#F1F5F9',
      outline: '#1E293B',
      eyeDark: '#09090B',
      eyeShine: '#FDE047',
      accent: '#38BDF8',
    };
  }

  return {
    name: 'oceano_celeste',
    primary: '#38BDF8',
    secondary: '#0284C7',
    highlight: '#BAE6FD',
    belly: '#E0F2FE',
    outline: '#0C4A6E',
    eyeDark: '#0F172A',
    eyeShine: '#FFFFFF',
    accent: '#10B981',
  };
}

function makeGrid(size: number, fill = '.'): string[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => fill));
}

function plot(grid: string[][], x: number, y: number, sym: string): void {
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix >= 0 && iy >= 0 && ix < w && iy < h) {
    grid[iy][ix] = sym;
  }
}

function fillRect(
  grid: string[][],
  x: number,
  y: number,
  w: number,
  h: number,
  sym: string,
): void {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.ceil(x + w);
  const y1 = Math.ceil(y + h);
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      plot(grid, px, py, sym);
    }
  }
}

function paintUvAlignedEntityGrid(
  prompt: string,
  size: number,
  bonesOverride?: BedrockBone[],
): string[][] {
  const grid = makeGrid(size, 'P');
  // Background neutral fill inside UV sheet
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      grid[y][x] = (x + y) % 8 === 0 ? 'S' : 'P';
    }
  }

  const archetype = detectGeometryArchetype(prompt);
  const geo = createGeometryForPrompt(prompt);
  const geoDesc = geo['minecraft:geometry'][0].description;
  const bones = bonesOverride ?? geo['minecraft:geometry'][0].bones;
  const uvScale = size / (geoDesc.texture_width || 64);

  const rects = collectAllUvRects(bones);
  for (const r of rects) {
    const rx = Math.round(r.x * uvScale);
    const ry = Math.round(r.y * uvScale);
    const rw = Math.max(1, Math.round(r.w * uvScale));
    const rh = Math.max(1, Math.round(r.h * uvScale));
    const bLower = r.boneName.toLowerCase();

    const isBellyFace =
      r.face === 'D' && (bLower.includes('body') || bLower.includes('head') || bLower.includes('tail') || bLower.includes('jaw'));

    if (isBellyFace) {
      fillRect(grid, rx, ry, rw, rh, 'B');
      continue;
    }

    if (bLower.includes('fin') || bLower.includes('wing')) {
      fillRect(grid, rx, ry, rw, rh, 'S');
      if (rw > 2 && rh > 1) {
        fillRect(grid, rx + 1, ry, Math.max(1, rw - 2), Math.max(1, rh - 1), 'P');
      }
      if (r.face === 'U') {
        fillRect(grid, rx, ry, rw, 1, 'H');
      }
      continue;
    }

    // Standard shading for body/head/tail
    fillRect(grid, rx, ry, rw, rh, 'P');

    // Dorsal highlight along top face
    if (r.face === 'U') {
      fillRect(grid, rx, ry, rw, rh, 'H');
      if (rw >= 3 && rh >= 3) {
        fillRect(grid, rx + 1, ry + 1, rw - 2, rh - 2, 'P');
      }
      // Blowhole / forehead marking on head U face
      if (bLower === 'head' && r.cubeIndex === 0 && rw >= 4 && rh >= 3) {
        const cx = rx + Math.floor(rw / 2);
        const cy = ry + Math.floor(rh / 2);
        if (archetype === 'dolphin' || archetype === 'aquatic_fish') {
          plot(grid, cx - 1, cy, 'O');
          plot(grid, cx, cy, 'O');
        } else {
          plot(grid, cx - 1, cy, 'A');
          plot(grid, cx, cy, 'A');
        }
      }
      continue;
    }

    // Countershaded light belly on lower portion of lateral/front faces
    if (
      (r.face === 'E' || r.face === 'W' || r.face === 'N' || r.face === 'S') &&
      (bLower.includes('body') || bLower.includes('head') || bLower.includes('tail') || bLower.includes('neck'))
    ) {
      const bellyRows = Math.max(1, Math.floor(rh * 0.34));
      fillRect(grid, rx, ry + rh - bellyRows, rw, bellyRows, 'B');

      // Subtle dappled highlight near dorsal ridge
      if (rw >= 4) {
        fillRect(grid, rx + 1, ry, rw - 2, 1, 'H');
      }
    }

    // Jaw lower cube painted bright pale belly
    if (bLower === 'head' && r.cubeIndex >= 2) {
      fillRect(grid, rx, ry, rw, rh, 'B');
    } else if (bLower === 'head' && r.cubeIndex === 1) {
      // Snout / rostrum cube: dorsal slate blue, pale underside
      fillRect(grid, rx, ry, rw, rh, 'P');
      if (rh >= 2) {
        fillRect(grid, rx, ry + rh - 1, rw, 1, 'B');
      }
    }

    // Expressive eyes on head lateral faces (E & W) and/or front face (N)
    if (bLower === 'head' && r.cubeIndex === 0 && rw >= 3 && rh >= 3) {
      if (r.face === 'W') {
        // Facing -Z forward is at right edge of W face (x = rx + rw - 2)
        const ex = rx + Math.max(1, rw - 2);
        const ey = ry + Math.max(1, Math.floor(rh * 0.45));
        plot(grid, ex, ey, 'E');
        plot(grid, ex - 1, ey, 'W');
        plot(grid, ex, ey - 1, 'S');
      } else if (r.face === 'E') {
        // Facing -Z forward is at left edge of E face (x = rx + 1)
        const ex = rx + 1;
        const ey = ry + Math.max(1, Math.floor(rh * 0.45));
        plot(grid, ex, ey, 'E');
        plot(grid, ex + 1, ey, 'W');
        plot(grid, ex, ey - 1, 'S');
      } else if (r.face === 'N' && (archetype === 'canine' || archetype === 'golem' || archetype === 'humanoid' || archetype === 'insect')) {
        const ey = ry + Math.max(1, Math.floor(rh * 0.42));
        plot(grid, rx + 1, ey, 'E');
        plot(grid, rx + 2, ey, 'W');
        plot(grid, rx + rw - 2, ey, 'E');
        plot(grid, rx + rw - 3, ey, 'W');
        if (archetype === 'canine') {
          plot(grid, rx + Math.floor(rw / 2), ry + rh - 2, 'O');
        }
      }
    }
  }

  return grid;
}

function paintItemSpriteGrid(prompt: string, size: number): string[][] {
  const lower = prompt.toLowerCase();
  const grid = makeGrid(size, '.');
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;

  if (/espada|sword|l[aâ]mina|adaga|sabre/.test(lower)) {
    // Diagonal pixel-art sword with outline, gleaming blade edge, crossguard, and pommel
    for (let i = 2; i < size - 2; i++) {
      const bx = size - 1 - i;
      const by = i;
      if (i < size - 5) {
        plot(grid, bx, by, 'H');
        plot(grid, bx - 1, by, 'P');
        plot(grid, bx, by + 1, 'S');
        plot(grid, bx - 1, by - 1, 'O');
        plot(grid, bx + 1, by + 1, 'O');
      }
    }
    // Crossguard
    const gx = Math.round(size * 0.31);
    const gy = Math.round(size * 0.69);
    for (let d = -2; d <= 2; d++) {
      plot(grid, gx + d, gy + d, 'A');
      plot(grid, gx + d, gy + d + 1, 'O');
    }
    // Grip & pommel
    plot(grid, gx - 1, gy + 1, 'O');
    plot(grid, gx - 2, gy + 2, 'B');
    plot(grid, Math.max(1, gx - 3), Math.min(size - 2, gy + 3), 'A');
    return grid;
  }

  if (/b[uú]ssola|compass|rel[oó]gio|medidor/.test(lower)) {
    const rOuter = size * 0.42;
    const rInner = size * 0.31;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= rOuter && d > rInner) grid[y][x] = d > rOuter - 1.1 ? 'O' : 'S';
        else if (d <= rInner) grid[y][x] = 'B';
      }
    }
    // Needle
    for (let k = -Math.floor(rInner * 0.7); k <= Math.floor(rInner * 0.7); k++) {
      plot(grid, cx + k * 0.6, cy - k * 0.6, k >= 0 ? 'A' : 'E');
    }
    plot(grid, cx, cy, 'W');
    return grid;
  }

  if (/golfinho|peixe|dolphin|aqu[aá]t|tridente/.test(lower)) {
    // Stylized dolphin / fish emblem sprite inside transparent canvas
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x - cx) / (size * 0.38);
        const ny = (y - cy) / (size * 0.24);
        const body = nx * nx + ny * ny;
        if (body <= 1.0) {
          grid[y][x] = ny > 0.25 ? 'B' : ny < -0.35 ? 'H' : 'P';
        }
      }
    }
    // Dorsal fin
    plot(grid, cx, cy - size * 0.28, 'S');
    plot(grid, cx + 1, cy - size * 0.24, 'P');
    // Snout
    plot(grid, cx - size * 0.4, cy + 1, 'P');
    plot(grid, cx - size * 0.44, cy + 1, 'H');
    // Tail fluke
    plot(grid, cx + size * 0.4, cy - 2, 'S');
    plot(grid, cx + size * 0.4, cy + 2, 'S');
    // Eye
    plot(grid, cx - size * 0.2, cy - 1, 'E');
    return grid;
  }

  // Faceted gem / amulet / diamond sprite
  const maxManh = size * 0.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const m = Math.abs(x - cx) + Math.abs(y - cy);
      if (m <= maxManh) {
        if (m > maxManh - 1.2) grid[y][x] = 'O';
        else if (x < cx && y < cy) grid[y][x] = 'H';
        else if (m < maxManh * 0.42) grid[y][x] = 'A';
        else if (x > cx && y > cy) grid[y][x] = 'S';
        else grid[y][x] = 'P';
      }
    }
  }
  plot(grid, cx - 1, cy - 1, 'W');
  return grid;
}

function paintBlockGrid(prompt: string, size: number): string[][] {
  const lower = prompt.toLowerCase();
  const isOre = /min[eé]rio|ore|rubi|esmeralda|ametista|cristal|gema/.test(lower);
  const grid = makeGrid(size, 'S');

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x === 0 || y === 0 || x === size - 1 || y === size - 1) {
        grid[y][x] = 'O';
        continue;
      }
      if (isOre) {
        // Stone speckle base + vivid gem veins
        const speckle = (x * 7 + y * 13) % 5 === 0 ? 'B' : 'O';
        grid[y][x] = (x + y * 2) % 3 === 0 ? 'B' : speckle === 'B' ? 'S' : 'O';
        // Mineral clusters
        const cluster =
          (Math.abs(x - size * 0.3) <= 1 && Math.abs(y - size * 0.32) <= 1) ||
          (Math.abs(x - size * 0.68) <= 1 && Math.abs(y - size * 0.42) <= 1) ||
          (Math.abs(x - size * 0.45) <= 1 && Math.abs(y - size * 0.72) <= 1);
        if (cluster) {
          grid[y][x] = (x + y) % 2 === 0 ? 'H' : 'P';
        }
      } else {
        const tile = (x + y) % 4 === 0 ? 'H' : (x * 3 + y) % 5 === 0 ? 'S' : 'P';
        grid[y][x] = tile;
      }
    }
  }
  return grid;
}

function paintPackIconGrid(prompt: string, size: number): string[][] {
  const grid = makeGrid(size, 'O');
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const border = x < 2 || y < 2 || x >= size - 2 || y >= size - 2;
      if (border) {
        grid[y][x] = 'A';
        continue;
      }
      const d = Math.hypot(x - cx, y - cy);
      if (d < size * 0.36) {
        grid[y][x] = d < size * 0.22 ? 'H' : 'P';
      } else {
        grid[y][x] = (x + y) % 6 === 0 ? 'S' : 'O';
      }
    }
  }

  // Stamp recognizable central emblem
  const inner = paintItemSpriteGrid(prompt, Math.max(16, Math.floor(size * 0.75)));
  const off = Math.floor((size - inner.length) / 2);
  for (let y = 0; y < inner.length; y++) {
    for (let x = 0; x < inner.length; x++) {
      if (inner[y][x] !== '.') {
        plot(grid, x + off, y + off, inner[y][x]);
      }
    }
  }
  return grid;
}

export function buildThematicTextureGrid(params: {
  prompt: string;
  category: 'entity' | 'block' | 'item' | 'particle' | 'pack_icon';
  size: number;
  bones?: BedrockBone[];
}): {
  palette: Array<{ symbol: string; hex: string }>;
  paletteMap: Record<string, string>;
  rows: string[];
} {
  const archetype = detectGeometryArchetype(params.prompt);
  const theme = resolveThemePalette(params.prompt, archetype);

  const paletteMap: Record<string, string> = {
    '.': 'transparent',
    P: theme.primary,
    S: theme.secondary,
    H: theme.highlight,
    B: theme.belly,
    O: theme.outline,
    E: theme.eyeDark,
    W: theme.eyeShine,
    A: theme.accent,
  };

  let grid: string[][];
  if (params.category === 'entity') {
    grid = paintUvAlignedEntityGrid(params.prompt, params.size, params.bones);
  } else if (params.category === 'block') {
    grid = paintBlockGrid(params.prompt, params.size);
  } else if (params.category === 'pack_icon') {
    grid = paintPackIconGrid(params.prompt, params.size);
  } else {
    grid = paintItemSpriteGrid(params.prompt, params.size);
  }

  const rows = grid.map((row) => row.join(''));
  const palette = Object.entries(paletteMap).map(([symbol, hex]) => ({ symbol, hex }));
  return { palette, paletteMap, rows };
}

export function createProceduralTextureBase64(params: {
  prompt: string;
  category: 'entity' | 'block' | 'item' | 'particle' | 'pack_icon';
  size: 16 | 32 | 64;
  bones?: BedrockBone[];
}): string {
  const { paletteMap, rows } = buildThematicTextureGrid(params);
  return createPixelGridPngBase64(params.size, paletteMap, rows);
}
