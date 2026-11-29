import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { DolphinIcon } from './DolphinIcon.tsx';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  compact?: boolean;
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const rawMsg = error instanceof Error ? error.message : 'Ocorreu uma falha inesperada na interface.';
    return {
      hasError: true,
      message: rawMsg.startsWith('{')
        ? 'Não foi possível carregar este painel no momento. Tente novamente.'
        : rawMsg,
    };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '' });
    }
  }

  componentDidCatch(error: unknown) {
    console.warn('[Mods Golfo UI Recovery]', error instanceof Error ? error.message : String(error));
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.compact) {
      return (
        <div
          role="alert"
          className="flex min-h-[280px] flex-col items-center justify-center gap-4 rounded-xl border border-amber-500/30 bg-[#121722] p-6 text-center animate-fade-in"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="max-w-md space-y-1.5">
            <h2 className="text-sm font-bold text-slate-100">
              {this.props.fallbackTitle || 'Este módulo precisou ser reiniciado'}
            </h2>
            <p className="text-xs leading-relaxed text-slate-400">
              {this.state.message || 'Ocorreu um problema temporário ao renderizar esta seção.'}
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="btn-interactive inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Tentar Novamente</span>
          </button>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D14] p-4 text-slate-100 animate-fade-in">
        <div className="w-full max-w-md space-y-5 rounded-2xl border border-sky-500/30 bg-[#121722] p-6 text-center shadow-2xl animate-scale-up">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-500/40 bg-sky-500/15 text-sky-400">
            <DolphinIcon className="h-7 w-7 text-sky-400" />
          </div>
          <div className="space-y-2">
            <h1 className="text-lg font-bold text-slate-100">
              {this.props.fallbackTitle || 'Recuperação do Mods Golfo'}
            </h1>
            <p className="text-xs leading-relaxed text-slate-400">
              {this.state.message ||
                'Ocorreu uma falha temporária na tela. Seus projetos locais continuam salvos com segurança.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="btn-interactive inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#2A3549] bg-[#171D2B] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1E2638]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Tentar Novamente</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="btn-interactive inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Recarregar Estúdio</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
