import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAZAARLINK_BASE_URL,
  fetchBazaarLinkModels,
  generateBazaarLinkJson,
  getBazaarLinkApiKey,
  getCachedBazaarLinkModels,
  isBazaarLinkModel,
  toBazaarLinkApiModelId,
} from './bazaarlinkService.ts';
import { isNvidiaModel } from './nvidiaService.ts';

test('BazaarLink Config: lê exclusivamente de process.env.BAZAARLINK_API_KEY sem segredo hardcoded', () => {
  assert.equal(BAZAARLINK_BASE_URL, 'https://api.bazaarlink.ai/v1');
  const prevEnv = process.env.BAZAARLINK_API_KEY;
  try {
    delete process.env.BAZAARLINK_API_KEY;
    assert.equal(getBazaarLinkApiKey(), '');

    process.env.BAZAARLINK_API_KEY = 'sk-bl-mock-env-secret-0001';
    assert.equal(getBazaarLinkApiKey(), 'sk-bl-mock-env-secret-0001');
  } finally {
    if (prevEnv === undefined) delete process.env.BAZAARLINK_API_KEY;
    else process.env.BAZAARLINK_API_KEY = prevEnv;
  }
});

test('BazaarLink Prefix & Routing: aceita apenas modelos disponíveis no plano e evita colisão', () => {
  assert.equal(isBazaarLinkModel('bazaarlink/qwen/qwen3.7-flash:free'), true);
  assert.equal(isBazaarLinkModel('bazaarlink/beam-free'), true);
  assert.equal(isBazaarLinkModel('bazaarlink/gpt-6-luna'), false);
  assert.equal(isBazaarLinkModel('gpt-6-luna'), false);
  assert.equal(isNvidiaModel('bazaarlink/qwen/qwen3.7-flash:free'), false);
  assert.equal(toBazaarLinkApiModelId('bazaarlink/qwen/qwen3.7-flash:free'), 'qwen/qwen3.7-flash:free');
});

test('BazaarLink Catalog: mantém catálogo local de modelos gratuitos mesmo sem secret configurado', async () => {
  const cached = getCachedBazaarLinkModels();
  assert.ok(cached.length >= 6);
  assert.ok(cached.every((m) => m.id.startsWith('bazaarlink/') && m.tier === 'free'));

  const catalog = await fetchBazaarLinkModels(true);
  assert.ok(catalog.models.length >= 6);
  if (!getBazaarLinkApiKey()) {
    assert.equal(catalog.ok, false);
  }
});

test('BazaarLink Live Completion: gera JSON válido quando configurado ou HTTP 503 sem secret', async () => {
  try {
    const result = await generateBazaarLinkJson<{ ok: boolean }>({
      model: 'bazaarlink/beam-free',
      systemInstruction: 'Responda apenas com JSON válido.',
      contents: 'Retorne exatamente {"ok": true}',
      maxTokens: 100,
      timeoutMs: 15000,
    });
    assert.equal(result.ok, true);
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode;
    assert.ok(
      status === 429 || status === 503 || status === 504,
      `Erro inesperado na BazaarLink: ${String(err)}`,
    );
  }
});
