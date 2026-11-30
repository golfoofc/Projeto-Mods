import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  decryptByokPayload,
  encryptByokPayload,
  getSyncLocalApiConfig,
  syncLocalApiConfigMirror,
} from './storage.ts';

test('BYOK Storage: nunca grava customApiKey em texto puro no localStorage e migra legado com limpeza', async () => {
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;

  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, v);
    },
  };

  try {
    const sampleUserKey = 'sk-or-v1-test-user-byok-secret-1234567890';
    syncLocalApiConfigMirror({
      ...DEFAULT_SETTINGS,
      apiMode: 'custom_openrouter',
      customApiKey: sampleUserKey,
      customOpenRouterModel: 'openai/gpt-4o-mini',
    });

    const rawStored = store.get('mods_golfo_custom_api_config') || '';
    assert.equal(rawStored.includes(sampleUserKey), false, 'Chave BYOK não pode ir em texto puro para localStorage');
    const parsedStored = JSON.parse(rawStored) as Record<string, unknown>;
    assert.equal(parsedStored.hasCustomApiKey, true);
    assert.equal('customApiKey' in parsedStored, false);

    const active = getSyncLocalApiConfig();
    assert.equal(active.customApiKey, sampleUserKey);
    assert.equal(active.apiMode, 'custom_openrouter');

    // Simula dado legado em texto puro e verifica limpeza automática ao ler
    syncLocalApiConfigMirror({
      ...DEFAULT_SETTINGS,
      apiMode: 'mods_golfo',
      customApiKey: '',
    });
    const legacyKey = 'nvapi-legacy-plain-test-999999999999';
    store.set(
      'mods_golfo_custom_api_config',
      JSON.stringify({
        apiMode: 'custom_nvidia',
        customApiKey: legacyKey,
        customOpenRouterModel: 'openrouter/auto',
      }),
    );

    const migrated = getSyncLocalApiConfig();
    assert.equal(migrated.customApiKey, legacyKey);
    assert.equal(
      (store.get('mods_golfo_custom_api_config') || '').includes(legacyKey),
      false,
      'Chave legada em texto puro deve ser removida do localStorage após leitura',
    );
  } finally {
    syncLocalApiConfigMirror(DEFAULT_SETTINGS);
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
});

test('BYOK WebCrypto AES-GCM: criptografa e autentica chave privada sem vazar texto puro', async () => {
  const key = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  assert.equal(key.extractable, false);

  const secret = 'sk-or-v1-byok-confidential-token-987654';
  const { iv, ciphertext } = await encryptByokPayload(secret, key);

  const cipherTextUtf8 = Buffer.from(ciphertext).toString('utf8');
  assert.equal(cipherTextUtf8.includes(secret), false);

  const recovered = await decryptByokPayload(iv, ciphertext, key);
  assert.equal(recovered, secret);

  // Adulteração do ciphertext deve falhar na verificação GCM
  const tampered = ciphertext.slice(0);
  const view = new Uint8Array(tampered);
  view[0] ^= 0xff;
  await assert.rejects(() => decryptByokPayload(iv, tampered, key));
});
