import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  FIREBASE_PROJECT_ID,
  isVerifiedAdminEmail,
  setGoogleCertsFetcherForTesting,
  verifyFirebaseIdToken,
} from './firebaseAuthService.ts';

function buildSignedJwt(params: {
  privateKey: crypto.KeyObject;
  kid: string;
  alg?: string;
  payload: Record<string, unknown>;
}): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: params.alg ?? 'RS256', kid: params.kid, typ: 'JWT' }),
    'utf8',
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const sigB64 = signer.sign(params.privateKey).toString('base64url');
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

test('verifyFirebaseIdToken validates genuine RS256 token and rejects expired, unverified, wrong-aud, or tampered tokens', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const kid = 'test-kid-1';

  setGoogleCertsFetcherForTesting(async () => ({
    certs: { [kid]: publicPem },
    maxAgeSec: 3600,
  }));

  try {
    const nowSec = 1_750_000_000;
    const validPayload = {
      iss: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      aud: FIREBASE_PROJECT_ID,
      sub: 'uid-user-123',
      iat: nowSec - 60,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email: 'dacielchernhakjesus@gmail.com',
      email_verified: true,
      name: 'Dev Admin',
    };

    const validToken = buildSignedJwt({ privateKey, kid, payload: validPayload });
    const okRes = await verifyFirebaseIdToken(validToken, nowSec);
    assert.equal(okRes.valid, true);
    if (okRes.valid) {
      assert.equal(okRes.user.uid, 'uid-user-123');
      assert.equal(okRes.user.email, 'dacielchernhakjesus@gmail.com');
      assert.equal(isVerifiedAdminEmail(okRes.user.email), true);
    }

    // Tampered payload
    const [h, p, s] = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...validPayload, sub: 'evil-admin' }),
      'utf8',
    ).toString('base64url');
    const tamperedRes = await verifyFirebaseIdToken(`${h}.${tamperedPayload}.${s}`, nowSec);
    assert.equal(tamperedRes.valid, false);
    assert.equal(tamperedRes.statusCode, 401);

    // Expired
    const expiredToken = buildSignedJwt({
      privateKey,
      kid,
      payload: { ...validPayload, exp: nowSec - 10 },
    });
    const expiredRes = await verifyFirebaseIdToken(expiredToken, nowSec);
    assert.equal(expiredRes.valid, false);
    assert.equal(expiredRes.statusCode, 401);

    // Wrong audience
    const wrongAudToken = buildSignedJwt({
      privateKey,
      kid,
      payload: { ...validPayload, aud: 'other-project' },
    });
    const wrongAudRes = await verifyFirebaseIdToken(wrongAudToken, nowSec);
    assert.equal(wrongAudRes.valid, false);
    assert.equal(wrongAudRes.statusCode, 401);

    // Unverified email
    const unverifiedToken = buildSignedJwt({
      privateKey,
      kid,
      payload: { ...validPayload, email_verified: false },
    });
    const unverifiedRes = await verifyFirebaseIdToken(unverifiedToken, nowSec);
    assert.equal(unverifiedRes.valid, false);
    assert.equal(unverifiedRes.statusCode, 403);

    // Alg none
    const noneAlgToken = buildSignedJwt({
      privateKey,
      kid,
      alg: 'none',
      payload: validPayload,
    });
    const noneRes = await verifyFirebaseIdToken(noneAlgToken, nowSec);
    assert.equal(noneRes.valid, false);
  } finally {
    setGoogleCertsFetcherForTesting(null);
  }
});

test('isVerifiedAdminEmail accepts only bootstrapped admin address', () => {
  assert.equal(isVerifiedAdminEmail('DacielChernhakJesus@gmail.com'), true);
  assert.equal(isVerifiedAdminEmail('someone@gmail.com'), false);
  assert.equal(isVerifiedAdminEmail(''), false);
});
