import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type {
  AddonProject,
  AppSettings,
  BrowserCreationHistoryEntry,
  ConversationFileDelta,
  ConversationMessage,
  ExportRecord,
  ProjectFile,
  ProjectTemplateId,
  StudioSection,
  ValidationIssue,
  ValidationStatus,
  VersionSnapshot,
} from './types/addon';
import { createProjectFromTemplate } from './utils/projectTemplates';
import {
  isPlaceholderProjectName,
  mergeAddonProjectFiles,
  syncProjectMetadataToFiles,
} from './utils/bedrockAddonRepair';
import { validateProject } from './utils/bedrockValidator';
import { buildProjectFromMemoryHistoryEntry } from './utils/browserMemoryHistory';
import { renderShowcasePackIcon } from './utils/packIconRenderer';
import { getJson, postJson } from './utils/apiClient';
import { inferMimeType, slugifyIdentifier } from './utils/pathUtils';
import {
  clearStudioStorage,
  DEFAULT_SETTINGS,
  deleteProjectById,
  listExportRecords,
  listProjects,
  loadSettings,
  saveExportRecord,
  saveProject,
  saveSettings,
} from './utils/storage';
import { generateUuid } from './utils/uuid';
import { startAutoPolling, subscribeToModelUpdates } from './utils/modelsService';
import { useBackgroundCreator } from './hooks/useBackgroundCreator';
import { NavigationShell, type BackgroundJobBannerInfo } from './components/NavigationShell';
import { DashboardView } from './components/DashboardView';
import { AICreatorView } from './components/AICreatorView';
import { ValidatorView } from './components/ValidatorView';
import { ProjectManagerView } from './components/ProjectManagerView';
import { ExportCenterView } from './components/ExportCenterView';
import { DocsView } from './components/DocsView';
import { SettingsView } from './components/SettingsView';
import { useAuth } from './contexts/AuthContext.tsx';
import { WelcomeLoginScreen } from './components/WelcomeLoginScreen.tsx';
import { OnboardingModal } from './components/OnboardingModal.tsx';
import { ProfileNotificationsView } from './components/ProfileNotificationsView.tsx';
import { CommunityShowcaseView } from './components/CommunityShowcaseView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GolfoAreaModal, type GolfoSession } from './components/GolfoAreaModal.tsx';
import {
  ReformaCompletedNoticeModal,
  ReformaLockScreen,
} from './components/ReformaLockScreen.tsx';
import {
  subscribeToReformaState,
  updateUserActivity,
  type ReformaState,
} from './services/firebase.ts';
import {
  fetchServerReformaStatus,
  type ServerReformaStatus,
} from './services/golfoClient.ts';

const ModelStudioView = lazy(() =>
  import('./components/ModelStudioView').then((m) => ({ default: m.ModelStudioView })),
);
const TextureLabView = lazy(() =>
  import('./components/TextureLabView').then((m) => ({ default: m.TextureLabView })),
);
const CodeLabView = lazy(() =>
  import('./components/CodeLabView').then((m) => ({ default: m.CodeLabView })),
);

function SectionLoader() {
  return (
    <div className="flex min-h-[340px] items-center justify-center rounded-lg border border-[#232B3B] bg-[#121722] text-xs text-slate-400 animate-fade-in">
      <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
      <span>Carregando módulo do estúdio...</span>
    </div>
  );
}

const LAST_SEEN_REFORMA_REV_KEY = 'mods_golfo_last_seen_reforma_rev';

export default function App() {
  const { user, loading: authLoading, needsOnboarding, enforceSuspension, signOut } = useAuth();

  const [golfoModalOpen, setGolfoModalOpen] = useState(false);
  const [golfoSession, setGolfoSession] = useState<GolfoSession | null>(null);
  const [reformaState, setReformaState] = useState<ReformaState | null>(null);
  const [serverReformaState, setServerReformaState] = useState<ServerReformaStatus | null>(null);
  const [completedReformaNotice, setCompletedReformaNotice] = useState<
    ReformaState | ServerReformaStatus | null
  >(null);

  const [activeSection, setActiveSection] = useState<StudioSection>(() => {
    try {
      const saved = window.localStorage.getItem('mods_golfo_active_section') as StudioSection | null;
      const valid: StudioSection[] = [
        'dashboard',
        'ai-creator',
        'model-studio',
        'texture-lab',
        'code-lab',
        'validator',
        'community',
        'profile-duo',
        'projects',
        'export',
        'docs',
        'settings',
      ];
      if (saved && valid.includes(saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'dashboard';
  });

  const [projects, setProjects] = useState<AddonProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('mods_golfo_active_project_id');
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('mods_golfo_active_section', activeSection);
    } catch {
      // ignore
    }
  }, [activeSection]);

  useEffect(() => {
    if (!activeProjectId) return;
    try {
      window.localStorage.setItem('mods_golfo_active_project_id', activeProjectId);
    } catch {
      // ignore
    }
  }, [activeProjectId]);

  const [exportHistory, setExportHistory] = useState<ExportRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);

  // Cross-module focus target & AI workspace mode
  const [focusedFilePath, setFocusedFilePath] = useState<string | null>(null);
  const [focusedLine, setFocusedLine] = useState<number | null>(null);
  const [aiCreatorMode, setAiCreatorMode] = useState<'create' | 'progression' | 'history'>('create');

  // Synchronized AI model state across header, tools & Conversation Progression
  const [activeModel, setActiveModel] = useState<string>(() => {
    try {
      return (
        window.localStorage.getItem('bedrock_studio_active_model') ||
        'nvidia/nemotron-3.5-lightning-30b-a3b'
      );
    } catch {
      return 'nvidia/nemotron-3.5-lightning-30b-a3b';
    }
  });
  const [allowFallback, setAllowFallback] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('bedrock_studio_allow_fallback') === 'true';
    } catch {
      return false;
    }
  });
  const [modelModalOpen, setModelModalOpen] = useState(false);

  const autosaveTimerRef = useRef<number | null>(null);
  const projectsRef = useRef<AddonProject[]>(projects);
  projectsRef.current = projects;

  const handleModelChange = useCallback((modelId: string) => {
    setActiveModel(modelId);
    try {
      window.localStorage.setItem('bedrock_studio_active_model', modelId);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleAllowFallbackChange = useCallback((allow: boolean) => {
    setAllowFallback(allow);
    try {
      window.localStorage.setItem('bedrock_studio_allow_fallback', allow ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleQuickSelectModel = useCallback(
    (modelId: string) => {
      handleModelChange(modelId);
      postJson('/api/ai/select-model', {
        modelId,
        allowFallback,
      }).catch(() => {});
    },
    [allowFallback, handleModelChange],
  );

  useEffect(() => {
    let savedModel: string | null = null;
    let savedFallback = false;
    try {
      savedModel = window.localStorage.getItem('bedrock_studio_active_model');
      savedFallback = window.localStorage.getItem('bedrock_studio_allow_fallback') === 'true';
    } catch {
      savedModel = null;
    }

    // Inicia auto-polling a cada 10 segundos no app
    const stopPolling = startAutoPolling(10000);

    const unsubscribe = subscribeToModelUpdates((event) => {
      // Quando a atualização silenciosa dos modelos terminar e houver alteração real:
      if (!event.changed) return;
      if (event.models.length > 0) {
        let currentStored: string | null = null;
        try {
          currentStored = window.localStorage.getItem('bedrock_studio_active_model');
        } catch {
          currentStored = null;
        }
        const modelCandidate = currentStored || savedModel;
        const isSupported = modelCandidate && event.models.some((m) => m.id === modelCandidate);
        if (!isSupported && event.effectiveModel) {
          setActiveModel(event.effectiveModel);
          try {
            window.localStorage.setItem('bedrock_studio_active_model', event.effectiveModel);
          } catch {
            // ignore
          }
        }
      }
    });

    getJson<{
      models?: Array<{ id: string }>;
      activeOverride?: string | null;
      effectiveModel?: string;
    }>('/api/ai/models-status?probe=false')
      .then((data) => {
        const list = data?.models ?? [];
        const savedIsSupported =
          Boolean(savedModel) && (list.length === 0 || list.some((m) => m.id === savedModel));
        const resolvedModel = savedIsSupported
          ? savedModel!
          : data?.activeOverride || data?.effectiveModel || 'gemini-3-8-flash';

        setActiveModel(resolvedModel);
        try {
          window.localStorage.setItem('bedrock_studio_active_model', resolvedModel);
        } catch {
          // ignore
        }

        return postJson('/api/ai/select-model', {
          modelId: resolvedModel,
          allowFallback: savedFallback,
        }).catch(() => {});
      })
      .catch(() => {});

    return () => {
      stopPolling();
      unsubscribe();
    };
  }, []);

  // Auto-expira sessão de 30 minutos da Área Golfo em memória
  useEffect(() => {
    if (!golfoSession) return;
    const remainingMs = golfoSession.expiresAt - Date.now();
    if (remainingMs <= 0) {
      setGolfoSession(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setGolfoSession(null);
    }, remainingMs + 250);
    return () => window.clearTimeout(timer);
  }, [golfoSession]);

  // Escuta em tempo real o estado global de Reforma (Firestore + espelho do servidor)
  useEffect(() => {
    if (!user) {
      setReformaState(null);
      setServerReformaState(null);
      setGolfoSession(null);
      setGolfoModalOpen(false);
      return;
    }

    const unsubReforma = subscribeToReformaState((state) => {
      setReformaState(state);
    });

    let active = true;
    const syncServerReforma = async () => {
      const serverState = await fetchServerReformaStatus();
      if (active && serverState) {
        setServerReformaState(serverState);
      }
    };
    void syncServerReforma();
    const pollTimer = window.setInterval(() => {
      void syncServerReforma();
    }, 10000);

    return () => {
      active = false;
      unsubReforma();
      window.clearInterval(pollTimer);
    };
  }, [user]);

  // Telemetria leve de seção ativa para o Painel do Golfo
  useEffect(() => {
    if (!user || needsOnboarding) return;
    void updateUserActivity(user.uid, activeSection);
    const heartbeat = window.setInterval(() => {
      void updateUserActivity(user.uid, activeSection);
    }, 60000);
    return () => window.clearInterval(heartbeat);
  }, [activeSection, needsOnboarding, user]);

  // Exibe mudanças implementadas após o desligamento da Reforma para usuários regulares
  useEffect(() => {
    if (!user) return;
    const hasUnlock = Boolean(golfoSession && golfoSession.expiresAt > Date.now());
    if (hasUnlock) return;

    const effective =
      reformaState && !reformaState.active && reformaState.revisionNumber > 0
        ? reformaState
        : serverReformaState && !serverReformaState.active && serverReformaState.revisionNumber > 0
          ? serverReformaState
          : null;

    if (!effective) return;
    const isAnyActive = Boolean(reformaState?.active || serverReformaState?.active);
    if (isAnyActive) return;

    try {
      const seenRev = Number(window.localStorage.getItem(LAST_SEEN_REFORMA_REV_KEY) || '0');
      if (effective.revisionNumber > seenRev) {
        setCompletedReformaNotice(effective);
      }
    } catch {
      // ignore storage errors
    }
  }, [golfoSession, reformaState, serverReformaState, user]);

  // Hydrate IndexedDB on boot
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [loadedProjects, loadedExports, loadedSettings] = await Promise.all([
        listProjects(),
        listExportRecords(),
        loadSettings(),
      ]);
      if (!mounted) return;
      setSettings(loadedSettings);
      setExportHistory(loadedExports);

      if (loadedProjects.length > 0) {
        setProjects(loadedProjects);
        let preferredId = loadedProjects[0].id;
        try {
          const savedId = window.localStorage.getItem('mods_golfo_active_project_id');
          if (savedId && loadedProjects.some((p) => p.id === savedId)) {
            preferredId = savedId;
          }
        } catch {
          // ignore
        }
        setActiveProjectId(preferredId);
      } else {
        const starter = createProjectFromTemplate({
          name: 'Novo Add-on',
          namespace: 'studio_addon',
          templateId: 'entity',
          targetMinecraftVersion: loadedSettings.targetMinecraftVersion,
        });
        starter.validation = validateProject(starter);
        await saveProject(starter).catch(() => {});
        if (!mounted) return;
        setProjects([starter]);
        setActiveProjectId(starter.id);
      }
      setHydrated(true);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  const persistProject = useCallback(
    async (proj: AddonProject, runVal = settings.autoValidateOnSave) => {
      setSaving(true);
      try {
        const nextProj: AddonProject = {
          ...proj,
          dirty: false,
          validation: runVal ? validateProject(proj) : proj.validation,
        };
        await saveProject(nextProj).catch(() => {});
        setProjects((prev) => prev.map((p) => (p.id === nextProj.id ? nextProj : p)));
      } finally {
        setSaving(false);
      }
    },
    [settings.autoValidateOnSave],
  );

  // Debounced autosave
  useEffect(() => {
    if (!hydrated || !settings.autosaveEnabled || !activeProject?.dirty) return;
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = window.setTimeout(() => {
      persistProject(activeProject);
    }, settings.autosaveIntervalMs);
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, [
    hydrated,
    settings.autosaveEnabled,
    settings.autosaveIntervalMs,
    activeProject,
    persistProject,
  ]);

  const mutateActiveProject = useCallback(
    (mutator: (proj: AddonProject) => AddonProject) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProjectId ? mutator(p) : p)),
      );
    },
    [activeProjectId],
  );

  const handleCreateProject = useCallback(
    async (params: {
      name: string;
      description: string;
      namespace: string;
      templateId: ProjectTemplateId;
      targetMinecraftVersion: string;
    }) => {
      const created = createProjectFromTemplate(params);
      created.validation = validateProject(created);
      await saveProject(created).catch(() => {});
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setFocusedFilePath(null);
      setActiveSection('code-lab');
    },
    [],
  );

  const handleCreateDefaultIfNeeded = useCallback((): AddonProject => {
    if (activeProject) return activeProject;
    const created = createProjectFromTemplate({
      name: 'Projeto IA',
      templateId: 'empty',
      targetMinecraftVersion: settings.targetMinecraftVersion,
    });
    created.validation = validateProject(created);
    saveProject(created).catch(() => {});
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    return created;
  }, [activeProject, settings.targetMinecraftVersion]);

  const applyFilesToProjectById = useCallback(
    (
      projectId: string,
      newFiles: Record<string, ProjectFile>,
      snapshotLabel: string,
      addonMeta?: {
        name?: string;
        description?: string;
        namespace?: string;
        replaceExistingFiles?: boolean;
      },
    ) => {
      setProjects((prev) =>
        prev.map((proj) => {
          if (proj.id !== projectId) return proj;
          const snapshot: VersionSnapshot = {
            id: generateUuid(),
            label: snapshotLabel,
            reason: 'pre-ai',
            createdAt: Date.now(),
            files: structuredClone(proj.files),
          };
          const isPlaceholder = isPlaceholderProjectName(proj.name);
          const incomingName = addonMeta?.name?.trim();
          const shouldAdoptName =
            Boolean(incomingName) &&
            !isPlaceholderProjectName(incomingName) &&
            (isPlaceholder || Boolean(addonMeta?.replaceExistingFiles));
          const nextName = shouldAdoptName ? incomingName! : proj.name;

          const incomingNs = addonMeta?.namespace?.trim();
          const shouldAdoptNs =
            Boolean(incomingNs) &&
            (isPlaceholder ||
              proj.namespace === 'guardiao_inicial' ||
              proj.namespace === 'studio_addon' ||
              Boolean(addonMeta?.replaceExistingFiles));
          const nextNs = shouldAdoptNs
            ? slugifyIdentifier(incomingNs!, proj.namespace)
            : proj.namespace;
          const nextDesc = addonMeta?.description?.trim() || proj.description;

          const baseFiles = addonMeta?.replaceExistingFiles ? {} : proj.files;
          const mergedFiles = mergeAddonProjectFiles(baseFiles, newFiles);
          const syncedFiles = syncProjectMetadataToFiles(
            mergedFiles,
            {
              id: proj.id,
              name: nextName,
              description: nextDesc,
              namespace: nextNs,
              targetMinecraftVersion: proj.targetMinecraftVersion,
            },
            { forceHeaderName: shouldAdoptName },
          );
          const updated: AddonProject = {
            ...proj,
            name: nextName,
            namespace: nextNs,
            description: nextDesc,
            files: syncedFiles,
            snapshots: [snapshot, ...proj.snapshots].slice(0, 20),
            updatedAt: Date.now(),
            dirty: false,
          };
          updated.validation = validateProject(updated);
          saveProject(updated).catch(() => {});
          return updated;
        }),
      );
    },
    [],
  );

  const getProjectById = useCallback(
    (id: string) => projectsRef.current.find((p) => p.id === id) ?? null,
    [],
  );

  const {
    jobState,
    memoryHistory,
    setPromptDraft,
    setModeDraft,
    setTextureModeDraft,
    setAutoApplyOnFinish,
    toggleCandidateSelection,
    dismissCompletionBanner,
    startBackgroundGeneration,
    cancelBackgroundGeneration,
    applyCandidatesNow,
    recordProgressionHistory,
    removeHistoryEntry,
    clearAllHistory,
  } = useBackgroundCreator({
    activeModel,
    allowFallback,
    getProjectById,
    ensureActiveProject: handleCreateDefaultIfNeeded,
    applyFilesToProjectById,
  });

  const handleOpenProject = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
    setFocusedFilePath(null);
  }, []);

  const handleDuplicateProject = useCallback(
    async (projectId: string) => {
      const src = projects.find((p) => p.id === projectId);
      if (!src) return;
      const now = Date.now();
      const dup: AddonProject = {
        ...structuredClone(src),
        id: generateUuid(),
        name: `${src.name} (Cópia)`,
        createdAt: now,
        updatedAt: now,
        dirty: false,
      };
      await saveProject(dup).catch(() => {});
      setProjects((prev) => [dup, ...prev]);
      setActiveProjectId(dup.id);
    },
    [projects],
  );

  const handleRenameProject = useCallback(
    async (projectId: string, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) return;
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          const syncedFiles = syncProjectMetadataToFiles(
            p.files,
            {
              id: p.id,
              name: trimmed,
              description: p.description,
              namespace: p.namespace,
              targetMinecraftVersion: p.targetMinecraftVersion,
            },
            { forceHeaderName: true },
          );
          const updated: AddonProject = {
            ...p,
            name: trimmed,
            files: syncedFiles,
            updatedAt: Date.now(),
            dirty: false,
          };
          updated.validation = validateProject(updated);
          saveProject(updated).catch(() => {});
          return updated;
        }),
      );
    },
    [],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      await deleteProjectById(projectId).catch(() => {});
      setProjects((prev) => {
        const remaining = prev.filter((p) => p.id !== projectId);
        if (activeProjectId === projectId) {
          setActiveProjectId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    },
    [activeProjectId],
  );

  const handleImportProject = useCallback(async (imported: AddonProject) => {
    imported.validation = validateProject(imported);
    await saveProject(imported).catch(() => {});
    setProjects((prev) => [imported, ...prev]);
    setActiveProjectId(imported.id);
    setFocusedFilePath(null);
  }, []);

  const handleUpdateFile = useCallback(
    (path: string, file: ProjectFile) => {
      mutateActiveProject((proj) => {
        const nextFiles = { ...proj.files, [path]: file };
        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          updatedAt: Date.now(),
          dirty: true,
        };
        updated.validation = validateProject(updated);
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleDeleteFile = useCallback(
    (path: string) => {
      mutateActiveProject((proj) => {
        const nextFiles = { ...proj.files };
        delete nextFiles[path];
        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          updatedAt: Date.now(),
          dirty: true,
        };
        updated.validation = validateProject(updated);
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleRenameFile = useCallback(
    (oldPath: string, newPath: string) => {
      mutateActiveProject((proj) => {
        const existing = proj.files[oldPath];
        if (!existing) return proj;
        const nextFiles = { ...proj.files };
        delete nextFiles[oldPath];
        nextFiles[newPath] = { ...existing, path: newPath, updatedAt: Date.now(), userModified: true };
        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          updatedAt: Date.now(),
          dirty: true,
        };
        updated.validation = validateProject(updated);
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleApplyBulkFilesWithSnapshot = useCallback(
    (
      newFiles: Record<string, ProjectFile>,
      snapshotLabel: string,
      reason: VersionSnapshot['reason'] = 'pre-ai',
    ) => {
      mutateActiveProject((proj) => {
        const snapshot: VersionSnapshot = {
          id: generateUuid(),
          label: snapshotLabel,
          reason,
          createdAt: Date.now(),
          files: structuredClone(proj.files),
        };
        const mergedFiles = mergeAddonProjectFiles(proj.files, newFiles);
        const updated: AddonProject = {
          ...proj,
          files: mergedFiles,
          snapshots: [snapshot, ...proj.snapshots].slice(0, 20),
          updatedAt: Date.now(),
          dirty: false,
        };
        updated.validation = validateProject(updated);
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleSaveConversationHistory = useCallback(
    (updatedHistory: ConversationMessage[]) => {
      mutateActiveProject((proj) => {
        const updated: AddonProject = {
          ...proj,
          conversationHistory: updatedHistory,
          updatedAt: Date.now(),
        };
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleApplyProgressionChanges = useCallback(
    (
      changes: ConversationFileDelta[],
      updatedHistory: ConversationMessage[],
      snapshotLabel: string,
    ) => {
      const targetProj = activeProject ?? projectsRef.current.find((p) => p.id === activeProjectId) ?? null;
      const now = Date.now();
      const appliedFilesRecord: Record<string, ProjectFile> = {};
      for (const delta of changes) {
        if (delta.action !== 'delete') {
          appliedFilesRecord[delta.path] = {
            path: delta.path,
            kind: delta.kind,
            content: delta.kind === 'text' ? delta.content ?? '' : undefined,
            binaryBase64: delta.kind === 'binary' ? delta.binaryBase64 : undefined,
            mimeType: inferMimeType(delta.path),
            updatedAt: now,
            userModified: false,
          };
        }
      }

      mutateActiveProject((proj) => {
        const snapshot: VersionSnapshot = {
          id: generateUuid(),
          label: snapshotLabel,
          reason: 'pre-ai',
          createdAt: now,
          files: structuredClone(proj.files),
        };
        const baseFiles = { ...proj.files };
        for (const delta of changes) {
          if (delta.action === 'delete') {
            delete baseFiles[delta.path];
          }
        }
        const nextFiles = mergeAddonProjectFiles(baseFiles, appliedFilesRecord);
        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          conversationHistory: updatedHistory,
          snapshots: [snapshot, ...proj.snapshots].slice(0, 20),
          updatedAt: now,
          dirty: false,
        };
        updated.validation = validateProject(updated);
        saveProject(updated).catch(() => {});
        return updated;
      });

      if (targetProj) {
        const lastUser = [...updatedHistory].reverse().find((m) => m.role === 'user');
        const lastAssistant = [...updatedHistory].reverse().find((m) => m.role === 'assistant');
        recordProgressionHistory({
          project: targetProj,
          instruction: lastUser?.content || snapshotLabel,
          reply: lastAssistant?.content || snapshotLabel,
          modelUsed: lastAssistant?.modelUsed || activeModel,
          filesChanged: appliedFilesRecord,
          applied: true,
        });

        const hasVisualUpdate = changes.some(
          (c) =>
            c.action !== 'delete' &&
            (c.path.endsWith('.geo.json') ||
              (c.path.endsWith('.png') && !c.path.endsWith('pack_icon.png'))),
        );
        if (
          hasVisualUpdate &&
          !targetProj.files['resource_pack/pack_icon.png']?.userModified
        ) {
          const baseFiles = { ...targetProj.files };
          for (const delta of changes) {
            if (delta.action === 'delete') delete baseFiles[delta.path];
          }
          const nextSimFiles = mergeAddonProjectFiles(baseFiles, appliedFilesRecord);
          void renderShowcasePackIcon({
            filesMap: nextSimFiles,
            addonName: targetProj.name,
            prompt: lastUser?.content || targetProj.description,
          }).then((iconBase64) => {
            if (!iconBase64) return;
            const nowIcon = Date.now();
            setProjects((prev) =>
              prev.map((p) => {
                if (p.id !== targetProj.id) return p;
                const nextFiles = { ...p.files };
                const hasBp = Object.keys(nextFiles).some((k) => k.startsWith('behavior_pack/'));
                const hasRp = Object.keys(nextFiles).some((k) => k.startsWith('resource_pack/'));
                if (hasRp || !hasBp) {
                  nextFiles['resource_pack/pack_icon.png'] = {
                    path: 'resource_pack/pack_icon.png',
                    kind: 'binary',
                    binaryBase64: iconBase64,
                    mimeType: 'image/png',
                    updatedAt: nowIcon,
                    userModified: false,
                  };
                }
                if (hasBp) {
                  nextFiles['behavior_pack/pack_icon.png'] = {
                    path: 'behavior_pack/pack_icon.png',
                    kind: 'binary',
                    binaryBase64: iconBase64,
                    mimeType: 'image/png',
                    updatedAt: nowIcon,
                    userModified: false,
                  };
                }
                const updatedProj = { ...p, files: nextFiles, updatedAt: nowIcon };
                updatedProj.validation = validateProject(updatedProj);
                saveProject(updatedProj).catch(() => {});
                return updatedProj;
              }),
            );
          });
        }
      }
    },
    [activeModel, activeProject, activeProjectId, mutateActiveProject, recordProgressionHistory],
  );

  const handleApplyAutoFixFiles = useCallback(
    (nextFiles: Record<string, ProjectFile>, snapshotLabel: string) => {
      mutateActiveProject((proj) => {
        const snapshot: VersionSnapshot = {
          id: generateUuid(),
          label: snapshotLabel,
          reason: 'pre-autofix',
          createdAt: Date.now(),
          files: structuredClone(proj.files),
        };
        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          snapshots: [snapshot, ...proj.snapshots].slice(0, 20),
          updatedAt: Date.now(),
          dirty: false,
        };
        updated.validation = validateProject(updated);
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleSaveTextureToProject = useCallback(
    (
      path: string,
      pngBase64: string,
      linkInfo?: { category: 'block' | 'item' | 'entity' | 'particle' | 'pack_icon'; keyName: string },
    ) => {
      mutateActiveProject((proj) => {
        const nextFiles = { ...proj.files };
        nextFiles[path] = {
          path,
          kind: 'binary',
          binaryBase64: pngBase64,
          mimeType: 'image/png',
          updatedAt: Date.now(),
          userModified: true,
        };

        const relTex = path.replace(/^resource_pack\//, '').replace(/\.png$/i, '');
        if (linkInfo?.category === 'block') {
          const ttPath = 'resource_pack/textures/terrain_texture.json';
          let ttObj: Record<string, unknown> = {
            resource_pack_name: proj.namespace,
            texture_name: 'atlas.terrain',
            padding: 8,
            num_mip_levels: 4,
            texture_data: {},
          };
          if (nextFiles[ttPath]?.content) {
            try {
              ttObj = JSON.parse(nextFiles[ttPath].content!) as Record<string, unknown>;
            } catch {
              // keep default
            }
          }
          const td = ((ttObj.texture_data as Record<string, unknown>) ?? {}) as Record<
            string,
            unknown
          >;
          td[linkInfo.keyName] = { textures: relTex };
          ttObj.texture_data = td;
          nextFiles[ttPath] = {
            path: ttPath,
            kind: 'text',
            content: JSON.stringify(ttObj, null, 2),
            mimeType: 'application/json',
            updatedAt: Date.now(),
          };
        } else if (linkInfo?.category === 'item') {
          const itPath = 'resource_pack/textures/item_texture.json';
          let itObj: Record<string, unknown> = {
            resource_pack_name: proj.namespace,
            texture_name: 'atlas.items',
            texture_data: {},
          };
          if (nextFiles[itPath]?.content) {
            try {
              itObj = JSON.parse(nextFiles[itPath].content!) as Record<string, unknown>;
            } catch {
              // keep default
            }
          }
          const td = ((itObj.texture_data as Record<string, unknown>) ?? {}) as Record<
            string,
            unknown
          >;
          td[linkInfo.keyName] = { textures: relTex };
          itObj.texture_data = td;
          nextFiles[itPath] = {
            path: itPath,
            kind: 'text',
            content: JSON.stringify(itObj, null, 2),
            mimeType: 'application/json',
            updatedAt: Date.now(),
          };
        }

        const updated: AddonProject = {
          ...proj,
          files: nextFiles,
          updatedAt: Date.now(),
          dirty: true,
        };
        updated.validation = validateProject(updated);
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleRunValidation = useCallback(() => {
    if (!activeProject) return;
    const status = validateProject(activeProject);
    mutateActiveProject((proj) => {
      const updated = { ...proj, validation: status };
      saveProject(updated).catch(() => {});
      return updated;
    });
  }, [activeProject, mutateActiveProject]);

  const handleMarkAiAnalyzed = useCallback(
    (aiIssues: ValidationIssue[]) => {
      mutateActiveProject((proj) => {
        const detIssues = validateProject(proj).issues;
        const mergedIssues = [...detIssues, ...aiIssues];
        const status: ValidationStatus = {
          ...validateProject(proj),
          aiAnalyzed: true,
          issues: mergedIssues,
        };
        const updated = { ...proj, validation: status };
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleCreateSnapshot = useCallback(
    (label: string) => {
      mutateActiveProject((proj) => {
        const snap: VersionSnapshot = {
          id: generateUuid(),
          label,
          reason: 'manual',
          createdAt: Date.now(),
          files: structuredClone(proj.files),
        };
        const updated = {
          ...proj,
          snapshots: [snap, ...proj.snapshots].slice(0, 20),
        };
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleRestoreSnapshot = useCallback(
    (snapshotId: string) => {
      mutateActiveProject((proj) => {
        const snap = proj.snapshots.find((s) => s.id === snapshotId);
        if (!snap) return proj;
        const backupBeforeRestore: VersionSnapshot = {
          id: generateUuid(),
          label: `Antes de restaurar "${snap.label}"`,
          reason: 'manual',
          createdAt: Date.now(),
          files: structuredClone(proj.files),
        };
        const updated: AddonProject = {
          ...proj,
          files: structuredClone(snap.files),
          snapshots: [backupBeforeRestore, ...proj.snapshots].slice(0, 20),
          updatedAt: Date.now(),
          dirty: false,
        };
        updated.validation = validateProject(updated);
        saveProject(updated).catch(() => {});
        return updated;
      });
    },
    [mutateActiveProject],
  );

  const handleRecordExport = useCallback(async (record: ExportRecord) => {
    setExportHistory((prev) => [record, ...prev].slice(0, 50));
    await saveExportRecord(record).catch(() => {});
  }, []);

  const handleNavigate = (section: StudioSection, filePath?: string, line?: number) => {
    if (filePath) setFocusedFilePath(filePath);
    if (line) setFocusedLine(line);
    else setFocusedLine(null);
    setActiveSection(section);
  };

  const handleApplyHistoryEntryToActive = useCallback(
    (entry: BrowserCreationHistoryEntry) => {
      const target = handleCreateDefaultIfNeeded();
      applyFilesToProjectById(
        target.id,
        entry.files,
        `Memória: ${entry.projectName}`,
        { name: entry.projectName, description: entry.summary },
      );
    },
    [applyFilesToProjectById, handleCreateDefaultIfNeeded],
  );

  const handleCreateProjectFromHistoryEntry = useCallback(
    async (entry: BrowserCreationHistoryEntry) => {
      const restored = buildProjectFromMemoryHistoryEntry(entry);
      await saveProject(restored).catch(() => {});
      setProjects((prev) => [restored, ...prev]);
      setActiveProjectId(restored.id);
      setFocusedFilePath(null);
      setActiveSection('code-lab');
    },
    [],
  );

  const handleContinueHistoryInProgression = useCallback(
    (entry: BrowserCreationHistoryEntry) => {
      if (activeProject && activeProject.id === entry.projectId) {
        if (Object.keys(entry.files).length > 0) {
          applyFilesToProjectById(activeProject.id, entry.files, `Memória: ${entry.projectName}`);
        }
      } else {
        const target = handleCreateDefaultIfNeeded();
        if (Object.keys(entry.files).length > 0) {
          applyFilesToProjectById(target.id, entry.files, `Memória: ${entry.projectName}`, {
            name: entry.projectName,
            description: entry.summary,
          });
        }
      }
      setAiCreatorMode('progression');
      setActiveSection('ai-creator');
    },
    [activeProject, applyFilesToProjectById, handleCreateDefaultIfNeeded],
  );

  const runningStep = jobState.steps.find((s) => s.status === 'running');
  const completedStepsCount = jobState.steps.filter((s) => s.status === 'done').length;
  const backgroundBannerInfo: BackgroundJobBannerInfo | null =
    jobState.running || jobState.finishedStatus !== 'idle'
      ? {
          running: jobState.running,
          finishedStatus: jobState.finishedStatus,
          projectName: jobState.projectName,
          activeStepLabel: runningStep?.agent || 'Processando...',
          completedSteps: completedStepsCount,
          totalSteps: jobState.steps.length || 5,
          candidateCount: jobState.candidates.length,
          errorMsg: jobState.errorMsg,
        }
      : null;

  if (authLoading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D14] text-xs text-slate-400 animate-fade-in">
        <div className="flex items-center rounded-xl border border-[#232B3B] bg-[#121722] px-4 py-3 shadow-xl animate-scale-up">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-400" />
          <span>Carregando sessão do Mods Golfo...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <WelcomeLoginScreen />;
  }

  const hasActiveGolfoUnlock = Boolean(golfoSession && golfoSession.expiresAt > Date.now());
  const activeReformaInfo = reformaState?.active
    ? {
        title: reformaState.title,
        reason: reformaState.reason,
        plannedChangesSummary: reformaState.plannedChangesSummary,
        estimatedEndAt: reformaState.estimatedEndAt,
      }
    : serverReformaState?.active
      ? {
          title: serverReformaState.title,
          reason: serverReformaState.reason,
          plannedChangesSummary: serverReformaState.plannedChangesSummary,
          estimatedEndAt: serverReformaState.estimatedEndAt,
        }
      : null;
  const isBlockedByReforma = Boolean(activeReformaInfo && !hasActiveGolfoUnlock);

  if (isBlockedByReforma && activeReformaInfo) {
    return (
      <>
        <ReformaLockScreen
          title={activeReformaInfo.title}
          reason={activeReformaInfo.reason}
          plannedChangesSummary={activeReformaInfo.plannedChangesSummary}
          estimatedEndAt={activeReformaInfo.estimatedEndAt}
          onOpenGolfoAccess={() => setGolfoModalOpen(true)}
          onSignOut={() => {
            void signOut();
          }}
        />
        <GolfoAreaModal
          isOpen={golfoModalOpen}
          onClose={() => setGolfoModalOpen(false)}
          user={user}
          golfoSession={golfoSession}
          onAuthenticated={(session) => setGolfoSession(session)}
          onLockPanel={() => setGolfoSession(null)}
          onAccountSuspended={enforceSuspension}
          reformaState={reformaState}
          serverReformaState={serverReformaState}
          onServerReformaUpdated={setServerReformaState}
        />
      </>
    );
  }



  return (
    <>
      <NavigationShell
      activeSection={activeSection}
      onSelectSection={(sec) => {
        if (sec === 'ai-creator') setAiCreatorMode('create');
        handleNavigate(sec);
      }}
      activeProject={activeProject}
      onSaveProject={() => activeProject && persistProject(activeProject, true)}
      saving={saving}
      currentModel={activeModel}
      allowFallback={allowFallback}
      modelModalOpen={modelModalOpen}
      onOpenModelModal={() => setModelModalOpen(true)}
      onCloseModelModal={() => setModelModalOpen(false)}
      onModelChange={handleModelChange}
      onAllowFallbackChange={handleAllowFallbackChange}
      backgroundJob={backgroundBannerInfo}
      onCancelBackgroundJob={cancelBackgroundGeneration}
      onDismissBackgroundBanner={dismissCompletionBanner}
      onOpenBackgroundJob={() => {
        setAiCreatorMode('create');
        handleNavigate('ai-creator');
      }}
      settings={settings}
      onUpdateSettings={(next) => {
        setSettings(next);
        saveSettings(next).catch(() => {});
      }}
    >
      {activeSection === 'dashboard' && (
        <DashboardView
          projects={projects}
          activeProject={activeProject}
          exportHistory={exportHistory}
          memoryHistoryCount={memoryHistory.length}
          defaultMinecraftVersion={settings.targetMinecraftVersion}
          onCreateProject={handleCreateProject}
          onOpenProject={(id) => {
            handleOpenProject(id);
            setActiveSection('code-lab');
          }}
          onNavigate={(sec, fp) => {
            if (sec === 'ai-creator') setAiCreatorMode('create');
            handleNavigate(sec, fp);
          }}
          onOpenProgressionMode={() => {
            setAiCreatorMode('progression');
            handleNavigate('ai-creator');
          }}
          onOpenMemoryHistory={() => {
            setAiCreatorMode('history');
            handleNavigate('ai-creator');
          }}
          onRunValidation={() => {
            handleRunValidation();
            setActiveSection('validator');
          }}
          onAttachFilesToProject={(files, label) =>
            handleApplyBulkFilesWithSnapshot(files, label, 'manual')
          }
        />
      )}

      {activeSection === 'community' && (
        <CommunityShowcaseView
          activeProject={activeProject}
          onImportProject={handleImportProject}
          onNavigate={(sec) => handleNavigate(sec)}
        />
      )}

      {activeSection === 'ai-creator' && (
        <AICreatorView
          project={activeProject}
          activeModel={activeModel}
          allowFallback={allowFallback}
          initialWorkspaceMode={aiCreatorMode}
          jobState={jobState}
          memoryHistory={memoryHistory}
          onPromptChange={setPromptDraft}
          onModeChange={setModeDraft}
          onTextureModeChange={setTextureModeDraft}
          onAutoApplyChange={setAutoApplyOnFinish}
          onStartGeneration={(resumePlan, promptOverride) =>
            startBackgroundGeneration({
              prompt: promptOverride ?? jobState.prompt,
              mode: jobState.mode,
              textureMode: jobState.textureMode,
              autoApplyOnFinish: jobState.autoApplyOnFinish,
              resumeFromPlan: resumePlan,
            })
          }
          onCancelGeneration={cancelBackgroundGeneration}
          onToggleCandidate={toggleCandidateSelection}
          onApplyCandidates={applyCandidatesNow}
          onOpenModelSelector={() => setModelModalOpen(true)}
          onQuickSelectModel={handleQuickSelectModel}
          onApplyGeneratedFiles={(files, label) => handleApplyBulkFilesWithSnapshot(files, label, 'pre-ai')}
          onApplyProgressionChanges={handleApplyProgressionChanges}
          onSaveConversationHistory={handleSaveConversationHistory}
          onCreateDefaultProjectIfNeeded={handleCreateDefaultIfNeeded}
          onApplyHistoryEntryToActive={handleApplyHistoryEntryToActive}
          onCreateProjectFromHistoryEntry={handleCreateProjectFromHistoryEntry}
          onContinueHistoryInProgression={handleContinueHistoryInProgression}
          onRemoveHistoryEntry={removeHistoryEntry}
          onClearMemoryHistory={clearAllHistory}
          onOpenFileInCodeLab={(fp) => handleNavigate('code-lab', fp)}
          onNavigate={(sec, fp) => handleNavigate(sec, fp)}
        />
      )}

      {activeSection === 'model-studio' && (
        <ErrorBoundary compact resetKey={activeSection} fallbackTitle="Estúdio 3D indisponível temporariamente">
          <Suspense fallback={<SectionLoader />}>
            <ModelStudioView
              project={activeProject}
              activeModel={activeModel}
              allowFallback={allowFallback}
              lowPerformanceMode={settings.lowPerformanceMode}
              initialFilePath={focusedFilePath}
              onSaveFile={handleUpdateFile}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {activeSection === 'texture-lab' && (
        <ErrorBoundary compact resetKey={activeSection} fallbackTitle="Laboratório de Texturas indisponível temporariamente">
          <Suspense fallback={<SectionLoader />}>
            <TextureLabView
              project={activeProject}
              activeModel={activeModel}
              allowFallback={allowFallback}
              initialFilePath={focusedFilePath}
              onSaveTextureToProject={handleSaveTextureToProject}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {activeSection === 'code-lab' && (
        <ErrorBoundary compact resetKey={activeSection} fallbackTitle="Laboratório de Código indisponível temporariamente">
          <Suspense fallback={<SectionLoader />}>
            <CodeLabView
              project={activeProject}
              activeModel={activeModel}
              allowFallback={allowFallback}
              initialFilePath={focusedFilePath}
              initialRevealLine={focusedLine}
              fontSize={settings.editorFontSize}
              developerModeEnabled={settings.developerModeEnabled}
              onUpdateFile={handleUpdateFile}
              onDeleteFile={handleDeleteFile}
              onRenameFile={handleRenameFile}
              onOpenTextureLab={(fp) => handleNavigate('texture-lab', fp)}
              onOpenModelStudio={(fp) => handleNavigate('model-studio', fp)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {activeSection === 'validator' && (
        <ValidatorView
          project={activeProject}
          activeModel={activeModel}
          allowFallback={allowFallback}
          onRunValidation={handleRunValidation}
          onApplyAutoFixFiles={handleApplyAutoFixFiles}
          onMarkAiAnalyzed={handleMarkAiAnalyzed}
          onOpenInCodeLab={(fp, line) => handleNavigate('code-lab', fp, line)}
        />
      )}

      {activeSection === 'profile-duo' && (
        <ProfileNotificationsView activeProject={activeProject} />
      )}

      {activeSection === 'projects' && (
        <ProjectManagerView
          projects={projects}
          activeProject={activeProject}
          defaultMinecraftVersion={settings.targetMinecraftVersion}
          onCreateProject={handleCreateProject}
          onOpenProject={(id) => {
            handleOpenProject(id);
            setActiveSection('dashboard');
          }}
          onSaveProject={() => activeProject && persistProject(activeProject, true)}
          onDuplicateProject={handleDuplicateProject}
          onRenameProject={handleRenameProject}
          onDeleteProject={handleDeleteProject}
          onImportProject={handleImportProject}
          onCreateSnapshot={handleCreateSnapshot}
          onRestoreSnapshot={handleRestoreSnapshot}
        />
      )}

      {activeSection === 'export' && (
        <ExportCenterView
          project={activeProject}
          exportHistory={exportHistory}
          onRecordExport={handleRecordExport}
          onUpdateValidation={(status) =>
            mutateActiveProject((p) => ({ ...p, validation: status }))
          }
          onSaveIconFiles={(files, label) =>
            handleApplyBulkFilesWithSnapshot(files, label, 'manual')
          }
          onGoToValidator={() => setActiveSection('validator')}
        />
      )}

      {activeSection === 'docs' && <DocsView />}

      {activeSection === 'settings' && (
        <SettingsView
          settings={settings}
          onUpdateSettings={(next) => {
            setSettings(next);
            saveSettings(next).catch(() => {});
          }}
          onClearAllStorage={async () => {
            await clearStudioStorage();
            setProjects([]);
            setActiveProjectId(null);
            setExportHistory([]);
          }}
          onOpenGolfoArea={() => setGolfoModalOpen(true)}
          golfoSessionActive={hasActiveGolfoUnlock}
        />
      )}
    </NavigationShell>

      {hasActiveGolfoUnlock && activeReformaInfo && !golfoModalOpen && (
        <button
          type="button"
          onClick={() => setGolfoModalOpen(true)}
          className="fixed bottom-4 right-4 z-[85] inline-flex items-center gap-2 rounded-xl border border-amber-500/50 bg-[#121722]/95 px-3.5 py-2 text-xs font-bold text-amber-300 shadow-2xl backdrop-blur hover:border-amber-400 hover:bg-[#192130] animate-scale-up"
        >
          <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
          <span>Painel do Golfo (Reforma Ativa)</span>
        </button>
      )}

      {completedReformaNotice && (
        <ReformaCompletedNoticeModal
          reforma={completedReformaNotice}
          onDismiss={() => {
            try {
              window.localStorage.setItem(
                LAST_SEEN_REFORMA_REV_KEY,
                String(completedReformaNotice.revisionNumber),
              );
            } catch {
              // ignore
            }
            setCompletedReformaNotice(null);
          }}
        />
      )}

      <GolfoAreaModal
        isOpen={golfoModalOpen}
        onClose={() => setGolfoModalOpen(false)}
        user={user}
        golfoSession={golfoSession}
        onAuthenticated={(session) => setGolfoSession(session)}
        onLockPanel={() => setGolfoSession(null)}
        onAccountSuspended={enforceSuspension}
        reformaState={reformaState}
        serverReformaState={serverReformaState}
        onServerReformaUpdated={setServerReformaState}
      />

      {needsOnboarding && <OnboardingModal />}
    </>
  );
}
