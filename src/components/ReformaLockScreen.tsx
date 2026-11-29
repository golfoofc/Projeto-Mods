import React from 'react';
import {
  CheckCircle2,
  Hammer,
  KeyRound,
  LogOut,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { ReformaState } from '../services/firebase.ts';
import type { ServerReformaStatus } from '../services/golfoClient.ts';
import { DolphinIcon } from './DolphinIcon.tsx';

interface ReformaLockScreenProps {
  title: string;
  reason: string;
  plannedChangesSummary?: string;
  estimatedEndAt?: string;
  onOpenGolfoAccess: () => void;
  onSignOut: () => void;
}

export const ReformaLockScreen: React.FC<ReformaLockScreenProps> = ({
  title,
  reason,
  plannedChangesSummary,
  estimatedEndAt,
  onOpenGolfoAccess,
  onSignOut,
}) => {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#090D14] p-4 text-slate-100 overflow-y-auto animate-fade-in">
      <div className="pointer-events-none absolute -top-32 -left-32 h-96 w-96 rounded-full bg-amber-500/15 blur-[130px]" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-sky-500/15 blur-[130px]" />

      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-amber-500/40 bg-[#121722]/95 p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6 animate-scale-up">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="relative flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-500/50 bg-amber-500/15 text-amber-300 shadow-lg shadow-amber-500/10">
            <Wrench className="h-8 w-8 animate-pulse" />
            <div className="absolute -bottom-1.5 -right-1.5 flex h-6 w-6 items-center justify-center rounded-lg border border-sky-500/50 bg-[#0B0E14] text-sky-400">
              <DolphinIcon className="h-3.5 w-3.5" />
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Hammer className="h-3.5 w-3.5" />
            <span>Plataforma em Reforma</span>
          </div>

          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
            {title || 'Mods Golfo em Reforma'}
          </h1>
          <p className="text-xs leading-relaxed text-slate-300 max-w-md">
            {reason ||
              'Estamos realizando melhorias e ajustes importantes no sistema. Todos os seus projetos locais estão preservados e o acesso voltará automaticamente assim que a reforma for concluída.'}
          </p>
        </div>

        {plannedChangesSummary && plannedChangesSummary.trim() && (
          <div className="rounded-xl border border-[#232B3B] bg-[#0B0E14] p-4 space-y-2 text-left">
            <div className="flex items-center gap-1.5 text-xs font-bold text-sky-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>O que está sendo trabalhado nesta reforma:</span>
            </div>
            <p className="whitespace-pre-line text-xs leading-relaxed text-slate-300">
              {plannedChangesSummary}
            </p>
          </div>
        )}

        {estimatedEndAt && estimatedEndAt.trim() && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3.5 py-2 text-center text-xs text-amber-200">
            Previsão informada pelo desenvolvedor:{' '}
            <span className="font-mono font-semibold">{estimatedEndAt}</span>
          </div>
        )}

        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3 text-[11px] leading-relaxed text-slate-400 flex items-start gap-2.5">
          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
          <span>
            O uso da plataforma fica temporariamente bloqueado para todos os usuários enquanto a equipe finaliza a reforma. Assim que concluída, esta tela desaparecerá automaticamente com as novidades aplicadas.
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#232B3B] pt-4">
          <button
            type="button"
            onClick={onSignOut}
            className="btn-interactive inline-flex items-center gap-1.5 rounded-lg border border-[#232B3B] bg-[#0B0E14] px-3 py-2 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sair / Trocar Conta</span>
          </button>

          <button
            type="button"
            onClick={onOpenGolfoAccess}
            className="btn-interactive inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Área Golfo (Desenvolvedor)</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface ReformaCompletedNoticeProps {
  reforma: ReformaState | ServerReformaStatus;
  onDismiss: () => void;
}

export const ReformaCompletedNoticeModal: React.FC<ReformaCompletedNoticeProps> = ({
  reforma,
  onDismiss,
}) => {
  const changelog =
    reforma.lastReleasedChangelog?.trim() ||
    reforma.plannedChangesSummary?.trim() ||
    'Melhorias e correções foram aplicadas na plataforma.';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Novidades da Reforma Aplicada"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#090D14]/85 p-4 backdrop-blur-md animate-fade-in"
    >
      <div className="w-full max-w-md rounded-2xl border border-emerald-500/40 bg-[#121722] p-6 shadow-2xl space-y-4 animate-scale-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Reforma #{reforma.revisionNumber} Concluída
              </span>
              <h2 className="text-base font-bold text-slate-100">
                {reforma.title || 'Mudanças Implementadas!'}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Fechar aviso"
            className="rounded-lg p-1 text-slate-400 hover:bg-[#1B2232] hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-xl border border-[#232B3B] bg-[#0B0E14] p-4 space-y-2">
          <div className="text-xs font-semibold text-sky-300">
            O que mudou para você após a reforma:
          </div>
          <p className="whitespace-pre-line text-xs leading-relaxed text-slate-200">
            {changelog}
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="btn-interactive w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
        >
          Continuar usando o Mods Golfo
        </button>
      </div>
    </div>
  );
};
