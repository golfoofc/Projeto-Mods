import type { AddonProject, AppSettings, ExportRecord } from '../types/addon.ts';

const DB_NAME = 'BedrockAddonStudioDB';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_EXPORTS = 'exports';
const STORE_SETTINGS = 'settings';

const KEYRING_DB_NAME = 'BedrockAddonStudioKeyring';
const KEYRING_DB_VERSION = 1;
const STORE_KEYS = 'keys';
const BYOK_CRYPTO_KEY_ID = 'byok-aes-gcm-v1';
const BYOK_SECRET_RECORD_ID = 'byok-secret-v1';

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

export interface SyncApiConfig {
  apiMode: 'mods_golfo' | 'custom_openrouter' | 'custom_nvidia';
  customApiKey: string;
  customOpenRouterModel: string;
}

interface EncryptedByokRecord {
  id: typeof BYOK_SECRET_RECORD_ID;
  v: 1;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  updatedAt: number;
}

let memoryApiConfig: SyncApiConfig = {
  apiMode: 'mods_golfo',
  customApiKey: '',
  customOpenRouterModel: 'openrouter/auto',
};
let settingsHydratedFromDb = false;
let initialLoadPromise: Promise<AppSettings> | null = null;
let keyringKeyPromise: Promise<CryptoKey | null> | null = null;

function normalizeApiMode(rawMode: unknown): SyncApiConfig['apiMode'] {
  if (rawMode === 'custom_openrouter' || rawMode === 'custom_nvidia') {
    return rawMode;
  }
  return 'mods_golfo';
}

function hasWebCryptoAesGcm(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined'
  );
}

export function isByokPersistentEncryptionSupported(): boolean {
  return hasWebCryptoAesGcm() && typeof indexedDB !== 'undefined';
}

export async function encryptByokPayload(
  plaintext: string,
  key: CryptoKey,
): Promise<{ iv: Uint8Array; ciphertext: ArrayBuffer }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded,
  );
  return { iv, ciphertext };
}

export async function decryptByokPayload(
  iv: Uint8Array,
  ciphertext: ArrayBuffer,
  key: CryptoKey,
): Promise<string> {
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext,
  );
  return new TextDecoder().decode(decrypted).trim();
}

function openKeyringDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste ambiente.'));
      return;
    }
    const request = indexedDB.open(KEYRING_DB_NAME, KEYRING_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        keyringKeyPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Erro ao abrir Keyring IndexedDB.'));
  });
}

async function getOrCreateByokCryptoKey(): Promise<CryptoKey | null> {
  if (!hasWebCryptoAesGcm() || typeof indexedDB === 'undefined') {
    return null;
  }
  if (keyringKeyPromise) {
    return keyringKeyPromise;
  }

  keyringKeyPromise = (async () => {
    try {
      const db = await openKeyringDb();
      const existing = await new Promise<CryptoKey | null>((resolve) => {
        const tx = db.transaction(STORE_KEYS, 'readonly');
        const req = tx.objectStore(STORE_KEYS).get(BYOK_CRYPTO_KEY_ID);
        req.onsuccess = () => {
          const candidate = req.result?.key as CryptoKey | undefined;
          resolve(candidate ?? null);
        };
        req.onerror = () => resolve(null);
      });

      if (existing) {
        return existing;
      }

      const generated = await globalThis.crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_KEYS, 'readwrite');
        tx.objectStore(STORE_KEYS).put({
          id: BYOK_CRYPTO_KEY_ID,
          key: generated,
          createdAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      return generated;
    } catch {
      keyringKeyPromise = null;
      return null;
    }
  })();

  return keyringKeyPromise;
}

function readLegacyLocalStorageConfig(): {
  apiMode: SyncApiConfig['apiMode'];
  legacyPlainKey: string;
  customOpenRouterModel: string;
} | null {
  if (typeof globalThis === 'undefined' || typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = globalThis.localStorage.getItem(LOCAL_API_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      apiMode?: string;
      customApiKey?: string;
      customOpenRouterModel?: string;
    };
    const legacyPlainKey =
      typeof parsed.customApiKey === 'string' ? parsed.customApiKey.trim() : '';
    return {
      apiMode: normalizeApiMode(parsed.apiMode),
      legacyPlainKey,
      customOpenRouterModel:
        typeof parsed.customOpenRouterModel === 'string' && parsed.customOpenRouterModel.trim()
          ? parsed.customOpenRouterModel.trim()
          : 'openrouter/auto',
    };
  } catch {
    return null;
  }
}

export function syncLocalApiConfigMirror(settings: AppSettings): void {
  const mode = normalizeApiMode(settings.apiMode);
  const key = settings.customApiKey?.trim() ?? '';
  const model = settings.customOpenRouterModel?.trim() || 'openrouter/auto';

  memoryApiConfig = {
    apiMode: mode,
    customApiKey: key,
    customOpenRouterModel: model,
  };

  if (typeof globalThis === 'undefined' || typeof globalThis.localStorage === 'undefined') return;
  try {
    // Nunca persistir customApiKey em texto puro no localStorage; armazena apenas metadados não sensíveis
    globalThis.localStorage.setItem(
      LOCAL_API_CONFIG_KEY,
      JSON.stringify({
        apiMode: mode,
        customOpenRouterModel: model,
        hasCustomApiKey: Boolean(key),
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getSyncLocalApiConfig(): SyncApiConfig {
  if (memoryApiConfig.customApiKey) {
    return { ...memoryApiConfig };
  }

  const stored = readLegacyLocalStorageConfig();
  if (stored) {
    if (stored.legacyPlainKey) {
      // Migra chave legada encontrada no localStorage para memória e limpa texto puro imediatamente
      const migratedSettings: AppSettings = {
        ...DEFAULT_SETTINGS,
        apiMode: stored.apiMode,
        customApiKey: stored.legacyPlainKey,
        customOpenRouterModel: stored.customOpenRouterModel,
      };
      syncLocalApiConfigMirror(migratedSettings);
      return { ...memoryApiConfig };
    }
    return {
      apiMode: stored.apiMode,
      customApiKey: memoryApiConfig.customApiKey,
      customOpenRouterModel: stored.customOpenRouterModel,
    };
  }

  return { ...memoryApiConfig };
}

export async function getLocalApiConfigAsync(): Promise<SyncApiConfig> {
  if (!settingsHydratedFromDb && typeof indexedDB !== 'undefined') {
    await loadSettings().catch(() => DEFAULT_SETTINGS);
  }
  return getSyncLocalApiConfig();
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
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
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
  if (initialLoadPromise) {
    return initialLoadPromise;
  }

  initialLoadPromise = (async () => {
    try {
      const legacyLocal = readLegacyLocalStorageConfig();
      const db = await openDb();

      const { rawUserSettings, encryptedByok } = await new Promise<{
        rawUserSettings: AppSettings | null;
        encryptedByok: EncryptedByokRecord | null;
      }>((resolve) => {
        const tx = db.transaction(STORE_SETTINGS, 'readonly');
        const store = tx.objectStore(STORE_SETTINGS);
        const settingsReq = store.get('user-settings');
        const secretReq = store.get(BYOK_SECRET_RECORD_ID);

        let rawUserSettings: AppSettings | null = null;
        let encryptedByok: EncryptedByokRecord | null = null;

        settingsReq.onsuccess = () => {
          rawUserSettings = (settingsReq.result?.value as AppSettings | undefined) ?? null;
        };
        secretReq.onsuccess = () => {
          encryptedByok = (secretReq.result as EncryptedByokRecord | undefined) ?? null;
        };
        tx.oncomplete = () => resolve({ rawUserSettings, encryptedByok });
        tx.onerror = () => resolve({ rawUserSettings: null, encryptedByok: null });
      });

      const merged: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...(rawUserSettings ?? {}),
      };

      const legacyPlainIdbKey =
        typeof rawUserSettings?.customApiKey === 'string'
          ? rawUserSettings.customApiKey.trim()
          : '';
      const legacyPlainLocalKey = legacyLocal?.legacyPlainKey ?? '';

      let resolvedKey = '';
      if (encryptedByok?.iv && encryptedByok?.ciphertext) {
        const cryptoKey = await getOrCreateByokCryptoKey();
        if (cryptoKey) {
          try {
            const ivBytes =
              encryptedByok.iv instanceof Uint8Array
                ? encryptedByok.iv
                : new Uint8Array(encryptedByok.iv);
            resolvedKey = await decryptByokPayload(ivBytes, encryptedByok.ciphertext, cryptoKey);
          } catch {
            resolvedKey = '';
          }
        }
      }

      const needsPlaintextMigration =
        Boolean(legacyPlainIdbKey) || Boolean(legacyPlainLocalKey);

      if (!resolvedKey && (legacyPlainIdbKey || legacyPlainLocalKey)) {
        resolvedKey = legacyPlainIdbKey || legacyPlainLocalKey;
      }

      merged.customApiKey = resolvedKey;
      settingsHydratedFromDb = true;
      syncLocalApiConfigMirror(merged);

      // Se havia chave legada em texto puro (localStorage ou IndexedDB antigo), migra para AES-GCM e apaga cópia em texto puro
      if (needsPlaintextMigration) {
        await saveSettings(merged).catch(() => {});
      }

      return merged;
    } catch {
      settingsHydratedFromDb = true;
      syncLocalApiConfigMirror(DEFAULT_SETTINGS);
      return DEFAULT_SETTINGS;
    } finally {
      initialLoadPromise = null;
    }
  })();

  return initialLoadPromise;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const cleanKey = settings.customApiKey?.trim() ?? '';
  const sanitizedSettings: AppSettings = {
    ...settings,
    customApiKey: '',
  };

  settingsHydratedFromDb = true;
  syncLocalApiConfigMirror(settings);

  const cryptoKey = cleanKey ? await getOrCreateByokCryptoKey() : null;
  let encryptedRecord: EncryptedByokRecord | null = null;
  if (cleanKey && cryptoKey) {
    const { iv, ciphertext } = await encryptByokPayload(cleanKey, cryptoKey);
    encryptedRecord = {
      id: BYOK_SECRET_RECORD_ID,
      v: 1,
      iv,
      ciphertext,
      updatedAt: Date.now(),
    };
  }

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    const store = tx.objectStore(STORE_SETTINGS);
    store.put({ id: 'user-settings', value: sanitizedSettings });
    if (encryptedRecord) {
      store.put(encryptedRecord);
    } else {
      store.delete(BYOK_SECRET_RECORD_ID);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStudioStorage(): Promise<void> {
  memoryApiConfig = {
    apiMode: 'mods_golfo',
    customApiKey: '',
    customOpenRouterModel: 'openrouter/auto',
  };
  settingsHydratedFromDb = true;

  if (typeof globalThis !== 'undefined' && typeof globalThis.localStorage !== 'undefined') {
    try {
      globalThis.localStorage.removeItem(LOCAL_API_CONFIG_KEY);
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

  if (typeof indexedDB !== 'undefined') {
    try {
      const keyringDb = await openKeyringDb();
      await new Promise<void>((resolve) => {
        const tx = keyringDb.transaction(STORE_KEYS, 'readwrite');
        tx.objectStore(STORE_KEYS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      keyringKeyPromise = null;
    } catch {
      // ignore keyring cleanup failure
    }
  }
}
