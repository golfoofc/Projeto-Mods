import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase.ts';
import type { BedrockBone, BedrockCube, BedrockGeometryModel, ProjectFile } from '../types/addon.ts';
import { inferMimeType, isUnsafePath, normalizeProjectPath, slugifyIdentifier } from './pathUtils.ts';
import { generateDistinctUuids, generateUuid, isValidUuid } from './uuid.ts';

export function parseVersionTuple(versionStr: string): [number, number, number] {
  const parts = String(versionStr || '')
    .split('.')
    .map((n) => parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 26;
  const patch = Number.isFinite(parts[2]) ? parts[2] : minor === 26 ? 20 : 0;
  return [major, minor, patch];
}

export function stripJsonCodeFencesAndTrailingCommas(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/^```(?:json|jsonc)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned.replace(/,(\s*[}\]])/g, '$1');
}

export function tryParseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const cleaned = stripJsonCodeFencesAndTrailingCommas(raw);
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function tryParseJsonArray(raw: string | undefined): unknown[] | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const cleaned = stripJsonCodeFencesAndTrailingCommas(raw);
    const parsed = JSON.parse(cleaned) as unknown;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function sanitizeNamespacedId(raw: unknown, ns: string, fallbackSlug: string): string {
  const cleanNs = slugifyIdentifier(ns, 'studio_addon');
  const rawStr = typeof raw === 'string' ? raw.trim() : '';
  if (!rawStr) {
    return `${cleanNs}:${slugifyIdentifier(fallbackSlug, 'custom')}`;
  }
  if (rawStr.includes(':')) {
    const [pNs, pSlug] = rawStr.split(':', 2);
    const finalNs = slugifyIdentifier(pNs, cleanNs);
    const finalSlug = slugifyIdentifier(pSlug, fallbackSlug);
    return `${finalNs}:${finalSlug}`;
  }
  return `${cleanNs}:${slugifyIdentifier(rawStr, fallbackSlug)}`;
}

export function sanitizePrefixedId(
  raw: unknown,
  prefix: 'geometry.' | 'controller.render.' | 'animation.',
  ns: string,
  fallbackSlug: string,
): string {
  const cleanNs = slugifyIdentifier(ns, 'studio_addon');
  const cleanFallback = slugifyIdentifier(fallbackSlug, 'custom');
  const rawStr = typeof raw === 'string' ? raw.trim() : '';
  if (!rawStr) {
    return `${prefix}${cleanNs}_${cleanFallback}`;
  }
  if (rawStr.startsWith(prefix)) {
    const rest = rawStr
      .slice(prefix.length)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `${prefix}${rest || `${cleanNs}_${cleanFallback}`}`;
  }
  const rest = rawStr
    .toLowerCase()
    .replace(/^(geometry|controller\.render|animation)\./, '')
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${prefix}${rest || `${cleanNs}_${cleanFallback}`}`;
}

export function stripResourcePackTextureRef(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^resource_pack\//i, '')
    .replace(/\.(png|tga|jpg|jpeg)$/i, '');
}

export function stripResourcePackAudioRef(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^resource_pack\//i, '')
    .replace(/\.(ogg|wav|fsb)$/i, '');
}

function toFiniteVec3(arr: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(arr)) return [...fallback];
  const n0 = Number(arr[0]);
  const n1 = Number(arr[1]);
  const n2 = Number(arr[2]);
  return [
    Number.isFinite(n0) ? n0 : fallback[0],
    Number.isFinite(n1) ? n1 : fallback[1],
    Number.isFinite(n2) ? n2 : fallback[2],
  ];
}

export function sanitizeAndPackBedrockGeometry(
  model: BedrockGeometryModel,
  opts?: {
    fallbackIdentifier?: string;
    textureWidth?: number;
    textureHeight?: number;
  },
): BedrockGeometryModel {
  const firstEntry = model?.['minecraft:geometry']?.[0];
  let texW = Math.max(
    16,
    Math.round(Number(firstEntry?.description?.texture_width) || opts?.textureWidth || 64),
  );
  let texH = Math.max(
    16,
    Math.round(Number(firstEntry?.description?.texture_height) || opts?.textureHeight || 64),
  );
  const identifier =
    typeof firstEntry?.description?.identifier === 'string' &&
    firstEntry.description.identifier.trim().startsWith('geometry.')
      ? firstEntry.description.identifier.trim()
      : opts?.fallbackIdentifier || 'geometry.custom_entity';

  const rawBones = Array.isArray(firstEntry?.bones) ? firstEntry.bones : [];
  const usedNames = new Set<string>();

  const sanitizedBones: BedrockBone[] = rawBones.map((b, idx) => {
    const baseName = slugifyIdentifier(b?.name || `bone_${idx}`, `bone_${idx}`);
    let uniqueName = baseName;
    let suffix = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${baseName}_${suffix++}`;
    }
    usedNames.add(uniqueName);

    const cubes: BedrockCube[] | undefined = Array.isArray(b?.cubes)
      ? b.cubes.map((c) => {
          const origin = toFiniteVec3(c?.origin, [-4, 0, -4]);
          const rawSize = toFiniteVec3(c?.size, [4, 4, 4]);
          const size: [number, number, number] = [
            Math.max(0.5, rawSize[0]),
            Math.max(0.5, rawSize[1]),
            Math.max(0.5, rawSize[2]),
          ];
          const uv: BedrockCube['uv'] = Array.isArray(c?.uv)
            ? [
                Math.round(Number.isFinite(Number(c.uv[0])) ? Number(c.uv[0]) : 0),
                Math.round(Number.isFinite(Number(c.uv[1])) ? Number(c.uv[1]) : 0),
              ]
            : c?.uv && typeof c.uv === 'object'
              ? c.uv
              : [0, 0];

          const sanitizedCube: BedrockCube = {
            origin,
            size,
            uv,
            ...(Array.isArray(c?.pivot) && c.pivot.length === 3
              ? { pivot: toFiniteVec3(c.pivot, [0, 0, 0]) }
              : {}),
            ...(Array.isArray(c?.rotation) && c.rotation.length === 3
              ? { rotation: toFiniteVec3(c.rotation, [0, 0, 0]) }
              : {}),
            ...(typeof c?.inflate === 'number' && Number.isFinite(c.inflate) ? { inflate: c.inflate } : {}),
            ...(typeof c?.mirror === 'boolean' ? { mirror: c.mirror } : {}),
          };
          return sanitizedCube;
        })
      : undefined;

    return {
      name: uniqueName,
      ...(typeof b?.parent === 'string' && b.parent.trim() ? { parent: b.parent.trim() } : {}),
      pivot: toFiniteVec3(b?.pivot, [0, 0, 0]),
      ...(Array.isArray(b?.rotation) && b.rotation.length === 3
        ? { rotation: toFiniteVec3(b.rotation, [0, 0, 0]) }
        : {}),
      ...(cubes && cubes.length > 0 ? { cubes } : {}),
    };
  });

  if (sanitizedBones.length === 0) {
    sanitizedBones.push({
      name: 'body',
      pivot: [0, 0, 0],
      cubes: [{ origin: [-4, 0, -4], size: [8, 8, 8], uv: [0, 0] }],
    });
  }

  // Validate parent references (no dangling parents, no cycles)
  const validBoneNames = new Set(sanitizedBones.map((b) => b.name));
  const parentMap = new Map<string, string>();
  for (const b of sanitizedBones) {
    if (b.parent && b.parent !== b.name && validBoneNames.has(b.parent)) {
      parentMap.set(b.name, b.parent);
    } else {
      delete b.parent;
    }
  }
  for (const b of sanitizedBones) {
    const visited = new Set<string>([b.name]);
    let cur = b.parent;
    while (cur) {
      if (visited.has(cur)) {
        delete b.parent;
        parentMap.delete(b.name);
        break;
      }
      visited.add(cur);
      cur = parentMap.get(cur);
    }
  }

  // Check if any box-UV cube overflows texture_width/texture_height or has negative UV
  const boxCubes: Array<{ cube: BedrockCube; bw: number; bh: number }> = [];
  let hasUvIssue = false;
  for (const b of sanitizedBones) {
    for (const c of b.cubes ?? []) {
      if (Array.isArray(c.uv)) {
        const [u, v] = c.uv;
        const [w, h, d] = c.size;
        const bw = Math.max(1, Math.ceil(2 * d + 2 * w));
        const bh = Math.max(1, Math.ceil(d + h));
        boxCubes.push({ cube: c, bw, bh });
        if (u < 0 || v < 0 || u + bw > texW || v + bh > texH) {
          hasUvIssue = true;
        }
      }
    }
  }

  if (hasUvIssue && boxCubes.length > 0) {
    const packIntoSheet = (sheetW: number, sheetH: number): boolean => {
      const sorted = [...boxCubes].sort((a, b) => b.bh - a.bh || b.bw - a.bw);
      let cursorX = 0;
      let cursorY = 0;
      let rowH = 0;
      const placements: Array<{ cube: BedrockCube; u: number; v: number }> = [];

      for (const item of sorted) {
        if (item.bw > sheetW) return false;
        if (cursorX + item.bw > sheetW) {
          cursorX = 0;
          cursorY += rowH + 1;
          rowH = 0;
        }
        if (cursorY + item.bh > sheetH) {
          return false;
        }
        placements.push({ cube: item.cube, u: cursorX, v: cursorY });
        cursorX += item.bw + 1;
        rowH = Math.max(rowH, item.bh);
      }

      for (const p of placements) {
        p.cube.uv = [p.u, p.v];
      }
      return true;
    };

    if (!packIntoSheet(texW, texH)) {
      const nextW = Math.max(texW, 128);
      const nextH = Math.max(texH, 128);
      if (packIntoSheet(nextW, nextH)) {
        texW = nextW;
        texH = nextH;
      } else {
        const bigW = Math.max(nextW, 256);
        const bigH = Math.max(nextH, 256);
        if (packIntoSheet(bigW, bigH)) {
          texW = bigW;
          texH = bigH;
        }
      }
    }
  }

  // Compute accurate visible bounds from all cubes (16 units = 1 block)
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const b of sanitizedBones) {
    for (const c of b.cubes ?? []) {
      const inf = c.inflate ?? 0;
      const x0 = c.origin[0] - inf;
      const y0 = c.origin[1] - inf;
      const z0 = c.origin[2] - inf;
      const x1 = c.origin[0] + c.size[0] + inf;
      const y1 = c.origin[1] + c.size[1] + inf;
      const z1 = c.origin[2] + c.size[2] + inf;
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
      minZ = Math.min(minZ, z0);
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
      maxZ = Math.max(maxZ, z1);
    }
  }

  const boundsValid = Number.isFinite(minX) && Number.isFinite(maxX);
  const widthBlocks = boundsValid
    ? Math.max(1, Number((Math.max(maxX - minX, maxZ - minZ) / 16 + 0.5).toFixed(2)))
    : 2;
  const heightBlocks = boundsValid
    ? Math.max(1, Number(((maxY - minY) / 16 + 0.3).toFixed(2)))
    : 2;
  const offsetYBlocks = boundsValid
    ? Number((((minY + maxY) / 2) / 16).toFixed(2))
    : 1;

  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: texW,
          texture_height: texH,
          visible_bounds_width: widthBlocks,
          visible_bounds_height: heightBlocks,
          visible_bounds_offset: [0, offsetYBlocks, 0],
        },
        bones: sanitizedBones,
      },
    ],
  };
}

export function mergeLangText(existingText: string | undefined, incomingText: string): string {
  const orderedKeys: string[] = [];
  const entries = new Map<string, string>();
  const commentsOrBlanks: string[] = [];

  const absorb = (raw: string | undefined) => {
    if (!raw) return;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('##') || trimmed.startsWith('#')) {
        if (trimmed && !commentsOrBlanks.includes(line)) {
          commentsOrBlanks.push(line);
        }
        continue;
      }
      const eqIdx = line.indexOf('=');
      if (eqIdx > 0) {
        const k = line.slice(0, eqIdx).trim();
        const v = line.slice(eqIdx + 1).replace(/\r$/, '');
        if (!entries.has(k)) {
          orderedKeys.push(k);
        }
        entries.set(k, v);
      }
    }
  };

  absorb(existingText);
  absorb(incomingText);

  const lines = orderedKeys.map((k) => `${k}=${entries.get(k) ?? ''}`);
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

export function mergeCatalogContent(
  path: string,
  existingContent: string | undefined,
  incomingContent: string,
): string {
  const cleanPath = normalizeProjectPath(path);
  if (!existingContent) return incomingContent;

  if (
    cleanPath === 'resource_pack/textures/terrain_texture.json' ||
    cleanPath === 'resource_pack/textures/item_texture.json'
  ) {
    const oldObj = tryParseJsonObject(existingContent);
    const newObj = tryParseJsonObject(incomingContent);
    if (!oldObj || !newObj) return incomingContent;

    const oldData =
      oldObj.texture_data && typeof oldObj.texture_data === 'object' && !Array.isArray(oldObj.texture_data)
        ? (oldObj.texture_data as Record<string, unknown>)
        : {};
    const newData =
      newObj.texture_data && typeof newObj.texture_data === 'object' && !Array.isArray(newObj.texture_data)
        ? (newObj.texture_data as Record<string, unknown>)
        : {};

    const mergedData: Record<string, unknown> = { ...oldData };
    for (const [k, v] of Object.entries(newData)) {
      if (typeof v === 'string') {
        mergedData[k] = { textures: stripResourcePackTextureRef(v) };
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const entry = { ...(v as Record<string, unknown>) };
        if (typeof entry.textures === 'string') {
          entry.textures = stripResourcePackTextureRef(entry.textures);
        }
        mergedData[k] = entry;
      } else {
        mergedData[k] = v;
      }
    }

    return JSON.stringify(
      {
        ...oldObj,
        ...newObj,
        texture_data: mergedData,
      },
      null,
      2,
    );
  }

  if (cleanPath === 'resource_pack/sounds/sound_definitions.json') {
    const oldObj = tryParseJsonObject(existingContent);
    const newObj = tryParseJsonObject(incomingContent);
    if (!oldObj || !newObj) return incomingContent;

    if (oldObj.sound_definitions && newObj.sound_definitions) {
      return JSON.stringify(
        {
          ...oldObj,
          ...newObj,
          sound_definitions: {
            ...(oldObj.sound_definitions as Record<string, unknown>),
            ...(newObj.sound_definitions as Record<string, unknown>),
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify({ ...oldObj, ...newObj }, null, 2);
  }

  if (cleanPath === 'resource_pack/texts/languages.json') {
    const oldArr = tryParseJsonArray(existingContent) ?? [];
    const newArr = tryParseJsonArray(incomingContent) ?? [];
    const set = new Set<string>();
    for (const item of [...oldArr, ...newArr]) {
      if (typeof item === 'string' && item.trim()) set.add(item.trim());
    }
    if (set.size === 0) {
      set.add('pt_BR');
      set.add('en_US');
    }
    return JSON.stringify([...set], null, 2);
  }

  if (/^resource_pack\/texts\/[^/]+\.lang$/i.test(cleanPath)) {
    return mergeLangText(existingContent, incomingContent);
  }

  if (cleanPath === 'behavior_pack/manifest.json' || cleanPath === 'resource_pack/manifest.json') {
    const oldManifest = tryParseJsonObject(existingContent);
    const newManifest = tryParseJsonObject(incomingContent);
    if (!oldManifest || !newManifest) return incomingContent;

    const oldHeader = (oldManifest.header ?? {}) as Record<string, unknown>;
    const newHeader = (newManifest.header ?? {}) as Record<string, unknown>;
    const preservedHeaderUuid = isValidUuid(oldHeader.uuid) ? oldHeader.uuid : newHeader.uuid;

    const oldMods = Array.isArray(oldManifest.modules)
      ? (oldManifest.modules as Array<Record<string, unknown>>)
      : [];
    const newMods = Array.isArray(newManifest.modules)
      ? (newManifest.modules as Array<Record<string, unknown>>)
      : [];

    const mergedModsByType = new Map<string, Record<string, unknown>>();
    for (const m of oldMods) {
      if (m && typeof m.type === 'string') {
        mergedModsByType.set(m.type, { ...m });
      }
    }
    for (const m of newMods) {
      if (!m || typeof m.type !== 'string') continue;
      const prev = mergedModsByType.get(m.type);
      mergedModsByType.set(m.type, {
        ...m,
        uuid: prev && isValidUuid(prev.uuid) ? prev.uuid : m.uuid,
      });
    }

    const oldDeps = Array.isArray(oldManifest.dependencies)
      ? (oldManifest.dependencies as Array<Record<string, unknown>>)
      : [];
    const newDeps = Array.isArray(newManifest.dependencies)
      ? (newManifest.dependencies as Array<Record<string, unknown>>)
      : [];

    const depList: Array<Record<string, unknown>> = [...oldDeps];
    for (const d of newDeps) {
      if (typeof d.module_name === 'string') {
        const idx = depList.findIndex((x) => x.module_name === d.module_name);
        if (idx >= 0) depList[idx] = d;
        else depList.push(d);
      } else if (typeof d.uuid === 'string') {
        if (!depList.some((x) => typeof x.uuid === 'string')) {
          depList.push(d);
        }
      }
    }

    const merged: Record<string, unknown> = {
      format_version: 2,
      header: {
        ...oldHeader,
        ...newHeader,
        uuid: preservedHeaderUuid,
      },
      modules: [...mergedModsByType.values()],
    };
    if (depList.length > 0) {
      merged.dependencies = depList;
    }
    return JSON.stringify(merged, null, 2);
  }

  return incomingContent;
}

export function mergeAddonProjectFiles(
  existingFiles: Record<string, ProjectFile>,
  incomingFiles: Record<string, ProjectFile>,
): Record<string, ProjectFile> {
  const merged: Record<string, ProjectFile> = { ...existingFiles };
  for (const [rawPath, incoming] of Object.entries(incomingFiles)) {
    const cleanPath = normalizeProjectPath(rawPath);
    if (!cleanPath || isUnsafePath(cleanPath)) continue;
    const prev = merged[cleanPath];
    if (prev && prev.kind === 'text' && incoming.kind === 'text') {
      const mergedContent = mergeCatalogContent(cleanPath, prev.content, incoming.content ?? '');
      merged[cleanPath] = {
        ...incoming,
        path: cleanPath,
        content: mergedContent,
      };
    } else {
      merged[cleanPath] = {
        ...incoming,
        path: cleanPath,
      };
    }
  }
  return merged;
}

export interface TextFileEntry {
  path: string;
  content: string;
  explanation?: string;
}

function deriveUnlockFromRecipe(recipeObj: Record<string, unknown>): Array<Record<string, string>> {
  const unlocks: Array<Record<string, string>> = [];
  const seen = new Set<string>();
  const addItem = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    unlocks.push({ item: clean });
  };

  if (recipeObj.key && typeof recipeObj.key === 'object') {
    for (const val of Object.values(recipeObj.key as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        addItem((val as Record<string, unknown>).item);
      } else if (typeof val === 'string') {
        addItem(val);
      }
    }
  }
  if (Array.isArray(recipeObj.ingredients)) {
    for (const ing of recipeObj.ingredients as Array<unknown>) {
      if (ing && typeof ing === 'object') {
        addItem((ing as Record<string, unknown>).item);
      } else if (typeof ing === 'string') {
        addItem(ing);
      }
    }
  }
  if (typeof recipeObj.input === 'string') {
    addItem(recipeObj.input);
  } else if (recipeObj.input && typeof recipeObj.input === 'object') {
    addItem((recipeObj.input as Record<string, unknown>).item);
  }

  if (unlocks.length === 0) {
    unlocks.push({ item: 'minecraft:crafting_table' });
  }
  return unlocks.slice(0, 3);
}

function toDisplayLabel(slug: string): string {
  return slug
    .replace(/^[^:]+:/, '')
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const PLACEHOLDER_PROJECT_NAMES = new Set([
  'guardião inicial',
  'guardiao inicial',
  'projeto ia',
  'novo projeto',
  'novo add-on exclusivo',
  'novo add-on',
  'meu add-on',
  'estúdio inicial',
  'estudio inicial',
]);

export function isPlaceholderProjectName(name?: string | null): boolean {
  const normalized = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+(bp|rp)$/i, '')
    .replace(/\s+\(c[óo]pia\)$/i, '')
    .trim();
  if (!normalized) return true;
  return PLACEHOLDER_PROJECT_NAMES.has(normalized);
}

function upsertLangMetadataKeys(
  rawLang: string | undefined,
  updates: { name?: string; description?: string },
  forceReplace: boolean,
): string | null {
  const lines = rawLang ? rawLang.split(/\r?\n/) : [];
  let hasPackName = false;
  let hasPackDesc = false;
  let changed = false;

  const nextLines = lines.map((line) => {
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) return line;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).replace(/\r$/, '');
    if (key === 'pack.name') {
      hasPackName = true;
      if (updates.name && (forceReplace || isPlaceholderProjectName(val))) {
        if (val !== updates.name) changed = true;
        return `pack.name=${updates.name}`;
      }
    } else if (key === 'pack.description') {
      hasPackDesc = true;
      if (updates.description && (forceReplace || isPlaceholderProjectName(val))) {
        if (val !== updates.description) changed = true;
        return `pack.description=${updates.description}`;
      }
    }
    return line;
  });

  const prefix: string[] = [];
  if (!hasPackName && updates.name) {
    prefix.push(`pack.name=${updates.name}`);
    changed = true;
  }
  if (!hasPackDesc && updates.description) {
    prefix.push(`pack.description=${updates.description}`);
    changed = true;
  }

  if (!changed) return null;
  const trimmedBody =
    nextLines.length > 0 && nextLines[nextLines.length - 1] === ''
      ? nextLines.slice(0, -1)
      : nextLines;
  const combined = [...prefix, ...trimmedBody];
  return combined.join('\n') + (combined.length > 0 ? '\n' : '');
}

export function syncProjectMetadataToFiles(
  files: Record<string, ProjectFile>,
  meta: {
    id?: string;
    name?: string;
    description?: string;
    namespace?: string;
    targetMinecraftVersion?: string;
  },
  options?: { forceHeaderName?: boolean },
): Record<string, ProjectFile> {
  const cleanName = meta.name?.trim();
  if (!cleanName) return files;

  const cleanDesc = meta.description?.trim() || '';
  const forceHeader = Boolean(options?.forceHeaderName) && !isPlaceholderProjectName(cleanName);
  const nextFiles: Record<string, ProjectFile> = { ...files };
  const now = Date.now();

  if (nextFiles['project.json']?.kind === 'text') {
    const parsed = tryParseJsonObject(nextFiles['project.json'].content);
    if (parsed) {
      let changed = false;
      const curName = typeof parsed.name === 'string' ? parsed.name.trim() : '';
      if (!curName || isPlaceholderProjectName(curName) || forceHeader) {
        if (parsed.name !== cleanName) {
          parsed.name = cleanName;
          changed = true;
        }
      }
      if (meta.namespace) {
        const curNs = typeof parsed.namespace === 'string' ? parsed.namespace.trim() : '';
        if (!curNs || curNs === 'guardiao_inicial' || curNs === 'studio_addon' || forceHeader) {
          if (parsed.namespace !== meta.namespace) {
            parsed.namespace = meta.namespace;
            changed = true;
          }
        }
      }
      if (cleanDesc) {
        const curDesc = typeof parsed.description === 'string' ? parsed.description.trim() : '';
        if (!curDesc || isPlaceholderProjectName(curDesc) || forceHeader) {
          if (parsed.description !== cleanDesc) {
            parsed.description = cleanDesc;
            changed = true;
          }
        }
      }
      if (changed) {
        nextFiles['project.json'] = {
          ...nextFiles['project.json'],
          content: JSON.stringify(parsed, null, 2),
          updatedAt: now,
        };
      }
    }
  }

  for (const manifestInfo of [
    { path: 'behavior_pack/manifest.json', suffix: ' BP' },
    { path: 'resource_pack/manifest.json', suffix: ' RP' },
  ]) {
    const file = nextFiles[manifestInfo.path];
    if (!file || file.kind !== 'text') continue;
    const parsed = tryParseJsonObject(file.content);
    if (!parsed || !parsed.header || typeof parsed.header !== 'object') continue;
    const header = parsed.header as Record<string, unknown>;
    const curName = typeof header.name === 'string' ? header.name.trim() : '';
    const targetManifestName = `${cleanName}${manifestInfo.suffix}`;
    let changed = false;

    if (!curName || isPlaceholderProjectName(curName) || forceHeader) {
      if (header.name !== targetManifestName) {
        header.name = targetManifestName;
        changed = true;
      }
    }
    if (cleanDesc) {
      const curDesc = typeof header.description === 'string' ? header.description.trim() : '';
      if (!curDesc || isPlaceholderProjectName(curDesc) || forceHeader) {
        if (header.description !== cleanDesc) {
          header.description = cleanDesc;
          changed = true;
        }
      }
    }
    if (changed) {
      nextFiles[manifestInfo.path] = {
        ...file,
        content: JSON.stringify(parsed, null, 2),
        updatedAt: now,
      };
    }
  }

  for (const [path, file] of Object.entries(nextFiles)) {
    if (file.kind !== 'text' || !/^resource_pack\/texts\/[^/]+\.lang$/i.test(path)) continue;
    const updatedLang = upsertLangMetadataKeys(
      file.content,
      { name: cleanName, description: cleanDesc || undefined },
      forceHeader,
    );
    if (updatedLang !== null) {
      nextFiles[path] = {
        ...file,
        content: updatedLang,
        updatedAt: now,
      };
    }
  }

  return nextFiles;
}

export function repairAndLinkAddonFiles(params: {
  files: TextFileEntry[];
  existingFiles?: Array<{ path: string; content: string }>;
  binaryPaths?: string[];
  addonName: string;
  description?: string;
  namespace: string;
  targetVersion?: string;
}): TextFileEntry[] {
  const ns = slugifyIdentifier(params.namespace, 'studio_addon');
  const targetVersion =
    params.targetVersion || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion;
  const minEngine = parseVersionTuple(targetVersion);
  const stableScriptVer = BEDROCK_COMPATIBILITY_REGISTRY.scriptModules[0].stableVersion;

  const existingMap = new Map<string, string>();
  for (const f of params.existingFiles ?? []) {
    const clean = normalizeProjectPath(f.path);
    if (clean && !isUnsafePath(clean)) {
      existingMap.set(clean, f.content);
    }
  }

  const incomingMap = new Map<string, TextFileEntry>();
  for (const f of params.files) {
    const clean = normalizeProjectPath(f.path);
    if (!clean || isUnsafePath(clean)) continue;
    let content = f.content ?? '';
    if (clean.endsWith('.json')) {
      const parsedObj = tryParseJsonObject(content);
      const parsedArr = !parsedObj ? tryParseJsonArray(content) : null;
      if (parsedObj) {
        content = JSON.stringify(parsedObj, null, 2);
      } else if (parsedArr) {
        content = JSON.stringify(parsedArr, null, 2);
      }
    }
    const prevExisting = existingMap.get(clean);
    const mergedContent = prevExisting ? mergeCatalogContent(clean, prevExisting, content) : content;
    incomingMap.set(clean, {
      path: clean,
      content: mergedContent,
      explanation: f.explanation || 'Arquivo gerado e verificado.',
    });
  }

  const allBinaryPaths = new Set<string>();
  for (const p of params.binaryPaths ?? []) {
    const clean = normalizeProjectPath(p);
    if (clean) allBinaryPaths.add(clean);
  }
  for (const f of params.existingFiles ?? []) {
    const clean = normalizeProjectPath(f.path);
    if (clean.endsWith('.png') || clean.endsWith('.tga')) {
      allBinaryPaths.add(clean);
    }
  }

  const getContent = (p: string): string | undefined =>
    incomingMap.get(p)?.content ?? existingMap.get(p);

  const allTextPaths = () =>
    Array.from(new Set([...existingMap.keys(), ...incomingMap.keys()]));

  const setIncoming = (path: string, content: string, explanation: string) => {
    const clean = normalizeProjectPath(path);
    if (!clean || isUnsafePath(clean)) return;
    incomingMap.set(clean, { path: clean, content, explanation });
  };

  // 1. Normalize & sanitize .geo.json models first so we know exact geometry IDs and bounds
  const definedGeometries = new Map<string, { path: string; boundsWidth: number; boundsHeight: number }>();
  for (const p of allTextPaths()) {
    if (!p.startsWith('resource_pack/models/') || !p.endsWith('.geo.json')) continue;
    const raw = getContent(p);
    const parsed = tryParseJsonObject(raw);
    if (!parsed) continue;

    const slug = p.split('/').pop()?.replace(/\.geo\.json$/i, '') || 'custom_model';
    const sanitized = sanitizeAndPackBedrockGeometry(parsed as unknown as BedrockGeometryModel, {
      fallbackIdentifier: `geometry.${ns}_${slugifyIdentifier(slug, 'entity')}`,
    });
    const entry = sanitized['minecraft:geometry'][0];
    const geoId = entry.description.identifier;
    definedGeometries.set(geoId, {
      path: p,
      boundsWidth: Math.min(2.5, Math.max(0.6, Number(((entry.description.visible_bounds_width ?? 2) * 0.65).toFixed(2)))),
      boundsHeight: Math.min(3.0, Math.max(0.7, Number(((entry.description.visible_bounds_height ?? 2) * 0.85).toFixed(2)))),
    });

    if (incomingMap.has(p) || raw !== JSON.stringify(sanitized, null, 2)) {
      if (incomingMap.has(p)) {
        setIncoming(p, JSON.stringify(sanitized, null, 2), incomingMap.get(p)!.explanation || 'Geometria 3D Bedrock validada.');
      }
    }
  }

  // 2. Collect render controllers & animations across incoming + existing
  const definedRenderControllers = new Set<string>();
  const definedAnimations = new Set<string>();
  for (const p of allTextPaths()) {
    const parsed = tryParseJsonObject(getContent(p));
    if (!parsed) continue;
    if (p.startsWith('resource_pack/render_controllers/') && parsed.render_controllers && typeof parsed.render_controllers === 'object') {
      for (const k of Object.keys(parsed.render_controllers as Record<string, unknown>)) {
        definedRenderControllers.add(k);
      }
    }
    if (p.startsWith('resource_pack/animations/') && parsed.animations && typeof parsed.animations === 'object') {
      for (const k of Object.keys(parsed.animations as Record<string, unknown>)) {
        definedAnimations.add(k);
      }
    }
  }

  const langAdditions: Record<string, string> = {};
  const terrainAdditions: Record<string, { textures: string }> = {};
  const itemAdditions: Record<string, { textures: string }> = {};

  const pickBestTextureRef = (category: 'entity' | 'blocks' | 'items', preferredSlug: string): string => {
    const prefix = `resource_pack/textures/${category}/`;
    const candidates = [...allBinaryPaths].filter((p) => p.startsWith(prefix) && p.endsWith('.png'));
    const exact = candidates.find((p) => p === `${prefix}${preferredSlug}.png`);
    if (exact) return stripResourcePackTextureRef(exact);
    const partial = candidates.find((p) => p.includes(preferredSlug));
    if (partial) return stripResourcePackTextureRef(partial);
    if (candidates.length > 0) return stripResourcePackTextureRef(candidates[0]);
    return `textures/${category}/${preferredSlug}`;
  };

  // 3. Repair & cross-link BP Entities
  const bpEntities: Array<{ path: string; slug: string; identifier: string }> = [];
  for (const p of [...incomingMap.keys()]) {
    if (!p.startsWith('behavior_pack/entities/') || !p.endsWith('.json')) continue;
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;

    const fileSlug = slugifyIdentifier(p.split('/').pop()?.replace(/\.json$/i, '') || 'entity', 'entity');
    const ent = (obj['minecraft:entity'] ?? {}) as Record<string, unknown>;
    const desc = (ent.description ?? {}) as Record<string, unknown>;
    const identifier = sanitizeNamespacedId(desc.identifier, ns, fileSlug);
    desc.identifier = identifier;
    if (typeof desc.is_spawnable !== 'boolean') desc.is_spawnable = true;
    if (typeof desc.is_summonable !== 'boolean') desc.is_summonable = true;
    if (typeof desc.is_experimental !== 'boolean') desc.is_experimental = false;
    ent.description = desc;

    const comps = (ent.components ?? {}) as Record<string, unknown>;
    if ('minecraft:behavior.follow_target_captain' in comps) {
      comps['minecraft:behavior.follow_target_leader'] = comps['minecraft:behavior.follow_target_captain'];
      delete comps['minecraft:behavior.follow_target_captain'];
    }

    // Match geometry bounds if available
    const matchingGeoEntry = [...definedGeometries.entries()].find(
      ([gid, meta]) => gid.includes(fileSlug) || meta.path.includes(fileSlug),
    )?.[1] ?? [...definedGeometries.values()][0];

    if (!comps['minecraft:collision_box']) {
      comps['minecraft:collision_box'] = {
        width: matchingGeoEntry?.boundsWidth ?? 0.9,
        height: matchingGeoEntry?.boundsHeight ?? 1.4,
      };
    }
    if (!comps['minecraft:physics']) {
      comps['minecraft:physics'] = {};
    }
    if (!comps['minecraft:pushable']) {
      comps['minecraft:pushable'] = { is_pushable: true, is_pushable_by_piston: true };
    }
    if (!comps['minecraft:health']) {
      comps['minecraft:health'] = { value: 20, max: 20 };
    }
    if (!comps['minecraft:type_family']) {
      comps['minecraft:type_family'] = { family: ['mob', ns] };
    }

    ent.components = comps;
    obj.format_version = typeof obj.format_version === 'string' ? obj.format_version : targetVersion;
    obj['minecraft:entity'] = ent;

    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Entidade BP validada e corrigida.');
    bpEntities.push({ path: p, slug: fileSlug, identifier });
    langAdditions[`entity.${identifier}.name`] = toDisplayLabel(fileSlug);
  }

  // 4. Repair & cross-link RP Client Entities, Render Controllers & Geo
  const clientEntityPaths = [...incomingMap.keys()].filter(
    (p) => p.startsWith('resource_pack/entity/') && p.endsWith('.json'),
  );
  for (const p of clientEntityPaths) {
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;
    const fileSlug = slugifyIdentifier(
      p.split('/').pop()?.replace(/\.entity\.json$|\.json$/i, '') || 'entity',
      'entity',
    );
    const matchingBp =
      bpEntities.find((e) => e.slug === fileSlug) ?? (bpEntities.length === 1 ? bpEntities[0] : undefined);

    const clientEnt = (obj['minecraft:client_entity'] ?? {}) as Record<string, unknown>;
    const desc = (clientEnt.description ?? {}) as Record<string, unknown>;
    desc.identifier = matchingBp?.identifier ?? sanitizeNamespacedId(desc.identifier, ns, fileSlug);

    if (!desc.materials || typeof desc.materials !== 'object') {
      desc.materials = { default: 'entity_alphatest' };
    }

    // Textures cleanup & binary existence check
    const rawTex = (desc.textures && typeof desc.textures === 'object' ? desc.textures : {}) as Record<
      string,
      unknown
    >;
    const cleanTex: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawTex)) {
      if (typeof v !== 'string') continue;
      const stripped = stripResourcePackTextureRef(v);
      const pngPath = `resource_pack/${stripped}.png`;
      cleanTex[k] =
        allBinaryPaths.has(pngPath) || allBinaryPaths.size === 0
          ? stripped
          : pickBestTextureRef('entity', fileSlug);
    }
    if (Object.keys(cleanTex).length === 0) {
      cleanTex.default = pickBestTextureRef('entity', fileSlug);
    }
    desc.textures = cleanTex;

    // Geometry linkage
    const rawGeo = (desc.geometry && typeof desc.geometry === 'object' ? desc.geometry : {}) as Record<
      string,
      unknown
    >;
    const matchingGeoId =
      [...definedGeometries.keys()].find((g) => g.includes(fileSlug)) ??
      [...definedGeometries.keys()][0];
    if (matchingGeoId) {
      const defaultGeo = typeof rawGeo.default === 'string' ? rawGeo.default : '';
      if (!defaultGeo || !definedGeometries.has(defaultGeo)) {
        rawGeo.default = matchingGeoId;
      }
      desc.geometry = rawGeo;
    }

    // Render controller linkage
    let rcList = Array.isArray(desc.render_controllers)
      ? (desc.render_controllers as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    const hasDefinedRc = rcList.some((rc) => definedRenderControllers.has(rc.split(':')[0]));
    if (!hasDefinedRc) {
      const existingRc =
        [...definedRenderControllers].find((r) => r.includes(fileSlug)) ??
        [...definedRenderControllers][0];
      if (existingRc) {
        rcList = [existingRc];
      } else {
        const createdRcId = `controller.render.${ns}_${fileSlug}`;
        const rcPath = `resource_pack/render_controllers/${fileSlug}.render_controllers.json`;
        if (!getContent(rcPath)) {
          setIncoming(
            rcPath,
            JSON.stringify(
              {
                format_version: '1.8.0',
                render_controllers: {
                  [createdRcId]: {
                    geometry: 'Geometry.default',
                    materials: [{ '*': 'Material.default' }],
                    textures: ['Texture.default'],
                  },
                },
              },
              null,
              2,
            ),
            'Render controller gerado automaticamente para vincular geometria e textura.',
          );
          definedRenderControllers.add(createdRcId);
        }
        rcList = [createdRcId];
      }
    }
    desc.render_controllers = rcList;

    // Animations linkage: keep valid refs or snap to existing animation keys
    if (desc.animations && typeof desc.animations === 'object' && definedAnimations.size > 0) {
      const animMap = desc.animations as Record<string, string>;
      for (const [k, animId] of Object.entries(animMap)) {
        if (typeof animId === 'string' && animId.startsWith('animation.') && !definedAnimations.has(animId)) {
          const fallbackAnim =
            [...definedAnimations].find((a) => a.endsWith(`.${k}`) || a.includes(k)) ??
            [...definedAnimations][0];
          if (fallbackAnim) animMap[k] = fallbackAnim;
        }
      }
    }

    if (!desc.spawn_egg) {
      desc.spawn_egg = { base_color: '#10B981', overlay_color: '#0F172A' };
    }

    obj.format_version = '1.10.0';
    clientEnt.description = desc;
    obj['minecraft:client_entity'] = clientEnt;
    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Definição client_entity vinculada.');
  }

  // Synthesize missing client_entity if BP entity was generated without RP visual entry (when RP files are present)
  const hasAnyRp = allTextPaths().some((p) => p.startsWith('resource_pack/')) || [...allBinaryPaths].some((p) => p.startsWith('resource_pack/'));
  if (hasAnyRp) {
    for (const bpEnt of bpEntities) {
      const hasClientEnt = [...incomingMap.keys(), ...existingMap.keys()].some((p) => {
        if (!p.startsWith('resource_pack/entity/')) return false;
        const parsed = tryParseJsonObject(getContent(p));
        const ce = parsed?.['minecraft:client_entity'] as Record<string, unknown> | undefined;
        const ceDesc = ce?.description as Record<string, unknown> | undefined;
        return ceDesc?.identifier === bpEnt.identifier;
      });
      if (!hasClientEnt) {
        const geoId =
          [...definedGeometries.keys()].find((g) => g.includes(bpEnt.slug)) ??
          [...definedGeometries.keys()][0] ??
          `geometry.${ns}_${bpEnt.slug}`;
        const rcId =
          [...definedRenderControllers].find((r) => r.includes(bpEnt.slug)) ??
          `controller.render.${ns}_${bpEnt.slug}`;
        if (!definedRenderControllers.has(rcId)) {
          setIncoming(
            `resource_pack/render_controllers/${bpEnt.slug}.render_controllers.json`,
            JSON.stringify(
              {
                format_version: '1.8.0',
                render_controllers: {
                  [rcId]: {
                    geometry: 'Geometry.default',
                    materials: [{ '*': 'Material.default' }],
                    textures: ['Texture.default'],
                  },
                },
              },
              null,
              2,
            ),
            'Render controller gerado para manter entidade visível.',
          );
          definedRenderControllers.add(rcId);
        }
        setIncoming(
          `resource_pack/entity/${bpEnt.slug}.entity.json`,
          JSON.stringify(
            {
              format_version: '1.10.0',
              'minecraft:client_entity': {
                description: {
                  identifier: bpEnt.identifier,
                  materials: { default: 'entity_alphatest' },
                  textures: { default: pickBestTextureRef('entity', bpEnt.slug) },
                  geometry: { default: geoId },
                  render_controllers: [rcId],
                  spawn_egg: { base_color: '#10B981', overlay_color: '#0F172A' },
                },
              },
            },
            null,
            2,
          ),
          'Client entity vinculada automaticamente à entidade do Behavior Pack.',
        );
      }
    }
  }

  // 5. Repair BP Blocks & accumulate terrain_texture.json additions
  for (const p of [...incomingMap.keys()]) {
    if (!p.startsWith('behavior_pack/blocks/') || !p.endsWith('.json')) continue;
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;

    const fileSlug = slugifyIdentifier(p.split('/').pop()?.replace(/\.json$/i, '') || 'block', 'block');
    const blk = (obj['minecraft:block'] ?? {}) as Record<string, unknown>;
    const desc = (blk.description ?? {}) as Record<string, unknown>;
    const identifier = sanitizeNamespacedId(desc.identifier, ns, fileSlug);
    desc.identifier = identifier;
    if (!desc.menu_category) {
      desc.menu_category = { category: 'construction' };
    }
    blk.description = desc;

    const comps = (blk.components ?? {}) as Record<string, unknown>;
    if ('minecraft:destroy_time' in comps) {
      const val = Number(comps['minecraft:destroy_time']) || 1.5;
      delete comps['minecraft:destroy_time'];
      if (!('minecraft:destructible_by_mining' in comps)) {
        comps['minecraft:destructible_by_mining'] = { seconds_to_destroy: val };
      }
    }
    if ('minecraft:explosion_resistance' in comps) {
      const val = Number(comps['minecraft:explosion_resistance']) || 6.0;
      delete comps['minecraft:explosion_resistance'];
      if (!('minecraft:destructible_by_explosion' in comps)) {
        comps['minecraft:destructible_by_explosion'] = { explosion_resistance: val };
      }
    }
    if ('minecraft:block_light_emission' in comps) {
      const val = Number(comps['minecraft:block_light_emission']) || 0;
      delete comps['minecraft:block_light_emission'];
      if (!('minecraft:light_emission' in comps)) {
        comps['minecraft:light_emission'] = Math.max(0, Math.min(15, Math.round(val * 15 <= 15 ? val : 10)));
      }
    }
    if ('minecraft:unit_cube' in comps) {
      delete comps['minecraft:unit_cube'];
      if (!('minecraft:geometry' in comps)) {
        comps['minecraft:geometry'] = 'minecraft:geometry.full_block';
      }
    }
    const tagKeys = Object.keys(comps).filter((k) => k.startsWith('tag:'));
    if (tagKeys.length > 0) {
      const existingTags = Array.isArray(comps['minecraft:tags']) ? [...(comps['minecraft:tags'] as string[])] : [];
      for (const k of tagKeys) {
        const tagName = k.slice('tag:'.length);
        const formatted = tagName.includes(':') ? tagName : `${ns}:${tagName}`;
        if (!existingTags.includes(formatted)) existingTags.push(formatted);
        delete comps[k];
      }
      comps['minecraft:tags'] = existingTags;
    }

    if (!('minecraft:geometry' in comps)) {
      comps['minecraft:geometry'] = 'minecraft:geometry.full_block';
    }
    if (!('minecraft:destructible_by_mining' in comps)) {
      comps['minecraft:destructible_by_mining'] = { seconds_to_destroy: 1.5 };
    }

    const defaultTexKey = `${ns}_${fileSlug}`;
    const matInst = (comps['minecraft:material_instances'] && typeof comps['minecraft:material_instances'] === 'object'
      ? comps['minecraft:material_instances']
      : { '*': { texture: defaultTexKey, render_method: 'opaque' } }) as Record<string, unknown>;
    for (const faceVal of Object.values(matInst)) {
      if (faceVal && typeof faceVal === 'object') {
        const fv = faceVal as Record<string, unknown>;
        const texKey = typeof fv.texture === 'string' && fv.texture.trim() ? fv.texture.trim() : defaultTexKey;
        const cleanKey = stripResourcePackTextureRef(texKey).split('/').pop() || defaultTexKey;
        fv.texture = cleanKey;
        terrainAdditions[cleanKey] = { textures: pickBestTextureRef('blocks', fileSlug) };
      }
    }
    comps['minecraft:material_instances'] = matInst;

    blk.components = comps;
    obj.format_version = typeof obj.format_version === 'string' ? obj.format_version : targetVersion;
    obj['minecraft:block'] = blk;
    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Bloco compatível com Bedrock 1.21+ / 1.26.20.');
    langAdditions[`tile.${identifier}.name`] = toDisplayLabel(fileSlug);
  }

  // 6. Repair BP Items & accumulate item_texture.json additions
  for (const p of [...incomingMap.keys()]) {
    if (!p.startsWith('behavior_pack/items/') || !p.endsWith('.json')) continue;
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;

    const fileSlug = slugifyIdentifier(p.split('/').pop()?.replace(/\.json$/i, '') || 'item', 'item');
    const item = (obj['minecraft:item'] ?? {}) as Record<string, unknown>;
    const desc = (item.description ?? {}) as Record<string, unknown>;
    const identifier = sanitizeNamespacedId(desc.identifier, ns, fileSlug);
    desc.identifier = identifier;
    if (!desc.menu_category) {
      desc.menu_category = { category: 'items' };
    }
    item.description = desc;

    const comps = (item.components ?? {}) as Record<string, unknown>;
    const defaultIconKey = `${ns}_${fileSlug}`;
    const rawIcon = comps['minecraft:icon'];
    let iconKey = defaultIconKey;
    if (typeof rawIcon === 'string' && rawIcon.trim()) {
      iconKey = stripResourcePackTextureRef(rawIcon).split('/').pop() || defaultIconKey;
      comps['minecraft:icon'] = iconKey;
    } else if (rawIcon && typeof rawIcon === 'object') {
      const iconObj = rawIcon as Record<string, unknown>;
      const texturesObj = iconObj.textures as Record<string, unknown> | undefined;
      if (texturesObj && typeof texturesObj.default === 'string' && texturesObj.default.trim()) {
        iconKey = stripResourcePackTextureRef(texturesObj.default).split('/').pop() || defaultIconKey;
        texturesObj.default = iconKey;
      } else if (typeof iconObj.texture === 'string' && iconObj.texture.trim()) {
        iconKey = stripResourcePackTextureRef(iconObj.texture).split('/').pop() || defaultIconKey;
        iconObj.texture = iconKey;
      } else {
        comps['minecraft:icon'] = defaultIconKey;
      }
    } else {
      comps['minecraft:icon'] = defaultIconKey;
    }
    itemAdditions[iconKey] = { textures: pickBestTextureRef('items', fileSlug) };

    if (!comps['minecraft:display_name']) {
      comps['minecraft:display_name'] = { value: `item.${identifier}.name` };
    }
    if (!('minecraft:max_stack_size' in comps)) {
      comps['minecraft:max_stack_size'] = 64;
    }

    item.components = comps;
    obj.format_version = typeof obj.format_version === 'string' ? obj.format_version : targetVersion;
    obj['minecraft:item'] = item;
    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Item Bedrock validado e vinculado.');
    langAdditions[`item.${identifier}.name`] = toDisplayLabel(fileSlug);
  }

  // 7. Repair BP Recipes (add mandatory unlock on 1.20.10+)
  for (const p of [...incomingMap.keys()]) {
    if (!p.startsWith('behavior_pack/recipes/') || !p.endsWith('.json')) continue;
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;

    const fileSlug = slugifyIdentifier(p.split('/').pop()?.replace(/\.json$/i, '') || 'recipe', 'recipe');
    if (typeof obj.format_version !== 'string' || !obj.format_version.trim()) {
      obj.format_version = '1.20.10';
    }
    for (const rType of ['minecraft:recipe_shaped', 'minecraft:recipe_shapeless', 'minecraft:recipe_furnace']) {
      const rBody = obj[rType] as Record<string, unknown> | undefined;
      if (rBody && typeof rBody === 'object') {
        const rDesc = (rBody.description ?? {}) as Record<string, unknown>;
        rDesc.identifier = sanitizeNamespacedId(rDesc.identifier, ns, fileSlug);
        rBody.description = rDesc;
        if (rType !== 'minecraft:recipe_furnace' && (!Array.isArray(rBody.unlock) || rBody.unlock.length === 0)) {
          rBody.unlock = deriveUnlockFromRecipe(rBody);
        }
      }
    }
    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Receita validada com desbloqueio automático.');
  }

  // 8. Repair BP Spawn Rules (align identifier to BP entity if needed)
  for (const p of [...incomingMap.keys()]) {
    if (!p.startsWith('behavior_pack/spawn_rules/') || !p.endsWith('.json')) continue;
    const obj = tryParseJsonObject(incomingMap.get(p)?.content);
    if (!obj) continue;
    const fileSlug = slugifyIdentifier(p.split('/').pop()?.replace(/\.json$/i, '') || 'spawn', 'spawn');
    const sr = (obj['minecraft:spawn_rules'] ?? {}) as Record<string, unknown>;
    const srDesc = (sr.description ?? {}) as Record<string, unknown>;
    const matchingBp =
      bpEntities.find((e) => e.slug === fileSlug) ?? (bpEntities.length === 1 ? bpEntities[0] : undefined);
    srDesc.identifier = matchingBp?.identifier ?? sanitizeNamespacedId(srDesc.identifier, ns, fileSlug);
    if (!srDesc.population_control) srDesc.population_control = 'animal';
    sr.description = srDesc;
    obj.format_version = typeof obj.format_version === 'string' ? obj.format_version : '1.8.0';
    obj['minecraft:spawn_rules'] = sr;
    setIncoming(p, JSON.stringify(obj, null, 2), incomingMap.get(p)!.explanation || 'Spawn rule vinculada à entidade.');
  }

  // 9. Merge terrain_texture.json & item_texture.json with any repaired block/item texture keys
  const mergeTextureAtlas = (
    atlasPath: string,
    atlasName: 'atlas.terrain' | 'atlas.items',
    additions: Record<string, { textures: string }>,
  ) => {
    const existingRaw = getContent(atlasPath);
    const hasIncomingAtlas = incomingMap.has(atlasPath);
    if (Object.keys(additions).length === 0 && !hasIncomingAtlas) return;

    const baseObj = tryParseJsonObject(existingRaw) ?? {
      resource_pack_name: ns,
      texture_name: atlasName,
      ...(atlasName === 'atlas.terrain' ? { padding: 8, num_mip_levels: 4 } : {}),
      texture_data: {},
    };
    const td = (baseObj.texture_data && typeof baseObj.texture_data === 'object'
      ? baseObj.texture_data
      : {}) as Record<string, unknown>;

    for (const [k, v] of Object.entries(td)) {
      if (typeof v === 'string') {
        td[k] = { textures: stripResourcePackTextureRef(v) };
      } else if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).textures === 'string') {
        (v as Record<string, unknown>).textures = stripResourcePackTextureRef(
          String((v as Record<string, unknown>).textures),
        );
      }
    }
    for (const [k, v] of Object.entries(additions)) {
      if (!td[k]) td[k] = v;
    }
    baseObj.texture_data = td;
    setIncoming(atlasPath, JSON.stringify(baseObj, null, 2), `Catálogo ${atlasName} sincronizado.`);
  };

  mergeTextureAtlas('resource_pack/textures/terrain_texture.json', 'atlas.terrain', terrainAdditions);
  mergeTextureAtlas('resource_pack/textures/item_texture.json', 'atlas.items', itemAdditions);

  // 10. Localization: ensure languages.json and merge pt_BR.lang additions
  const rpExistsAfter =
    allTextPaths().some((p) => p.startsWith('resource_pack/')) ||
    [...allBinaryPaths].some((p) => p.startsWith('resource_pack/'));

  const ptPath = 'resource_pack/texts/pt_BR.lang';
  const existingPtRaw = getContent(ptPath);
  const ptPlaceholderFixed =
    existingPtRaw && !isPlaceholderProjectName(params.addonName)
      ? upsertLangMetadataKeys(
          existingPtRaw,
          { name: params.addonName, description: params.description || params.addonName },
          false,
        )
      : null;

  if (
    rpExistsAfter &&
    (Object.keys(langAdditions).length > 0 || incomingMap.has(ptPath) || ptPlaceholderFixed !== null)
  ) {
    const existingPt =
      ptPlaceholderFixed ??
      existingPtRaw ??
      `pack.name=${params.addonName}\npack.description=${params.description || params.addonName}\n`;
    const additionsLines = Object.entries(langAdditions)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const mergedPt = mergeLangText(
      additionsLines ? `${additionsLines}\n` : '',
      existingPt,
    );
    setIncoming(ptPath, mergedPt, 'Localização pt_BR.lang sincronizada.');

    const langsPath = 'resource_pack/texts/languages.json';
    if (!getContent(langsPath) || incomingMap.has(langsPath)) {
      const mergedLangs = mergeCatalogContent(
        langsPath,
        getContent(langsPath),
        JSON.stringify(['pt_BR', 'en_US'], null, 2),
      );
      setIncoming(langsPath, mergedLangs, 'Idiomas suportados declarados em languages.json.');
    }
  }

  // 11. Repair & link BP & RP manifest.json UUIDs, script module & cross-pack dependencies
  const scriptEntryPath = [...incomingMap.keys(), ...existingMap.keys()].find(
    (p) => p.startsWith('behavior_pack/scripts/') && (p.endsWith('.js') || p.endsWith('.mjs')),
  );
  const bpExists = [...incomingMap.keys(), ...existingMap.keys()].some((p) => p.startsWith('behavior_pack/'));
  const rpExistsFinal =
    [...incomingMap.keys(), ...existingMap.keys()].some((p) => p.startsWith('resource_pack/')) ||
    [...allBinaryPaths].some((p) => p.startsWith('resource_pack/'));

  const bpManifestPath = 'behavior_pack/manifest.json';
  const rpManifestPath = 'resource_pack/manifest.json';

  const existingBpManifestObj = tryParseJsonObject(getContent(bpManifestPath));
  const existingBpName = (existingBpManifestObj?.header as Record<string, unknown> | undefined)?.name;
  const bpNeedsPlaceholderFix =
    Boolean(existingBpManifestObj) &&
    !isPlaceholderProjectName(params.addonName) &&
    typeof existingBpName === 'string' &&
    isPlaceholderProjectName(existingBpName);

  if (
    bpExists &&
    (incomingMap.has(bpManifestPath) || !existingMap.has(bpManifestPath) || scriptEntryPath || bpNeedsPlaceholderFix)
  ) {
    const bpObj = existingBpManifestObj ?? {
      format_version: 2,
      header: {
        name: `${params.addonName} BP`,
        description: params.description || `Behavior Pack para ${params.addonName}`,
        uuid: generateUuid(),
        version: [1, 0, 0],
        min_engine_version: minEngine,
      },
      modules: [
        {
          type: 'data',
          uuid: generateUuid(),
          version: [1, 0, 0],
        },
      ],
    };
    bpObj.format_version = 2;
    const h = (bpObj.header ?? {}) as Record<string, unknown>;
    if (!isValidUuid(h.uuid)) h.uuid = generateUuid();
    if (!Array.isArray(h.version) || h.version.length !== 3) h.version = [1, 0, 0];
    if (!Array.isArray(h.min_engine_version) || h.min_engine_version.length !== 3) {
      h.min_engine_version = minEngine;
    }
    if (
      typeof h.name !== 'string' ||
      !h.name.trim() ||
      (isPlaceholderProjectName(h.name) && !isPlaceholderProjectName(params.addonName))
    ) {
      h.name = `${params.addonName} BP`;
    }
    if (
      params.description &&
      (typeof h.description !== 'string' ||
        !h.description.trim() ||
        (isPlaceholderProjectName(h.description) && !isPlaceholderProjectName(params.addonName)))
    ) {
      h.description = params.description;
    }
    bpObj.header = h;

    const mods = Array.isArray(bpObj.modules) ? [...(bpObj.modules as Array<Record<string, unknown>>)] : [];
    if (!mods.some((m) => m.type === 'data')) {
      mods.unshift({ type: 'data', uuid: generateUuid(), version: [1, 0, 0] });
    }
    if (scriptEntryPath && !mods.some((m) => m.type === 'script')) {
      mods.push({
        type: 'script',
        language: 'javascript',
        uuid: generateUuid(),
        version: [1, 0, 0],
        entry: scriptEntryPath.replace(/^behavior_pack\//, ''),
      });
    }
    bpObj.modules = mods.map((m) => ({
      ...m,
      uuid: isValidUuid(m.uuid) ? m.uuid : generateUuid(),
      version: Array.isArray(m.version) && m.version.length === 3 ? m.version : [1, 0, 0],
    }));

    const deps = Array.isArray(bpObj.dependencies)
      ? [...(bpObj.dependencies as Array<Record<string, unknown>>)]
      : [];
    if (scriptEntryPath) {
      const existingScriptDep = deps.find((d) => d.module_name === '@minecraft/server');
      if (!existingScriptDep) {
        deps.push({ module_name: '@minecraft/server', version: stableScriptVer });
      } else if (existingScriptDep.version === '1.14.0') {
        existingScriptDep.version = stableScriptVer;
      }
    }
    if (deps.length > 0) bpObj.dependencies = deps;
    setIncoming(bpManifestPath, JSON.stringify(bpObj, null, 2), 'Manifesto BP validado.');
  }

  const existingRpManifestObj = tryParseJsonObject(getContent(rpManifestPath));
  const existingRpName = (existingRpManifestObj?.header as Record<string, unknown> | undefined)?.name;
  const rpNeedsPlaceholderFix =
    Boolean(existingRpManifestObj) &&
    !isPlaceholderProjectName(params.addonName) &&
    typeof existingRpName === 'string' &&
    isPlaceholderProjectName(existingRpName);

  if (
    rpExistsFinal &&
    (incomingMap.has(rpManifestPath) || !existingMap.has(rpManifestPath) || rpNeedsPlaceholderFix)
  ) {
    const rpObj = existingRpManifestObj ?? {
      format_version: 2,
      header: {
        name: `${params.addonName} RP`,
        description: params.description || `Resource Pack para ${params.addonName}`,
        uuid: generateUuid(),
        version: [1, 0, 0],
        min_engine_version: minEngine,
      },
      modules: [
        {
          type: 'resources',
          uuid: generateUuid(),
          version: [1, 0, 0],
        },
      ],
    };
    rpObj.format_version = 2;
    const h = (rpObj.header ?? {}) as Record<string, unknown>;
    if (!isValidUuid(h.uuid)) h.uuid = generateUuid();
    if (!Array.isArray(h.version) || h.version.length !== 3) h.version = [1, 0, 0];
    if (!Array.isArray(h.min_engine_version) || h.min_engine_version.length !== 3) {
      h.min_engine_version = minEngine;
    }
    if (
      typeof h.name !== 'string' ||
      !h.name.trim() ||
      (isPlaceholderProjectName(h.name) && !isPlaceholderProjectName(params.addonName))
    ) {
      h.name = `${params.addonName} RP`;
    }
    if (
      params.description &&
      (typeof h.description !== 'string' ||
        !h.description.trim() ||
        (isPlaceholderProjectName(h.description) && !isPlaceholderProjectName(params.addonName)))
    ) {
      h.description = params.description;
    }
    rpObj.header = h;

    const mods = Array.isArray(rpObj.modules) ? [...(rpObj.modules as Array<Record<string, unknown>>)] : [];
    if (mods.length === 0) {
      mods.push({ type: 'resources', uuid: generateUuid(), version: [1, 0, 0] });
    }
    rpObj.modules = mods.map((m) => ({
      ...m,
      type: 'resources',
      uuid: isValidUuid(m.uuid) ? m.uuid : generateUuid(),
      version: Array.isArray(m.version) && m.version.length === 3 ? m.version : [1, 0, 0],
    }));

    setIncoming(rpManifestPath, JSON.stringify(rpObj, null, 2), 'Manifesto RP validado.');
  }

  // Deduplicate all UUIDs across BP and RP manifests & sync cross-pack dependency
  const finalBpObj = tryParseJsonObject(getContent(bpManifestPath));
  const finalRpObj = tryParseJsonObject(getContent(rpManifestPath));
  const usedUuids = new Set<string>();
  const ensureUnique = (raw: unknown): string => {
    if (isValidUuid(raw) && !usedUuids.has(raw.toLowerCase())) {
      usedUuids.add(raw.toLowerCase());
      return raw;
    }
    const fresh = generateDistinctUuids(1)[0];
    usedUuids.add(fresh.toLowerCase());
    return fresh;
  };

  if (finalBpObj) {
    const h = finalBpObj.header as Record<string, unknown>;
    h.uuid = ensureUnique(h.uuid);
    if (Array.isArray(finalBpObj.modules)) {
      for (const m of finalBpObj.modules as Array<Record<string, unknown>>) {
        m.uuid = ensureUnique(m.uuid);
      }
    }
  }
  if (finalRpObj) {
    const h = finalRpObj.header as Record<string, unknown>;
    h.uuid = ensureUnique(h.uuid);
    if (Array.isArray(finalRpObj.modules)) {
      for (const m of finalRpObj.modules as Array<Record<string, unknown>>) {
        m.uuid = ensureUnique(m.uuid);
      }
    }
  }
  if (finalBpObj && finalRpObj) {
    const rpUuid = (finalRpObj.header as Record<string, unknown>).uuid as string;
    const bpDeps = Array.isArray(finalBpObj.dependencies)
      ? [...(finalBpObj.dependencies as Array<Record<string, unknown>>)]
      : [];
    const uuidDep = bpDeps.find((d) => typeof d.uuid === 'string');
    if (uuidDep) uuidDep.uuid = rpUuid;
    else bpDeps.push({ uuid: rpUuid, version: [1, 0, 0] });
    finalBpObj.dependencies = bpDeps;
  }

  if (finalBpObj) {
    const serializedBp = JSON.stringify(finalBpObj, null, 2);
    if (incomingMap.has(bpManifestPath) || serializedBp !== getContent(bpManifestPath)) {
      setIncoming(
        bpManifestPath,
        serializedBp,
        incomingMap.get(bpManifestPath)?.explanation || 'Manifesto BP sincronizado.',
      );
    }
  }
  if (finalRpObj) {
    const serializedRp = JSON.stringify(finalRpObj, null, 2);
    if (incomingMap.has(rpManifestPath) || serializedRp !== getContent(rpManifestPath)) {
      setIncoming(
        rpManifestPath,
        serializedRp,
        incomingMap.get(rpManifestPath)?.explanation || 'Manifesto RP sincronizado.',
      );
    }
  }

  return [...incomingMap.values()];
}

export function buildProjectFilesRecord(entries: TextFileEntry[]): Record<string, ProjectFile> {
  const now = Date.now();
  const out: Record<string, ProjectFile> = {};
  for (const e of entries) {
    const clean = normalizeProjectPath(e.path);
    out[clean] = {
      path: clean,
      kind: 'text',
      content: e.content,
      mimeType: inferMimeType(clean),
      updatedAt: now,
      userModified: false,
    };
  }
  return out;
}
