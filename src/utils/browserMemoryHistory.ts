import type { AddonProject, BrowserCreationHistoryEntry, ProjectFile } from '../types/addon.ts';
import { validateProject } from './bedrockValidator.ts';
import { slugifyIdentifier } from './pathUtils.ts';
import { generateUuid } from './uuid.ts';

export const MAX_MEMORY_HISTORY_ENTRIES = 30;
const SESSION_STORAGE_KEY = 'bedrock_studio_browser_memory_history_v1';

let inMemoryHistory: BrowserCreationHistoryEntry[] = [];

function canUseSessionStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined';
  } catch {
    return false;
  }
}

function mirrorToSessionStorage(entries: BrowserCreationHistoryEntry[]): void {
  if (!canUseSessionStorage()) return;
  try {
    // Store full entries in RAM; mirror compact/full snapshot safely inside sessionStorage if within quota
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    try {
      // Fallback compact mirror without binary base64 if sessionStorage quota is tight
      const compact = entries.map((e) => ({
        ...e,
        files: Object.fromEntries(
          Object.entries(e.files).map(([k, v]) => [
            k,
            v.kind === 'binary' ? { ...v, binaryBase64: undefined } : v,
          ]),
        ),
      }));
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota errors; active browser RAM keeps full files intact
    }
  }
}

export function loadBrowserMemoryHistory(): BrowserCreationHistoryEntry[] {
  if (inMemoryHistory.length > 0) {
    return [...inMemoryHistory];
  }
  if (canUseSessionStorage()) {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as BrowserCreationHistoryEntry[];
        if (Array.isArray(parsed)) {
          inMemoryHistory = parsed.slice(0, MAX_MEMORY_HISTORY_ENTRIES);
        }
      }
    } catch {
      // Ignore corrupted sessionStorage
    }
  }
  return [...inMemoryHistory];
}

export function addBrowserMemoryHistoryEntry(
  entry: Omit<BrowserCreationHistoryEntry, 'id' | 'createdAt' | 'fileCount'> & {
    id?: string;
    createdAt?: number;
  },
): BrowserCreationHistoryEntry[] {
  const created: BrowserCreationHistoryEntry = {
    ...entry,
    id: entry.id || generateUuid(),
    createdAt: entry.createdAt ?? Date.now(),
    files: structuredClone(entry.files),
    features: [...entry.features],
    fileCount: Object.keys(entry.files).length,
  };
  inMemoryHistory = [
    created,
    ...inMemoryHistory.filter((item) => item.id !== created.id),
  ].slice(0, MAX_MEMORY_HISTORY_ENTRIES);
  mirrorToSessionStorage(inMemoryHistory);
  return [...inMemoryHistory];
}

export function updateBrowserMemoryHistoryEntry(
  entryId: string,
  patch: Partial<Omit<BrowserCreationHistoryEntry, 'id'>>,
): BrowserCreationHistoryEntry[] {
  inMemoryHistory = inMemoryHistory.map((item) => {
    if (item.id !== entryId) return item;
    const nextFiles = patch.files ? structuredClone(patch.files) : item.files;
    return {
      ...item,
      ...patch,
      files: nextFiles,
      features: patch.features ? [...patch.features] : item.features,
      fileCount: Object.keys(nextFiles).length,
    };
  });
  mirrorToSessionStorage(inMemoryHistory);
  return [...inMemoryHistory];
}

export function removeBrowserMemoryHistoryEntry(entryId: string): BrowserCreationHistoryEntry[] {
  inMemoryHistory = inMemoryHistory.filter((item) => item.id !== entryId);
  mirrorToSessionStorage(inMemoryHistory);
  return [...inMemoryHistory];
}

export function clearBrowserMemoryHistory(): BrowserCreationHistoryEntry[] {
  inMemoryHistory = [];
  if (canUseSessionStorage()) {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return [];
}

export function filterBrowserMemoryHistory(
  entries: BrowserCreationHistoryEntry[],
  query: string,
  statusFilter: 'all' | BrowserCreationHistoryEntry['status'] = 'all',
): BrowserCreationHistoryEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
    if (!q) return true;
    return (
      entry.projectName.toLowerCase().includes(q) ||
      entry.prompt.toLowerCase().includes(q) ||
      entry.namespace.toLowerCase().includes(q) ||
      entry.summary.toLowerCase().includes(q) ||
      entry.modelUsed.toLowerCase().includes(q)
    );
  });
}

export function buildProjectFromMemoryHistoryEntry(entry: BrowserCreationHistoryEntry): AddonProject {
  const now = Date.now();
  const files: Record<string, ProjectFile> = structuredClone(entry.files);
  const project: AddonProject = {
    id: generateUuid(),
    name: entry.projectName || 'Projeto da Memória',
    namespace: slugifyIdentifier(entry.namespace || entry.projectName || 'studio_addon', 'studio_addon'),
    description: entry.summary || entry.prompt.slice(0, 120),
    templateId: 'complete-addon',
    targetMinecraftVersion: entry.targetVersion || '1.26.20',
    createdAt: now,
    updatedAt: now,
    dirty: false,
    files,
    snapshots: [],
    validation: {
      structurallyValid: false,
      schemaValidated: false,
      aiAnalyzed: false,
      testedInMinecraft: false,
      lastRunAt: null,
      issues: [],
    },
    conversationHistory: [],
  };
  project.validation = validateProject(project);
  return project;
}
