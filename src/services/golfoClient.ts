import { getRegisteredFirebaseIdToken } from '../utils/apiClient.ts';

export type BanScope = 'account' | 'network' | 'device';

export interface GolfoVerifyCodeSuccess {
  authorized: true;
  token: string;
  expiresAt: number;
  durationMinutes: number;
  serverNowMs: number;
}

export interface GolfoVerifyCodeFailure {
  authorized: false;
  triggerSuspension: boolean;
  suspendedUntilMs?: number;
  reason: string;
  serverNowMs: number;
  error: string;
  code?: string;
}

export type GolfoVerifyCodeResult = GolfoVerifyCodeSuccess | GolfoVerifyCodeFailure;

export interface ServerAccessBanRecord {
  id: string;
  scope: BanScope;
  permanent: boolean;
  reason: string;
  bannedAtMs: number;
  expiresAtMs: number | null;
  uid?: string;
  email?: string;
  networkId?: string;
  networkLabel?: string;
  deviceId?: string;
  deviceFingerprint?: string;
  deviceLabel?: string;
  targetName?: string;
}

export interface ServerSuspensionCheckResult {
  suspended: boolean;
  banned: boolean;
  serverReachable: boolean;
  banId?: string;
  scope?: BanScope;
  permanent?: boolean;
  suspendedUntilMs?: number | null;
  reason?: string;
  uid?: string;
  email?: string;
  networkId?: string;
  networkLabel?: string;
  deviceLabel?: string;
  serverNowMs: number;
}

export interface ServerReformaStatus {
  active: boolean;
  title: string;
  reason: string;
  plannedChangesSummary: string;
  lastReleasedChangelog: string;
  revisionNumber: number;
  activatedAtMs: number | null;
  deactivatedAtMs: number | null;
  estimatedEndAt: string;
  updatedAtMs: number;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function buildGolfoHeaders(golfoToken?: string, jsonBody = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (jsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  const idToken = await getRegisteredFirebaseIdToken();
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }
  if (golfoToken) {
    headers['X-Golfo-Session'] = golfoToken;
  }
  return headers;
}

export async function fetchGolfoStatus(): Promise<{
  codeConfigured: boolean;
  serverNowMs: number;
}> {
  try {
    const res = await fetch('/api/golfo/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) {
      return { codeConfigured: true, serverNowMs: Date.now() };
    }
    const data = await parseJsonSafe(res);
    return {
      codeConfigured: typeof data.codeConfigured === 'boolean' ? data.codeConfigured : true,
      serverNowMs: Number(data.serverNowMs) || Date.now(),
    };
  } catch {
    return { codeConfigured: true, serverNowMs: Date.now() };
  }
}

export async function setupInitialGolfoCode(
  code: string,
): Promise<{ success: boolean; configured?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/golfo/setup-code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: await buildGolfoHeaders(undefined, true),
      body: JSON.stringify({ code }),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return {
        success: false,
        error:
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Falha ao configurar o código da Área Golfo.',
      };
    }
    return { success: true, configured: Boolean(data.configured ?? true) };
  } catch {
    return { success: false, error: 'Erro de comunicação ao configurar código no servidor.' };
  }
}

export async function fetchServerNetworkContext(): Promise<{
  networkId: string;
  networkLabel: string;
} | null> {
  try {
    const res = await fetch('/api/golfo/network-context', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe(res);
    if (typeof data.networkId === 'string' && data.networkId) {
      return {
        networkId: data.networkId,
        networkLabel: typeof data.networkLabel === 'string' ? data.networkLabel : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyGolfoAccessCode(params: {
  code: string;
  uid?: string;
  email?: string | null;
  deviceId?: string;
  deviceFingerprint?: string;
}): Promise<GolfoVerifyCodeResult> {
  const res = await fetch('/api/golfo/verify-code', {
    method: 'POST',
    credentials: 'same-origin',
    headers: await buildGolfoHeaders(undefined, true),
    body: JSON.stringify({
      code: params.code,
      uid: params.uid,
      email: params.email ?? undefined,
      deviceId: params.deviceId,
      deviceFingerprint: params.deviceFingerprint,
    }),
  });
  const data = await parseJsonSafe(res);
  if (res.ok && data.authorized === true && typeof data.token === 'string') {
    return {
      authorized: true,
      token: data.token,
      expiresAt: Number(data.expiresAt) || Date.now() + 30 * 60 * 1000,
      durationMinutes: Number(data.durationMinutes) || 30,
      serverNowMs: Number(data.serverNowMs) || Date.now(),
    };
  }
  return {
    authorized: false,
    triggerSuspension: Boolean(data.triggerSuspension),
    suspendedUntilMs:
      typeof data.suspendedUntilMs === 'number' ? data.suspendedUntilMs : undefined,
    reason:
      typeof data.reason === 'string' && data.reason
        ? data.reason
        : 'Tentativa não autorizada com código incorreto na Área Golfo.',
    serverNowMs: Number(data.serverNowMs) || Date.now(),
    error:
      typeof data.error === 'string' && data.error
        ? data.error
        : 'Código incorreto. Acesso negado.',
    code: typeof data.code === 'string' ? data.code : undefined,
  };
}

export async function checkGolfoSession(
  token: string,
): Promise<{ valid: boolean; expiresAt?: number; remainingMs?: number }> {
  if (!token) return { valid: false };
  try {
    const res = await fetch('/api/golfo/session', {
      method: 'GET',
      credentials: 'same-origin',
      headers: await buildGolfoHeaders(token, false),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok || !data.valid) return { valid: false };
    return {
      valid: true,
      expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : undefined,
      remainingMs: typeof data.remainingMs === 'number' ? data.remainingMs : undefined,
    };
  } catch {
    return { valid: false };
  }
}

export async function checkServerSuspension(params: {
  uid?: string;
  email?: string | null;
  deviceId?: string;
  deviceFingerprint?: string;
}): Promise<ServerSuspensionCheckResult> {
  try {
    const qs = new URLSearchParams();
    if (params.uid) qs.set('uid', params.uid);
    if (params.email) qs.set('email', params.email);
    if (params.deviceId) qs.set('deviceId', params.deviceId);
    if (params.deviceFingerprint) qs.set('deviceFingerprint', params.deviceFingerprint);
    const res = await fetch(`/api/golfo/suspension-check?${qs.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { suspended: false, banned: false, serverReachable: false, serverNowMs: Date.now() };
    }
    const data = await parseJsonSafe(res);
    const scope =
      data.scope === 'device' || data.scope === 'network' || data.scope === 'account'
        ? data.scope
        : undefined;
    return {
      suspended: Boolean(data.suspended),
      banned: Boolean(data.banned ?? data.suspended),
      serverReachable: true,
      banId: typeof data.banId === 'string' ? data.banId : undefined,
      scope,
      permanent: Boolean(data.permanent),
      suspendedUntilMs:
        typeof data.suspendedUntilMs === 'number'
          ? data.suspendedUntilMs
          : data.suspendedUntilMs === null
            ? null
            : undefined,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
      uid: typeof data.uid === 'string' ? data.uid : undefined,
      email: typeof data.email === 'string' ? data.email : undefined,
      networkId: typeof data.networkId === 'string' ? data.networkId : undefined,
      networkLabel: typeof data.networkLabel === 'string' ? data.networkLabel : undefined,
      deviceLabel: typeof data.deviceLabel === 'string' ? data.deviceLabel : undefined,
      serverNowMs: Number(data.serverNowMs) || Date.now(),
    };
  } catch {
    return { suspended: false, banned: false, serverReachable: false, serverNowMs: Date.now() };
  }
}

export async function fetchServerAccessBans(token: string): Promise<ServerAccessBanRecord[]> {
  if (!token) return [];
  try {
    const res = await fetch('/api/golfo/bans', {
      method: 'GET',
      credentials: 'same-origin',
      headers: await buildGolfoHeaders(token, false),
    });
    if (!res.ok) return [];
    const data = await parseJsonSafe(res);
    return Array.isArray(data.bans) ? (data.bans as ServerAccessBanRecord[]) : [];
  } catch {
    return [];
  }
}

export async function applyServerAccessBan(
  token: string,
  payload: {
    scope: BanScope;
    permanent: boolean;
    durationMs?: number;
    reason: string;
    uid?: string;
    email?: string;
    networkId?: string;
    networkLabel?: string;
    deviceId?: string;
    deviceFingerprint?: string;
    deviceLabel?: string;
    targetName?: string;
  },
): Promise<{ success: boolean; records?: ServerAccessBanRecord[]; error?: string }> {
  if (!token) return { success: false, error: 'Sessão da Área Golfo inválida.' };
  try {
    const res = await fetch('/api/golfo/ban', {
      method: 'POST',
      credentials: 'same-origin',
      headers: await buildGolfoHeaders(token, true),
      body: JSON.stringify(payload),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return {
        success: false,
        error: typeof data.error === 'string' ? data.error : 'Falha ao aplicar bloqueio no servidor.',
      };
    }
    return {
      success: true,
      records: Array.isArray(data.records) ? (data.records as ServerAccessBanRecord[]) : [],
    };
  } catch {
    return { success: false, error: 'Erro de comunicação ao aplicar bloqueio no servidor.' };
  }
}

export async function removeServerAccessBan(
  token: string,
  payload: {
    banId?: string;
    scope?: BanScope | 'all';
    uid?: string;
    email?: string | null;
    networkId?: string;
    deviceId?: string;
    deviceFingerprint?: string;
  },
): Promise<{ cleared: boolean; removedCount?: number; error?: string }> {
  if (!token) return { cleared: false, error: 'Sessão da Área Golfo inválida.' };
  try {
    const res = await fetch('/api/golfo/unban', {
      method: 'POST',
      credentials: 'same-origin',
      headers: await buildGolfoHeaders(token, true),
      body: JSON.stringify({
        ...payload,
        email: payload.email ?? undefined,
      }),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return {
        cleared: false,
        error: typeof data.error === 'string' ? data.error : 'Falha ao remover bloqueio no servidor.',
      };
    }
    return {
      cleared: true,
      removedCount: typeof data.removedCount === 'number' ? data.removedCount : 0,
    };
  } catch {
    return { cleared: false, error: 'Erro de comunicação ao remover bloqueio no servidor.' };
  }
}

export async function clearServerSuspensionRemote(
  token: string,
  params: {
    uid?: string;
    email?: string | null;
    networkId?: string;
    deviceId?: string;
    deviceFingerprint?: string;
    includeDeviceAndNetwork?: boolean;
  },
): Promise<void> {
  if (!token) return;
  await fetch('/api/golfo/suspension-clear', {
    method: 'POST',
    credentials: 'same-origin',
    headers: await buildGolfoHeaders(token, true),
    body: JSON.stringify({
      uid: params.uid,
      email: params.email ?? undefined,
      networkId: params.networkId,
      deviceId: params.deviceId,
      deviceFingerprint: params.deviceFingerprint,
      includeDeviceAndNetwork: params.includeDeviceAndNetwork,
    }),
  }).catch(() => {});
}

export async function fetchServerReformaStatus(): Promise<ServerReformaStatus | null> {
  try {
    const res = await fetch('/api/reforma/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe(res);
    return (data.reforma as ServerReformaStatus | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function activateServerReforma(
  token: string,
  payload: {
    title: string;
    reason: string;
    plannedChangesSummary: string;
    estimatedEndAt?: string;
  },
): Promise<{ success: boolean; error?: string }> {
  const res = await fetch('/api/golfo/reforma/activate', {
    method: 'POST',
    credentials: 'same-origin',
    headers: await buildGolfoHeaders(token, true),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    return {
      success: false,
      error: typeof data.error === 'string' ? data.error : 'Falha ao acionar reforma no servidor.',
    };
  }
  return { success: true };
}

export async function verifyAndDeactivateServerReforma(
  token: string,
  payload: { code: string; releasedChangelog?: string },
): Promise<{ allowed: boolean; error?: string; reforma?: ServerReformaStatus }> {
  const res = await fetch('/api/golfo/reforma/verify-off', {
    method: 'POST',
    credentials: 'same-origin',
    headers: await buildGolfoHeaders(token, true),
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok || !data.allowed) {
    return {
      allowed: false,
      error:
        typeof data.error === 'string'
          ? data.error
          : 'Código incorreto ou sessão expirada. A reforma permanece ativa.',
    };
  }
  return {
    allowed: true,
    reforma: data.reforma as ServerReformaStatus | undefined,
  };
}
