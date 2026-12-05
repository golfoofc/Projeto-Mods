import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Database,
  FolderPlus,
  History,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { BrowserCreationHistoryEntry } from '../types/addon';
import { filterBrowserMemoryHistory } from '../utils/browserMemoryHistory';
import { CustomSelect } from './common/CustomSelect';

interface MemoryHistoryPanelProps {
  entries: BrowserCreationHistoryEntry[];
  activeProjectId: string | null;
  onApplyToActiveProject: (entry: BrowserCreationHistoryEntry) => void;
  onCreateProjectFromEntry: (entry: BrowserCreationHistoryEntry) => void;
  onContinueInProgression: (entry: BrowserCreationHistoryEntry) => void;
  onRemoveEntry: (entryId: string) => void;
  onClearAll: () => void;
  onStartNewCreation?: () => void;
}

export const MemoryHistoryPanel: React.FC<MemoryHistoryPanelProps> = ({
  entries,
  activeProjectId,
  onApplyToActiveProject,
  onCreateProjectFromEntry,
  onContinueInProgression,
  onRemoveEntry,
  onClearAll,
  onStartNewCreation,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | BrowserCreationHistoryEntry['status']
  >('all');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const filtered = useMemo(
    () => filterBrowserMemoryHistory(entries, query, statusFilter),
    [entries, query, statusFilter],
  );

  const formatStatusLabel = (status: BrowserCreationHistoryEntry['status']): string => {
    if (status === 'completed') return 'Concluído';
    if (status === 'running') return 'Em segundo plano';
    if (status === 'cancelled') return 'Cancelado';
    return 'Erro';
  };

  const formatStatusColor = (status: BrowserCreationHistoryEntry['status']): string => {
    if (status === 'completed') return 'text-emerald-400';
    if (status === 'running') return 'text-sky-400';
    if (status === 'cancelled') return 'text-amber-400';
    return 'text-rose-400';
  };

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">
                Histórico da Sessão (Memória do Navegador)
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Armazenado exclusivamente na memória RAM/sessão do navegador (sem Firebase). Permite restaurar criações, abrir projetos isolados ou retomar na Progressão de Conversa.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {entries.length} registro(s) em memória
            </span>
            {entries.length > 0 && !confirmClearAll && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#0E131C] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-rose-300 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Limpar memória</span>
              </button>
            )}
          </div>
        </div>

        {confirmClearAll && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs animate-fade-in">
            <span className="text-rose-200">
              Confirmar limpeza do histórico em memória desta sessão? Projetos já salvos no estúdio continuam intactos.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="min-h-[34px] rounded border border-[#232B3B] bg-[#171D2B] px-3 py-1 text-slate-300 hover:bg-[#1E2638]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  setConfirmClearAll(false);
                  setFeedbackMsg('Histórico em memória limpo.');
                }}
                className="min-h-[34px] rounded bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-500"
              >
                Limpar tudo
              </button>
            </div>
          </div>
        )}

        {feedbackMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300 animate-fade-in">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por pedido, nome do mod, modelo ou namespace..."
              aria-label="Buscar no histórico em memória"
              className="w-full rounded-md border border-[#232B3B] bg-[#0B0E14] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="w-48">
            <CustomSelect
              ariaLabel="Filtrar por status do histórico"
              value={statusFilter}
              onChange={(val) =>
                setStatusFilter(val as 'all' | BrowserCreationHistoryEntry['status'])
              }
              options={[
                { value: 'all', label: 'Todos os status' },
                { value: 'completed', label: 'Concluídos' },
                { value: 'running', label: 'Em andamento' },
                { value: 'error', label: 'Com erro' },
                { value: 'cancelled', label: 'Cancelados' },
              ]}
            />
          </div>
        </div>
      </section>

      {filtered.length === 0 ? (
        <section className="rounded-lg border border-[#232B3B] bg-[#121722] p-8 text-center animate-scale-up">
          <History className="mx-auto h-8 w-8 text-slate-500" />
          <h3 className="mt-3 text-sm font-semibold text-slate-200">
            {entries.length === 0
              ? 'Nenhuma criação registrada na memória ainda'
              : 'Nenhum registro corresponde ao filtro'}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            Toda geração iniciada no Criador com IA ou atualização pela Progressão de Conversa fica registrada automaticamente aqui na memória do navegador.
          </p>
          {entries.length === 0 && onStartNewCreation && (
            <button
              type="button"
              onClick={onStartNewCreation}
              className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <span>Criar Primeiro Mod</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </section>
      ) : (
        <div className="space-y-3 animate-fade-in">
          {filtered.map((entry) => {
            const texturePreviews = Object.values(entry.files)
              .filter((f) => f.kind === 'binary' && f.binaryBase64 && f.path.endsWith('.png'))
              .slice(0, 4);

            return (
              <article
                key={entry.id}
                className="rounded-lg border border-[#232B3B] bg-[#121722] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <h3 className="text-sm font-semibold text-slate-100">{entry.projectName}</h3>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className={`font-medium ${formatStatusColor(entry.status)}`}>
                        {formatStatusLabel(entry.status)}
                      </span>
                      <span aria-hidden="true" className="text-slate-600">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {entry.mode === 'progression'
                          ? 'Progressão de Conversa'
                          : entry.mode === 'component'
                            ? 'Componente'
                            : 'Projeto Completo'}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                      <span>{entry.namespace}</span>
                      <span aria-hidden="true">·</span>
                      <span>Bedrock {entry.targetVersion}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-sky-400">{entry.modelUsed}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.fileCount} arquivo(s)</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {new Date(entry.createdAt).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>

                    <p className="mt-2.5 text-xs leading-relaxed text-slate-200">
                      <span className="font-medium text-slate-400">Pedido: </span>
                      {entry.prompt}
                    </p>

                    {entry.summary && (
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">{entry.summary}</p>
                    )}

                    {entry.errorMessage && (
                      <p className="mt-1 text-xs text-rose-400">{entry.errorMessage}</p>
                    )}
                  </div>

                  {texturePreviews.length > 0 && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {texturePreviews.map((tex) => (
                        <img
                          key={tex.path}
                          src={`data:image/png;base64,${tex.binaryBase64}`}
                          alt={tex.path}
                          title={tex.path}
                          className="h-11 w-11 rounded border border-[#232B3B] alpha-checkerboard object-contain"
                          style={{ imageRendering: 'pixelated' }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {entry.fileCount > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#232B3B] pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        onContinueInProgression(entry);
                        setFeedbackMsg(
                          `Mod "${entry.projectName}" carregado na Progressão de Conversa.`,
                        );
                      }}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      <span>Continuar na Progressão</span>
                    </button>

                    <button
                      type="button"
                      disabled={!activeProjectId}
                      onClick={() => {
                        onApplyToActiveProject(entry);
                        setFeedbackMsg(
                          `${entry.fileCount} arquivo(s) de "${entry.projectName}" aplicados ao projeto ativo.`,
                        );
                      }}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1E2638] disabled:opacity-40 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Aplicar no Projeto Ativo</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onCreateProjectFromEntry(entry);
                        setFeedbackMsg(`Novo projeto criado a partir de "${entry.projectName}".`);
                      }}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-[#1E2638] whitespace-nowrap"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      <span>Abrir como Novo Projeto</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveEntry(entry.id)}
                      aria-label={`Remover registro ${entry.projectName}`}
                      className="ml-auto flex min-h-[36px] items-center gap-1 rounded-md border border-[#232B3B] bg-[#0E131C] px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Remover</span>
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
