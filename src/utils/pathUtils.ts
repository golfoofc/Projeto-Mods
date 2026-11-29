export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_SINGLE_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB

export function isUnsafePath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') return true;
  if (rawPath.includes('\0')) return true;
  const trimmed = rawPath.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(trimmed)) return true; // Windows drive letters
  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  const segments = normalizedSlashes.split('/');
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      return true;
    }
    if (/[<>:"|?*]/.test(seg)) {
      return true;
    }
  }
  return false;
}

export function normalizeProjectPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned || isUnsafePath(cleaned)) {
    throw new Error(`Caminho inválido ou inseguro: "${rawPath}"`);
  }
  return cleaned;
}

export function slugifyIdentifier(name: string, fallback = 'addon_item'): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug || fallback;
}

export function inferMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript';
  if (lower.endsWith('.ts')) return 'text/typescript';
  if (lower.endsWith('.lang')) return 'text/plain';
  if (lower.endsWith('.mcfunction')) return 'text/plain';
  if (lower.endsWith('.molang')) return 'text/plain';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.tga')) return 'image/x-tga';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.fsb')) return 'application/octet-stream';
  return 'text/plain';
}

export function isBinaryExtension(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.tga') ||
    lower.endsWith('.ogg') ||
    lower.endsWith('.wav') ||
    lower.endsWith('.fsb') ||
    lower.endsWith('.mcstructure')
  );
}

export function getFileDirectory(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

export function getFileName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}
