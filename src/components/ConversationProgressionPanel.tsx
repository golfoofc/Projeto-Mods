import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Cpu,
  Eye,
  FileCode2,
  FilePlus2,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { generateContextualSuggestions, isGenericSuggestion } from '../utils/conversationSuggestions';
import type {
  AddonProject,
  AttachedFile,
  ConversationFileDelta,
  ConversationMessage,
} from '../types/addon';
import { postJson } from '../utils/apiClient';
import { generateUuid } from '../utils/uuid';
import {
  buildAttachmentsContextPrompt,
  convertAttachmentToProjectFile,
  formatAttachmentSize,
  getAttachmentBadgeInfo,
} from '../utils/fileAttachment';
import { DiffPreviewModal } from './DiffPreviewModal';
import { FileAttachmentManager } from './FileAttachmentManager';
import { MarkdownContent } from './MarkdownContent';

interface ConversationProgressionPanelProps {
  project: AddonProject;
  activeModel: string;
  allowFallback: boolean;
  textureMode: 'pixel-art' | 'hd-image';
  onOpenModelSelector: () => void;
  onQuickSelectModel?: (modelId: string) => void;
  onApplyProgressionChanges: (
    changes: ConversationFileDelta[],
    updatedHistory: ConversationMessage[],
    snapshotLabel: string,
  ) => void;
  onSaveConversationHistory: (updatedHistory: ConversationMessage[]) => void;
  onOpenFileInCodeLab: (filePath: string) => void;
  onNavigateToExport: () => void;
}

export const ConversationProgressionPanel: React.FC<ConversationProgressionPanelProps> = ({
  project,
  activeModel,
  allowFallback,
  textureMode,
  onOpenModelSelector,
  onQuickSelectModel,
  onApplyProgressionChanges,
  onSaveConversationHistory,
  onOpenFileInCodeLab,
  onNavigateToExport,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [autoApply, setAutoApply] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [diffTarget, setDiffTarget] = useState<{
    path: string;
    before: string;
    after: string;
    onConfirm?: () => void;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const endOfThreadRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const history = project.conversationHistory ?? [];

  useEffect(() => {
    endOfThreadRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [history.length, sending]);

  const lastAssistantWithSuggestions = [...history]
    .reverse()
    .find((m) => m.role === 'assistant' && m.suggestedNextPrompts && m.suggestedNextPrompts.length > 0);

  const assistantPrompts = (lastAssistantWithSuggestions?.suggestedNextPrompts ?? []).filter(
    (s) => !isGenericSuggestion(s),
  );

  const quickSuggestions =
    assistantPrompts.length > 0
      ? assistantPrompts
      : generateContextualSuggestions(history, project);

  const handleCancel = () => {
    abortRef.current?.abort();
    setSending(false);
  };

  const handleAddAttachments = (newFiles: AttachedFile[]) => {
    setAttachments((prev) => [...prev, ...newFiles]);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleClearAllAttachments = () => {
    setAttachments([]);
  };

  const handleImportAttachmentToProject = (att: AttachedFile) => {
    const projFile = convertAttachmentToProjectFile(att);
    const delta: ConversationFileDelta = {
      path: projFile.path,
      action: 'create',
      kind: projFile.kind,
      content: projFile.content,
      binaryBase64: projFile.binaryBase64,
      explanation: `Arquivo importado de anexo via gerenciador: ${att.name}`,
    };
    onApplyProgressionChanges([delta], history, `Importar anexo: ${att.name}`);
    setAttachmentNotice(`Arquivo "${att.name}" importado com sucesso para "${projFile.path}"!`);
    setTimeout(() => setAttachmentNotice(null), 4000);
  };

  const handleSend = async (customText?: string) => {
    const rawInstruction = (customText ?? input).trim();
    if ((!rawInstruction && attachments.length === 0) || sending) return;

    const currentAttachments = [...attachments];
    const instructionWithContext =
      currentAttachments.length > 0
        ? rawInstruction
          ? `${rawInstruction}\n\n${buildAttachmentsContextPrompt(currentAttachments)}`
          : `Analise e processe os arquivos anexados pelo gerenciador de arquivos:\n\n${buildAttachmentsContextPrompt(
              currentAttachments,
            )}`
        : rawInstruction;

    const userMessage: ConversationMessage = {
      id: generateUuid(),
      role: 'user',
      content:
        rawInstruction ||
        `[Arquivos anexados: ${currentAttachments.map((a) => a.name).join(', ')}]`,
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      createdAt: Date.now(),
    };

    const historyWithUser = [...history, userMessage];
    onSaveConversationHistory(historyWithUser);
    if (!customText) setInput('');
    setAttachments([]);
    setErrorMsg(null);
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const textFiles = Object.values(project.files)
        .filter((f) => f.kind === 'text' && typeof f.content === 'string')
        .map((f) => ({ path: f.path, content: f.content ?? '' }));

      const response = await postJson<{
        reply: string;
        modelUsed: string;
        fileChanges: ConversationFileDelta[];
        suggestedNextPrompts?: string[];
      }>(
        '/api/ai/progression',
        {
          instruction: instructionWithContext,
          projectName: project.name,
          namespace: project.namespace,
          targetVersion: project.targetMinecraftVersion,
          history: historyWithUser.slice(-8).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          projectFiles: textFiles,
          textureMode,
          modelId: activeModel,
          allowFallback,
        },
        controller.signal,
      );

      const changes = (response.fileChanges ?? []).map((delta) => ({
        ...delta,
        previousContent:
          delta.kind === 'text'
            ? project.files[delta.path]?.kind === 'text'
              ? (project.files[delta.path]?.content ?? '')
              : '(arquivo novo)'
            : undefined,
      }));
      const shouldApplyNow = autoApply && changes.length > 0;

      const assistantMessage: ConversationMessage = {
        id: generateUuid(),
        role: 'assistant',
        content: response.reply,
        modelUsed: response.modelUsed,
        createdAt: Date.now(),
        changes,
        suggestedNextPrompts: response.suggestedNextPrompts ?? [],
        applied: shouldApplyNow,
      };

      const updatedHistory = [...historyWithUser, assistantMessage];

      if (shouldApplyNow) {
        onApplyProgressionChanges(
          changes,
          updatedHistory,
          `Progressão IA: ${(rawInstruction || 'Atualização').slice(0, 48)}`,
        );
      } else {
        onSaveConversationHistory(updatedHistory);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao processar atualização na conversa.');
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  };

  const handleApplyMessageChanges = (messageId: string) => {
    const target = history.find((m) => m.id === messageId);
    if (!target || !target.changes || target.changes.length === 0) return;
    const enrichedChanges = target.changes.map((delta) => ({
      ...delta,
      previousContent:
        delta.previousContent !== undefined
          ? delta.previousContent
          : delta.kind === 'text'
            ? project.files[delta.path]?.kind === 'text'
              ? (project.files[delta.path]?.content ?? '')
              : '(arquivo novo)'
            : undefined,
    }));
    const updatedHistory = history.map((m) =>
      m.id === messageId ? { ...m, changes: enrichedChanges, applied: true } : m,
    );
    onApplyProgressionChanges(
      enrichedChanges,
      updatedHistory,
      `Progressão IA: ${target.content.slice(0, 48)}`,
    );
  };

  const handleConfirmClearHistory = () => {
    onSaveConversationHistory([]);
    setConfirmClear(false);
  };

  return (
    <div className="space-y-4">
      {/* Header Bar for Progression Mode */}
      <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Progressão de Conversa · {project.name}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Namespace: <span className="font-mono text-slate-300">{project.namespace}</span></span>
              <span aria-hidden="true">·</span>
              <span>Bedrock <span className="font-mono text-slate-300">{project.targetMinecraftVersion}</span></span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{Object.keys(project.files).length} arquivos no mod</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenModelSelector}
              className="flex min-h-[38px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#0E131C] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/50"
            >
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-mono">{activeModel}</span>
            </button>

            <button
              type="button"
              onClick={onNavigateToExport}
              className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638]"
            >
              <span>Exportar Mod</span>
            </button>

            {history.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                aria-label="Limpar histórico de conversa"
                className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#0E131C] px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Limpar conversa</span>
              </button>
            )}
          </div>
        </div>

        {confirmClear && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs animate-fade-in">
            <span className="text-rose-200">
              Deseja limpar o histórico desta conversa? Os arquivos já aplicados no mod serão mantidos.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-3 py-1 font-medium text-slate-300 hover:bg-[#1E2638]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmClearHistory}
                className="min-h-[34px] rounded bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-500"
              >
                Confirmar limpeza
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Conversation Timeline */}
      <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:p-5">
        {history.length === 0 ? (
          <div className="py-8 text-center animate-fade-in">
            <MessageSquarePlus className="mx-auto h-8 w-8 text-emerald-400" />
            <h3 className="mt-3 text-sm font-semibold text-slate-100">
              Continue evoluindo seu mod por conversa
            </h3>
            <p className="mx-auto mt-1 max-w-xl text-xs leading-relaxed text-slate-400">
              Peça novos itens, blocos, criaturas, receitas, animações, scripts em @minecraft/server ou ajustes de balanceamento. Todas as alterações geram backup automático no histórico do projeto.
            </p>
          </div>
        ) : (
          <div className="max-h-[520px] space-y-5 overflow-y-auto pr-1">
            {history.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg border p-4 animate-slide-up ${
                  msg.role === 'user'
                    ? 'ml-auto max-w-3xl border-emerald-500/30 bg-emerald-500/5'
                    : 'mr-auto max-w-4xl border-[#232B3B] bg-[#0E131C]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-200">
                    {msg.role === 'user' ? 'Você' : 'Estúdio IA'}
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500">
                    {msg.modelUsed && (
                      <>
                        <span className="text-sky-400">{msg.modelUsed}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="tabular-nums">
                      {new Date(msg.createdAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                {msg.role === 'assistant' ? (
                  <div className="mt-2">
                    <MarkdownContent content={msg.content} />
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                    {msg.content}
                  </p>
                )}

                {msg.role === 'user' && msg.attachments && msg.attachments.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-emerald-500/20 pt-2">
                    {msg.attachments.map((att) => {
                      const badge = getAttachmentBadgeInfo(att.name);
                      return (
                        <span
                          key={att.id}
                          className="inline-flex items-center gap-1.5 rounded border border-[#232B3B] bg-[#0E131C] px-2.5 py-1 text-[11px] text-slate-300"
                        >
                          <Paperclip className="h-3 w-3 text-emerald-400" />
                          <span className="font-mono text-slate-200">{att.name}</span>
                          <span className="text-[10px] text-slate-500">
                            ({formatAttachmentSize(att.size)})
                          </span>
                          <span className="rounded bg-[#171D2B] px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-400">
                            {badge.category}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                )}

                {msg.role === 'assistant' && msg.changes && msg.changes.length > 0 && (
                  <div className="mt-4 border-t border-[#232B3B] pt-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-300 tabular-nums">
                        Arquivos alterados ({msg.changes.length})
                      </span>

                      {msg.applied ? (
                        <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Aplicado ao projeto
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleApplyMessageChanges(msg.id)}
                          className="flex min-h-[34px] items-center gap-1.5 rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          <FilePlus2 className="h-3.5 w-3.5" />
                          <span>Aplicar alterações ao mod</span>
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-[#232B3B]">
                      {msg.changes.map((delta) => (
                        <div
                          key={delta.path}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <span className="truncate font-mono text-xs font-medium text-slate-200">
                                {delta.path}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                ·{' '}
                                {delta.action === 'create'
                                  ? 'Novo arquivo'
                                  : delta.action === 'delete'
                                    ? 'Removido'
                                    : 'Atualizado'}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400">{delta.explanation}</p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {delta.kind === 'binary' && delta.binaryBase64 ? (
                              <img
                                src={`data:image/png;base64,${delta.binaryBase64}`}
                                alt={delta.path}
                                className="h-8 w-8 rounded border border-[#232B3B] alpha-checkerboard object-contain"
                                style={{ imageRendering: 'pixelated' }}
                              />
                            ) : (
                              delta.action !== 'delete' &&
                              delta.content && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDiffTarget({
                                      path: delta.path,
                                      before:
                                        delta.previousContent ??
                                        (msg.applied
                                          ? '(versão anterior já aplicada)'
                                          : (project.files[delta.path]?.content ?? '(arquivo novo)')),
                                      after: delta.content ?? '',
                                      onConfirm: () => setDiffTarget(null),
                                    })
                                  }
                                  className="flex min-h-[34px] items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 py-1 text-xs text-slate-300 hover:bg-[#1E2638]"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  <span>Comparar</span>
                                </button>
                              )
                            )}

                            {delta.action !== 'delete' && project.files[delta.path] && (
                              <button
                                type="button"
                                onClick={() => onOpenFileInCodeLab(delta.path)}
                                className="flex min-h-[34px] items-center gap-1 rounded border border-[#232B3B] bg-[#171D2B] px-2.5 py-1 text-xs text-slate-300 hover:bg-[#1E2638]"
                              >
                                <Code2 className="h-3.5 w-3.5" />
                                <span>Código</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="mr-auto flex max-w-md items-center gap-3 rounded-lg border border-[#232B3B] bg-[#0E131C] p-4 text-xs text-slate-300 animate-fade-in">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                <span>Processando atualização do mod via {activeModel}...</span>
              </div>
            )}
            <div ref={endOfThreadRef} />
          </div>
        )}

        {/* Quick Next Prompts */}
        <div className="mt-4 border-t border-[#232B3B] pt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            <span>Sugestões para o que estamos conversando:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {quickSuggestions.map((sug, idx) => (
              <button
                key={idx}
                type="button"
                disabled={sending}
                onClick={() => {
                  setInput(sug);
                  composerRef.current?.focus();
                }}
                className="min-h-[36px] rounded-md border border-[#232B3B] bg-[#0E131C] px-3 py-1.5 text-left text-xs text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
              >
                {sug}
              </button>
            ))}
          </div>
        </div>

        {/* Composer */}
        <div className="mt-4 space-y-3 border-t border-[#232B3B] pt-4">
          <div>
            <label htmlFor="progression-input" className="block text-xs font-medium text-slate-300">
              O que você quer atualizar ou adicionar agora no jogo?
            </label>
            <textarea
              ref={composerRef}
              id="progression-input"
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Ex: Adicione uma espada de rubi que causa 10 de dano e dê receita com 2 rubis e 1 graveto, ou aumente a velocidade da criatura na água..."
              className="mt-1.5 w-full rounded-md border border-[#232B3B] bg-[#0B0E14] p-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Gerenciador de Anexo de Arquivos (Abre Gerenciador nativo, nunca galeria de fotos) */}
          <FileAttachmentManager
            attachments={attachments}
            onAddAttachments={handleAddAttachments}
            onRemoveAttachment={handleRemoveAttachment}
            onClearAllAttachments={handleClearAllAttachments}
            onImportToProject={handleImportAttachmentToProject}
          />

          {attachmentNotice && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300 animate-fade-in">
              {attachmentNotice}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 animate-fade-in"
            >
              <span className="min-w-0 flex-1">{errorMsg}</span>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {onQuickSelectModel &&
                  activeModel !== 'gemini-3-8-flash' &&
                  !errorMsg.includes('Recarregue a página') && (
                    <button
                      type="button"
                      onClick={() => {
                        onQuickSelectModel('gemini-3-8-flash');
                        setErrorMsg(null);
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={autoApply}
                onChange={(e) => setAutoApply(e.target.checked)}
                className="h-4 w-4 rounded border-[#232B3B] bg-[#0B0E14] accent-emerald-500"
              />
              <span>Aplicar alterações automaticamente no mod (com backup)</span>
            </label>

            <div className="flex items-center gap-2">
              {sending && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="flex min-h-[42px] items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>Cancelar</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleSend()}
                disabled={sending || (!input.trim() && attachments.length === 0)}
                className="flex min-h-[42px] items-center gap-2 rounded-md bg-emerald-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>{sending ? 'Atualizando mod...' : 'Enviar Atualização'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {diffTarget && (
        <DiffPreviewModal
          title="Comparação da Atualização no Arquivo"
          filePath={diffTarget.path}
          beforeContent={diffTarget.before}
          afterContent={diffTarget.after}
          confirmLabel="Fechar visualização"
          onConfirm={() => setDiffTarget(null)}
          onCancel={() => setDiffTarget(null)}
        />
      )}
    </div>
  );
};
