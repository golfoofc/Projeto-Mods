import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldBan,
  Sparkles,
  Wand2,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { DolphinIcon } from './DolphinIcon.tsx';
import { TurnstileWidget } from './TurnstileWidget.tsx';

function formatRemainingDuration(untilMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins.toString().padStart(2, '0')}m ${secs.toString().padStart(2, '0')}s`;
}

export const WelcomeLoginScreen: React.FC = () => {
  const {
    signIn,
    suspendedInfo,
    clearSuspensionState,
    refreshSuspensionStatus,
    unlockSuspendedWithGolfoCode,
    error,
    clearError,
  } = useAuth();
  const [loggingIn, setLoggingIn] = useState(false);
  const [checkingRelease, setCheckingRelease] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [showDevUnlock, setShowDevUnlock] = useState(false);
  const [devCode, setDevCode] = useState('');
  const [showDevCode, setShowDevCode] = useState(false);
  const [devUnlocking, setDevUnlocking] = useState(false);
  const [devUnlockSuccess, setDevUnlockSuccess] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  useEffect(() => {
    if (!suspendedInfo) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (
        !suspendedInfo.permanent &&
        typeof suspendedInfo.untilMs === 'number' &&
        current >= suspendedInfo.untilMs
      ) {
        clearSuspensionState();
      }
    }, 1000);

    // Verifica periodicamente no servidor se o desenvolvedor retirou o banimento/castigo
    const releasePoll = window.setInterval(() => {
      void refreshSuspensionStatus().then((stillBanned) => {
        if (!stillBanned) {
          setDevUnlockSuccess('O desenvolvedor retirou o bloqueio! Você já pode entrar novamente.');
        }
      });
    }, 10000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(releasePoll);
    };
  }, [clearSuspensionState, refreshSuspensionStatus, suspendedInfo]);

  const handleLogin = async () => {
    if (!turnstileToken) {
      setLocalError('Conclua a verificação Cloudflare Turnstile antes de entrar com sua conta Google.');
      return;
    }
    setLoggingIn(true);
    setLocalError(null);
    clearError();
    try {
      await signIn(turnstileToken);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Falha ao autenticar com o Google.');
    } finally {
      setLoggingIn(false);
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
    }
  };

  const handleCheckRelease = async () => {
    setCheckingRelease(true);
    setLocalError(null);
    try {
      const stillBanned = await refreshSuspensionStatus();
      if (!stillBanned) {
        setDevUnlockSuccess('Bloqueio liberado pelo desenvolvedor! Clique abaixo para entrar.');
      } else {
        setLocalError('O bloqueio continua ativo até que o desenvolvedor o retire.');
      }
    } finally {
      setCheckingRelease(false);
    }
  };

  const handleDevUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = devCode.trim();
    if (!clean) return;
    setDevUnlocking(true);
    setLocalError(null);
    setDevUnlockSuccess(null);
    try {
      const res = await unlockSuspendedWithGolfoCode(clean);
      setDevCode('');
      if (!res.success) {
        setLocalError(res.error || 'Código incorreto.');
      } else {
        setShowDevUnlock(false);
        setDevUnlockSuccess(
          'Código do desenvolvedor confirmado! Clique abaixo em "Logar no Aplicativo com Google" para entrar.',
        );
      }
    } finally {
      setDevUnlocking(false);
    }
  };

  const errorMessage = localError || error;
  const activeSuspension =
    suspendedInfo &&
    (suspendedInfo.permanent ||
      (typeof suspendedInfo.untilMs === 'number' && suspendedInfo.untilMs > nowMs))
      ? suspendedInfo
      : null;

  const isDeviceOrNetworkBan = Boolean(
    activeSuspension && (activeSuspension.scope === 'device' || activeSuspension.scope === 'network'),
  );

  const banTitle = !activeSuspension
    ? ''
    : activeSuspension.scope === 'device'
      ? 'Dispositivo bloqueado pelo desenvolvedor'
      : activeSuspension.scope === 'network'
        ? 'ID de rede bloqueado pelo desenvolvedor'
        : activeSuspension.permanent
          ? 'Conta bloqueada até liberação'
          : 'Sua conta está desativada por uma hora';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090D14] p-4 text-slate-100 selection:bg-sky-500 selection:text-white overflow-y-auto">
      {/* Background animated glow effects */}
      <div className="absolute -top-32 -left-32 h-96 w-96 rounded-full bg-sky-500/15 blur-[120px] animate-pulse-glow" />
      <div
        className="absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-blue-600/15 blur-[120px] animate-pulse-glow"
        style={{ animationDelay: '2s' }}
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#232B3B] bg-[#121722]/95 p-8 shadow-2xl backdrop-blur-xl text-center space-y-6 animate-scale-up">
        <div
          className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border shadow-lg ${
            activeSuspension
              ? 'border-rose-500/50 bg-rose-500/15 text-rose-400 shadow-rose-500/15'
              : 'border-sky-500/40 bg-gradient-to-br from-sky-500/30 to-blue-600/30 text-sky-400 shadow-sky-500/15 animate-float'
          }`}
        >
          {activeSuspension ? (
            activeSuspension.scope === 'device' ? (
              <ShieldBan className="h-8 w-8 text-rose-400" />
            ) : activeSuspension.scope === 'network' ? (
              <WifiOff className="h-8 w-8 text-rose-400" />
            ) : (
              <ShieldAlert className="h-8 w-8 text-rose-400" />
            )
          ) : (
            <DolphinIcon className="h-8 w-8 text-sky-400" />
          )}
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold tracking-wider text-sky-300 uppercase animate-fade-in">
            <Sparkles className="h-3 w-3" />
            <span>Minecraft Bedrock Studio</span>
          </div>
          <h1 className="text-2xl font-black tracking-tight text-white">Mods Golfo</h1>
          <p className="text-xs leading-relaxed text-slate-400 max-w-sm mx-auto">
            Bem-vindo ao estúdio definitivo de criação de add-ons, texturas, modelos 3D, IA conversacional e trabalho em dupla.
          </p>
        </div>

        {devUnlockSuccess && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-left text-xs text-emerald-200 animate-slide-up"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>{devUnlockSuccess}</span>
          </div>
        )}

        {activeSuspension ? (
          <div
            role="alert"
            className="space-y-3 rounded-xl border border-rose-500/50 bg-rose-950/30 p-4 text-left text-xs text-rose-200 animate-slide-up"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-rose-300">{banTitle}</span>
              <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-200">
                <Clock className="h-3 w-3" />
                {activeSuspension.permanent || typeof activeSuspension.untilMs !== 'number'
                  ? 'Até liberação manual'
                  : formatRemainingDuration(activeSuspension.untilMs, nowMs)}
              </span>
            </div>

            <div className="rounded-lg border border-rose-500/30 bg-[#090D14]/70 p-3 leading-relaxed">
              <span className="font-semibold text-rose-300">Motivo: </span>
              <span>{activeSuspension.reason}</span>
            </div>

            <div className="space-y-1 text-[11px] text-rose-300/85">
              {activeSuspension.email && (
                <p>
                  Conta associada: <span className="font-mono">{activeSuspension.email}</span>
                </p>
              )}
              {activeSuspension.scope === 'network' && activeSuspension.networkLabel && (
                <p className="inline-flex items-center gap-1.5">
                  <WifiOff className="h-3 w-3" />
                  <span>
                    ID de Rede: <span className="font-mono">{activeSuspension.networkLabel}</span>
                  </span>
                </p>
              )}
              {activeSuspension.scope === 'device' && (
                <p className="flex items-start gap-1.5 text-rose-200/90">
                  <Laptop className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Este bloqueio é vinculado ao dispositivo ({activeSuspension.deviceLabel || 'Hardware/Navegador'}). Mesmo usando VPN ou trocando de conta Google, o acesso só volta quando o desenvolvedor retirar o banimento.
                  </span>
                </p>
              )}
            </div>

            <div className="border-t border-rose-500/25 pt-2.5 flex flex-col gap-2">
              <button
                type="button"
                disabled={checkingRelease}
                onClick={handleCheckRelease}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/20 disabled:opacity-50"
              >
                {checkingRelease ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Verificar se o bloqueio já foi retirado</span>
              </button>

              {!showDevUnlock ? (
                <button
                  type="button"
                  onClick={() => setShowDevUnlock(true)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-300 hover:text-sky-200"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>É o desenvolvedor? Desbloquear com o Código da Área Golfo</span>
                </button>
              ) : (
                <form onSubmit={handleDevUnlockSubmit} className="space-y-2">
                  <div className="relative flex items-center">
                    <input
                      type={showDevCode ? 'text' : 'password'}
                      autoComplete="off"
                      spellCheck={false}
                      value={devCode}
                      onChange={(e) => setDevCode(e.target.value)}
                      placeholder="Digite o código da Área Golfo..."
                      className="w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] py-2 pl-3 pr-9 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowDevCode((p) => !p)}
                      className="absolute right-2 text-slate-400 hover:text-slate-200"
                    >
                      {showDevCode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDevUnlock(false)}
                      className="rounded-lg border border-[#232B3B] px-2.5 py-1 text-[11px] text-slate-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={devUnlocking || !devCode.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {devUnlocking && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>Liberar Acesso</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        ) : (
          errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300 animate-slide-up"
            >
              {errorMessage}
            </div>
          )
        )}

        {!isDeviceOrNetworkBan && (
          <div className="space-y-3 pt-1">
            <TurnstileWidget
              action="login"
              resetKey={turnstileResetKey}
              label="Proteção Cloudflare Turnstile (Login)"
              onToken={setTurnstileToken}
              onError={(msg) => setLocalError(msg)}
            />

            <button
              type="button"
              disabled={loggingIn || !turnstileToken}
              onClick={handleLogin}
              className={`flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl px-6 py-3.5 text-sm font-bold shadow-xl transition-all ${
                !turnstileToken
                  ? 'bg-slate-800 text-slate-400 border border-slate-700 cursor-not-allowed opacity-60 shadow-none'
                  : 'bg-gradient-to-r from-sky-600 to-blue-600 text-white shadow-sky-600/25 hover:from-sky-500 hover:to-blue-500 hover:scale-[1.02] active:scale-[0.98] cursor-pointer'
              }`}
            >
              {loggingIn ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>Validando e conectando ao Google...</span>
                </>
              ) : (
                <>
                  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.17 21.31 7.24 24 12 24z"/>
                    <path fill="#FBBC05" d="M5.27 14.24c-.25-.72-.39-1.49-.39-2.24s.14-1.52.39-2.24V6.61H1.18C.43 8.13 0 9.83 0 12s.43 3.87 1.18 5.39l4.09-3.15z"/>
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.24 0 3.17 2.69 1.18 6.61l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"/>
                  </svg>
                  <span>
                    {activeSuspension
                      ? 'Tentar com Outra Conta Google'
                      : 'Logar no Aplicativo com Google'}
                  </span>
                </>
              )}
            </button>
          </div>
        )}

        <p className="text-[11px] text-slate-500">
          Ao entrar, você concorda com os Termos de Uso e a Política de Privacidade do Mods Golfo.
        </p>
      </div>
    </div>
  );
};
