import type { AddonProject, AppSettings, ExportRecord } from '../types/addon';

const DB_NAME = 'BedrockAddonStudioDB';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_EXPORTS = 'exports';
const STORE_SETTINGS = 'settings';

const LOCAL_API_CONFIG_KEY = 'mods_golfo_custom_api_config';

export const DEFAULT_SETTINGS: AppSettings = {
  targetMinecraftVersion: '1.26.20',
  autosaveEnabled: true,
  autosaveIntervalMs: 2500,
  lowPerformanceMode: false,
  editorFontSize: 13,
  autoValidateOnSave: true,
  apiMode: 'mods_golfo',
  customApiKey: '',
  customOpenRouterModel: 'openrouter/auto',
  modsGolfoLossAcknowledged: false,
  developerModeEnabled: false,
};

export function syncLocalApiConfigMirror(settings: AppSettings): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    const mode = settings.apiMode ?? 'mods_golfo';
    const key = settings.customApiKey?.trim() ?? '';
    const model = settings.customOpenRouterModel?.trim() || 'openrouter/auto';
    localStorage.setItem(
      LOCAL_API_CONFIG_KEY,
      JSON.stringify({ apiMode: mode, customApiKey: key, customOpenRouterModel: model }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getSyncLocalApiConfig(): {
  apiMode: 'mods_golfo' | 'custom_openrouter' | 'custom_nvidia';
  customApiKey: string;
  customOpenRouterModel: string;
} {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { apiMode: 'mods_golfo', customApiKey: '', customOpenRouterModel: 'openrouter/auto' };
  }
  try {
    const raw = localStorage.getItem(LOCAL_API_CONFIG_KEY);
    if (!raw) {
      return { apiMode: 'mods_golfo', customApiKey: '', customOpenRouterModel: 'openrouter/auto' };
    }
    const parsed = JSON.parse(raw) as {
      apiMode?: string;
      customApiKey?: string;
      customOpenRouterModel?: string;
    };
    const apiMode =
      parsed.apiMode === 'custom_openrouter' || parsed.apiMode === 'custom_nvidia'
        ? parsed.apiMode
        : 'mods_golfo';
    return {
      apiMode,
      customApiKey: typeof parsed.customApiKey === 'string' ? parsed.customApiKey.trim() : '',
      customOpenRouterModel:
        typeof parsed.customOpenRouterModel === 'string' && parsed.customOpenRouterModel.trim()
          ? parsed.customOpenRouterModel.trim()
          : 'openrouter/auto',
    };
  } catch {
    return { apiMode: 'mods_golfo', customApiKey: '', customOpenRouterModel: 'openrouter/auto' };
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste ambiente.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Erro ao abrir IndexedDB.'));
  });
}

export async function listProjects(): Promise<AddonProject[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => {
        const items = (req.result as AddonProject[]) ?? [];
        items.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveProject(project: AddonProject): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put({ ...project, dirty: false });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProjectById(projectId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listExportRecords(): Promise<ExportRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_EXPORTS, 'readonly');
      const req = tx.objectStore(STORE_EXPORTS).getAll();
      req.onsuccess = () => {
        const items = (req.result as ExportRecord[]) ?? [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items.slice(0, 50));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveExportRecord(record: ExportRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_EXPORTS, 'readwrite');
    tx.objectStore(STORE_EXPORTS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get('user-settings');
      req.onsuccess = () => {
        if (req.result && req.result.value) {
          const merged = { ...DEFAULT_SETTINGS, ...req.result.value };
          syncLocalApiConfigMirror(merged);
          resolve(merged);
        } else {
          syncLocalApiConfigMirror(DEFAULT_SETTINGS);
          resolve(DEFAULT_SETTINGS);
        }
      };
      req.onerror = () => resolve(DEFAULT_SETTINGS);
    });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  syncLocalApiConfigMirror(settings);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put({ id: 'user-settings', value: settings });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStudioStorage(): Promise<void> {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(LOCAL_API_CONFIG_KEY);
    } catch {
      // ignore
    }
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_EXPORTS, STORE_SETTINGS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).clear();
    tx.objectStore(STORE_EXPORTS).clear();
    tx.objectStore(STORE_SETTINGS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
