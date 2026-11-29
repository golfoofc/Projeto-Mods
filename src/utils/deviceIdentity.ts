import { sha256 } from './hashUtils.ts';

const DEVICE_ID_STORAGE_KEY = 'mods_golfo_device_id_v1';
const DEVICE_ID_COOKIE_NAME = 'mods_golfo_did';
const IDB_NAME = 'mods_golfo_identity_db';
const IDB_STORE = 'device';
const IDB_KEY = 'deviceId';

export interface ClientDeviceIdentity {
  deviceId: string;
  deviceFingerprint: string;
  deviceLabel: string;
}

let cachedIdentityPromise: Promise<ClientDeviceIdentity> | null = null;

function isValidDeviceId(val: unknown): val is string {
  return typeof val === 'string' && /^dev_[a-f0-9]{24,64}$/i.test(val.trim());
}

function generateRandomDeviceId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `dev_${hex}`;
}

function readCookieDeviceId(): string | null {
  try {
    if (typeof document === 'undefined' || !document.cookie) return null;
    const prefix = `${DEVICE_ID_COOKIE_NAME}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const val = decodeURIComponent(trimmed.slice(prefix.length)).trim();
        if (isValidDeviceId(val)) return val;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeCookieDeviceId(deviceId: string): void {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = `${DEVICE_ID_COOKIE_NAME}=${encodeURIComponent(deviceId)}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // ignore cookie errors
  }
}

function readIdbDeviceId(): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = typeof setTimeout === 'function' ? setTimeout(() => finish(null), 600) : null;

    try {
      if (typeof indexedDB === 'undefined') {
        if (timer) clearTimeout(timer);
        finish(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        } catch {
          // ignore
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const getReq = store.get(IDB_KEY);
          getReq.onsuccess = () => {
            if (timer) clearTimeout(timer);
            const val = getReq.result;
            db.close();
            finish(isValidDeviceId(val) ? val : null);
          };
          getReq.onerror = () => {
            if (timer) clearTimeout(timer);
            db.close();
            finish(null);
          };
        } catch {
          if (timer) clearTimeout(timer);
          finish(null);
        }
      };
      req.onerror = () => {
        if (timer) clearTimeout(timer);
        finish(null);
      };
      req.onblocked = () => {
        if (timer) clearTimeout(timer);
        finish(null);
      };
    } catch {
      if (timer) clearTimeout(timer);
      finish(null);
    }
  });
}

function writeIdbDeviceId(deviceId: string): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = typeof setTimeout === 'function' ? setTimeout(finish, 600) : null;

    try {
      if (typeof indexedDB === 'undefined') {
        if (timer) clearTimeout(timer);
        finish();
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        } catch {
          // ignore
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(deviceId, IDB_KEY);
          tx.oncomplete = () => {
            if (timer) clearTimeout(timer);
            db.close();
            finish();
          };
          tx.onerror = () => {
            if (timer) clearTimeout(timer);
            db.close();
            finish();
          };
        } catch {
          if (timer) clearTimeout(timer);
          finish();
        }
      };
      req.onerror = () => {
        if (timer) clearTimeout(timer);
        finish();
      };
      req.onblocked = () => {
        if (timer) clearTimeout(timer);
        finish();
      };
    } catch {
      if (timer) clearTimeout(timer);
      finish();
    }
  });
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (typeof window === 'undefined') return 'dev_server';

  let found: string | null = null;
  try {
    const ls = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (isValidDeviceId(ls)) found = ls.trim();
  } catch {
    // ignore
  }

  if (!found) {
    try {
      const ss = window.sessionStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (isValidDeviceId(ss)) found = ss.trim();
    } catch {
      // ignore
    }
  }

  if (!found) {
    found = readCookieDeviceId();
  }

  if (!found) {
    found = await readIdbDeviceId();
  }

  const deviceId = found || generateRandomDeviceId();

  // Replica entre todos os armazenamentos para resistir a limpeza parcial ou troca de conta
  try {
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  } catch {
    // ignore
  }
  try {
    window.sessionStorage.getItem(DEVICE_ID_STORAGE_KEY);
    window.sessionStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  } catch {
    // ignore
  }
  writeCookieDeviceId(deviceId);
  void writeIdbDeviceId(deviceId);

  return deviceId;
}

function getWebGLSignature(): string {
  try {
    if (typeof document === 'undefined') return 'no-dom';
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) return 'no-webgl';
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      const vendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
      const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
      return `${String(vendor || '')}|${String(renderer || '')}`;
    }
    return `${String(gl.getParameter(gl.VENDOR) || '')}|${String(gl.getParameter(gl.RENDERER) || '')}`;
  } catch {
    return 'webgl-err';
  }
}

function getCanvasSignature(): string {
  try {
    if (typeof document === 'undefined') return 'no-dom';
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-2d';
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(10, 8, 80, 22);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('ModsGolfo-FP-v1', 14, 12);
    ctx.strokeStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(160, 24, 14, 0, Math.PI * 2);
    ctx.stroke();
    return canvas.toDataURL().slice(-64);
  } catch {
    return 'canvas-err';
  }
}

export async function computeDeviceFingerprint(): Promise<string> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'fp_server';
  }
  try {
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      userAgentData?: { platform?: string };
    };
    const scr = typeof screen !== 'undefined' ? screen : { width: 0, height: 0, colorDepth: 0 };
    const maxDim = Math.max(Number(scr.width) || 0, Number(scr.height) || 0);
    const minDim = Math.min(Number(scr.width) || 0, Number(scr.height) || 0);
    let tz = '';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      tz = '';
    }
    const platformSignal = nav.userAgentData?.platform || nav.platform || '';
    const signals = [
      platformSignal,
      String(nav.hardwareConcurrency || ''),
      String(nav.deviceMemory || ''),
      String(nav.maxTouchPoints || 0),
      `${maxDim}x${minDim}x${scr.colorDepth || 0}`,
      String(window.devicePixelRatio || 1),
      tz,
      (nav.languages && nav.languages.length > 0 ? nav.languages.join(',') : nav.language) || '',
      getWebGLSignature(),
      getCanvasSignature(),
    ].join('||');

    const digest = await sha256(signals);
    return `fp_${digest.slice(0, 48)}`;
  } catch {
    const fallback = await sha256(navigator.userAgent || 'unknown-device');
    return `fp_${fallback.slice(0, 48)}`;
  }
}

export function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Servidor';
  try {
    const ua = navigator.userAgent || '';
    let os = 'Dispositivo';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Navegador';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

    const screenText =
      typeof screen !== 'undefined' && screen.width && screen.height
        ? ` • ${screen.width}x${screen.height}`
        : '';

    return `${os} • ${browser}${screenText}`.slice(0, 120);
  } catch {
    return 'Navegador Web';
  }
}

export async function getDeviceIdentity(): Promise<ClientDeviceIdentity> {
  if (cachedIdentityPromise) {
    return cachedIdentityPromise;
  }
  cachedIdentityPromise = (async () => {
    const [deviceId, deviceFingerprint] = await Promise.all([
      getOrCreateDeviceId(),
      computeDeviceFingerprint(),
    ]);
    return {
      deviceId,
      deviceFingerprint,
      deviceLabel: getDeviceLabel(),
    };
  })();
  try {
    return await cachedIdentityPromise;
  } catch (err) {
    cachedIdentityPromise = null;
    throw err;
  }
}
