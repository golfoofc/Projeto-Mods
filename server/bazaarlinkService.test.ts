import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAZAARLINK_BASE_URL,
  fetchBazaarLinkModels,
  generateBazaarLinkJson,
  getBazaarLinkApiKey,
  isBazaarLinkModel,
  toBazaarLinkApiModelId,
} from './bazaarlinkService.ts';
import { isNvidiaModel } from './nvidiaService.ts';

test('BazaarLink Config: chave e endpoint configurados corretamente', () => {
  assert.equal(BAZAARLINK_BASE_URL, 'https://api.bazaarlink.ai/v1');
  const key = getBazaarLinkApiKey();
  assert.ok(key.startsWith('sk-bl-'));
  assert.equal(key, 'sk-bl-0a7RfwFAxDoC_oe2f7jwDi1v7Yna8BZ5ANN7k0rJ0qlPtGQo');
});

test('BazaarLink Prefix & Routing: aceita apenas modelos disponíveis no plano e evita colisão', () => {
  assert.equal(isBazaarLinkModel('bazaarlink/qwen/qwen3.7-flash:free'), true);
  assert.equal(isBazaarLinkModel('bazaarlink/beam-free'), true);
  assert.equal(isBazaarLinkModel('bazaarlink/gpt-6-luna'), false);
  assert.equal(isBazaarLinkModel('gpt-6-luna'), false);
  assert.equal(isNvidiaModel('bazaarlink/qwen/qwen3.7-flash:free'), false);
  assert.equal(toBazaarLinkApiModelId('bazaarlink/qwen/qwen3.7-flash:free'), 'qwen/qwen3.7-flash:free');
});

test('BazaarLink Catalog: retorna apenas modelos disponíveis no plano da chave (gratuitos quando saldo = 0)', async () => {
  const catalog = await fetchBazaarLinkModels(true);
  assert.equal(catalog.ok, true);
  assert.ok(catalog.models.length >= 6);
  assert.ok(catalog.models.every((m) => m.id.startsWith('bazaarlink/')));
  if (catalog.remainingCredits <= 0) {
    assert.equal(
      catalog.models.every((m) => m.tier === 'free'),
      true,
    );
  }
});

test('BazaarLink Live Completion: gera JSON válido via modelo gratuito BazaarLink', async () => {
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
