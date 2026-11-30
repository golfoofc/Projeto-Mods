import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISTRAL_BASE_URL,
  fetchMistralModels,
  generateMistralJson,
  getMistralApiKey,
  isMistralModel,
} from './mistralService.ts';

test('Mistral Config: lê exclusivamente de process.env.MISTRAL_API_KEY sem segredo hardcoded', () => {
  assert.equal(MISTRAL_BASE_URL, 'https://api.mistral.ai/v1');
  const prevEnv = process.env.MISTRAL_API_KEY;
  try {
    delete process.env.MISTRAL_API_KEY;
    assert.equal(getMistralApiKey(), '');

    process.env.MISTRAL_API_KEY = 'mstrl_mock_env_secret_0001';
    assert.equal(getMistralApiKey(), 'mstrl_mock_env_secret_0001');
  } finally {
    if (prevEnv === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = prevEnv;
  }
});

test('Mistral Catalog & Plan Filter: exibe modelos somente quando secret está configurado e plano ativo', async () => {
  const catalog = await fetchMistralModels(true);
  if (!getMistralApiKey()) {
    assert.equal(catalog.ok, false);
    assert.equal(catalog.planActive, false);
    assert.equal(catalog.models.length, 0);
  } else {
    assert.equal(catalog.ok, true);
    if (!catalog.planActive) {
      assert.equal(catalog.models.length, 0);
      assert.equal(isMistralModel('mistral-small-latest'), false);
    } else {
      assert.ok(catalog.models.length >= 10);
      assert.equal(isMistralModel('mistral-small-latest'), true);
    }
  }
  assert.equal(isMistralModel('mistral-small:free'), false);
  assert.equal(isMistralModel('bazaarlink/mistral-small'), false);
});

test('Mistral Completion: retorna JSON válido ou erro HTTP estruturado (402/503)', async () => {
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
