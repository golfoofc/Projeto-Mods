import React from 'react';
import { Check, X } from 'lucide-react';

interface DiffPreviewModalProps {
  title: string;
  subtitle?: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const DiffPreviewModal: React.FC<DiffPreviewModalProps> = ({
  title,
  subtitle,
  filePath,
  beforeContent,
  afterContent,
  confirmLabel = 'Aplicar alteração',
  onConfirm,
  onCancel,
}) => {
  const beforeLines = beforeContent.split('\n');
  const afterLines = afterContent.split('\n');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-6 animate-fade-in"
    >
      <div className="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[#232B3B] bg-[#121722] text-slate-100 shadow-2xl animate-scale-up">
        <div className="flex items-start justify-between gap-4 border-b border-[#232B3B] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-100">{title}</h2>
            <p className="mt-1 truncate font-mono text-xs text-slate-400">
              {filePath}
              {subtitle ? ` · ${subtitle}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar comparação"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-md border border-[#232B3B] text-slate-400 transition-colors hover:bg-[#1B2232] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#232B3B] overflow-auto md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="flex flex-col">
            <div className="border-b border-[#232B3B] bg-[#0F141E] px-4 py-2 text-xs font-medium text-rose-300">
              Versão anterior ({beforeLines.length} linhas)
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-300">
              {beforeContent}
            </pre>
          </div>
          <div className="flex flex-col">
            <div className="border-b border-[#232B3B] bg-[#0F141E] px-4 py-2 text-xs font-medium text-emerald-300">
              Nova versão proposta ({afterLines.length} linhas)
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-emerald-100">
              {afterContent}
            </pre>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#232B3B] px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-md border border-[#232B3B] bg-[#171D2B] px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1E2638]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex min-h-[40px] items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <Check className="h-4 w-4" />
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
