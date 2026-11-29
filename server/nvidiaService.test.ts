import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NVIDIA_API_KEY,
  getNvidiaApiKey,
  isNvidiaModel,
  getCachedNvidiaModels,
  NVIDIA_PRIORITY_MODELS,
  getNvidiaModelStatusSummary,
} from './nvidiaService.ts';

test('NVIDIA NIM Config: chave padrão oficial nvapi-... configurada', () => {
  const key = getNvidiaApiKey();
  assert.ok(key.startsWith('nvapi-'), 'Chave da NVIDIA deve iniciar com o prefixo oficial nvapi-');
  assert.equal(key, DEFAULT_NVIDIA_API_KEY);

  const customKey = getNvidiaApiKey('nvapi-custom-key-123456');
  assert.equal(customKey, 'nvapi-custom-key-123456', 'Deve aceitar chave customizada do cliente');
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

test('NVIDIA Status Summary: reporta disponível quando catálogo acessível', () => {
  const summary = getNvidiaModelStatusSummary('nvidia/nemotron-3.5-lightning-30b-a3b', true);
  assert.equal(summary.status, 'available');
  assert.ok(summary.statusMessage.includes('Golfo AI'));
});
