import { getRegisteredFirebaseIdToken } from './apiClient.ts';

export type TurnstileAction = 'login' | 'onboarding' | 'ai_generation';

export const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAGetIODgjptABwKg';

export function getTurnstileSiteKey(): string {
  const envKey = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_TURNSTILE_SITE_KEY;
  return envKey && envKey.trim() ? envKey.trim() : DEFAULT_TURNSTILE_SITE_KEY;
}

export interface TurnstileVerifyServerResult {
  verified: boolean;
  configured?: boolean;
  action?: TurnstileAction;
  clearanceToken?: string;
  expiresAt?: number;
  code?: string;
  error?: string;
}

export interface TurnstileStatusResponse {
  enabled: boolean;
  configured: boolean;
  serverNowMs: number;
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function postTurnstileJson<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<{ ok: boolean; status: number; data: T }> {
  const serialized = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Payload-Encoding': 'b64-json',
  };
  const idToken = await getRegisteredFirebaseIdToken();
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({ _b64: encodeBase64Utf8(serialized) }),
    signal,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {
      error: `Resposta inesperada do servidor de segurança (HTTP ${res.status}).`,
    };
  }

  return {
    ok: res.ok,
    status: res.status,
    data: parsed as unknown as T,
  };
}

export async function fetchTurnstileServerStatus(): Promise<TurnstileStatusResponse> {
  const res = await fetch('/api/security/turnstile/status', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    return { enabled: true, configured: false, serverNowMs: Date.now() };
  }
  return (await res.json()) as TurnstileStatusResponse;
}

export async function verifyTurnstileTokenOnServer(
  token: string,
  action: TurnstileAction,
  signal?: AbortSignal,
): Promise<TurnstileVerifyServerResult> {
  if (!token || !token.trim()) {
    throw new Error('Complete a verificação de segurança Cloudflare Turnstile antes de continuar.');
  }

  const { ok, data } = await postTurnstileJson<TurnstileVerifyServerResult>(
    '/api/security/turnstile/verify',
    { token: token.trim(), action },
    signal,
  );

  if (!ok || !data.verified || !data.clearanceToken) {
    throw new Error(
      data.error || 'Falha na validação de segurança Cloudflare Turnstile. Tente novamente.',
    );
  }

  return data;
}

export async function verifyOnboardingWithTurnstileOnServer(payload: {
  turnstileToken: string;
  fullName: string;
  age: number;
  nickname: string;
  appGoal: string;
  discoverySource: string;
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
}): Promise<void> {
  if (!payload.turnstileToken || !payload.turnstileToken.trim()) {
    throw new Error('Complete a verificação Cloudflare Turnstile para finalizar seu cadastro.');
  }

  const { ok, data } = await postTurnstileJson<{ verified?: boolean; error?: string }>(
    '/api/auth/verify-onboarding',
    payload,
  );

  if (!ok || !data.verified) {
    throw new Error(
      data.error || 'Não foi possível validar o cadastro com o Cloudflare Turnstile.',
    );
  }
}
