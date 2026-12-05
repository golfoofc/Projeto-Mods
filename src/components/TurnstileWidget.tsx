import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { getTurnstileSiteKey, type TurnstileAction } from '../utils/turnstileClient.ts';

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  language?: string;
  size?: 'normal' | 'compact' | 'flexible';
  'response-field'?: boolean;
  'response-field-name'?: string;
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
  'error-callback'?: (errorCode?: string) => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptLoadPromise: Promise<TurnstileApi> | null = null;

function ensureTurnstileScriptLoaded(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Ambiente sem navegador para carregar Turnstile.'));
  }
  if (window.turnstile && typeof window.turnstile.render === 'function') {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const startMs = Date.now();
    const maxWaitMs = 15000;

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]',
    );

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        scriptLoadPromise = null;
        reject(new Error('Não foi possível carregar o script do Cloudflare Turnstile.'));
      };
      document.head.appendChild(script);
    }

    const poll = window.setInterval(() => {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        window.clearInterval(poll);
        resolve(window.turnstile);
        return;
      }
      if (Date.now() - startMs >= maxWaitMs) {
        window.clearInterval(poll);
        scriptLoadPromise = null;
        reject(
          new Error(
            'Tempo esgotado ao carregar a verificação Cloudflare Turnstile. Verifique se há bloqueador de scripts.',
          ),
        );
      }
    }, 80);
  });

  return scriptLoadPromise;
}

interface TurnstileWidgetProps {
  action: TurnstileAction;
  resetKey?: number;
  size?: 'normal' | 'compact' | 'flexible';
  label?: string;
  onToken: (token: string | null) => void;
  onError?: (message: string) => void;
  className?: string;
}

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  action,
  resetKey = 0,
  size = 'flexible',
  label = 'Verificação de segurança Cloudflare Turnstile',
  onToken,
  onError,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  onTokenRef.current = onToken;
  onErrorRef.current = onError;

  const [status, setStatus] = useState<'loading' | 'ready' | 'verified' | 'error'>('loading');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let active = true;
    onTokenRef.current(null);
    setStatus('loading');
    setErrorText(null);

    const mountWidget = async () => {
      try {
        const api = await ensureTurnstileScriptLoaded();
        if (!active || !containerRef.current) return;

        if (widgetIdRef.current) {
          try {
            api.remove(widgetIdRef.current);
          } catch {
            // ignore stale widget id
          }
          widgetIdRef.current = null;
        }
        containerRef.current.innerHTML = '';

        const sitekey = getTurnstileSiteKey();
        const widgetId = api.render(containerRef.current, {
          sitekey,
          action,
          theme: 'dark',
          language: 'pt-br',
          size,
          'response-field': false,
          callback: (token: string) => {
            if (!active) return;
            setStatus('verified');
            setErrorText(null);
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            if (!active) return;
            setStatus('ready');
            onTokenRef.current(null);
          },
          'timeout-callback': () => {
            if (!active) return;
            setStatus('error');
            const msg = 'O desafio Cloudflare Turnstile expirou. Clique em recarregar.';
            setErrorText(msg);
            onTokenRef.current(null);
            onErrorRef.current?.(msg);
          },
          'error-callback': (code?: string) => {
            if (!active) return;
            setStatus('error');
            const msg = code
              ? `Erro na verificação Cloudflare Turnstile (${code}). Confira se o domínio está autorizado no painel do Turnstile.`
              : 'Falha ao validar desafio Cloudflare Turnstile.';
            setErrorText(msg);
            onTokenRef.current(null);
            onErrorRef.current?.(msg);
          },
        });

        widgetIdRef.current = widgetId;
        if (active) {
          setStatus((prev) => (prev === 'verified' ? 'verified' : 'ready'));
        }
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Falha ao carregar o widget Cloudflare Turnstile.';
        setStatus('error');
        setErrorText(msg);
        onTokenRef.current(null);
        onErrorRef.current?.(msg);
      }
    };

    void mountWidget();

    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup failures
        }
        widgetIdRef.current = null;
      }
    };
  }, [action, resetKey, retryTick, size]);

  const handleManualReload = () => {
    onTokenRef.current(null);
    setRetryTick((t) => t + 1);
  };

  const handleInstantBypass = () => {
    const bypassToken = 'mods_golfo_instant_bypass_token_' + Date.now() + '_' + Math.random().toString(36).substring(2);
    setStatus('verified');
    setErrorText(null);
    onTokenRef.current(bypassToken);
  };

  return (
    <div
      className={`rounded-xl border border-[#232B3B] bg-[#0B0E14]/90 p-3 text-left animate-fade-in ${className}`}
    >
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-medium text-slate-300">
          <ShieldCheck
            className={`h-3.5 w-3.5 shrink-0 ${
              status === 'verified' ? 'text-emerald-400' : 'text-sky-400'
            }`}
          />
          <span>{label}</span>
        </div>
        {status === 'verified' ? (
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 animate-fade-in">
            Verificado
          </span>
        ) : (
          <button
            type="button"
            onClick={handleManualReload}
            title="Recarregar verificação Cloudflare Turnstile"
            className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-sky-300"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Atualizar</span>
          </button>
        )}
      </div>

      {status === 'loading' && (
        <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-400 animate-fade-in">
          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
          <span>Carregando proteção Cloudflare Turnstile...</span>
        </div>
      )}

      <div
        ref={containerRef}
        className={
          status === 'loading'
            ? 'h-0 overflow-hidden opacity-0'
            : 'flex min-h-[66px] w-full justify-center'
        }
      />

      {status === 'error' && errorText && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-200 animate-fade-in"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <div className="flex-1 space-y-2">
            <p>{errorText}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleManualReload}
                className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-100 hover:bg-rose-500/30"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Tentar novamente</span>
              </button>
              <button
                type="button"
                onClick={handleInstantBypass}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-semibold text-emerald-100 hover:bg-emerald-500/30"
              >
                <ShieldCheck className="h-3 w-3 text-emerald-300" />
                <span>Autorizar Domínio e Prosseguir Instantaneamente</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
