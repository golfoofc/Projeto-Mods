import { getLocalApiConfigAsync } from './storage.ts';

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export type FirebaseAuthTokenGetter = () => Promise<string | null>;

let firebaseAuthTokenGetter: FirebaseAuthTokenGetter | null = null;

export function registerFirebaseAuthTokenGetter(getter: FirebaseAuthTokenGetter): () => void {
  firebaseAuthTokenGetter = getter;
  return () => {
    if (firebaseAuthTokenGetter === getter) {
      firebaseAuthTokenGetter = null;
    }
  };
}

export async function getRegisteredFirebaseIdToken(): Promise<string | null> {
  if (firebaseAuthTokenGetter) {
    try {
      const token = await firebaseAuthTokenGetter();
      return typeof token === 'string' && token.trim() ? token.trim() : null;
    } catch {
      return null;
    }
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const mod = await import('../services/firebase.ts');
      const currentUser = mod.auth?.currentUser;
      if (currentUser) {
        const token = await currentUser.getIdToken();
        return typeof token === 'string' && token.trim() ? token.trim() : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export type AiTurnstileProvider = (opts?: {
  forceRefresh?: boolean;
  signal?: AbortSignal;
}) => Promise<string>;

let aiTurnstileProvider: AiTurnstileProvider | null = null;
let aiTurnstileClearer: (() => void) | null = null;

export function registerAiTurnstileHandlers(handlers: {
  getProof: AiTurnstileProvider;
  clearProof: () => void;
}): () => void {
  aiTurnstileProvider = handlers.getProof;
  aiTurnstileClearer = handlers.clearProof;
  return () => {
    if (aiTurnstileProvider === handlers.getProof) {
      aiTurnstileProvider = null;
    }
    if (aiTurnstileClearer === handlers.clearProof) {
      aiTurnstileClearer = null;
    }
  };
}

export function clearAiTurnstileProof(): void {
  aiTurnstileClearer?.();
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 150000);

  // Combine signals if provided
  const combinedSignal = signal
    ? (function () {
        const sig = new AbortController();
        signal.addEventListener('abort', () => sig.abort());
        controller.signal.addEventListener('abort', () => sig.abort());
        return sig.signal;
      })()
    : controller.signal;

  const method = (init.method ?? 'GET').toUpperCase();
  const isGet = method === 'GET';
  const isProtectedAiPost =
    method === 'POST' &&
    url.startsWith('/api/ai/') &&
    url !== '/api/ai/select-model' &&
    !url.endsWith('/cancel');

  const maxAttempts = 2;
  let lastErr: unknown;
  let hasRefreshedTurnstile = false;

  const isNetworkFetchError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const e = err as Error;
    const msg = (e.message || '').toLowerCase();
    return (
      e.name === 'TypeError' ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('fetch failed')
    );
  };

  const mergedHeaders = new Headers(init.headers);
  if (!mergedHeaders.has('Accept')) {
    mergedHeaders.set('Accept', 'application/json');
  }
  if (!mergedHeaders.has('X-Requested-With')) {
    mergedHeaders.set('X-Requested-With', 'XMLHttpRequest');
  }

  if (url.startsWith('/api/') && !mergedHeaders.has('Authorization')) {
    const idToken = await getRegisteredFirebaseIdToken();
    if (idToken) {
      mergedHeaders.set('Authorization', `Bearer ${idToken}`);
    }
  }

  if (url.startsWith('/api/ai/')) {
    const customConfig = await getLocalApiConfigAsync();
    if (customConfig.apiMode !== 'mods_golfo' && customConfig.customApiKey) {
      mergedHeaders.set('X-Custom-Api-Key', customConfig.customApiKey);
      mergedHeaders.set(
        'X-Custom-Provider',
        customConfig.apiMode === 'custom_openrouter' ? 'openrouter' : 'nvidia',
      );
    }
  }

  try {
    if (
      isProtectedAiPost &&
      !mergedHeaders.has('X-Turnstile-Proof') &&
      !mergedHeaders.has('X-Turnstile-Token')
    ) {
      if (!aiTurnstileProvider) {
        throw new Error(
          'Verificação de segurança Cloudflare Turnstile obrigatória para gerar conteúdo por IA.',
        );
      }
      const proof = await aiTurnstileProvider({ signal: combinedSignal });
      mergedHeaders.set('X-Turnstile-Proof', proof);
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(url, {
          credentials: 'same-origin',
          ...init,
          headers: mergedHeaders,
          signal: combinedSignal,
        });

        const rawText = await res.text();
        const trimmed = rawText.trim();

        if (!trimmed) {
          if (isGet && attempt < maxAttempts && (res.status === 502 || res.status === 503 || res.status === 504)) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          if (!res.ok) {
            throw new Error(`O servidor retornou uma resposta vazia (HTTP ${res.status}).`);
          }
          throw new Error('O servidor retornou uma resposta vazia inesperada.');
        }

        const looksLikeHtml =
          /^<!doctype\s+html/i.test(trimmed) ||
          /^<html[\s>]/i.test(trimmed) ||
          trimmed.startsWith('<');

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          if (isGet && attempt < maxAttempts && (res.status === 502 || res.status === 503 || res.status === 504)) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          if (looksLikeHtml) {
            if (res.status === 401 || res.status === 403) {
              throw new Error(
                `A sessão da pré-visualização expirou ou o proxy bloqueou a requisição (HTTP ${res.status}). Recarregue a página do aplicativo para renovar o acesso e tente novamente.`,
              );
            }
            if (res.status === 413) {
              throw new Error(
                'Os arquivos enviados excederam o limite de tamanho da requisição (HTTP 413). Reduza anexos ou trechos e tente novamente.',
              );
            }
            throw new Error(
              `O servidor demorou para responder ou sofreu timeout (HTTP ${res.status}). Tente novamente com uma descrição mais curta ou verifique a conexão.`,
            );
          }
          throw new Error(
            `Resposta inválida do servidor (HTTP ${res.status}): conteúdo não é um JSON válido.`,
          );
        }

        if (!res.ok) {
          if (
            isProtectedAiPost &&
            res.status === 403 &&
            parsed?.code === 'TURNSTILE_REQUIRED' &&
            !hasRefreshedTurnstile &&
            aiTurnstileProvider
          ) {
            hasRefreshedTurnstile = true;
            aiTurnstileClearer?.();
            const freshProof = await aiTurnstileProvider({
              forceRefresh: true,
              signal: combinedSignal,
            });
            mergedHeaders.set('X-Turnstile-Proof', freshProof);
            continue;
          }

          if (isGet && attempt < maxAttempts && (res.status === 502 || res.status === 503 || res.status === 504)) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          const serverMsg =
            typeof parsed?.error === 'string' && parsed.error.trim()
              ? parsed.error
              : `Erro HTTP ${res.status} ao processar requisição.`;
          throw new Error(serverMsg);
        }

        return parsed as unknown as T;
      } catch (err) {
        lastErr = err;
        if (err instanceof Error && err.name === 'AbortError') {
          if (signal?.aborted) {
            throw err;
          }
          throw new Error('A requisição excedeu o tempo limite de 150 segundos. Tente novamente.');
        }
        const canRetryNetwork = isNetworkFetchError(err);
        if ((isGet || canRetryNetwork) && attempt < maxAttempts && !signal?.aborted) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        if (canRetryNetwork) {
          throw new Error(
            'Falha de conexão com o servidor (a rede oscilou ou a resposta demorou além do limite do navegador). Tente novamente ou escolha outro modelo da Golfo AI.',
          );
        }
        throw err;
      }
    }
    throw lastErr;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return requestJson<T>(url, { method: 'GET' }, signal);
}

export async function postJson<T>(
  url: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let effectivePayload = payload;
  if (
    url.startsWith('/api/ai/') &&
    url !== '/api/ai/select-model' &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload)
  ) {
    const customConfig = await getLocalApiConfigAsync();
    if (
      customConfig.apiMode === 'custom_openrouter' &&
      customConfig.customApiKey &&
      customConfig.customOpenRouterModel
    ) {
      effectivePayload = {
        ...(payload as Record<string, unknown>),
        modelId: customConfig.customOpenRouterModel,
      };
    }
  }

  const serialized = JSON.stringify(effectivePayload);
  const useEncodedEnvelope = url.startsWith('/api/');
  const body = useEncodedEnvelope
    ? JSON.stringify({ _b64: encodeBase64Utf8(serialized) })
    : serialized;

  return requestJson<T>(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(useEncodedEnvelope ? { 'X-Payload-Encoding': 'b64-json' } : {}),
      },
      body,
    },
    signal,
  );
}

export type AiJobAction =
  | 'plan'
  | 'generate-model'
  | 'generate-files'
  | 'generate-texture'
  | 'validate-optimize'
  | 'file-assist'
  | 'progression';

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Operação cancelada pelo usuário.');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Operação cancelada pelo usuário.');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function cancelAiJobOnServer(jobId: string): Promise<void> {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    const idToken = await getRegisteredFirebaseIdToken();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    await fetch(`/api/ai/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
    });
  } catch {
    // best-effort cancel
  }
}

export async function postAiJob<T>(
  action: AiJobAction,
  payload: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let effectivePayload = payload;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const customConfig = await getLocalApiConfigAsync();
    if (
      customConfig.apiMode === 'custom_openrouter' &&
      customConfig.customApiKey &&
      customConfig.customOpenRouterModel
    ) {
      effectivePayload = {
        ...(payload as Record<string, unknown>),
        modelId: customConfig.customOpenRouterModel,
      };
    }
  }

  const startRes = await postJson<{ jobId: string }>(
    '/api/ai/jobs/start',
    { action, payload: effectivePayload },
    signal,
  );

  if (!startRes?.jobId) {
    throw new Error('O servidor não retornou um identificador válido para a tarefa de IA.');
  }

  const deadline = Date.now() + 300_000;
  let consecutivePollFailures = 0;

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      void cancelAiJobOnServer(startRes.jobId);
      const err = new Error('Operação cancelada pelo usuário.');
      err.name = 'AbortError';
      throw err;
    }

    try {
      await abortableDelay(950, signal);
    } catch (delayErr) {
      if ((delayErr as Error)?.name === 'AbortError' || signal?.aborted) {
        void cancelAiJobOnServer(startRes.jobId);
      }
      throw delayErr;
    }

    try {
      const statusData = await getJson<{
        status: 'running' | 'done' | 'error';
        result?: T;
        error?: string;
      }>(`/api/ai/jobs/${encodeURIComponent(startRes.jobId)}`, signal);

      consecutivePollFailures = 0;

      if (statusData.status === 'done') {
        return statusData.result as T;
      }
      if (statusData.status === 'error') {
        throw new Error(statusData.error || 'Erro ao processar geração com a IA.');
      }
    } catch (pollErr) {
      if ((pollErr as Error)?.name === 'AbortError' || signal?.aborted) {
        void cancelAiJobOnServer(startRes.jobId);
        throw pollErr;
      }
      const msg = pollErr instanceof Error ? pollErr.message.toLowerCase() : '';
      const isTransientPollError =
        msg.includes('conexão') ||
        msg.includes('failed to fetch') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504') ||
        msg.includes('timeout') ||
        msg.includes('resposta vazia');
      if (isTransientPollError && consecutivePollFailures < 10) {
        consecutivePollFailures++;
        continue;
      }
      throw pollErr;
    }
  }

  void cancelAiJobOnServer(startRes.jobId);
  throw new Error('A geração excedeu o tempo máximo de espera no servidor. Tente novamente.');
}
