import JSZip from 'jszip';
import type { AddonProject, ProjectFile } from '../types/addon.ts';
import {
  inferMimeType,
  isBinaryExtension,
  isUnsafePath,
  MAX_IMPORT_FILE_BYTES,
  MAX_SINGLE_ENTRY_BYTES,
  normalizeProjectPath,
  slugifyIdentifier,
} from './pathUtils.ts';
import { base64ToUint8Array, uint8ArrayToBase64 } from './pngHelper.ts';
import { isPlaceholderProjectName, syncProjectMetadataToFiles } from './bedrockAddonRepair.ts';
import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase.ts';
import { generateUuid } from './uuid.ts';

export type ExportFormat = 'mcpack-bp' | 'mcpack-rp' | 'mcaddon' | 'zip';

export interface VerifiedArchiveResult {
  format: ExportFormat;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  fileCount: number;
  entries: Array<{ path: string; size: number }>;
  verified: boolean;
}

function addProjectFileToZip(zip: JSZip, zipPath: string, file: ProjectFile) {
  if (file.kind === 'binary' && file.binaryBase64) {
    zip.file(zipPath, base64ToUint8Array(file.binaryBase64));
  } else {
    zip.file(zipPath, file.content ?? '');
  }
}

export async function buildAndVerifyExportArchive(
  project: AddonProject,
  format: ExportFormat,
): Promise<VerifiedArchiveResult> {
  const zip = new JSZip();
  const slug = slugifyIdentifier(project.name, 'bedrock_addon');
  const effectiveFiles = !isPlaceholderProjectName(project.name)
    ? syncProjectMetadataToFiles(
        project.files,
        {
          id: project.id,
          name: project.name,
          description: project.description,
          namespace: project.namespace,
          targetMinecraftVersion: project.targetMinecraftVersion,
        },
        { forceHeaderName: true },
      )
    : project.files;
  const files = Object.values(effectiveFiles);

  if (format === 'mcpack-bp') {
    const bpFiles = files.filter((f) => f.path.startsWith('behavior_pack/'));
    if (bpFiles.length === 0 || !effectiveFiles['behavior_pack/manifest.json']) {
      throw new Error('Behavior Pack não encontrado ou sem behavior_pack/manifest.json.');
    }
    for (const f of bpFiles) {
      const innerPath = f.path.slice('behavior_pack/'.length);
      if (innerPath) addProjectFileToZip(zip, innerPath, f);
    }
  } else if (format === 'mcpack-rp') {
    const rpFiles = files.filter((f) => f.path.startsWith('resource_pack/'));
    if (rpFiles.length === 0 || !effectiveFiles['resource_pack/manifest.json']) {
      throw new Error('Resource Pack não encontrado ou sem resource_pack/manifest.json.');
    }
    for (const f of rpFiles) {
      const innerPath = f.path.slice('resource_pack/'.length);
      if (innerPath) addProjectFileToZip(zip, innerPath, f);
    }
  } else if (format === 'mcaddon') {
    const bpFiles = files.filter((f) => f.path.startsWith('behavior_pack/'));
    const rpFiles = files.filter((f) => f.path.startsWith('resource_pack/'));
    if (bpFiles.length === 0 && rpFiles.length === 0) {
      throw new Error('Nenhum pacote (Behavior Pack ou Resource Pack) disponível para .mcaddon.');
    }
    for (const f of bpFiles) {
      const innerPath = f.path.slice('behavior_pack/'.length);
      if (innerPath) addProjectFileToZip(zip, `${slug}_bp/${innerPath}`, f);
    }
    for (const f of rpFiles) {
      const innerPath = f.path.slice('resource_pack/'.length);
      if (innerPath) addProjectFileToZip(zip, `${slug}_rp/${innerPath}`, f);
    }
  } else {
    // Full editable source ZIP
    for (const f of files) {
      addProjectFileToZip(zip, f.path, f);
    }
  }

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  // Re-open archive to verify internal integrity
  const verifyZip = await JSZip.loadAsync(bytes);
  const entries: Array<{ path: string; size: number }> = [];
  for (const [entryPath, zipObj] of Object.entries(verifyZip.files)) {
    if (zipObj.dir) continue;
    const content = await zipObj.async('uint8array');
    entries.push({ path: entryPath, size: content.byteLength });
  }

  if (entries.length === 0) {
    throw new Error('O pacote gerado está vazio após verificação.');
  }

  const ext =
    format === 'mcpack-bp' || format === 'mcpack-rp'
      ? 'mcpack'
      : format === 'mcaddon'
        ? 'mcaddon'
        : 'zip';
  const suffix = format === 'mcpack-bp' ? '_bp' : format === 'mcpack-rp' ? '_rp' : '';

  return {
    format,
    filename: `${slug}${suffix}.${ext}`,
    mimeType: 'application/octet-stream',
    bytes,
    fileCount: entries.length,
    entries,
    verified: true,
  };
}

export interface InspectedImportArchive {
  detectedName: string;
  detectedType: 'project-zip' | 'mcaddon' | 'mcpack-bp' | 'mcpack-rp';
  validPaths: string[];
  rejectedPaths: Array<{ path: string; reason: string }>;
  conflicts: string[];
  files: Record<string, ProjectFile>;
}

export async function inspectAndExtractArchive(
  buffer: ArrayBuffer | Uint8Array,
  originalFilename: string,
): Promise<InspectedImportArchive> {
  const byteLength = buffer instanceof ArrayBuffer ? buffer.byteLength : buffer.byteLength;
  if (byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Arquivo excede o limite de segurança de 25 MB.');
  }

  const zip = await JSZip.loadAsync(buffer);
  const rawEntries = Object.entries(zip.files).filter(([, entry]) => !entry.dir);

  const rejectedPaths: Array<{ path: string; reason: string }> = [];
  const cleanEntries: Array<{ rawPath: string; normalized: string; entry: JSZip.JSZipObject }> = [];

  for (const [rawPath, entry] of rawEntries) {
    const originalPath = (entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName ?? rawPath;
    if (isUnsafePath(originalPath) || isUnsafePath(rawPath)) {
      rejectedPaths.push({ path: originalPath, reason: 'Caminho inseguro ou tentativa de traversal.' });
      continue;
    }
    try {
      const normalized = normalizeProjectPath(rawPath);
      cleanEntries.push({ rawPath, normalized, entry });
    } catch {
      rejectedPaths.push({ path: originalPath, reason: 'Caminho inválido.' });
    }
  }

  // Detect archive layout
  const hasExplicitProjectStructure = cleanEntries.some(
    (e) =>
      e.normalized.startsWith('behavior_pack/') ||
      e.normalized.startsWith('resource_pack/') ||
      e.normalized === 'project.json',
  );

  // Locate manifests in archive to map .mcaddon / .mcpack roots cleanly
  const manifestDirs = new Map<string, 'data' | 'resources'>();
  for (const item of cleanEntries) {
    if (item.normalized === 'manifest.json' || item.normalized.endsWith('/manifest.json')) {
      try {
        const text = await item.entry.async('string');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const modules = parsed.modules as Array<Record<string, unknown>> | undefined;
        const firstType = modules?.[0]?.type;
        const dir = item.normalized === 'manifest.json' ? '' : item.normalized.slice(0, -'/manifest.json'.length);
        manifestDirs.set(dir, firstType === 'resources' ? 'resources' : 'data');
      } catch {
        // ignore invalid manifest during pre-scan
      }
    }
  }

  let detectedType: InspectedImportArchive['detectedType'] = 'project-zip';
  if (!hasExplicitProjectStructure) {
    if (manifestDirs.has('')) {
      detectedType = manifestDirs.get('') === 'resources' ? 'mcpack-rp' : 'mcpack-bp';
    } else if (manifestDirs.size >= 1) {
      detectedType = 'mcaddon';
    }
  }

  const files: Record<string, ProjectFile> = {};
  const validPaths: string[] = [];
  const conflicts: string[] = [];

  for (const item of cleanEntries) {
    const rawBytes = await item.entry.async('uint8array');
    if (rawBytes.byteLength > MAX_SINGLE_ENTRY_BYTES) {
      rejectedPaths.push({
        path: item.rawPath,
        reason: 'Arquivo individual excede o limite de 10 MB.',
      });
      continue;
    }

    let targetPath = item.normalized;

    if (!hasExplicitProjectStructure) {
      let mapped = false;
      for (const [dir, packType] of manifestDirs.entries()) {
        const prefix = packType === 'resources' ? 'resource_pack' : 'behavior_pack';
        if (dir === '') {
          targetPath = `${prefix}/${item.normalized}`;
          mapped = true;
          break;
        }
        if (item.normalized.startsWith(`${dir}/`)) {
          targetPath = `${prefix}/${item.normalized.slice(dir.length + 1)}`;
          mapped = true;
          break;
        }
      }
      if (!mapped && item.normalized !== 'project.json') {
        targetPath = `behavior_pack/${item.normalized}`;
      }
    }

    if (files[targetPath]) {
      conflicts.push(targetPath);
    }

    const binary = isBinaryExtension(targetPath);
    if (binary) {
      files[targetPath] = {
        path: targetPath,
        kind: 'binary',
        binaryBase64: uint8ArrayToBase64(rawBytes),
        mimeType: inferMimeType(targetPath),
        updatedAt: Date.now(),
        userModified: false,
      };
    } else {
      const text = new TextDecoder('utf-8').decode(rawBytes);
      files[targetPath] = {
        path: targetPath,
        kind: 'text',
        content: text,
        mimeType: inferMimeType(targetPath),
        updatedAt: Date.now(),
        userModified: false,
      };
    }
    validPaths.push(targetPath);
  }

  let detectedName = originalFilename.replace(/\.(zip|mcaddon|mcpack)$/i, '') || 'Projeto Importado';
  if (files['project.json']?.content) {
    try {
      const meta = JSON.parse(files['project.json'].content) as Record<string, unknown>;
      if (typeof meta.name === 'string' && meta.name.trim()) {
        detectedName = meta.name.trim();
      }
    } catch {
      // ignore
    }
  }

  return {
    detectedName,
    detectedType,
    validPaths,
    rejectedPaths,
    conflicts,
    files,
  };
}

export function buildProjectFromImportedArchive(inspected: InspectedImportArchive): AddonProject {
  const now = Date.now();
  const id = generateUuid();
  const namespace = slugifyIdentifier(inspected.detectedName, 'imported_addon');
  const files = { ...inspected.files };

  let detectedVersion = BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion;
  for (const mp of ['behavior_pack/manifest.json', 'resource_pack/manifest.json']) {
    const content = files[mp]?.content;
    if (content) {
      try {
        const parsed = JSON.parse(content) as Record<string, unknown>;
        const h = parsed.header as Record<string, unknown> | undefined;
        if (Array.isArray(h?.min_engine_version) && h.min_engine_version.length >= 3) {
          detectedVersion = `${h.min_engine_version[0]}.${h.min_engine_version[1]}.${h.min_engine_version[2]}`;
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  if (!files['project.json']) {
    files['project.json'] = {
      path: 'project.json',
      kind: 'text',
      content: JSON.stringify(
        {
          id,
          name: inspected.detectedName,
          namespace,
          description: `Projeto importado (${inspected.detectedType}).`,
          templateId: 'empty',
          targetMinecraftVersion: detectedVersion,
          createdAt: now,
        },
        null,
        2,
      ),
      mimeType: 'application/json',
      updatedAt: now,
      userModified: false,
    };
  }

  return {
    id,
    name: inspected.detectedName,
    namespace,
    description: `Projeto importado (${inspected.detectedType}).`,
    templateId: 'empty',
    targetMinecraftVersion: detectedVersion,
    createdAt: now,
    updatedAt: now,
    dirty: false,
    files,
    snapshots: [
      {
        id: generateUuid(),
        label: 'Importação inicial',
        reason: 'import',
        createdAt: now,
        files: structuredClone(files),
      },
    ],
    validation: {
      structurallyValid: false,
      schemaValidated: false,
      aiAnalyzed: false,
      testedInMinecraft: false,
      lastRunAt: null,
      issues: [],
    },
  };
}
