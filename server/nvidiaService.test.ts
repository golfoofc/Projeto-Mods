import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNvidiaApiKey,
  isNvidiaModel,
  getCachedNvidiaModels,
  NVIDIA_PRIORITY_MODELS,
  getNvidiaModelStatusSummary,
  callNvidiaChatCompletion,
} from './nvidiaService.ts';

test('NVIDIA NIM Config: lê exclusivamente de process.env.NVIDIA_API_KEY ou BYOK nvapi-', async () => {
  const prevEnv = process.env.NVIDIA_API_KEY;
  try {
    delete process.env.NVIDIA_API_KEY;
    assert.equal(getNvidiaApiKey(), '', 'Sem secret no ambiente não deve haver chave fixa no código');

    await assert.rejects(
      () =>
        callNvidiaChatCompletion({
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          systemInstruction: 'teste',
          contents: 'teste',
        }),
      (err: Error & { statusCode?: number }) => err.statusCode === 503,
    );

    process.env.NVIDIA_API_KEY = 'nvapi-mock-env-secret-0001';
    assert.equal(getNvidiaApiKey(), 'nvapi-mock-env-secret-0001');

    const customKey = getNvidiaApiKey('nvapi-custom-key-123456');
    assert.equal(customKey, 'nvapi-custom-key-123456', 'Deve aceitar chave customizada BYOK do cliente');
  } finally {
    if (prevEnv === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = prevEnv;
  }
});

test('NVIDIA Models: reconhece modelos prioritários como nemotron e mistral large', () => {
  assert.ok(isNvidiaModel('nvidia/nemotron-3.5-lightning-30b-a3b'));
  assert.ok(isNvidiaModel('mistralai/mistral-large-4-1t-a52b'));
  assert.ok(isNvidiaModel('z-ai/glm-5.3-flash'));
  assert.equal(isNvidiaModel('modelo-inexistente-xyz'), false);
});

test('NVIDIA Catalog: retorna catálogo com descrições em pt-BR e metadados', () => {
  const cached = getCachedNvidiaModels();
  assert.ok(cached.length >= NVIDIA_PRIORITY_MODELS.length);
  const nemotron = cached.find((m) => m.id === 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.ok(nemotron);
  assert.equal(nemotron.tier, 'free');
  assert.ok(nemotron.name.includes('Golfo AI'));
});

test('NVIDIA Status Summary: reporta disponível quando catálogo acessível e indisponível quando sem secret', () => {
  const summary = getNvidiaModelStatusSummary('nvidia/nemotron-3.5-lightning-30b-a3b', true);
  assert.equal(summary.status, 'available');
  assert.ok(summary.statusMessage.includes('Golfo AI'));

  const unconfigured = getNvidiaModelStatusSummary('nvidia/nemotron-3.5-lightning-30b-a3b', false);
  assert.equal(unconfigured.status, 'unavailable');
});
