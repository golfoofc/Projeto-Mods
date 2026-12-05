import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  activateServerReformaState,
  claimInitialGolfoCode,
  clearServerSuspension,
  createScryptHash,
  deactivateServerReformaState,
  deriveNetworkIdentity,
  extractNetworkIdentityFromRequest,
  getActiveBanForContext,
  getActiveServerSuspension,
  GOLFO_SESSION_TTL_MS,
  GOLFO_SUSPENSION_DURATION_MS,
  isGolfoCodeConfigured,
  issueGolfoSessionToken,
  listActiveAccessBans,
  recordAccessBan,
  recordServerSuspension,
  removeAccessBan,
  resetGolfoConfigForTesting,
  resetServerBansForTesting,
  verifyGolfoCode,
  verifyGolfoSessionToken,
  verifyScryptHash,
} from './golfoService.ts';

test('scrypt hash creation and timing-safe verification work without storing plaintext', () => {
  const sampleSecret = 'SampleTestSecret_9981';
  const hash = createScryptHash(sampleSecret);
  assert.ok(hash.includes(':'));
  assert.equal(hash.includes(sampleSecret), false);
  assert.equal(verifyScryptHash(sampleSecret, hash), true);
  assert.equal(verifyScryptHash('WrongCode123', hash), false);
  assert.equal(verifyScryptHash('', hash), false);
});

test('verifyGolfoCode rejects invalid, empty, or unconfigured codes cleanly', () => {
  const prevHash = process.env.GOLFO_AREA_CODE_HASH;
  const prevPlain = process.env.GOLFO_AREA_CODE;
  try {
    delete process.env.GOLFO_AREA_CODE;
    delete process.env.GOLFO_AREA_CODE_HASH;
    resetGolfoConfigForTesting();
    assert.equal(isGolfoCodeConfigured(), false);
    assert.equal(verifyGolfoCode(''), false);
    assert.equal(verifyGolfoCode('random-code-123'), false);
    assert.equal(verifyGolfoCode('admin'), false);
  } finally {
    resetGolfoConfigForTesting();
    if (prevHash === undefined) delete process.env.GOLFO_AREA_CODE_HASH;
    else process.env.GOLFO_AREA_CODE_HASH = prevHash;
    if (prevPlain === undefined) delete process.env.GOLFO_AREA_CODE;
    else process.env.GOLFO_AREA_CODE = prevPlain;
  }
});

test('first-run Golfo code claim sets scrypt hash once and refuses overwrite', () => {
  const prevHash = process.env.GOLFO_AREA_CODE_HASH;
  const prevPlain = process.env.GOLFO_AREA_CODE;
  try {
    delete process.env.GOLFO_AREA_CODE;
    delete process.env.GOLFO_AREA_CODE_HASH;
    resetGolfoConfigForTesting();

    assert.equal(claimInitialGolfoCode('short').ok, false);
    const first = claimInitialGolfoCode('MyFirstAdminCode#2026');
    assert.equal(first.ok, true);
    assert.equal(isGolfoCodeConfigured(), true);
    assert.equal(verifyGolfoCode('MyFirstAdminCode#2026'), true);
    assert.equal(verifyGolfoCode('WrongCode'), false);

    const second = claimInitialGolfoCode('AnotherCode#2026');
    assert.equal(second.ok, false);
  } finally {
    resetGolfoConfigForTesting();
    if (prevHash === undefined) delete process.env.GOLFO_AREA_CODE_HASH;
    else process.env.GOLFO_AREA_CODE_HASH = prevHash;
    if (prevPlain === undefined) delete process.env.GOLFO_AREA_CODE;
    else process.env.GOLFO_AREA_CODE = prevPlain;
  }
});

test('30-minute Golfo session tokens expire strictly after 30 minutes', () => {
  const startMs = 1_700_000_000_000;
  const { token, expiresAt } = issueGolfoSessionToken(
    { uid: 'dev-uid', email: 'dev@example.com' },
    GOLFO_SESSION_TTL_MS,
    startMs,
  );
  assert.equal(expiresAt, startMs + 30 * 60 * 1000);

  const validAt29Min = verifyGolfoSessionToken(token, startMs + 29 * 60 * 1000);
  assert.equal(validAt29Min.valid, true);
  if (validAt29Min.valid) {
    assert.equal(validAt29Min.remainingMs, 60 * 1000);
  }

  const expiredAt30Min = verifyGolfoSessionToken(token, startMs + 30 * 60 * 1000);
  assert.equal(expiredAt30Min.valid, false);

  const tampered = verifyGolfoSessionToken(`${token.slice(0, -3)}xxx`, startMs + 1000);
  assert.equal(tampered.valid, false);
});

test('server suspension lasts 1 hour and auto-expires afterwards', () => {
  resetServerBansForTesting();
  const startMs = 1_700_000_000_000;
  recordServerSuspension({
    uid: 'user-abc',
    email: 'User@Example.com',
    reason: 'Código inválido na Área Golfo',
    nowMs: startMs,
  });

  const at59Min = getActiveServerSuspension(
    { email: 'user@example.com' },
    startMs + GOLFO_SUSPENSION_DURATION_MS - 60_000,
  );
  assert.ok(at59Min);
  assert.equal(at59Min.reason, 'Código inválido na Área Golfo');

  const at61Min = getActiveServerSuspension(
    { uid: 'user-abc' },
    startMs + GOLFO_SUSPENSION_DURATION_MS + 60_000,
  );
  assert.equal(at61Min, null);

  clearServerSuspension({ uid: 'user-abc', email: 'user@example.com' });
});

test('network ID derivation trusts proxy headers only behind private/loopback proxy and ignores public socket spoofing', () => {
  const fromProxy = extractNetworkIdentityFromRequest({
    headers: { 'x-forwarded-for': '187.45.120.99, 10.0.0.1' },
    ip: '10.0.0.1',
  });
  const direct = deriveNetworkIdentity('::ffff:187.45.120.99');
  assert.equal(fromProxy.networkId, direct.networkId);
  assert.ok(fromProxy.networkId.startsWith('net_'));
  assert.equal(fromProxy.networkLabel, '187.45.x.99');

  const spoofedDirect = extractNetworkIdentityFromRequest({
    headers: { 'x-forwarded-for': '8.8.8.8' },
    socket: { remoteAddress: '200.120.44.18' },
  });
  const expectedSocket = deriveNetworkIdentity('200.120.44.18');
  assert.equal(spoofedDirect.networkId, expectedSocket.networkId);
});

test('network ID ban blocks any account on that network until unbanned or expired', () => {
  resetServerBansForTesting();
  const startMs = 1_700_000_000_000;
  const net = deriveNetworkIdentity('200.120.44.18');

  recordAccessBan({
    scope: 'network',
    permanent: true,
    networkId: net.networkId,
    networkLabel: net.networkLabel,
    reason: 'ID de rede bloqueado pelo dev',
    nowMs: startMs,
  });

  // Mesmo com outra conta Google, continua bloqueado nessa rede
  const blockedOtherAccount = getActiveBanForContext(
    { uid: 'other-user-999', email: 'other@example.com', networkId: net.networkId },
    startMs + 5 * 24 * 60 * 60 * 1000,
  );
  assert.ok(blockedOtherAccount);
  assert.equal(blockedOtherAccount.scope, 'network');
  assert.equal(blockedOtherAccount.permanent, true);

  // Retirar banimento libera imediatamente
  const removed = removeAccessBan({ scope: 'network', networkId: net.networkId });
  assert.ok(removed >= 1);
  assert.equal(
    getActiveBanForContext({ uid: 'other-user-999', networkId: net.networkId }, startMs + 1000),
    null,
  );
});

test('device ban resists VPN (network change), account switch, and cleared localStorage until dev unbans', () => {
  resetServerBansForTesting();
  const startMs = 1_700_000_000_000;
  const originalNet = deriveNetworkIdentity('189.10.20.30');
  const vpnNet = deriveNetworkIdentity('45.222.88.14');

  const records = recordAccessBan({
    scope: 'device',
    permanent: true,
    uid: 'bad-user-1',
    email: 'bad@example.com',
    deviceId: 'dev_0123456789abcdef0123456789abcdef',
    deviceFingerprint: 'fp_fedcba9876543210fedcba9876543210fedcba9876543210',
    deviceLabel: 'Windows • Chrome • 1920x1080',
    networkId: originalNet.networkId,
    networkLabel: originalNet.networkLabel,
    reason: 'Bloqueio total por dispositivo',
    nowMs: startMs,
  });
  assert.equal(records.length, 2);

  // 1. Usuário ativa VPN e troca de conta Google (uid/email/networkId mudam, deviceId/fp mantidos)
  const blockedWithVpnAndNewAccount = getActiveBanForContext(
    {
      uid: 'new-alt-user-2',
      email: 'alt@example.com',
      networkId: vpnNet.networkId,
      deviceId: 'dev_0123456789abcdef0123456789abcdef',
      deviceFingerprint: 'fp_fedcba9876543210fedcba9876543210fedcba9876543210',
    },
    startMs + 30 * 24 * 60 * 60 * 1000,
  );
  assert.ok(blockedWithVpnAndNewAccount);
  assert.equal(blockedWithVpnAndNewAccount.scope, 'device');

  // 2. Usuário limpa localStorage/cookies ou abre anônima (deviceId muda, mas deviceFingerprint continua o mesmo!)
  const blockedWithoutDeviceId = getActiveBanForContext(
    {
      uid: 'incognito-user-3',
      email: 'incognito@example.com',
      networkId: vpnNet.networkId,
      deviceId: 'dev_brand_new_999999999999999999999999',
      deviceFingerprint: 'fp_fedcba9876543210fedcba9876543210fedcba9876543210',
    },
    startMs + 60 * 24 * 60 * 60 * 1000,
  );
  assert.ok(blockedWithoutDeviceId);
  assert.equal(blockedWithoutDeviceId.scope, 'device');

  // 3. Desenvolvedor retira o banimento usando banId: remove dev e fp juntos!
  const removedCount = removeAccessBan({ banId: records[0].id });
  assert.equal(removedCount, 2);
  assert.equal(listActiveAccessBans(startMs + 60 * 24 * 60 * 60 * 1000).length, 0);
  assert.equal(
    getActiveBanForContext({
      uid: 'new-alt-user-2',
      networkId: vpnNet.networkId,
      deviceId: 'dev_0123456789abcdef0123456789abcdef',
      deviceFingerprint: 'fp_fedcba9876543210fedcba9876543210fedcba9876543210',
    }),
    null,
  );
});

test('server reforma mirror transitions cleanly and increments revision on deactivation', () => {
  const active = activateServerReformaState({
    title: 'Reforma de Estúdio',
    reason: 'Atualização de modelos e correções',
    plannedChangesSummary: '- Novo suporte 3D\n- Ajustes na IA',
    nowMs: 1_700_000_000_000,
  });
  assert.equal(active.active, true);
  assert.equal(active.title, 'Reforma de Estúdio');

  const deactivated = deactivateServerReformaState({
    releasedChangelog: '- Correções aplicadas',
    nowMs: 1_700_000_500_000,
  });
  assert.equal(deactivated.active, false);
  assert.equal(deactivated.lastReleasedChangelog, '- Correções aplicadas');
  assert.ok(deactivated.revisionNumber >= 1);
});

test('Golfo verification uses strict salted scrypt format without hardcoded passcode literal in source', () => {
  const serviceSource = fs.readFileSync(path.resolve('server/golfoService.ts'), 'utf8');
  assert.ok(serviceSource.includes('scryptSync'));
  assert.ok(serviceSource.includes('timingSafeEqual'));
  assert.equal(/[0-9a-f]{32}:[0-9a-f]{128}/.test(serviceSource), false);

  const prevHash = process.env.GOLFO_AREA_CODE_HASH;
  const prevPlain = process.env.GOLFO_AREA_CODE;
  try {
    delete process.env.GOLFO_AREA_CODE;
    process.env.GOLFO_AREA_CODE_HASH = createScryptHash('ValidEnvGolfoPass#2026');
    assert.equal(verifyGolfoCode('ValidEnvGolfoPass#2026'), true);
    assert.equal(verifyGolfoCode('WrongPass'), false);
  } finally {
    if (prevHash === undefined) delete process.env.GOLFO_AREA_CODE_HASH;
    else process.env.GOLFO_AREA_CODE_HASH = prevHash;
    if (prevPlain === undefined) delete process.env.GOLFO_AREA_CODE;
    else process.env.GOLFO_AREA_CODE = prevPlain;
  }
});

test('malformed GOLFO_AREA_CODE_HASH env value does not break scrypt verification', () => {
  const prevHash = process.env.GOLFO_AREA_CODE_HASH;
  const prevPlain = process.env.GOLFO_AREA_CODE;
  try {
    process.env.GOLFO_AREA_CODE = '';
    process.env.GOLFO_AREA_CODE_HASH = 'not-a-valid-scrypt-hash';
    assert.equal(verifyGolfoCode('wrong-code'), false);
  } finally {
    if (prevHash === undefined) delete process.env.GOLFO_AREA_CODE_HASH;
    else process.env.GOLFO_AREA_CODE_HASH = prevHash;
    if (prevPlain === undefined) delete process.env.GOLFO_AREA_CODE;
    else process.env.GOLFO_AREA_CODE = prevPlain;
  }
});
