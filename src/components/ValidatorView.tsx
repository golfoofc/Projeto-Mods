import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wand2,
  Wrench,
} from 'lucide-react';
import type {
  AddonProject,
  AutoFixProposal,
  ProjectFile,
  ValidationIssue,
  ValidationSeverity,
} from '../types/addon';
import {
  applyAutoFixToFiles,
  generateAutoFixForIssue,
} from '../utils/bedrockValidator';
import { postJson } from '../utils/apiClient';
import { DiffPreviewModal } from './DiffPreviewModal';

interface ValidatorViewProps {
  project: AddonProject | null;
  activeModel?: string;
  allowFallback?: boolean;
  onRunValidation: () => void;
  onApplyAutoFixFiles: (nextFiles: Record<string, ProjectFile>, snapshotLabel: string) => void;
  onMarkAiAnalyzed: (aiIssues: ValidationIssue[]) => void;
  onOpenInCodeLab: (filePath: string, line?: number) => void;
}

export const ValidatorView: React.FC<ValidatorViewProps> = ({
  project,
  activeModel,
  allowFallback,
  onRunValidation,
  onApplyAutoFixFiles,
  onMarkAiAnalyzed,
  onOpenInCodeLab,
}) => {
  const [filterSeverity, setFilterSeverity] = useState<'all' | ValidationSeverity>('all');
  const [pendingProposal, setPendingProposal] = useState<AutoFixProposal | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);

  if (!project) {
    return (
      <div className="animate-scale-up mx-auto max-w-4xl rounded-lg border border-[#232B3B] bg-[#121722] p-8 text-center">
        <p className="text-sm text-slate-300">
          Selecione ou crie um projeto para executar verificações de estrutura, esquema e compatibilidade.
        </p>
      </div>
    );
  }

  const { validation } = project;
  const issues = validation.issues;
  const visibleIssues =
    filterSeverity === 'all' ? issues : issues.filter((i) => i.severity === filterSeverity);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warnCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;
  const autoFixable = issues.filter((i) => Boolean(i.autoFixId));

  const handleRequestFix = (issue: ValidationIssue) => {
    const proposal = generateAutoFixForIssue(project, issue);
    if (proposal) {
      setPendingProposal(proposal);
    }
  };

  const handleConfirmSingleFix = () => {
    if (!pendingProposal) return;
    const updatedFiles = applyAutoFixToFiles(project.files, pendingProposal);
    onApplyAutoFixFiles(updatedFiles, `Backup pré-correção: ${pendingProposal.filePath}`);
    setPendingProposal(null);
    setBatchStatus(`Correção aplicada em ${pendingProposal.filePath} e validação executada novamente.`);
  };

  const handleFixAllDeterministic = () => {
    let workingFiles = { ...project.files };
    let applied = 0;
    for (const issue of autoFixable) {
      const tempProj: AddonProject = { ...project, files: workingFiles };
      const prop = generateAutoFixForIssue(tempProj, issue);
      if (prop) {
        workingFiles = applyAutoFixToFiles(workingFiles, prop);
        applied++;
      }
    }
    if (applied > 0) {
      onApplyAutoFixFiles(workingFiles, `Backup pré-correção em lote (${applied} ajustes)`);
      setBatchStatus(`${applied} correção(ões) automática(s) aplicada(s) com backup salvo e validação atualizada.`);
    }
  };

  const handleAiDeepValidation = async () => {
    setAiLoading(true);
    setAiError(null);
    setAiSummary(null);
    try {
      const filesSummary = Object.values(project.files)
        .filter((f) => f.kind === 'text')
        .map((f) => ({ path: f.path, content: f.content ?? '' }));
      const data = await postJson<{
        summary: string;
        issues?: Array<{
          category: ValidationIssue['category'];
          severity: ValidationSeverity;
          filePath: string;
          message: string;
          suggestedFix?: string;
        }>;
      }>('/api/ai/validate-optimize', {
        projectName: project.name,
        targetVersion: project.targetMinecraftVersion,
        filesSummary,
        deterministicIssues: issues.map((i) => ({
          filePath: i.filePath,
          severity: i.severity,
          message: i.message,
        })),
        modelId: activeModel,
        allowFallback,
      });
      const aiIssues: ValidationIssue[] = (data.issues ?? []).map(
        (item, idx) => ({
          id: `ai-val-${Date.now()}-${idx}`,
          category: item.category || 'compatibility',
          severity: item.severity || 'info',
          filePath: item.filePath || 'project.json',
          message: item.message,
          suggestedFix: item.suggestedFix,
          source: 'ai' as const,
        }),
      );
      setAiSummary(data.summary);
      onMarkAiAnalyzed(aiIssues);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erro na análise com IA.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232B3B] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-100">
            Validador e Correção Assistida
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Verificação determinística de estrutura, sintaxe JSON, UUIDs, manifests, referências de recursos, scripts e compatibilidade Bedrock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRunValidation}
            className="btn-interactive flex min-h-[40px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Executar Validação</span>
          </button>
          <button
            type="button"
            onClick={handleAiDeepValidation}
            disabled={aiLoading}
            className="btn-interactive flex min-h-[40px] items-center gap-2 rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-2 text-xs font-medium text-sky-300 hover:bg-[#1E2638] disabled:opacity-50"
          >
            {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
            <span>Análise Complementar por IA</span>
          </button>
          {autoFixable.length > 0 && (
            <button
              type="button"
              onClick={handleFixAllDeterministic}
              className="btn-interactive flex min-h-[40px] items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>Corrigir {autoFixable.length} Automáticos</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit Distinction of Validation Levels */}
      <section className="stagger-children grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Estruturalmente válido</div>
          <div className="mt-1.5 flex items-center gap-2 text-sm font-semibold">
            {validation.structurallyValid ? (
              <>
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-400">Sim</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 text-rose-400" />
                <span className="text-rose-400">Não ({errorCount} erros)</span>
              </>
            )}
          </div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Validado por esquema JSON</div>
          <div className="mt-1.5 flex items-center gap-2 text-sm font-semibold">
            {validation.schemaValidated ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-400">Sim</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 text-rose-400" />
                <span className="text-rose-400">Falhas de JSON/Manifest</span>
              </>
            )}
          </div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Analisado por IA</div>
          <div className="mt-1.5 text-sm font-semibold text-slate-200">
            {validation.aiAnalyzed ? 'Sim (análise complementar)' : 'Não executado'}
          </div>
        </div>

        <div className="card-interactive rounded-lg border border-[#232B3B] bg-[#121722] p-4">
          <div className="text-xs text-slate-400">Testado no Minecraft real</div>
          <div className="mt-1.5 text-sm font-semibold text-amber-300">
            Não — apenas validação estática
          </div>
        </div>
      </section>

      {batchStatus && (
        <div className="animate-slide-up rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {batchStatus}
        </div>
      )}
      {aiSummary && (
        <div className="animate-slide-up rounded-md border border-sky-500/40 bg-sky-500/10 p-3 text-xs text-sky-200">
          <strong>Resumo da IA Validadora:</strong> {aiSummary}
        </div>
      )}
      {aiError && (
        <div role="alert" className="animate-slide-up rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {aiError}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5 rounded-md border border-[#232B3B] bg-[#121722] p-1">
          {(
            [
              { id: 'all', label: `Todos (${issues.length})` },
              { id: 'error', label: `Erros (${errorCount})` },
              { id: 'warning', label: `Avisos (${warnCount})` },
              { id: 'info', label: `Informações (${infoCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterSeverity(f.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium tabular-nums ${
                filterSeverity === f.id
                  ? 'bg-[#1B2333] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {validation.lastRunAt && (
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            Última verificação: {new Date(validation.lastRunAt).toLocaleTimeString('pt-BR')}
          </span>
        )}
      </div>

      {/* Issues List */}
      {visibleIssues.length === 0 ? (
        <div className="rounded-lg border border-emerald-500/30 bg-[#121722] p-8 text-center animate-fade-in">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
          <p className="mt-2 text-sm font-medium text-slate-200">
            Nenhum problema encontrado neste filtro.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            A estrutura estática, manifests, UUIDs e referências verificadas estão consistentes.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#232B3B] rounded-lg border border-[#232B3B] bg-[#121722]">
          {visibleIssues.map((issue) => (
            <div key={issue.id} className="flex flex-col justify-between gap-3 p-4 transition-colors hover:bg-[#171D2B]/40 sm:flex-row sm:items-start">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {issue.severity === 'error' ? (
                    <span className="flex items-center gap-1 font-semibold text-rose-400">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Erro
                    </span>
                  ) : issue.severity === 'warning' ? (
                    <span className="flex items-center gap-1 font-semibold text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Aviso
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 font-semibold text-sky-400">
                      <Info className="h-3.5 w-3.5" />
                      Informação
                    </span>
                  )}
                  <span className="text-slate-500">·</span>
                  <span className="font-mono text-slate-400">{issue.category}</span>
                  <span className="text-slate-500">·</span>
                  <span className="font-mono text-slate-300">
                    {issue.filePath}
                    {issue.line ? `:${issue.line}${issue.column ? `:${issue.column}` : ''}` : ''}
                  </span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-500">
                    {issue.source === 'ai' ? 'Análise IA' : 'Validador Determinístico'}
                  </span>
                </div>

                <p className="text-sm text-slate-100">{issue.message}</p>
                {issue.suggestedFix && (
                  <p className="text-xs text-emerald-300/90">
                    Correção sugerida: {issue.suggestedFix}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {project.files[issue.filePath] && (
                  <button
                    type="button"
                    onClick={() => onOpenInCodeLab(issue.filePath, issue.line)}
                    className="btn-interactive flex min-h-[36px] items-center gap-1.5 rounded border border-[#232B3B] bg-[#171D2B] px-3 py-1 text-xs text-slate-200 hover:bg-[#1E2638]"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>Abrir Arquivo</span>
                  </button>
                )}
                {issue.autoFixId && (
                  <button
                    type="button"
                    onClick={() => handleRequestFix(issue)}
                    className="btn-interactive flex min-h-[36px] items-center gap-1.5 rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <Wrench className="h-3.5 w-3.5" />
                    <span>Aplicar Correção</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {pendingProposal && (
        <DiffPreviewModal
          title="Aprovação de Correção Automática"
          subtitle="Um backup automático será criado antes da aplicação"
          filePath={pendingProposal.filePath}
          beforeContent={pendingProposal.beforeContent}
          afterContent={pendingProposal.afterContent}
          confirmLabel="Aprovar e Revalidar"
          onConfirm={handleConfirmSingleFix}
          onCancel={() => setPendingProposal(null)}
        />
      )}
    </div>
  );
};
