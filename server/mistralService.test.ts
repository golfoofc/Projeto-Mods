import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISTRAL_BASE_URL,
  fetchMistralModels,
  generateMistralJson,
  getMistralApiKey,
  isMistralModel,
} from './mistralService.ts';

test('Mistral Config: chave e endpoint configurados corretamente', () => {
  assert.equal(MISTRAL_BASE_URL, 'https://api.mistral.ai/v1');
  const key = getMistralApiKey();
  assert.ok(key.startsWith('mstrl_'));
  assert.equal(key, 'mstrl_61XyRhBXfMy7HwWH8BQYs0kVGTIYEGlp_27ual2');
});

test('Mistral Catalog & Plan Filter: exibe modelos somente quando a assinatura/orçamento da API está ativo', async () => {
  const catalog = await fetchMistralModels(true);
  assert.equal(catalog.ok, true);
  if (!catalog.planActive) {
    assert.equal(catalog.models.length, 0);
    assert.equal(isMistralModel('mistral-small-latest'), false);
  } else {
    assert.ok(catalog.models.length >= 10);
    assert.equal(isMistralModel('mistral-small-latest'), true);
  }
  assert.equal(isMistralModel('mistral-small:free'), false);
  assert.equal(isMistralModel('bazaarlink/mistral-small'), false);
});

test('Mistral Completion: retorna JSON válido ou erro HTTP estruturado (ex: 402 sem assinatura)', async () => {
  try {
    const result = await generateMistralJson<{ ok: boolean }>({
      model: 'mistral-small-latest',
      systemInstruction: 'Responda apenas com JSON válido.',
      contents: 'Retorne exatamente {"ok": true}',
      maxTokens: 80,
      timeoutMs: 12000,
    });
    assert.equal(result.ok, true);
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode;
    assert.ok(
      status === 402 || status === 429 || status === 503 || status === 504,
      `Erro inesperado na Mistral AI: ${String(err)}`,
    );
  }
});
