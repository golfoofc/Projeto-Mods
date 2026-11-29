import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { TurnstileWidget } from '../components/TurnstileWidget.tsx';
import {
  registerAiTurnstileHandlers,
} from '../utils/apiClient.ts';
import {
  verifyTurnstileTokenOnServer,
  type TurnstileAction,
} from '../utils/turnstileClient.ts';

interface CachedClearance {
  token: string;
  expiresAt: number;
}

interface PendingChallenge {
  mode: 'ai_proof' | 'raw_token';
  action: TurnstileAction;
  title: string;
  description: string;
  resolve: (value: string) => void;
  reject: (err: Error) => void;
}

interface TurnstileContextValue {
  hasValidAiClearance: boolean;
  ensureAiClearance: (opts?: { forceRefresh?: boolean; signal?: AbortSignal }) => Promise<string>;
  requestInteractiveToken: (action: TurnstileAction, signal?: AbortSignal) => Promise<string>;
  clearAllTurnstileProofs: () => void;
}

const TurnstileContext = createContext<TurnstileContextValue>({
  hasValidAiClearance: false,
  ensureAiClearance: async () => {
    throw new Error('Provedor Turnstile não inicializado.');
  },
  requestInteractiveToken: async () => {
    throw new Error('Provedor Turnstile não inicializado.');
  },
  clearAllTurnstileProofs: () => {},
});

export const TurnstileProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const aiClearanceRef = useRef<CachedClearance | null>(null);
  const [hasValidAiClearance, setHasValidAiClearance] = useState(false);

  const pendingChallengeRef = useRef<PendingChallenge | null>(null);
  const inFlightPromiseRef = useRef<Promise<string> | null>(null);

  const [activeChallenge, setActiveChallenge] = useState<{
    action: TurnstileAction;
    title: string;
    description: string;
  } | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [verifyingServer, setVerifyingServer] = useState(false);
  const [challengeError, setChallengeError] = useState<string | null>(null);

  const clearAllTurnstileProofs = useCallback(() => {
    aiClearanceRef.current = null;
    setHasValidAiClearance(false);
  }, []);

  const closeChallengeWithError = useCallback((err: Error) => {
    const pending = pendingChallengeRef.current;
    pendingChallengeRef.current = null;
    inFlightPromiseRef.current = null;
    setActiveChallenge(null);
    setVerifyingServer(false);
    setChallengeError(null);
    pending?.reject(err);
  }, []);

  const openChallenge = useCallback(
    (
      mode: 'ai_proof' | 'raw_token',
      action: TurnstileAction,
      title: string,
      description: string,
      signal?: AbortSignal,
    ): Promise<string> => {
      if (signal?.aborted) {
        const abortErr = new Error('Operação cancelada pelo usuário.');
        abortErr.name = 'AbortError';
        return Promise.reject(abortErr);
      }

      if (inFlightPromiseRef.current) {
        return inFlightPromiseRef.current;
      }

      const promise = new Promise<string>((resolve, reject) => {
        const onAbort = () => {
          const abortErr = new Error('Operação cancelada pelo usuário.');
          abortErr.name = 'AbortError';
          closeChallengeWithError(abortErr);
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        pendingChallengeRef.current = {
          mode,
          action,
          title,
          description,
          resolve: (val: string) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(val);
          },
          reject: (err: Error) => {
            signal?.removeEventListener('abort', onAbort);
            reject(err);
          },
        };

        setChallengeError(null);
        setVerifyingServer(false);
        setResetKey((k) => k + 1);
        setActiveChallenge({ action, title, description });
      });

      inFlightPromiseRef.current = promise;
      return promise;
    },
    [closeChallengeWithError],
  );

  const ensureAiClearance = useCallback(
    async (opts?: { forceRefresh?: boolean; signal?: AbortSignal }): Promise<string> => {
      const cached = aiClearanceRef.current;
      if (!opts?.forceRefresh && cached && cached.expiresAt - 15_000 > Date.now()) {
        return cached.token;
      }
      if (opts?.forceRefresh) {
        clearAllTurnstileProofs();
      }
      return openChallenge(
        'ai_proof',
        'ai_generation',
        'Proteção Anti-Bot para Geração por IA',
        'Conclua a verificação Cloudflare Turnstile para liberar as gerações de IA nesta sessão.',
        opts?.signal,
      );
    },
    [clearAllTurnstileProofs, openChallenge],
  );

  const requestInteractiveToken = useCallback(
    async (action: TurnstileAction, signal?: AbortSignal): Promise<string> => {
      return openChallenge(
        'raw_token',
        action,
        'Verificação de Segurança Cloudflare Turnstile',
        'Confirme que você é humano antes de continuar.',
        signal,
      );
    },
    [openChallenge],
  );

  useEffect(() => {
    const unregister = registerAiTurnstileHandlers({
      getProof: ensureAiClearance,
      clearProof: clearAllTurnstileProofs,
    });
    return unregister;
  }, [clearAllTurnstileProofs, ensureAiClearance]);

  const handleWidgetToken = useCallback(async (token: string | null) => {
    if (!token) return;
    const pending = pendingChallengeRef.current;
    if (!pending) return;

    if (pending.mode === 'raw_token') {
      pendingChallengeRef.current = null;
      inFlightPromiseRef.current = null;
      setActiveChallenge(null);
      setChallengeError(null);
      pending.resolve(token);
      return;
    }

    setVerifyingServer(true);
    setChallengeError(null);
    try {
      const verified = await verifyTurnstileTokenOnServer(token, pending.action);
      if (!verified.clearanceToken || !verified.expiresAt) {
        throw new Error('Servidor não retornou comprovante Turnstile válido.');
      }
      aiClearanceRef.current = {
        token: verified.clearanceToken,
        expiresAt: verified.expiresAt,
      };
      setHasValidAiClearance(true);
      pendingChallengeRef.current = null;
      inFlightPromiseRef.current = null;
      setActiveChallenge(null);
      setVerifyingServer(false);
      pending.resolve(verified.clearanceToken);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Falha na validação com a API oficial da Cloudflare.';
      setVerifyingServer(false);
      setChallengeError(msg);
    }
  }, []);

  const handleCancelModal = () => {
    closeChallengeWithError(
      new Error(
        challengeError || 'Verificação Cloudflare Turnstile cancelada pelo usuário.',
      ),
    );
  };

  return (
    <TurnstileContext.Provider
      value={{
        hasValidAiClearance,
        ensureAiClearance,
        requestInteractiveToken,
        clearAllTurnstileProofs,
      }}
    >
      {children}

      {activeChallenge && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeChallenge.title}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-[#090D14]/85 p-4 backdrop-blur-md animate-fade-in"
        >
          <div className="w-full max-w-md rounded-2xl border border-sky-500/40 bg-[#121722] p-5 shadow-2xl space-y-4 animate-scale-up">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-400">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-100">{activeChallenge.title}</h3>
                  <p className="text-[11px] text-slate-400">{activeChallenge.description}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelModal}
                aria-label="Cancelar verificação"
                className="rounded-lg border border-[#232B3B] bg-[#171D2B] p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <TurnstileWidget
              action={activeChallenge.action}
              resetKey={resetKey}
              onToken={handleWidgetToken}
              onError={(msg) => setChallengeError(msg)}
            />

            {verifyingServer && (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 py-2.5 text-xs text-sky-200 animate-fade-in">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                <span>Validando token no servidor com a Cloudflare...</span>
              </div>
            )}

            {challengeError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-2 animate-fade-in"
              >
                <p>{challengeError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setChallengeError(null);
                    setResetKey((k) => k + 1);
                  }}
                  className="rounded-md border border-rose-500/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/30"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleCancelModal}
                className="rounded-lg border border-[#232B3B] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </TurnstileContext.Provider>
  );
};

export function useTurnstile(): TurnstileContextValue {
  return useContext(TurnstileContext);
}
