import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Box,
  CheckCircle2,
  Code2,
  Eye,
  FilePlus2,
  History,
  Loader2,
  MessageSquarePlus,
  PackageCheck,
  RotateCcw,
  ShieldCheck,
  Square,
  Wand2,
} from 'lucide-react';
import type {
  AddonProject,
  AIProjectPlan,
  AttachedFile,
  BackgroundOrchestrationState,
  BrowserCreationHistoryEntry,
  ConversationFileDelta,
  ConversationMessage,
  ProjectFile,
  StudioSection,
} from '../types/addon';
import { inferMimeType } from '../utils/pathUtils';
import { postJson } from '../utils/apiClient';
import {
  buildAttachmentsContextPrompt,
  convertAttachmentToProjectFile,
} from '../utils/fileAttachment';
import { DiffPreviewModal } from './DiffPreviewModal';
import { ConversationProgressionPanel } from './ConversationProgressionPanel';
import { MemoryHistoryPanel } from './MemoryHistoryPanel';
import { FileAttachmentManager } from './FileAttachmentManager';
import { MarkdownContent } from './MarkdownContent';

interface AICreatorViewProps {
  project: AddonProject | null;
  activeModel: string;
  allowFallback: boolean;
  initialWorkspaceMode?: 'create' | 'progression' | 'history';
  jobState: BackgroundOrchestrationState;
  memoryHistory: BrowserCreationHistoryEntry[];
  onPromptChange: (prompt: string) => void;
  onModeChange: (mode: 'complete' | 'component') => void;
  onTextureModeChange: (textureMode: 'pixel-art' | 'hd-image') => void;
  onAutoApplyChange: (autoApply: boolean) => void;
  onStartGeneration: (resumeFromPlan?: AIProjectPlan, promptOverride?: string) => void;
  onCancelGeneration: () => void;
  onToggleCandidate: (path: string, selected: boolean) => void;
  onApplyCandidates: () => boolean;
  onOpenModelSelector: () => void;
  onQuickSelectModel?: (modelId: string) => void;
  onApplyGeneratedFiles: (
    files: Record<string, ProjectFile>,
    snapshotLabel: string,
  ) => void;
  onApplyProgressionChanges: (
    changes: ConversationFileDelta[],
    updatedHistory: ConversationMessage[],
    snapshotLabel: string,
  ) => void;
  onSaveConversationHistory: (updatedHistory: ConversationMessage[]) => void;
  onCreateDefaultProjectIfNeeded: () => AddonProject;
  onApplyHistoryEntryToActive: (entry: BrowserCreationHistoryEntry) => void;
  onCreateProjectFromHistoryEntry: (entry: BrowserCreationHistoryEntry) => void;
  onContinueHistoryInProgression: (entry: BrowserCreationHistoryEntry) => void;
  onRemoveHistoryEntry: (entryId: string) => void;
  onClearMemoryHistory: () => void;
  onOpenFileInCodeLab: (filePath: string) => void;
  onNavigate: (section: StudioSection, filePath?: string) => void;
}

const EXAMPLE_PROMPTS = [
  'Crie um golfinho personalizado e amigável, com texturas exclusivas, animações de natação, sons personalizados e geração natural nos oceanos.',
  'Crie um dragão elemental de rubi com asas articuladas, chifres, focinho, animações de voo e textura exclusiva.',
  'Crie um bloco minério de rubi luminoso que gera no subsolo, derruba gemas de rubi ao ser minerado e fabrica um amuleto de velocidade.',
];

export const AICreatorView: React.FC<AICreatorViewProps> = ({
  project,
  activeModel,
  allowFallback,
  initialWorkspaceMode = 'create',
  jobState,
  memoryHistory,
  onPromptChange,
  onModeChange,
  onTextureModeChange,
  onAutoApplyChange,
  onStartGeneration,
  onCancelGeneration,
  onToggleCandidate,
  onApplyCandidates,
  onOpenModelSelector,
  onQuickSelectModel,
  onApplyGeneratedFiles,
  onApplyProgressionChanges,
  onSaveConversationHistory,
  onCreateDefaultProjectIfNeeded,
  onApplyHistoryEntryToActive,
  onCreateProjectFromHistoryEntry,
  onContinueHistoryInProgression,
  onRemoveHistoryEntry,
  onClearMemoryHistory,
  onOpenFileInCodeLab,
  onNavigate,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<'create' | 'progression' | 'history'>(
    initialWorkspaceMode,
  );

  useEffect(() => {
    setWorkspaceMode(initialWorkspaceMode);
  }, [initialWorkspaceMode]);

  // Selected-file assist
  const [assistFile, setAssistFile] = useState<string>('');
  const [assistInstruction, setAssistInstruction] = useState('');
  const [assistLoading, setAssistLoading] = useState(false);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistResult, setAssistResult] = useState<{
    action: string;
    explanation: string;
    updatedContent?: string;
  } | null>(null);

  // Diff modal
  const [diffTarget, setDiffTarget] = useState<{
    path: string;
    before: string;
    after: string;
    onConfirm: () => void;
  } | null>(null);

  // File attachments state (Opens native file manager / document picker, NOT photo gallery)
  const [creationAttachments, setCreationAttachments] = useState<AttachedFile[]>([]);
  const [attachmentImportNotice, setAttachmentImportNotice] = useState<string | null>(null);

  const handleAddCreationAttachments = (newFiles: AttachedFile[]) => {
    setCreationAttachments((prev) => [...prev, ...newFiles]);
  };

  const handleRemoveCreationAttachment = (id: string) => {
    setCreationAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleClearCreationAttachments = () => {
    setCreationAttachments([]);
  };

  const handleImportCreationAttachment = (att: AttachedFile) => {
    const pf = convertAttachmentToProjectFile(att);
    onApplyGeneratedFiles({ [pf.path]: pf }, `Anexar ${att.name}`);
    setAttachmentImportNotice(`Arquivo "${att.name}" adicionado ao projeto em "${pf.path}"!`);
    setTimeout(() => setAttachmentImportNotice(null), 4000);
  };

  const handleTriggerStartGeneration = () => {
    let promptToSend = prompt.trim();
    if (creationAttachments.length > 0) {
      const context = buildAttachmentsContextPrompt(creationAttachments);
      if (!promptToSend.includes('=== ARQUIVOS ANEXADOS DE REFERÊNCIA ===')) {
        promptToSend = promptToSend
          ? `${promptToSend}\n\n${context}`
          : `Crie um Add-on Bedrock completo baseado nos seguintes arquivos de referência anexados:\n\n${context}`;
        onPromptChange(promptToSend);
      }
    }
    onStartGeneration(undefined, promptToSend);
  };

  const handleEnterProgressionAfterCreation = () => {
    if (!jobState.appliedSuccess && jobState.candidates.some((c) => c.selected)) {
      onApplyCandidates();
    } else if (!project) {
      onCreateDefaultProjectIfNeeded();
    }
    setWorkspaceMode('progression');
  };

  const handleFileAssist = async (action: 'explain' | 'edit' | 'regenerate' | 'fix') => {
    if (!project) return;
    const targetPath =
      assistFile || Object.keys(project.files).find((p) => p.endsWith('.json') || p.endsWith('.js'));
    if (!targetPath) return;
    const file = project.files[targetPath];
    if (!file || file.kind !== 'text') return;

    setAssistLoading(true);
    setAssistError(null);
    setAssistResult(null);

    try {
      const data = await postJson<{ explanation: string; updatedContent?: string }>(
        '/api/ai/file-assist',
        {
          action,
          filePath: targetPath,
          currentContent: file.content ?? '',
          instruction:
            assistInstruction.trim() ||
            (action === 'explain'
              ? 'Explique detalhadamente a função e os componentes deste arquivo.'
              : action === 'fix'
                ? 'Corrija possíveis erros de sintaxe, schema e compatibilidade Bedrock.'
                : 'Melhore e regenere mantendo compatibilidade.'),
          targetVersion: project.targetMinecraftVersion,
          projectContextFiles: Object.keys(project.files),
          modelId: activeModel,
          allowFallback,
        },
      );
      setAssistResult({
        action,
        explanation: data.explanation,
        updatedContent: data.updatedContent,
      });
    } catch (err) {
      setAssistError(err instanceof Error ? err.message : 'Falha na assistência de arquivo.');
    } finally {
      setAssistLoading(false);
    }
  };

  const editableProjectFiles = project
    ? Object.values(project.files).filter((f) => f.kind === 'text').map((f) => f.path)
    : [];

  const {
    prompt,
    mode,
    textureMode,
    autoApplyOnFinish,
    running,
    errorMsg,
    appliedSuccess,
    plan,
    steps,
    candidates,
    aiReport,
  } = jobState;

  const generationCompleted =
    !running && candidates.length > 0 && steps.some((s) => s.status === 'done');

  const firstGeoCandidate = candidates.find((c) => c.path.endsWith('.geo.json'))?.path;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="border-b border-[#232B3B] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-100">
              Criador de Add-ons com Orquestração de IA
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Gere mods exclusivos em segundo plano, evolua via Progressão de Conversa e acesse o Histórico em Memória sem Firebase.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {project && (
              <span className="font-mono text-xs text-emerald-400">
                Alvo: Bedrock {project.targetMinecraftVersion}
              </span>
            )}

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#232B3B] bg-[#0B0E14] p-1">
              <button
                type="button"
                onClick={() => setWorkspaceMode('create')}
                className={`btn-interactive flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  workspaceMode === 'create'
                    ? 'bg-[#171D2B] text-emerald-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>Criação Inicial</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!project) onCreateDefaultProjectIfNeeded();
                  setWorkspaceMode('progression');
                }}
                className={`btn-interactive flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  workspaceMode === 'progression'
                    ? 'bg-[#171D2B] text-emerald-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>Progressão de Conversa</span>
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceMode('history')}
                className={`btn-interactive flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  workspaceMode === 'history'
                    ? 'bg-[#171D2B] text-sky-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span className="tabular-nums">
                  Histórico em Memória ({memoryHistory.length})
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div key={workspaceMode} className="animate-fade-in">
        {workspaceMode === 'history' ? (
          <MemoryHistoryPanel
            entries={memoryHistory}
            activeProjectId={project?.id ?? null}
            onApplyToActiveProject={onApplyHistoryEntryToActive}
            onCreateProjectFromEntry={onCreateProjectFromHistoryEntry}
            onContinueInProgression={(entry) => {
              onContinueHistoryInProgression(entry);
              setWorkspaceMode('progression');
            }}
            onRemoveEntry={onRemoveHistoryEntry}
            onClearAll={onClearMemoryHistory}
            onStartNewCreation={() => setWorkspaceMode('create')}
          />
        ) : workspaceMode === 'progression' ? (
          <ConversationProgressionPanel
            project={project ?? onCreateDefaultProjectIfNeeded()}
            activeModel={activeModel}
            allowFallback={allowFallback}
            textureMode={textureMode}
            onOpenModelSelector={onOpenModelSelector}
            onQuickSelectModel={onQuickSelectModel}
            onApplyProgressionChanges={onApplyProgressionChanges}
            onSaveConversationHistory={onSaveConversationHistory}
            onOpenFileInCodeLab={onOpenFileInCodeLab}
            onNavigateToExport={() => onNavigate('export')}
          />
        ) : (
          <div className="space-y-6">
            {/* Main Generation Form */}
            <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
            <div className="space-y-4">
              <div>
                <label htmlFor="ai-prompt" className="block text-xs font-medium text-slate-300">
                  Descreva o Add-on ou componente exclusivo em linguagem natural
                </label>
                <textarea
                  id="ai-prompt"
                  rows={4}
                  value={prompt}
                  onChange={(e) => onPromptChange(e.target.value)}
                  placeholder="Ex: Crie um golfinho personalizado e amigável, com texturas exclusivas, animações de natação, sons personalizados e geração natural nos oceanos."
                  className="mt-1.5 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] p-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">Exemplos:</span>
                {EXAMPLE_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onPromptChange(ex)}
                    className="btn-interactive rounded-md border border-[#232B3B] bg-[#0E131C] px-2.5 py-1 text-xs text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                  >
                    Exemplo {i + 1}
                  </button>
                ))}
              </div>

              {/* Gerenciador de Anexo de Arquivos de Referência (Abre Gerenciador nativo, nunca galeria de fotos) */}
              <FileAttachmentManager
                attachments={creationAttachments}
                onAddAttachments={handleAddCreationAttachments}
                onRemoveAttachment={handleRemoveCreationAttachment}
                onClearAllAttachments={handleClearCreationAttachments}
                onImportToProject={project ? handleImportCreationAttachment : undefined}
              />

              {attachmentImportNotice && (
                <div className="animate-fade-in rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                  {attachmentImportNotice}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <span className="block text-xs font-medium text-slate-300">Escopo da geração</span>
                  <div className="mt-1.5 flex rounded-md border border-[#232B3B] bg-[#0B0E14] p-1">
                    <button
                      type="button"
                      onClick={() => onModeChange('complete')}
                      className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        mode === 'complete' ? 'bg-[#171D2B] text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      Projeto completo (BP + RP)
                    </button>
                    <button
                      type="button"
                      onClick={() => onModeChange('component')}
                      className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        mode === 'component' ? 'bg-[#171D2B] text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      Componente específico
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-300">Motor de textura PNG</span>
                  <div className="mt-1.5 flex rounded-md border border-[#232B3B] bg-[#0B0E14] p-1">
                    <button
                      type="button"
                      onClick={() => onTextureModeChange('pixel-art')}
                      className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        textureMode === 'pixel-art' ? 'bg-[#171D2B] text-sky-400' : 'text-slate-400'
                      }`}
                    >
                      Pixel Art Estruturado
                    </button>
                    <button
                      type="button"
                      onClick={() => onTextureModeChange('hd-image')}
                      className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                        textureMode === 'hd-image' ? 'bg-[#171D2B] text-sky-400' : 'text-slate-400'
                      }`}
                    >
                      Pixel Art via IA
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoApplyOnFinish}
                    onChange={(e) => onAutoApplyChange(e.target.checked)}
                    className="h-4 w-4 rounded border-[#232B3B] bg-[#0B0E14] accent-emerald-500"
                  />
                  <span>
                    Aplicar automaticamente no projeto ao concluir (gira em segundo plano enquanto você usa outras abas)
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleTriggerStartGeneration}
                    disabled={running || (!prompt.trim() && creationAttachments.length === 0)}
                    className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                  >
                    {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                    <span>{running ? 'Orquestrando em segundo plano...' : 'Gerar com IA'}</span>
                  </button>

                  {running && (
                    <button
                      type="button"
                      onClick={onCancelGeneration}
                      className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 whitespace-nowrap"
                    >
                      <Square className="h-3.5 w-3.5" />
                      <span>Cancelar Geração</span>
                    </button>
                  )}

                  {!running && plan && (
                    <button
                      type="button"
                      onClick={() => onStartGeneration(plan)}
                      className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Continuar a partir do plano</span>
                    </button>
                  )}
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="animate-slide-up flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300"
                >
                  <span className="min-w-0 flex-1">{errorMsg}</span>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {onQuickSelectModel &&
                      activeModel !== 'gemini-3-8-flash' &&
                      !errorMsg.includes('Recarregue a página') && (
                        <button
                          type="button"
                          onClick={() => onQuickSelectModel('gemini-3-8-flash')}
                          className="btn-interactive rounded border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          Usar gemini-3-8-flash
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={onOpenModelSelector}
                      className="btn-interactive rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/25"
                    >
                      Trocar de modelo
                    </button>
                  </div>
                </div>
              )}

              {appliedSuccess && (
                <div className="animate-slide-up rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                  {appliedSuccess}
                </div>
              )}

              {(appliedSuccess || generationCompleted) && (
                <div className="animate-scale-up rounded-lg border border-emerald-500/40 bg-[#0E131C] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-100">
                        Mod criado — escolha como continuar
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Salvo no histórico em memória do navegador. Continue evoluindo na Progressão de Conversa ou inspecione em 3D.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={handleEnterProgressionAfterCreation}
                      className="btn-interactive flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                    >
                      <MessageSquarePlus className="h-4 w-4" />
                      <span>Modo Progressão de Conversa (Continuar Atualizando)</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    {firstGeoCandidate && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!appliedSuccess && candidates.some((c) => c.selected)) {
                            onApplyCandidates();
                          }
                          onNavigate('model-studio', firstGeoCandidate);
                        }}
                        className="flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-[#1E2638] whitespace-nowrap"
                      >
                        <Box className="h-4 w-4" />
                        <span>Visualizar Modelo 3D</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (!appliedSuccess && candidates.some((c) => c.selected)) {
                          onApplyCandidates();
                        }
                        onNavigate('code-lab');
                      }}
                      className="flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] whitespace-nowrap"
                    >
                      <Code2 className="h-4 w-4 text-sky-400" />
                      <span>Laboratório de Código</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!appliedSuccess && candidates.some((c) => c.selected)) {
                          onApplyCandidates();
                        }
                        onNavigate('validator');
                      }}
                      className="flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] whitespace-nowrap"
                    >
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      <span>Validar Projeto</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!appliedSuccess && candidates.some((c) => c.selected)) {
                          onApplyCandidates();
                        }
                        onNavigate('export');
                      }}
                      className="flex min-h-[42px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] whitespace-nowrap"
                    >
                      <PackageCheck className="h-4 w-4 text-emerald-400" />
                      <span>Exportar Add-on</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Orchestration Pipeline Steps & Results */}
          {steps.length > 0 && (
            <div className="animate-slide-up grid grid-cols-1 gap-6 lg:grid-cols-12">
              <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5 lg:col-span-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-100">Etapas da Orquestração</h2>
                <div className="stagger-children space-y-3">
                  {steps.map((step) => (
                    <div
                      key={step.id}
                      className={`card-interactive rounded-md border p-3 ${
                        step.status === 'running'
                          ? 'border-sky-500/50 bg-sky-500/5'
                          : 'border-[#232B3B] bg-[#0E131C]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-200">{step.agent}</span>
                        <span
                          className={`font-mono text-[11px] font-medium ${
                            step.status === 'done'
                              ? 'text-emerald-400'
                              : step.status === 'running'
                                ? 'animate-pulse text-sky-400'
                                : step.status === 'error'
                                  ? 'text-rose-400'
                                  : 'text-slate-500'
                          }`}
                        >
                          {step.status === 'done'
                            ? 'Concluído'
                            : step.status === 'running'
                              ? 'Em execução'
                              : step.status === 'error'
                                ? 'Erro'
                                : step.status === 'cancelled'
                                  ? 'Cancelado'
                                  : 'Aguardando'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">{step.label}</p>
                      {step.detail && (
                        <p className="mt-1 font-mono text-[11px] text-slate-300">{step.detail}</p>
                      )}
                    </div>
                  ))}
                </div>

                {plan && (
                  <div className="mt-4 border-t border-[#232B3B] pt-4">
                    <h3 className="text-xs font-semibold text-slate-200">
                      Identidade Exclusiva: {plan.addonName}
                    </h3>
                    <div className="mt-1">
                      <MarkdownContent content={plan.summary} />
                    </div>
                  </div>
                )}

                {aiReport && (
                  <div className="mt-4 border-t border-[#232B3B] pt-4">
                    <h3 className="text-xs font-semibold text-slate-200">Otimizações Sugeridas</h3>
                    <div className="mt-1">
                      <MarkdownContent content={aiReport.summary} />
                    </div>
                    <ul className="mt-2 space-y-2">
                      {aiReport.optimizations.map((opt, idx) => (
                        <li key={idx} className="rounded border border-[#232B3B] bg-[#0E131C] p-2.5 text-xs">
                          <div className="font-medium text-sky-300">
                            {opt.title} · {opt.impact}
                          </div>
                          <div className="mt-0.5 text-slate-400">
                            <MarkdownContent content={opt.description} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* Generated Files Review Table */}
              <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5 lg:col-span-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Arquivos Gerados ({candidates.length})
                    </h2>
                    <p className="text-xs text-slate-400">
                      Arquivos alterados manualmente ficam desmarcados por padrão para evitar sobrescrita silenciosa.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onApplyCandidates}
                    disabled={candidates.filter((c) => c.selected).length === 0 || running}
                    className="flex min-h-[40px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 whitespace-nowrap"
                  >
                    <FilePlus2 className="h-4 w-4" />
                    <span>Gravar Selecionados no Projeto</span>
                  </button>
                </div>

                {candidates.length === 0 ? (
                  <div className="rounded-md border border-dashed border-[#232B3B] p-8 text-center text-xs text-slate-500">
                    Os arquivos gerados aparecerão aqui em tempo real conforme os agentes concluem cada etapa.
                  </div>
                ) : (
                  <div className="divide-y divide-[#232B3B]">
                    {candidates.map((item) => (
                      <div key={item.path} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            aria-label={`Selecionar arquivo ${item.path}`}
                            onChange={(e) => onToggleCandidate(item.path, e.target.checked)}
                            className="mt-1 h-4 w-4 rounded border-[#232B3B] bg-[#0B0E14] accent-emerald-500"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-mono text-xs font-medium text-slate-200">
                                {item.path}
                              </span>
                              {item.conflictWithUserEdit && (
                                <span className="flex items-center gap-1 text-[11px] font-medium text-amber-400">
                                  <AlertTriangle className="h-3 w-3" />
                                  Editado manualmente
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400">{item.explanation}</p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {item.kind === 'binary' && item.binaryBase64 ? (
                            <img
                              src={`data:image/png;base64,${item.binaryBase64}`}
                              alt={item.path}
                              className="h-9 w-9 rounded border border-[#232B3B] alpha-checkerboard object-contain"
                              style={{ imageRendering: 'pixelated' }}
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setDiffTarget({
                                  path: item.path,
                                  before: project?.files[item.path]?.content ?? '(arquivo novo)',
                                  after: item.content ?? '',
                                  onConfirm: () => {
                                    onToggleCandidate(item.path, true);
                                    setDiffTarget(null);
                                  },
                                })
                              }
                              className="flex min-h-[36px] items-center gap-1.5 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 py-1 text-xs text-slate-300 hover:bg-[#1E2638]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Comparar</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Targeted Selected-File AI Assist */}
          <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-5">
            <h2 className="text-base font-semibold text-slate-100">
              Assistente de IA para Arquivo Selecionado
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Explique, edite, regenere ou corrija qualquer arquivo específico do projeto mantendo controle total sobre as diferenças.
            </p>

            {!project || editableProjectFiles.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                Abra ou crie um projeto para inspecionar e modificar arquivos individuais com IA.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label htmlFor="assist-file-select" className="block text-xs font-medium text-slate-300">
                      Arquivo alvo
                    </label>
                    <select
                      id="assist-file-select"
                      value={assistFile || editableProjectFiles[0]}
                      onChange={(e) => setAssistFile(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 font-mono text-xs text-slate-100"
                    >
                      {editableProjectFiles.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="assist-instr" className="block text-xs font-medium text-slate-300">
                      Instrução adicional (opcional)
                    </label>
                    <input
                      id="assist-instr"
                      type="text"
                      value={assistInstruction}
                      onChange={(e) => setAssistInstruction(e.target.value)}
                      placeholder="Ex: Aumente a vida da entidade para 40 e adicione resistência a quedas"
                      className="mt-1 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                    />
                  </div>
                </div>

                {assistError && (
                  <div
                    role="alert"
                    className="animate-fade-in flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300"
                  >
                    <span className="min-w-0 flex-1">{assistError}</span>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {onQuickSelectModel &&
                        activeModel !== 'gemini-3-8-flash' &&
                        !assistError.includes('Recarregue a página') && (
                          <button
                            type="button"
                            onClick={() => {
                              onQuickSelectModel('gemini-3-8-flash');
                              setAssistError(null);
                            }}
                            className="rounded border border-emerald-400/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                          >
                            Usar gemini-3-8-flash
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={onOpenModelSelector}
                        className="rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/25"
                      >
                        Trocar de modelo
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleFileAssist('explain')}
                    className="btn-interactive min-h-[40px] rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] disabled:opacity-50"
                  >
                    Explicar Arquivo
                  </button>
                  <button
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleFileAssist('edit')}
                    className="btn-interactive min-h-[40px] rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-sky-300 hover:bg-[#1E2638] disabled:opacity-50"
                  >
                    Editar com IA
                  </button>
                  <button
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleFileAssist('regenerate')}
                    className="btn-interactive min-h-[40px] rounded-md border border-[#232B3B] bg-[#171D2B] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#1E2638] disabled:opacity-50"
                  >
                    Regenerar Arquivo
                  </button>
                  <button
                    type="button"
                    disabled={assistLoading}
                    onClick={() => handleFileAssist('fix')}
                    className="btn-interactive min-h-[40px] rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                  >
                    Corrigir Erros no Arquivo
                  </button>
                  {assistLoading && (
                    <span className="inline-flex items-center gap-1.5 self-center text-xs text-emerald-300 animate-fade-in">
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                      <span>Analisando...</span>
                    </span>
                  )}
                </div>

                {assistResult && (
                  <div className="animate-slide-up rounded-md border border-[#232B3B] bg-[#0E131C] p-4 text-xs">
                    <div className="font-semibold text-slate-200">Resultado ({assistResult.action})</div>
                    <div className="mt-1">
                      <MarkdownContent content={assistResult.explanation} />
                    </div>
                    {assistResult.updatedContent && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const targetPath = assistFile || editableProjectFiles[0];
                            setDiffTarget({
                              path: targetPath,
                              before: project.files[targetPath]?.content ?? '',
                              after: assistResult.updatedContent!,
                              onConfirm: () => {
                                onApplyGeneratedFiles(
                                  {
                                    [targetPath]: {
                                      path: targetPath,
                                      kind: 'text',
                                      content: assistResult.updatedContent!,
                                      mimeType: inferMimeType(targetPath),
                                      updatedAt: Date.now(),
                                      userModified: true,
                                    },
                                  },
                                  `Assistente IA: ${targetPath}`,
                                );
                                setDiffTarget(null);
                                onOpenFileInCodeLab(targetPath);
                              },
                            });
                          }}
                          className="flex min-h-[38px] items-center gap-2 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Comparar e Aplicar Alteração</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {diffTarget && (
            <DiffPreviewModal
              title="Revisão de Alteração Proposta"
              filePath={diffTarget.path}
              beforeContent={diffTarget.before}
              afterContent={diffTarget.after}
              confirmLabel="Confirmar seleção"
              onConfirm={diffTarget.onConfirm}
              onCancel={() => setDiffTarget(null)}
            />
          )}
            </div>
          )}
      </div>
    </div>
  );
};
