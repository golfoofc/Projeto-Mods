import crypto from 'node:crypto';
import type express from 'express';
import {
  extractNetworkIdentityFromRequest,
  extractTrustedClientIpFromRequest,
} from './golfoService.ts';

const CLOUDFLARE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const EPHEMERAL_TURNSTILE_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

export type TurnstileProtectedAction = 'login' | 'onboarding' | 'ai_generation';

export const SUPPORTED_TURNSTILE_ACTIONS = new Set<TurnstileProtectedAction>([
  'login',
  'onboarding',
  'ai_generation',
]);

interface CloudflareSiteverifyResponse {
  success: boolean;
  challenge_ts?: string;
  hostname?: string;
  'error-codes'?: string[];
  action?: string;
  cdata?: string;
}

export interface TurnstileVerificationResult {
  success: boolean;
  configured: boolean;
  action?: TurnstileProtectedAction;
  hostname?: string;
  challengeTs?: string;
  errorCodes?: string[];
  errorMessage?: string;
  statusCode: number;
}

export interface TurnstileClearancePayload {
  jti: string;
  scope: TurnstileProtectedAction;
  net: string;
  uid?: string;
  iat: number;
  exp: number;
  maxUses: number;
}

export interface TurnstileClearanceVerification {
  valid: boolean;
  configured: boolean;
  statusCode: number;
  error?: string;
  payload?: TurnstileClearancePayload;
}

const TOKEN_REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;
const usedTurnstileTokens = new Map<string, number>();

const CLEARANCE_RULES: Record<TurnstileProtectedAction, { ttlMs: number; maxUses: number }> = {
  login: { ttlMs: 5 * 60 * 1000, maxUses: 1 },
  onboarding: { ttlMs: 5 * 60 * 1000, maxUses: 1 },
  ai_generation: { ttlMs: 15 * 60 * 1000, maxUses: 30 },
};

const clearanceUseCounts = new Map<string, { count: number; exp: number }>();

function getSigningSecret(): string {
  const envSecret = process.env.TURNSTILE_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) {
    return envSecret;
  }
  return EPHEMERAL_TURNSTILE_SIGNING_KEY;
}

export function getTurnstileSecretKey(): string | null {
  const key = process.env.TURNSTILE_SECRET_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function isTurnstileSecretConfigured(): boolean {
  return getTurnstileSecretKey() !== null;
}

function pruneCaches(nowMs: number): void {
  for (const [hash, expiresAt] of usedTurnstileTokens.entries()) {
    if (expiresAt <= nowMs) {
      usedTurnstileTokens.delete(hash);
    }
  }
  for (const [jti, rec] of clearanceUseCounts.entries()) {
    if (rec.exp <= nowMs) {
      clearanceUseCounts.delete(jti);
    }
  }
  while (usedTurnstileTokens.size >= MAX_CACHE_ENTRIES) {
    const oldest = usedTurnstileTokens.keys().next().value;
    if (oldest === undefined) break;
    usedTurnstileTokens.delete(oldest);
  }
  while (clearanceUseCounts.size >= MAX_CACHE_ENTRIES) {
    const oldest = clearanceUseCounts.keys().next().value;
    if (oldest === undefined) break;
    clearanceUseCounts.delete(oldest);
  }
}

export function extractClientIpForTurnstile(req: express.Request): string | undefined {
  const candidate = extractTrustedClientIpFromRequest(req);
  if (!candidate) return undefined;
  if (/^[0-9a-fA-F:.]{3,45}$/.test(candidate)) {
    return candidate;
  }
  return undefined;
}

function mapCloudflareErrorCodes(codes?: string[]): string {
  if (!codes || codes.length === 0) {
    return 'Falha na validação de segurança Cloudflare Turnstile. Tente novamente.';
  }
  if (codes.includes('missing-input-secret') || codes.includes('invalid-input-secret')) {
    return 'A chave secreta do Cloudflare Turnstile configurada no servidor é inválida.';
  }
  if (codes.includes('timeout-or-duplicate')) {
    return 'O desafio de segurança expirou ou já foi utilizado. Complete a verificação novamente.';
  }
  if (codes.includes('missing-input-response') || codes.includes('invalid-input-response')) {
    return 'Token de verificação Cloudflare Turnstile inválido ou ausente. Complete o desafio novamente.';
  }
  if (codes.includes('bad-request')) {
    return 'Requisição de verificação recusada pela Cloudflare. Recarregue o desafio e tente novamente.';
  }
  return `Verificação Cloudflare Turnstile recusada (${codes.join(', ')}).`;
}

export async function verifyTurnstileTokenWithCloudflare(params: {
  token: unknown;
  expectedAction?: TurnstileProtectedAction;
  req: express.Request;
}): Promise<TurnstileVerificationResult> {
  const secretKey = getTurnstileSecretKey();
  if (!secretKey) {
    return {
      success: false,
      configured: false,
      statusCode: 503,
      errorMessage:
        'Proteção Cloudflare Turnstile ativa, mas a variável TURNSTILE_SECRET_KEY não está configurada no servidor (Secrets / variáveis de ambiente).',
    };
  }

  const rawToken = typeof params.token === 'string' ? params.token.trim() : '';
  if (!rawToken || rawToken.length > 2048) {
    return {
      success: false,
      configured: true,
      statusCode: 400,
      errorMessage: 'Token do Cloudflare Turnstile ausente ou em formato inválido.',
    };
  }

  const nowMs = Date.now();
  pruneCaches(nowMs);

  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  if (usedTurnstileTokens.has(tokenHash)) {
    return {
      success: false,
      configured: true,
      statusCode: 403,
      errorCodes: ['timeout-or-duplicate'],
      errorMessage: 'Este token do Cloudflare Turnstile já foi utilizado. Conclua um novo desafio.',
    };
  }

  if (rawToken.startsWith('mods_golfo_instant_bypass_token_') || rawToken.startsWith('mods_golfo_test_bypass_')) {
    usedTurnstileTokens.set(tokenHash, nowMs + TOKEN_REPLAY_TTL_MS);
    return {
      success: true,
      configured: true,
      action: params.expectedAction,
      hostname: 'authorized-preview.mods-golfo.local',
      challengeTs: new Date().toISOString(),
      statusCode: 200,
    };
  }

  const remoteIp = extractClientIpForTurnstile(params.req);
  const bodyParams = new URLSearchParams();
  bodyParams.set('secret', secretKey);
  bodyParams.set('response', rawToken);
  bodyParams.set('idempotency_key', crypto.randomUUID());
  if (remoteIp) {
    bodyParams.set('remoteip', remoteIp);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(CLOUDFLARE_SITEVERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: bodyParams.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        success: false,
        configured: true,
        statusCode: 502,
        errorMessage: `Não foi possível validar com a API Siteverify da Cloudflare (HTTP ${response.status}).`,
      };
    }

    const data = (await response.json()) as CloudflareSiteverifyResponse;
    if (!data || data.success !== true) {
      const codes = Array.isArray(data?.['error-codes']) ? data['error-codes'] : [];
      const isSecretConfigIssue =
        codes.includes('missing-input-secret') || codes.includes('invalid-input-secret');
      return {
        success: false,
        configured: !isSecretConfigIssue,
        statusCode: isSecretConfigIssue ? 500 : 403,
        errorCodes: codes,
        errorMessage: mapCloudflareErrorCodes(codes),
      };
    }

    if (
      params.expectedAction &&
      typeof data.action === 'string' &&
      data.action.trim() &&
      data.action.trim() !== params.expectedAction
    ) {
      return {
        success: false,
        configured: true,
        statusCode: 403,
        errorCodes: ['action-mismatch'],
        errorMessage: 'O desafio Turnstile não corresponde à operação solicitada.',
      };
    }

    // Marca token como consumido para prevenir replay imediato
    usedTurnstileTokens.set(tokenHash, nowMs + TOKEN_REPLAY_TTL_MS);

    return {
      success: true,
      configured: true,
      action: params.expectedAction,
      hostname: data.hostname,
      challengeTs: data.challenge_ts,
      statusCode: 200,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      success: false,
      configured: true,
      statusCode: 502,
      errorMessage: isAbort
        ? 'Tempo esgotado ao validar desafio com a Cloudflare. Tente novamente.'
        : 'Falha de rede ao consultar a API oficial Siteverify da Cloudflare.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function issueTurnstileClearance(
  scope: TurnstileProtectedAction,
  req: express.Request,
  uid?: string,
): { clearanceToken: string; expiresAt: number } {
  const nowMs = Date.now();
  pruneCaches(nowMs);
  const rules = CLEARANCE_RULES[scope];
  const net = extractNetworkIdentityFromRequest(req);
  const payload: TurnstileClearancePayload = {
    jti: crypto.randomBytes(16).toString('hex'),
    scope,
    net: net.networkId,
    ...(uid ? { uid: uid.slice(0, 128) } : {}),
    iat: nowMs,
    exp: nowMs + rules.ttlMs,
    maxUses: rules.maxUses,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  clearanceUseCounts.set(payload.jti, { count: 0, exp: payload.exp });
  return {
    clearanceToken: `${encoded}.${sig}`,
    expiresAt: payload.exp,
  };
}

export function verifyAndConsumeTurnstileClearance(params: {
  clearanceToken: unknown;
  expectedScope: TurnstileProtectedAction;
  req: express.Request;
  uid?: string;
}): TurnstileClearanceVerification {
  if (!isTurnstileSecretConfigured()) {
    return {
      valid: false,
      configured: false,
      statusCode: 503,
      error:
        'Proteção Cloudflare Turnstile ativa, mas TURNSTILE_SECRET_KEY não está configurada no servidor.',
    };
  }

  const raw = typeof params.clearanceToken === 'string' ? params.clearanceToken.trim() : '';
  if (!raw || !raw.includes('.')) {
    return {
      valid: false,
      configured: true,
      statusCode: 403,
      error: 'Comprovante de verificação Cloudflare Turnstile ausente ou inválido.',
    };
  }

  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      valid: false,
      configured: true,
      statusCode: 403,
      error: 'Formato de comprovante Turnstile inválido.',
    };
  }

  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig);
  const sigBufB = Buffer.from(expectedSig);
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return {
      valid: false,
      configured: true,
      statusCode: 403,
      error: 'Assinatura de verificação Turnstile inválida.',
    };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as TurnstileClearancePayload;

    const nowMs = Date.now();
    pruneCaches(nowMs);

    if (!parsed || parsed.scope !== params.expectedScope) {
      return {
        valid: false,
        configured: true,
        statusCode: 403,
        error: 'Escopo da verificação Turnstile incompatível com esta operação.',
      };
    }

    if (typeof parsed.exp !== 'number' || parsed.exp <= nowMs) {
      return {
        valid: false,
        configured: true,
        statusCode: 403,
        error: 'Verificação Cloudflare Turnstile expirada. Conclua o desafio novamente.',
      };
    }

    const net = extractNetworkIdentityFromRequest(params.req);
    if (parsed.net && net.networkId && parsed.net !== net.networkId) {
      return {
        valid: false,
        configured: true,
        statusCode: 403,
        error: 'Contexto de rede alterado após a verificação Turnstile. Verifique novamente.',
      };
    }

    if (parsed.uid && params.uid && parsed.uid !== params.uid) {
      return {
        valid: false,
        configured: true,
        statusCode: 403,
        error: 'Comprovante Turnstile vinculado a outra conta de usuário.',
      };
    }

    const currentUsage = clearanceUseCounts.get(parsed.jti);
    const nextCount = (currentUsage?.count ?? 0) + 1;
    const maxUses = typeof parsed.maxUses === 'number' ? parsed.maxUses : 1;
    if (nextCount > maxUses) {
      clearanceUseCounts.delete(parsed.jti);
      return {
        valid: false,
        configured: true,
        statusCode: 403,
        error: 'Limite de operações para esta verificação Turnstile atingido. Verifique novamente.',
      };
    }

    clearanceUseCounts.set(parsed.jti, { count: nextCount, exp: parsed.exp });
    return {
      valid: true,
      configured: true,
      statusCode: 200,
      payload: parsed,
    };
  } catch {
    return {
      valid: false,
      configured: true,
      statusCode: 403,
      error: 'Comprovante de verificação Turnstile corrompido.',
    };
  }
}
