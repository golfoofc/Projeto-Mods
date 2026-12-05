import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const BOOTSTRAPPED_ADMIN_EMAILS = new Set(['dacielchernhakjesus@gmail.com']);

function resolveFirebaseProjectId(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
      if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // fallback below
  }
  return 'elaborate-cursor-jdrm3';
}

export const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export type FirebaseVerifyResult =
  | { valid: true; user: VerifiedFirebaseUser }
  | { valid: false; statusCode: 401 | 403 | 503; error: string };

interface GoogleCertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: GoogleCertCache | null = null;
let inFlightCertFetch: Promise<Record<string, string>> | null = null;

type CertsFetcherFn = () => Promise<{ certs: Record<string, string>; maxAgeSec: number }>;
type CustomVerifierFn = (
  token: string,
  nowSec?: number,
) => Promise<FirebaseVerifyResult>;

let customCertsFetcher: CertsFetcherFn | null = null;
let customVerifierForTesting: CustomVerifierFn | null = null;

export function setGoogleCertsFetcherForTesting(fn: CertsFetcherFn | null): void {
  customCertsFetcher = fn;
  certCache = null;
  inFlightCertFetch = null;
}

export function setFirebaseTokenVerifierForTesting(fn: CustomVerifierFn | null): void {
  customVerifierForTesting = fn;
}

function parseMaxAgeFromCacheControl(header: string | null): number {
  if (!header) return 3600;
  const match = header.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const sec = Number(match[1]);
  if (!Number.isFinite(sec)) return 3600;
  return Math.max(60, Math.min(86400, sec));
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > now) {
    return certCache.certs;
  }

  if (inFlightCertFetch && !forceRefresh) {
    return inFlightCertFetch;
  }

  inFlightCertFetch = (async () => {
    if (customCertsFetcher) {
      const { certs, maxAgeSec } = await customCertsFetcher();
      certCache = {
        certs,
        expiresAtMs: Date.now() + Math.max(60, maxAgeSec) * 1000,
      };
      return certs;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(GOOGLE_CERTS_URL, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`Google securetoken certs HTTP ${res.status}`);
      }
      const certs = (await res.json()) as Record<string, string>;
      if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
        throw new Error('Google securetoken certs payload vazio.');
      }
      const maxAgeSec = parseMaxAgeFromCacheControl(res.headers.get('cache-control'));
      certCache = {
        certs,
        expiresAtMs: Date.now() + maxAgeSec * 1000,
      };
      return certs;
    } catch (err) {
      clearTimeout(timer);
      if (certCache && certCache.certs && Object.keys(certCache.certs).length > 0) {
        return certCache.certs;
      }
      throw err;
    } finally {
      inFlightCertFetch = null;
    }
  })();

  return inFlightCertFetch;
}

export function isVerifiedAdminEmail(email: string | undefined | null): boolean {
  if (typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return BOOTSTRAPPED_ADMIN_EMAILS.has(normalized);
}

export function extractFirebaseIdTokenFromReq(req: Pick<express.Request, 'headers'>): string | null {
  const rawAuth = req.headers?.authorization;
  if (typeof rawAuth !== 'string') return null;
  const trimmed = rawAuth.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  // Firebase ID Tokens são JWTs de 3 segmentos (header.payload.sig)
  if (!token || token.split('.').length !== 3) return null;
  return token;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(
  idToken: string | undefined | null,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<FirebaseVerifyResult> {
  if (customVerifierForTesting) {
    return customVerifierForTesting(typeof idToken === 'string' ? idToken : '', nowSec);
  }

  if (typeof idToken !== 'string' || !idToken.trim()) {
    return { valid: false, statusCode: 401, error: 'Token de autenticação Firebase ausente.' };
  }

  const parts = idToken.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, statusCode: 401, error: 'Formato de token Firebase inválido.' };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown; typ?: unknown }>(headerB64);
  const payload = decodeBase64UrlJson<{
    iss?: unknown;
    aud?: unknown;
    sub?: unknown;
    user_id?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
  }>(payloadB64);

  if (!header || !payload) {
    return { valid: false, statusCode: 401, error: 'Token Firebase malformado.' };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return { valid: false, statusCode: 401, error: 'Cabeçalho criptográfico do token inválido.' };
  }

  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIssuer) {
    return { valid: false, statusCode: 401, error: 'Token emitido para outro projeto ou emissor.' };
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128) {
    return { valid: false, statusCode: 401, error: 'Identificador de usuário inválido no token.' };
  }

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { valid: false, statusCode: 401, error: 'Sessão Firebase expirada. Faça login novamente.' };
  }

  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { valid: false, statusCode: 401, error: 'Timestamp de emissão do token inválido.' };
  }

  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    return { valid: false, statusCode: 401, error: 'Timestamp de autenticação do token inválido.' };
  }

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await fetchGooglePublicCerts(true);
    }
  } catch {
    return {
      valid: false,
      statusCode: 503,
      error: 'Não foi possível validar chaves públicas de autenticação com o Google.',
    };
  }

  const pemCert = certs[header.kid];
  if (!pemCert || typeof pemCert !== 'string') {
    return { valid: false, statusCode: 401, error: 'Chave pública correspondente ao token não encontrada.' };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(pemCert, Buffer.from(signatureB64, 'base64url'));
    if (!signatureValid) {
      return { valid: false, statusCode: 401, error: 'Assinatura criptográfica do token inválida.' };
    }
  } catch {
    return { valid: false, statusCode: 401, error: 'Erro ao verificar assinatura do token Firebase.' };
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  if (!emailVerified || !email) {
    return {
      valid: false,
      statusCode: 403,
      error: 'A conta precisa ter um e-mail Google verificado.',
    };
  }

  return {
    valid: true,
    user: {
      uid: sub,
      email,
      emailVerified: true,
      name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    },
  };
}
