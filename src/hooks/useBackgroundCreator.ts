import { useCallback, useRef, useState } from 'react';
import type {
  AddonProject,
  AIProjectPlan,
  AIValidationReport,
  BackgroundOrchestrationState,
  BrowserCreationHistoryEntry,
  GeneratedCandidate,
  PipelineStep,
  ProjectFile,
} from '../types/addon';
import { postAiJob } from '../utils/apiClient';
import { isPlaceholderProjectName, repairAndLinkAddonFiles } from '../utils/bedrockAddonRepair';
import { validateProject } from '../utils/bedrockValidator';
import { renderShowcasePackIcon } from '../utils/packIconRenderer';
import {
  addBrowserMemoryHistoryEntry,
  clearBrowserMemoryHistory,
  loadBrowserMemoryHistory,
  removeBrowserMemoryHistoryEntry,
  updateBrowserMemoryHistoryEntry,
} from '../utils/browserMemoryHistory';
import { inferMimeType, normalizeProjectPath } from '../utils/pathUtils';
import { generateUuid } from '../utils/uuid';

const INITIAL_BG_STATE: BackgroundOrchestrationState = {
  jobId: null,
  projectId: null,
  projectName: '',
  prompt: '',
  mode: 'complete',
  textureMode: 'pixel-art',
  autoApplyOnFinish: true,
  running: false,
  finishedStatus: 'idle',
  errorMsg: null,
  appliedSuccess: null,
  plan: null,
  steps: [],
  candidates: [],
  aiReport: null,
  modelUsed: '',
  startedAt: null,
  completedAt: null,
};

interface UseBackgroundCreatorParams {
  activeModel: string;
  allowFallback: boolean;
  getProjectById: (projectId: string) => AddonProject | null;
  ensureActiveProject: () => AddonProject;
  applyFilesToProjectById: (
    projectId: string,
    files: Record<string, ProjectFile>,
    snapshotLabel: string,
    addonMeta?: {
      name?: string;
      description?: string;
      namespace?: string;
      replaceExistingFiles?: boolean;
    },
  ) => void;
}

export function useBackgroundCreator({
  activeModel,
  allowFallback,
  getProjectById,
  ensureActiveProject,
  applyFilesToProjectById,
}: UseBackgroundCreatorParams) {
  const [jobState, setJobState] = useState<BackgroundOrchestrationState>(INITIAL_BG_STATE);
  const [memoryHistory, setMemoryHistory] = useState<BrowserCreationHistoryEntry[]>(() =>
    loadBrowserMemoryHistory(),
  );

  const abortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  const setPromptDraft = useCallback((prompt: string) => {
    setJobState((prev) => ({ ...prev, prompt }));
  }, []);

  const setModeDraft = useCallback((mode: 'complete' | 'component') => {
    setJobState((prev) => ({ ...prev, mode }));
  }, []);

  const setTextureModeDraft = useCallback((textureMode: 'pixel-art' | 'hd-image') => {
    setJobState((prev) => ({ ...prev, textureMode }));
  }, []);

  const setAutoApplyOnFinish = useCallback((autoApplyOnFinish: boolean) => {
    setJobState((prev) => ({ ...prev, autoApplyOnFinish }));
  }, []);

  const toggleCandidateSelection = useCallback((path: string, selected: boolean) => {
    setJobState((prev) => ({
      ...prev,
      candidates: prev.candidates.map((c) => (c.path === path ? { ...c, selected } : c)),
    }));
  }, []);

  const dismissCompletionBanner = useCallback(() => {
    setJobState((prev) => ({
      ...prev,
      finishedStatus: prev.running ? prev.finishedStatus : 'idle',
    }));
  }, []);

  const cancelBackgroundGeneration = useCallback(() => {
    abortRef.current?.abort();
    const jobId = activeJobIdRef.current;
    setJobState((prev) => ({
      ...prev,
      running: false,
      finishedStatus: 'cancelled',
      completedAt: Date.now(),
      steps: prev.steps.map((s) =>
        s.status === 'running' ? { ...s, status: 'cancelled', detail: 'Cancelado pelo usuário.' } : s,
      ),
    }));
    if (jobId) {
      setMemoryHistory(
        updateBrowserMemoryHistoryEntry(jobId, {
          status: 'cancelled',
          completedAt: Date.now(),
          errorMessage: 'Geração cancelada pelo usuário.',
        }),
      );
    }
  }, []);

  const applyCandidatesNow = useCallback((): boolean => {
    if (!jobState.projectId || jobState.candidates.length === 0) return false;
    const targetFiles: Record<string, ProjectFile> = {};
    let count = 0;
    for (const c of jobState.candidates) {
      if (!c.selected) continue;
      targetFiles[c.path] = {
        path: c.path,
        kind: c.kind,
        content: c.content,
        binaryBase64: c.binaryBase64,
        mimeType: inferMimeType(c.path),
        updatedAt: Date.now(),
        userModified: false,
      };
      count++;
    }
    if (count === 0) return false;
    const targetProj = getProjectById(jobState.projectId);
    const shouldReplaceStarter =
      jobState.mode === 'complete' && isPlaceholderProjectName(targetProj?.name);
    applyFilesToProjectById(
      jobState.projectId,
      targetFiles,
      `Geração IA: ${jobState.plan?.addonName || jobState.projectName || 'Add-on'}`,
      jobState.plan
        ? {
            name: jobState.plan.addonName,
            description: jobState.plan.summary,
            namespace: jobState.plan.namespace,
            replaceExistingFiles: shouldReplaceStarter,
          }
        : undefined,
    );
    const msg = `${count} arquivo(s) gravado(s) no projeto com backup automático salvo.`;
    setJobState((prev) => ({ ...prev, appliedSuccess: msg }));
    if (jobState.jobId) {
      setMemoryHistory(
        updateBrowserMemoryHistoryEntry(jobState.jobId, {
          appliedToProject: true,
        }),
      );
    }
    return true;
  }, [applyFilesToProjectById, getProjectById, jobState.candidates, jobState.jobId, jobState.mode, jobState.plan, jobState.projectId, jobState.projectName]);

  const startBackgroundGeneration = useCallback(
    async (params: {
      prompt: string;
      mode: 'complete' | 'component';
      textureMode: 'pixel-art' | 'hd-image';
      autoApplyOnFinish: boolean;
      resumeFromPlan?: AIProjectPlan;
    }) => {
      const cleanPrompt = params.prompt.trim();
      if (!cleanPrompt && !params.resumeFromPlan) {
        setJobState((prev) => ({
          ...prev,
          errorMsg: 'Descreva em português o Add-on ou componente que deseja gerar.',
        }));
        return;
      }

      // Abort any previous running job cleanly
      abortRef.current?.abort();

      const targetProj = ensureActiveProject();
      const isStarterPlaceholder = isPlaceholderProjectName(targetProj.name);
      const isStarterComplete = params.mode === 'complete' && isStarterPlaceholder;
      const sanitizedTargetName = isStarterPlaceholder ? 'Novo Add-on IA' : targetProj.name;
      const sanitizedTargetNamespace =
        targetProj.namespace === 'guardiao_inicial' ? 'studio_addon' : targetProj.namespace;
      const jobId = generateUuid();
      const startedAt = Date.now();
      const controller = new AbortController();
      abortRef.current = controller;
      activeJobIdRef.current = jobId;

      const initialSteps: PipelineStep[] = [
        {
          id: 'plan',
          agent: 'IA Planejadora',
          label: 'Analisar pedido e estruturar arquitetura BP/RP exclusiva',
          status: params.resumeFromPlan ? 'done' : 'running',
        },
        {
          id: 'model',
          agent: 'IA de Modelagem',
          label: 'Gerar geometrias 3D anatômicas Bedrock (.geo.json)',
          status: 'pending',
        },
        {
          id: 'visual',
          agent: 'IA Visual',
          label: 'Gerar texturas PNG reais e folha UV alinhada',
          status: 'pending',
        },
        {
          id: 'dev',
          agent: 'IA Desenvolvedora',
          label: 'Gerar JSONs, scripts @minecraft/server e animações Molang',
          status: 'pending',
        },
        {
          id: 'val',
          agent: 'IA Validadora & Otimizadora',
          label: 'Validar integridade e otimizar projeto',
          status: 'pending',
        },
      ];

      setJobState({
        jobId,
        projectId: targetProj.id,
        projectName: params.resumeFromPlan?.addonName || sanitizedTargetName,
        prompt: cleanPrompt,
        mode: params.mode,
        textureMode: params.textureMode,
        autoApplyOnFinish: params.autoApplyOnFinish,
        running: true,
        finishedStatus: 'idle',
        errorMsg: null,
        appliedSuccess: null,
        plan: params.resumeFromPlan ?? null,
        steps: initialSteps,
        candidates: [],
        aiReport: null,
        modelUsed: activeModel,
        startedAt,
        completedAt: null,
      });

      setMemoryHistory(
        addBrowserMemoryHistoryEntry({
          id: jobId,
          projectId: targetProj.id,
          projectName: params.resumeFromPlan?.addonName || sanitizedTargetName,
          namespace: params.resumeFromPlan?.namespace || sanitizedTargetNamespace,
          targetVersion: targetProj.targetMinecraftVersion,
          prompt: cleanPrompt || params.resumeFromPlan?.summary || 'Criação de Add-on',
          mode: params.mode,
          modelUsed: activeModel,
          status: 'running',
          createdAt: startedAt,
          summary: 'Orquestração iniciada em segundo plano...',
          features: [],
          files: {},
          appliedToProject: false,
        }),
      );

      const updateStep = (id: string, patch: Partial<PipelineStep>) => {
        if (activeJobIdRef.current !== jobId) return;
        setJobState((prev) => ({
          ...prev,
          steps: prev.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)),
        }));
      };

      const collected: GeneratedCandidate[] = [];
      const addCandidate = (c: Omit<GeneratedCandidate, 'conflictWithUserEdit' | 'selected'>) => {
        const latestProj = getProjectById(targetProj.id) ?? targetProj;
        const normPath = normalizeProjectPath(c.path);
        const existing = latestProj.files[normPath];
        const conflict = isStarterComplete ? false : Boolean(existing?.userModified);
        const idx = collected.findIndex((x) => x.path === normPath);
        const entry: GeneratedCandidate = {
          ...c,
          path: normPath,
          conflictWithUserEdit: conflict,
          selected: !conflict,
        };
        if (idx >= 0) collected[idx] = entry;
        else collected.push(entry);
        if (activeJobIdRef.current === jobId) {
          setJobState((prev) => ({ ...prev, candidates: [...collected] }));
        }
      };

      try {
        let currentPlan = params.resumeFromPlan;
        let resolvedModelUsed = activeModel;
        if (!currentPlan) {
          const planData = await postAiJob<{ plan: AIProjectPlan; modelUsed?: string }>(
            'plan',
            {
              prompt: cleanPrompt,
              projectName: isStarterPlaceholder ? '' : targetProj.name,
              namespace: sanitizedTargetNamespace,
              targetVersion: targetProj.targetMinecraftVersion,
              mode: params.mode,
              existingFiles: isStarterComplete ? [] : Object.keys(targetProj.files),
              modelId: activeModel,
              allowFallback,
            },
            controller.signal,
          );
          currentPlan = planData.plan;
          resolvedModelUsed = planData.modelUsed || planData.plan.modelUsed || activeModel;
          if (activeJobIdRef.current === jobId) {
            setJobState((prev) => ({
              ...prev,
              plan: currentPlan!,
              projectName: currentPlan!.addonName || prev.projectName,
              modelUsed: resolvedModelUsed,
            }));
          }
          setMemoryHistory(
            updateBrowserMemoryHistoryEntry(jobId, {
              projectName: currentPlan.addonName || targetProj.name,
              namespace: currentPlan.namespace || targetProj.namespace,
              summary: currentPlan.summary,
              features: currentPlan.features ?? [],
              modelUsed: resolvedModelUsed,
            }),
          );
          updateStep('plan', {
            status: 'done',
            detail: `${currentPlan.behaviorPackFiles.length} BP · ${currentPlan.resourcePackFiles.length} RP · ${currentPlan.texturesToGenerate.length} texturas (${resolvedModelUsed})`,
          });
        }

        // Stage 2: Modeling Agent
        updateStep('model', { status: 'running' });
        let generatedBones: unknown[] | undefined;
        let generatedTextureWidth: number | undefined;
        if (currentPlan.modelToGenerate) {
          const modelData = await postAiJob<{
            geometry: {
              'minecraft:geometry'?: Array<{
                description?: { texture_width?: number; texture_height?: number };
                bones?: unknown[];
              }>;
            };
            modelUsed?: string;
          }>(
            'generate-model',
            {
              prompt: `${currentPlan.modelToGenerate.description || cleanPrompt} (${currentPlan.addonName})`,
              identifier: currentPlan.modelToGenerate.identifier,
              textureWidth: 64,
              textureHeight: 64,
              modelId: activeModel,
              allowFallback,
            },
            controller.signal,
          );
          const geoEntry = modelData.geometry?.['minecraft:geometry']?.[0];
          generatedBones = geoEntry?.bones;
          generatedTextureWidth = geoEntry?.description?.texture_width ?? 64;
          addCandidate({
            path: currentPlan.modelToGenerate.path,
            kind: 'text',
            content: JSON.stringify(modelData.geometry, null, 2),
            explanation: `Geometria 3D ${currentPlan.modelToGenerate.identifier}`,
          });
          updateStep('model', { status: 'done', detail: currentPlan.modelToGenerate.path });
        } else {
          updateStep('model', { status: 'done', detail: 'Nenhuma geometria 3D customizada necessária.' });
        }

        // Stage 3: Visual Agent (PNG textures aligned to 3D bone UVs)
        updateStep('visual', { status: 'running' });
        const texSpecs = currentPlan.texturesToGenerate.slice(0, 4);
        const texResults: Array<{ tex: (typeof texSpecs)[number]; base64: string }> = [];
        for (const tex of texSpecs) {
          const texData = await postAiJob<{ base64: string }>(
            'generate-texture',
            {
              prompt: tex.prompt || cleanPrompt,
              category: tex.category,
              size: tex.size,
              mode: params.textureMode,
              bones: tex.category === 'entity' ? generatedBones : undefined,
              textureWidth: tex.category === 'entity' ? generatedTextureWidth : undefined,
              modelId: activeModel,
              allowFallback,
            },
            controller.signal,
          );
          texResults.push({ tex, base64: texData.base64 });
        }
        for (const item of texResults) {
          addCandidate({
            path: item.tex.path,
            kind: 'binary',
            binaryBase64: item.base64,
            explanation: `Textura PNG ${item.tex.size}x${item.tex.size} (${item.tex.category})`,
          });
        }
        updateStep('visual', { status: 'done', detail: `${texResults.length} arquivo(s) PNG gerados.` });

        // Stage 4: Developer Agent (lotes compactos de até 3 arquivos com divisão automática em caso de falha de rede/timeout)
        updateStep('dev', { status: 'running', detail: 'Preparando geração dos arquivos de código e definição...' });
        const modelPath = currentPlan.modelToGenerate?.path;
        const allDevSpecs = [...currentPlan.behaviorPackFiles, ...currentPlan.resourcePackFiles].filter(
          (f) => f.path !== modelPath && !f.path.endsWith('.png'),
        );

        const DEV_BATCH_SIZE = 3;
        const devBatches: Array<typeof allDevSpecs> = [];
        for (let i = 0; i < allDevSpecs.length; i += DEV_BATCH_SIZE) {
          devBatches.push(allDevSpecs.slice(i, i + DEV_BATCH_SIZE));
        }

        const existingProjSnapshot = getProjectById(targetProj.id) ?? targetProj;
        const existingTextFilesList = isStarterComplete
          ? []
          : Object.values(existingProjSnapshot.files)
              .filter((f) => f.kind === 'text' && typeof f.content === 'string')
              .map((f) => ({ path: f.path, content: f.content ?? '' }));
        const existingBinaryPathsList = isStarterComplete
          ? []
          : Object.values(existingProjSnapshot.files)
              .filter((f) => f.kind === 'binary')
              .map((f) => f.path);

        let generatedDevCount = 0;
        const runDevBatch = async (
          batch: typeof allDevSpecs,
          batchLabel: string,
          allowSingleRetry = true,
        ): Promise<void> => {
          if (controller.signal.aborted || batch.length === 0) return;
          updateStep('dev', {
            status: 'running',
            detail: `${batchLabel} · ${generatedDevCount}/${allDevSpecs.length} arquivo(s) prontos...`,
          });

          try {
            const contextTextFiles = collected
              .filter((c) => c.kind === 'text' && typeof c.content === 'string')
              .map((c) => ({ path: c.path, content: c.content ?? '' }));
            const currentBinaryPaths = Array.from(
              new Set([
                ...existingBinaryPathsList,
                ...collected.filter((c) => c.kind === 'binary').map((c) => c.path),
              ]),
            );

            const devData = await postAiJob<{
              files?: Array<{ path: string; content: string; explanation?: string }>;
              modelUsed?: string;
            }>(
              'generate-files',
              {
                prompt: cleanPrompt || currentPlan.summary,
                plan: currentPlan,
                targetFiles: batch,
                existingFiles: existingTextFilesList,
                contextFiles: contextTextFiles,
                binaryPaths: currentBinaryPaths,
                modelId: activeModel,
                allowFallback,
              },
              controller.signal,
            );
            if (devData.modelUsed) {
              resolvedModelUsed = devData.modelUsed;
            }
            const returnedFiles = devData.files ?? [];
            if (returnedFiles.length === 0) {
              throw new Error('A IA Desenvolvedora retornou 0 arquivos para este lote.');
            }
            for (const f of returnedFiles) {
              addCandidate({
                path: f.path,
                kind: 'text',
                content: f.content,
                explanation: f.explanation || 'Arquivo gerado pela IA Desenvolvedora.',
              });
            }
            generatedDevCount += returnedFiles.length;
          } catch (batchErr) {
            if ((batchErr as Error).name === 'AbortError' || controller.signal.aborted) {
              throw batchErr;
            }
            const msg = batchErr instanceof Error ? batchErr.message.toLowerCase() : '';
            const isAuthOrQuotaError =
              msg.includes('401') ||
              msg.includes('402') ||
              msg.includes('403') ||
              msg.includes('429') ||
              msg.includes('chave') ||
              msg.includes('cota') ||
              msg.includes('assinatura') ||
              msg.includes('permissão') ||
              msg.includes('limite do plano');

            if (!isAuthOrQuotaError && batch.length > 1) {
              const mid = Math.ceil(batch.length / 2);
              await runDevBatch(batch.slice(0, mid), `${batchLabel} (parte 1)`, true);
              await runDevBatch(batch.slice(mid), `${batchLabel} (parte 2)`, true);
              return;
            }
            const isTransient =
              msg.includes('conexão') ||
              msg.includes('failed to fetch') ||
              msg.includes('timeout') ||
              msg.includes('tempo limite') ||
              msg.includes('502') ||
              msg.includes('503') ||
              msg.includes('504');
            if (allowSingleRetry && isTransient) {
              await new Promise((r) => setTimeout(r, 800));
              await runDevBatch(batch, batchLabel, false);
              return;
            }
            throw batchErr;
          }
        };

        for (let idx = 0; idx < devBatches.length; idx++) {
          await runDevBatch(devBatches[idx], `Lote ${idx + 1}/${devBatches.length}`);
        }

        // Cross-pack consistency repair pass across all generated text files + existing project files
        const currentProjForRepair = getProjectById(targetProj.id) ?? targetProj;
        const repairedTextCandidates = repairAndLinkAddonFiles({
          files: collected
            .filter((c) => c.kind === 'text')
            .map((c) => ({ path: c.path, content: c.content ?? '', explanation: c.explanation })),
          existingFiles: isStarterComplete
            ? []
            : Object.values(currentProjForRepair.files)
                .filter((f) => f.kind === 'text' && typeof f.content === 'string')
                .map((f) => ({ path: f.path, content: f.content ?? '' })),
          binaryPaths: Array.from(
            new Set([
              ...(isStarterComplete
                ? []
                : Object.values(currentProjForRepair.files)
                    .filter((f) => f.kind === 'binary')
                    .map((f) => f.path)),
              ...collected.filter((c) => c.kind === 'binary').map((c) => c.path),
            ]),
          ),
          addonName: currentPlan.addonName || sanitizedTargetName,
          description: currentPlan.summary,
          namespace: currentPlan.namespace || sanitizedTargetNamespace,
          targetVersion: currentPlan.minecraftVersion || currentProjForRepair.targetMinecraftVersion,
        });
        for (const repaired of repairedTextCandidates) {
          addCandidate({
            path: repaired.path,
            kind: 'text',
            content: repaired.content,
            explanation: repaired.explanation || 'Arquivo verificado e sincronizado.',
          });
        }

        // Renderizar foto 3D do destaque do mod com cenário temático para pack_icon.png
        updateStep('dev', {
          status: 'running',
          detail: 'Renderizando foto 3D do destaque do mod com cenário temático...',
        });
        const filesMapForShowcase: Record<string, ProjectFile> = isStarterComplete
          ? {}
          : { ...currentProjForRepair.files };
        const showcaseTs = Date.now();
        for (const c of collected) {
          filesMapForShowcase[c.path] = {
            path: c.path,
            kind: c.kind,
            content: c.content,
            binaryBase64: c.binaryBase64,
            mimeType: inferMimeType(c.path),
            updatedAt: showcaseTs,
            userModified: false,
          };
        }
        const renderedIconBase64 = await renderShowcasePackIcon({
          filesMap: filesMapForShowcase,
          preferredSubjectPath: currentPlan.showcase?.subjectPath,
          preferredScenery: currentPlan.showcase?.scenery,
          addonName: currentPlan.addonName,
          prompt: cleanPrompt || currentPlan.summary,
        });
        if (renderedIconBase64) {
          const showcaseReason =
            currentPlan.showcase?.reason ||
            'Renderização 3D do destaque do mod com cenário temático.';
          const hasBpContent = Object.keys(filesMapForShowcase).some((p) =>
            p.startsWith('behavior_pack/'),
          );
          const hasRpContent = Object.keys(filesMapForShowcase).some((p) =>
            p.startsWith('resource_pack/'),
          );
          if (hasRpContent || !hasBpContent) {
            addCandidate({
              path: 'resource_pack/pack_icon.png',
              kind: 'binary',
              binaryBase64: renderedIconBase64,
              explanation: showcaseReason,
            });
          }
          if (hasBpContent) {
            addCandidate({
              path: 'behavior_pack/pack_icon.png',
              kind: 'binary',
              binaryBase64: renderedIconBase64,
              explanation: showcaseReason,
            });
          }
        }

        updateStep('dev', {
          status: 'done',
          detail: `${repairedTextCandidates.length} arquivos de código/definição (${resolvedModelUsed}).`,
        });

        // Stage 5: Validator & Optimizer Agent
        updateStep('val', { status: 'running' });
        const latestProj = getProjectById(targetProj.id) ?? targetProj;
        const simulatedFiles: Record<string, ProjectFile> = isStarterComplete
          ? {}
          : { ...latestProj.files };
        const generatedRecord: Record<string, ProjectFile> = {};
        const now = Date.now();
        for (const c of collected) {
          const pf: ProjectFile = {
            path: c.path,
            kind: c.kind,
            content: c.content,
            binaryBase64: c.binaryBase64,
            mimeType: inferMimeType(c.path),
            updatedAt: now,
            userModified: false,
          };
          simulatedFiles[c.path] = pf;
          generatedRecord[c.path] = pf;
        }
        const detResult = validateProject({
          ...latestProj,
          name: currentPlan.addonName || latestProj.name,
          namespace: currentPlan.namespace || latestProj.namespace,
          files: simulatedFiles,
        });

        const valData = await postAiJob<{
          summary: string;
          optimizations?: Array<{ title: string; impact: string; description: string }>;
          modelUsed?: string;
        }>(
          'validate-optimize',
          {
            projectName: currentPlan.addonName || sanitizedTargetName,
            targetVersion: latestProj.targetMinecraftVersion,
            filesSummary: collected
              .filter((c) => c.kind === 'text')
              .map((c) => ({ path: c.path, content: c.content ?? '' })),
            deterministicIssues: detResult.issues.map((i) => ({
              filePath: i.filePath,
              severity: i.severity,
              message: i.message,
            })),
            modelId: activeModel,
            allowFallback,
          },
          controller.signal,
        );
        if (valData.modelUsed) {
          resolvedModelUsed = valData.modelUsed;
        }

        const report: AIValidationReport = {
          summary: valData.summary,
          optimizations: valData.optimizations ?? [],
        };

        updateStep('val', {
          status: 'done',
          detail: `${detResult.issues.length} avisos/erros estáticos · ${report.optimizations.length} otimizações`,
        });

        let appliedMsg: string | null = null;
        let didApply = false;
        if (params.autoApplyOnFinish) {
          const filesToApply: Record<string, ProjectFile> = {};
          let applyCount = 0;
          for (const c of collected) {
            if (!c.selected) continue;
            filesToApply[c.path] = generatedRecord[c.path];
            applyCount++;
          }
          if (applyCount > 0) {
            applyFilesToProjectById(
              targetProj.id,
              filesToApply,
              `Geração IA: ${currentPlan.addonName || sanitizedTargetName}`,
              {
                name: currentPlan.addonName,
                description: currentPlan.summary,
                namespace: currentPlan.namespace,
                replaceExistingFiles: isStarterComplete,
              },
            );
            appliedMsg = `${applyCount} arquivo(s) aplicados automaticamente ao projeto (backup salvo no histórico).`;
            didApply = true;
          }
        }

        const completedAt = Date.now();
        if (activeJobIdRef.current === jobId) {
          setJobState((prev) => ({
            ...prev,
            running: false,
            finishedStatus: 'completed',
            aiReport: report,
            appliedSuccess: appliedMsg,
            modelUsed: resolvedModelUsed,
            completedAt,
          }));
        }

        setMemoryHistory(
          updateBrowserMemoryHistoryEntry(jobId, {
            status: 'completed',
            completedAt,
            projectName: currentPlan.addonName || targetProj.name,
            namespace: currentPlan.namespace || targetProj.namespace,
            summary: currentPlan.summary || report.summary,
            features: currentPlan.features ?? [],
            files: generatedRecord,
            appliedToProject: didApply,
            modelUsed: resolvedModelUsed,
          }),
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const message = err instanceof Error ? err.message : 'Erro desconhecido na orquestração.';
        const completedAt = Date.now();
        if (activeJobIdRef.current === jobId) {
          setJobState((prev) => ({
            ...prev,
            running: false,
            finishedStatus: 'error',
            errorMsg: message,
            completedAt,
            steps: prev.steps.map((s) =>
              s.status === 'running' ? { ...s, status: 'error', detail: message } : s,
            ),
          }));
        }
        setMemoryHistory(
          updateBrowserMemoryHistoryEntry(jobId, {
            status: 'error',
            completedAt,
            errorMessage: message,
          }),
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [activeModel, allowFallback, applyFilesToProjectById, ensureActiveProject, getProjectById],
  );

  const recordProgressionHistory = useCallback(
    (params: {
      project: AddonProject;
      instruction: string;
      reply: string;
      modelUsed: string;
      filesChanged: Record<string, ProjectFile>;
      applied: boolean;
    }) => {
      const now = Date.now();
      setMemoryHistory(
        addBrowserMemoryHistoryEntry({
          projectId: params.project.id,
          projectName: params.project.name,
          namespace: params.project.namespace,
          targetVersion: params.project.targetMinecraftVersion,
          prompt: params.instruction,
          mode: 'progression',
          modelUsed: params.modelUsed || activeModel,
          status: 'completed',
          createdAt: now,
          completedAt: now,
          summary: params.reply.slice(0, 220),
          features: ['Atualização via Progressão de Conversa'],
          files: params.filesChanged,
          appliedToProject: params.applied,
        }),
      );
    },
    [activeModel],
  );

  const removeHistoryEntry = useCallback((entryId: string) => {
    setMemoryHistory(removeBrowserMemoryHistoryEntry(entryId));
  }, []);

  const clearAllHistory = useCallback(() => {
    setMemoryHistory(clearBrowserMemoryHistory());
  }, []);

  return {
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
  };
}
