import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const GOLFO_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutos
export const GOLFO_SUSPENSION_DURATION_MS = 60 * 60 * 1000; // 1 hora

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const NETWORK_ID_DOMAIN = 'mods-golfo-network-id-v1';

export type BanScope = 'account' | 'network' | 'device';

export interface GolfoTokenPayload {
  scope: 'golfo-panel';
  uid?: string;
  email?: string;
  iat: number;
  exp: number;
  nonce: string;
}

export interface ServerReformaMirrorState {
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

export interface ServerSuspensionRecord {
  uid?: string;
  email?: string;
  suspendedUntilMs: number;
  reason: string;
  suspendedAtMs: number;
}

export interface AccessBanRecord {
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

let serverReformaState: ServerReformaMirrorState = {
  active: false,
  title: '',
  reason: '',
  plannedChangesSummary: '',
  lastReleasedChangelog: '',
  revisionNumber: 0,
  activatedAtMs: null,
  deactivatedAtMs: null,
  estimatedEndAt: '',
  updatedAtMs: Date.now(),
};

const accessBansByKey = new Map<string, AccessBanRecord>();

let banStoreFilePath: string | null = process.env.NODE_TEST_CONTEXT
  ? null
  : path.resolve(process.cwd(), '.golfo-bans.json');

let golfoConfigFilePath: string | null = process.env.NODE_TEST_CONTEXT
  ? null
  : path.resolve(process.cwd(), '.golfo-config.json');

let inMemoryClaimedCodeHash: string | null = null;

function loadClaimedCodeHashFromDisk(): string | null {
  if (!golfoConfigFilePath) return inMemoryClaimedCodeHash;
  try {
    if (!fs.existsSync(golfoConfigFilePath)) return inMemoryClaimedCodeHash;
    const raw = fs.readFileSync(golfoConfigFilePath, 'utf8');
    if (!raw.trim()) return inMemoryClaimedCodeHash;
    const parsed = JSON.parse(raw) as { codeHash?: unknown };
    if (typeof parsed?.codeHash === 'string' && isValidScryptHashFormat(parsed.codeHash)) {
      inMemoryClaimedCodeHash = parsed.codeHash.trim();
      return inMemoryClaimedCodeHash;
    }
  } catch {
    // ignore corrupt/unreadable config file
  }
  return inMemoryClaimedCodeHash;
}

function getClaimedCodeHash(): string | null {
  return inMemoryClaimedCodeHash || loadClaimedCodeHashFromDisk();
}

export function resetGolfoConfigForTesting(): void {
  inMemoryClaimedCodeHash = null;
}

function loadPersistedBans(): void {
  if (!banStoreFilePath) return;
  try {
    if (!fs.existsSync(banStoreFilePath)) return;
    const raw = fs.readFileSync(banStoreFilePath, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as AccessBanRecord;
      if (typeof rec.id !== 'string' || !rec.id) continue;
      if (!rec.permanent && typeof rec.expiresAtMs === 'number' && rec.expiresAtMs <= now) {
        continue;
      }
      accessBansByKey.set(rec.id, rec);
    }
  } catch {
    // ignore corrupt/unreadable ban cache file
  }
}

function persistBansToDisk(): void {
  if (!banStoreFilePath) return;
  try {
    const records = Array.from(accessBansByKey.values());
    fs.writeFileSync(banStoreFilePath, JSON.stringify(records, null, 2), 'utf8');
  } catch {
    // ignore disk persistence failures
  }
}

loadPersistedBans();

export function configureBanPersistencePath(filePath: string | null): void {
  banStoreFilePath = filePath;
  accessBansByKey.clear();
  if (filePath) {
    loadPersistedBans();
  }
}

export function resetServerBansForTesting(): void {
  accessBansByKey.clear();
  persistBansToDisk();
}

function isValidScryptHashFormat(val: string): boolean {
  return /^[0-9a-f]{16,64}:[0-9a-f]{64,256}$/i.test(val.trim());
}

function getSessionSigningSecret(): string {
  const envSecret = process.env.GOLFO_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 32 && !verifyGolfoCode(envSecret)) {
    return envSecret;
  }
  return EPHEMERAL_SESSION_SECRET;
}

export function createScryptHash(secret: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64, SCRYPT_PARAMS).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyScryptHash(candidate: string, storedHash: string): boolean {
  if (typeof candidate !== 'string' || !candidate || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;

  try {
    const derivedBuf = crypto.scryptSync(candidate, salt, 64, SCRYPT_PARAMS);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function isGolfoCodeConfigured(): boolean {
  const envPlain = process.env.GOLFO_AREA_CODE?.trim();
  if (envPlain && envPlain !== 'MY_GOLFO_AREA_CODE') {
    return true;
  }
  const envHash = process.env.GOLFO_AREA_CODE_HASH?.trim() || '';
  if (isValidScryptHashFormat(envHash)) {
    return true;
  }
  return Boolean(getClaimedCodeHash());
}

export function claimInitialGolfoCode(newCode: string): { ok: true } | { ok: false; error: string } {
  if (typeof newCode !== 'string') {
    return { ok: false, error: 'Código inválido.' };
  }
  const trimmed = newCode.trim();
  if (trimmed.length < 8 || trimmed.length > 128) {
    return { ok: false, error: 'O código inicial deve ter entre 8 e 128 caracteres.' };
  }
  if (isGolfoCodeConfigured()) {
    return { ok: false, error: 'O código da Área Golfo já foi configurado no servidor.' };
  }
  const codeHash = createScryptHash(trimmed);
  inMemoryClaimedCodeHash = codeHash;
  if (golfoConfigFilePath) {
    try {
      fs.writeFileSync(
        golfoConfigFilePath,
        JSON.stringify({ codeHash, updatedAtMs: Date.now() }, null, 2),
        { encoding: 'utf8', mode: 0o600 },
      );
      fs.chmodSync(golfoConfigFilePath, 0o600);
    } catch {
      // keep in memory if disk is read-only
    }
  }
  return { ok: true };
}

export function verifyGolfoCode(candidate: string): boolean {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 128) return false;

  const envPlain = process.env.GOLFO_AREA_CODE?.trim();
  if (envPlain && envPlain !== 'MY_GOLFO_AREA_CODE') {
    const a = Buffer.from(trimmed, 'utf8');
    const b = Buffer.from(envPlain, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  const envHash = process.env.GOLFO_AREA_CODE_HASH?.trim() || '';
  if (isValidScryptHashFormat(envHash)) {
    return verifyScryptHash(trimmed, envHash);
  }

  const claimedHash = getClaimedCodeHash();
  if (claimedHash && isValidScryptHashFormat(claimedHash)) {
    return verifyScryptHash(trimmed, claimedHash);
  }

  return false;
}

export function issueGolfoSessionToken(
  subject: { uid?: string; email?: string } = {},
  ttlMs = GOLFO_SESSION_TTL_MS,
  nowMs = Date.now(),
): { token: string; expiresAt: number } {
  const expiresAt = nowMs + ttlMs;
  const payload: GolfoTokenPayload = {
    scope: 'golfo-panel',
    uid: subject.uid?.slice(0, 128),
    email: subject.email?.slice(0, 150),
    iat: nowMs,
    exp: expiresAt,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt,
  };
}

export function verifyGolfoSessionToken(
  token: string | undefined | null,
  nowMs = Date.now(),
): { valid: true; payload: GolfoTokenPayload; remainingMs: number } | { valid: false } {
  if (typeof token !== 'string' || !token) return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return { valid: false };

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSigningSecret())
      .update(payloadB64)
      .digest('base64url');
    const actualBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (actualBuf.length !== expectedBuf.length) return { valid: false };
    if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return { valid: false };

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as GolfoTokenPayload;
    if (
      !parsed ||
      parsed.scope !== 'golfo-panel' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowMs
    ) {
      return { valid: false };
    }
    return {
      valid: true,
      payload: parsed,
      remainingMs: Math.max(0, parsed.exp - nowMs),
    };
  } catch {
    return { valid: false };
  }
}

export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  return token || null;
}

export function normalizeClientIp(rawIp: string | undefined | null): string {
  if (typeof rawIp !== 'string') return '127.0.0.1';
  let candidate = rawIp.split(',')[0]?.trim() || '';
  if (!candidate) return '127.0.0.1';
  if (candidate.startsWith('::ffff:')) {
    candidate = candidate.slice(7);
  }
  if (candidate === '::1' || candidate === '0:0:0:0:0:0:0:1') {
    return '127.0.0.1';
  }
  // Remove port suffix on IPv4 like 1.2.3.4:5678
  const ipv4PortMatch = candidate.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (ipv4PortMatch) {
    candidate = ipv4PortMatch[1];
  }
  return candidate.slice(0, 64) || '127.0.0.1';
}

export function isTrustedProxyIp(rawIp: string | undefined | null): boolean {
  const ip = normalizeClientIp(rawIp).toLowerCase();
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (Number.isFinite(second) && second >= 16 && second <= 31) return true;
  }
  if (ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  return false;
}

export function maskIpForDisplay(ip: string): string {
  const clean = normalizeClientIp(ip);
  if (clean === '127.0.0.1') {
    return '127.0.0.1 (Local)';
  }
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.x.${parts[3]}`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]}:${parts[1]}:**:${parts[parts.length - 1]}`;
    }
  }
  return clean.slice(0, 24);
}

export function deriveNetworkIdentity(rawIp: string | undefined | null): {
  networkId: string;
  networkLabel: string;
} {
  const normalizedIp = normalizeClientIp(rawIp);
  const networkHash = crypto
    .createHash('sha256')
    .update(`${NETWORK_ID_DOMAIN}:${normalizedIp}`)
    .digest('hex')
    .slice(0, 32);
  return {
    networkId: `net_${networkHash}`,
    networkLabel: maskIpForDisplay(normalizedIp),
  };
}

export function extractTrustedClientIpFromRequest(req: {
  headers?: Record<string, unknown>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  const socketRaw = (req.socket?.remoteAddress || req.ip || '').trim();
  const canTrustProxyHeaders = !socketRaw || isTrustedProxyIp(socketRaw);

  if (canTrustProxyHeaders) {
    const cfIp = req.headers?.['cf-connecting-ip'];
    const cfStr = Array.isArray(cfIp) ? cfIp[0] : typeof cfIp === 'string' ? cfIp : '';
    const xff = req.headers?.['x-forwarded-for'];
    const xffStr = Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff : '';
    const xRealIp = req.headers?.['x-real-ip'];
    const realIpStr = Array.isArray(xRealIp) ? xRealIp[0] : typeof xRealIp === 'string' ? xRealIp : '';
    const forwardedCandidate = (cfStr || xffStr || realIpStr || '').trim();
    if (forwardedCandidate) {
      return normalizeClientIp(forwardedCandidate);
    }
  }

  return normalizeClientIp(socketRaw || '127.0.0.1');
}

export function extractNetworkIdentityFromRequest(req: {
  headers?: Record<string, unknown>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): { networkId: string; networkLabel: string } {
  return deriveNetworkIdentity(extractTrustedClientIpFromRequest(req));
}

function cleanOptionalId(val: unknown, maxLen = 128): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed || undefined;
}

function isBanExpired(record: AccessBanRecord, nowMs: number): boolean {
  return !record.permanent && typeof record.expiresAtMs === 'number' && record.expiresAtMs <= nowMs;
}

export function recordAccessBan(params: {
  scope: BanScope;
  permanent?: boolean;
  durationMs?: number;
  reason?: string;
  uid?: string;
  email?: string;
  networkId?: string;
  networkLabel?: string;
  deviceId?: string;
  deviceFingerprint?: string;
  deviceLabel?: string;
  targetName?: string;
  nowMs?: number;
}): AccessBanRecord[] {
  const nowMs = params.nowMs ?? Date.now();
  const permanent = Boolean(params.permanent);
  const durationMs =
    typeof params.durationMs === 'number' && params.durationMs > 0
      ? params.durationMs
      : GOLFO_SUSPENSION_DURATION_MS;
  const expiresAtMs = permanent ? null : nowMs + durationMs;

  const defaultReason =
    params.scope === 'device'
      ? 'Este dispositivo foi bloqueado pelo desenvolvedor na Área Golfo.'
      : params.scope === 'network'
        ? 'O ID de rede deste dispositivo foi bloqueado pelo desenvolvedor na Área Golfo.'
        : 'Sua conta foi desativada pelo desenvolvedor na Área Golfo.';

  const safeReason = cleanOptionalId(params.reason, 300) || defaultReason;
  const uid = cleanOptionalId(params.uid, 128);
  const email = cleanOptionalId(params.email, 150)?.toLowerCase();
  const networkId = cleanOptionalId(params.networkId, 128);
  const networkLabel = cleanOptionalId(params.networkLabel, 80);
  const deviceId = cleanOptionalId(params.deviceId, 128);
  const deviceFingerprint = cleanOptionalId(params.deviceFingerprint, 128);
  const deviceLabel = cleanOptionalId(params.deviceLabel, 120);
  const targetName = cleanOptionalId(params.targetName, 100);

  const created: AccessBanRecord[] = [];
  const makeRecord = (id: string): AccessBanRecord => ({
    id,
    scope: params.scope,
    permanent,
    reason: safeReason,
    bannedAtMs: nowMs,
    expiresAtMs,
    uid,
    email,
    networkId,
    networkLabel,
    deviceId,
    deviceFingerprint,
    deviceLabel,
    targetName,
  });

  if (params.scope === 'account') {
    if (uid) {
      const rec = makeRecord(`uid:${uid}`);
      accessBansByKey.set(rec.id, rec);
      created.push(rec);
    }
    if (email) {
      const rec = makeRecord(`email:${email}`);
      accessBansByKey.set(rec.id, rec);
      created.push(rec);
    }
  } else if (params.scope === 'network') {
    if (networkId) {
      const rec = makeRecord(`net:${networkId}`);
      accessBansByKey.set(rec.id, rec);
      created.push(rec);
    }
  } else if (params.scope === 'device') {
    if (deviceId) {
      const rec = makeRecord(`dev:${deviceId}`);
      accessBansByKey.set(rec.id, rec);
      created.push(rec);
    }
    if (deviceFingerprint) {
      const rec = makeRecord(`fp:${deviceFingerprint}`);
      accessBansByKey.set(rec.id, rec);
      created.push(rec);
    }
  }

  if (created.length > 0) {
    persistBansToDisk();
  }
  return created;
}

export function getActiveBanForContext(
  params: {
    uid?: string;
    email?: string;
    networkId?: string;
    deviceId?: string;
    deviceFingerprint?: string;
  },
  nowMs = Date.now(),
): AccessBanRecord | null {
  const keysToCheck: string[] = [];
  const deviceId = cleanOptionalId(params.deviceId, 128);
  const deviceFingerprint = cleanOptionalId(params.deviceFingerprint, 128);
  const networkId = cleanOptionalId(params.networkId, 128);
  const uid = cleanOptionalId(params.uid, 128);
  const email = cleanOptionalId(params.email, 150)?.toLowerCase();

  // Prioridade: Dispositivo (resiste a VPN e troca de conta) -> Rede -> Conta
  if (deviceId) keysToCheck.push(`dev:${deviceId}`);
  if (deviceFingerprint) keysToCheck.push(`fp:${deviceFingerprint}`);
  if (networkId) keysToCheck.push(`net:${networkId}`);
  if (uid) keysToCheck.push(`uid:${uid}`);
  if (email) keysToCheck.push(`email:${email}`);

  let pruned = false;
  for (const key of keysToCheck) {
    const rec = accessBansByKey.get(key);
    if (!rec) continue;
    if (isBanExpired(rec, nowMs)) {
      accessBansByKey.delete(key);
      pruned = true;
      continue;
    }
    if (pruned) persistBansToDisk();
    return rec;
  }

  if (pruned) persistBansToDisk();
  return null;
}

export function removeAccessBan(params: {
  banId?: string;
  scope?: BanScope | 'all';
  uid?: string;
  email?: string;
  networkId?: string;
  deviceId?: string;
  deviceFingerprint?: string;
}): number {
  let removed = 0;
  const scopeFilter = params.scope && params.scope !== 'all' ? params.scope : null;

  const deleteByKey = (key: string) => {
    const existing = accessBansByKey.get(key);
    if (!existing) return;
    if (scopeFilter && existing.scope !== scopeFilter) return;
    accessBansByKey.delete(key);
    removed++;
  };

  if (params.banId) {
    const existing = accessBansByKey.get(params.banId.trim());
    if (existing) {
      // Remove também chaves gêmeas ligadas ao mesmo bloqueio (ex.: dev + fp ou uid + email)
      const targetUid = existing.uid;
      const targetEmail = existing.email;
      const targetNet = existing.networkId;
      const targetDev = existing.deviceId;
      const targetFp = existing.deviceFingerprint;
      const targetScope = existing.scope;

      accessBansByKey.delete(existing.id);
      removed++;

      for (const [k, rec] of Array.from(accessBansByKey.entries())) {
        if (rec.scope !== targetScope) continue;
        const matchesSameTarget =
          (targetScope === 'device' &&
            ((targetDev && rec.deviceId === targetDev) ||
              (targetFp && rec.deviceFingerprint === targetFp))) ||
          (targetScope === 'network' && targetNet && rec.networkId === targetNet) ||
          (targetScope === 'account' &&
            ((targetUid && rec.uid === targetUid) || (targetEmail && rec.email === targetEmail)));
        if (matchesSameTarget) {
          accessBansByKey.delete(k);
          removed++;
        }
      }
    }
  }

  const uid = cleanOptionalId(params.uid, 128);
  const email = cleanOptionalId(params.email, 150)?.toLowerCase();
  const networkId = cleanOptionalId(params.networkId, 128);
  const deviceId = cleanOptionalId(params.deviceId, 128);
  const deviceFingerprint = cleanOptionalId(params.deviceFingerprint, 128);

  if (uid && (!scopeFilter || scopeFilter === 'account')) {
    deleteByKey(`uid:${uid}`);
  }
  if (email && (!scopeFilter || scopeFilter === 'account')) {
    deleteByKey(`email:${email}`);
  }
  if (networkId && (!scopeFilter || scopeFilter === 'network')) {
    deleteByKey(`net:${networkId}`);
  }
  if (deviceId && (!scopeFilter || scopeFilter === 'device')) {
    deleteByKey(`dev:${deviceId}`);
  }
  if (deviceFingerprint && (!scopeFilter || scopeFilter === 'device')) {
    deleteByKey(`fp:${deviceFingerprint}`);
  }

  // Varredura adicional por metadados caso a chave principal tenha vindo apenas por uid/email/etc.
  if (uid || email || networkId || deviceId || deviceFingerprint) {
    for (const [k, rec] of Array.from(accessBansByKey.entries())) {
      if (scopeFilter && rec.scope !== scopeFilter) continue;
      const matchesAccount =
        rec.scope === 'account' && ((uid && rec.uid === uid) || (email && rec.email === email));
      const matchesNetwork =
        rec.scope === 'network' && networkId && rec.networkId === networkId;
      const matchesDevice =
        rec.scope === 'device' &&
        ((deviceId && rec.deviceId === deviceId) ||
          (deviceFingerprint && rec.deviceFingerprint === deviceFingerprint));

      if (matchesAccount || matchesNetwork || matchesDevice) {
        accessBansByKey.delete(k);
        removed++;
      }
    }
  }

  if (removed > 0) {
    persistBansToDisk();
  }
  return removed;
}

export function listActiveAccessBans(nowMs = Date.now()): AccessBanRecord[] {
  let pruned = false;
  const active: AccessBanRecord[] = [];
  for (const [key, rec] of Array.from(accessBansByKey.entries())) {
    if (isBanExpired(rec, nowMs)) {
      accessBansByKey.delete(key);
      pruned = true;
      continue;
    }
    active.push({ ...rec });
  }
  if (pruned) persistBansToDisk();
  active.sort((a, b) => b.bannedAtMs - a.bannedAtMs);
  return active;
}

export function recordServerSuspension(params: {
  uid?: string;
  email?: string;
  reason: string;
  nowMs?: number;
}): ServerSuspensionRecord {
  const nowMs = params.nowMs ?? Date.now();
  const created = recordAccessBan({
    scope: 'account',
    permanent: false,
    durationMs: GOLFO_SUSPENSION_DURATION_MS,
    uid: params.uid,
    email: params.email,
    reason: params.reason || 'Tentativa de acesso não autorizado na Área Golfo.',
    nowMs,
  });
  const first = created[0];
  return {
    uid: first?.uid ?? params.uid?.trim().slice(0, 128),
    email: first?.email ?? params.email?.trim().toLowerCase().slice(0, 150),
    suspendedUntilMs: nowMs + GOLFO_SUSPENSION_DURATION_MS,
    reason: first?.reason || params.reason.trim().slice(0, 300) || 'Tentativa de acesso não autorizado na Área Golfo.',
    suspendedAtMs: nowMs,
  };
}

export function clearServerSuspension(params: {
  uid?: string;
  email?: string;
  networkId?: string;
  deviceId?: string;
  deviceFingerprint?: string;
  includeDeviceAndNetwork?: boolean;
}): void {
  removeAccessBan({
    scope: params.includeDeviceAndNetwork ? 'all' : 'account',
    uid: params.uid,
    email: params.email,
    networkId: params.includeDeviceAndNetwork ? params.networkId : undefined,
    deviceId: params.includeDeviceAndNetwork ? params.deviceId : undefined,
    deviceFingerprint: params.includeDeviceAndNetwork ? params.deviceFingerprint : undefined,
  });
}

export function getActiveServerSuspension(
  params: { uid?: string; email?: string },
  nowMs = Date.now(),
): ServerSuspensionRecord | null {
  const match = getActiveBanForContext(
    { uid: params.uid, email: params.email },
    nowMs,
  );
  if (!match || match.scope !== 'account') return null;
  return {
    uid: match.uid,
    email: match.email,
    suspendedUntilMs: match.expiresAtMs ?? nowMs + 100 * 365 * 24 * 60 * 60 * 1000,
    reason: match.reason,
    suspendedAtMs: match.bannedAtMs,
  };
}

export function getServerReformaState(): ServerReformaMirrorState {
  return { ...serverReformaState };
}

export function activateServerReformaState(input: {
  title?: string;
  reason?: string;
  plannedChangesSummary?: string;
  estimatedEndAt?: string;
  nowMs?: number;
}): ServerReformaMirrorState {
  const nowMs = input.nowMs ?? Date.now();
  serverReformaState = {
    ...serverReformaState,
    active: true,
    title: (input.title ?? '').trim().slice(0, 120) || 'Reforma em Andamento',
    reason:
      (input.reason ?? '').trim().slice(0, 500) ||
      'A plataforma está passando por manutenção e melhorias programadas pelo desenvolvedor.',
    plannedChangesSummary: (input.plannedChangesSummary ?? '').trim().slice(0, 2000),
    activatedAtMs: nowMs,
    estimatedEndAt: (input.estimatedEndAt ?? '').trim().slice(0, 40),
    updatedAtMs: nowMs,
  };
  return getServerReformaState();
}

export function deactivateServerReformaState(input: {
  releasedChangelog?: string;
  nowMs?: number;
}): ServerReformaMirrorState {
  const nowMs = input.nowMs ?? Date.now();
  const changelog =
    (input.releasedChangelog ?? '').trim().slice(0, 2000) ||
    serverReformaState.plannedChangesSummary ||
    'Melhorias e atualizações aplicadas na plataforma.';
  serverReformaState = {
    ...serverReformaState,
    active: false,
    lastReleasedChangelog: changelog,
    revisionNumber: serverReformaState.revisionNumber + 1,
    deactivatedAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  return getServerReformaState();
}
