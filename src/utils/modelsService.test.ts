import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areModelsListsIdentical,
  type ModelStatusInfo,
  _resetModelsServiceStateForTesting,
  getCachedModels,
} from './modelsService.ts';

test('areModelsListsIdentical: identifica listas exatamente iguais e evita re-render desnecessário', () => {
  const listA: ModelStatusInfo[] = [
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: 'Nemotron 3.5 Lightning 30B (Golfo AI)',
      description: 'Modelo Golfo AI',
      tier: 'free',
      provider: 'nvidia',
      status: 'available',
      statusMessage: 'Disponível via API Golfo AI ativa.',
    },
    {
      id: 'gemini-3-8-flash',
      name: 'Gemini 3.8 Flash (Golfo AI)',
      description: 'Modelo Golfo AI',
      tier: 'free',
      provider: 'coarena',
      status: 'available',
      statusMessage: 'Disponível para uso imediato via Golfo AI.',
    },
  ];

  const listB: ModelStatusInfo[] = [
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: 'Nemotron 3.5 Lightning 30B (Golfo AI)',
      description: 'Modelo Golfo AI',
      tier: 'free',
      provider: 'nvidia',
      status: 'available',
      statusMessage: 'Disponível via API Golfo AI ativa.',
    },
    {
      id: 'gemini-3-8-flash',
      name: 'Gemini 3.8 Flash (Golfo AI)',
      description: 'Modelo Golfo AI',
      tier: 'free',
      provider: 'coarena',
      status: 'available',
      statusMessage: 'Disponível para uso imediato via Golfo AI.',
    },
  ];

  assert.equal(areModelsListsIdentical(listA, listB), true);
  assert.equal(areModelsListsIdentical(listA, listA), true);
  assert.equal(areModelsListsIdentical([], []), true);
  assert.equal(areModelsListsIdentical(null, null), true);
});

test('areModelsListsIdentical: detecta mudança em status ou mensagem de cooldown', () => {
  const base: ModelStatusInfo[] = [
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: 'Nemotron 3.5 Lightning 30B',
      description: 'Desc',
      tier: 'free',
      provider: 'nvidia',
      status: 'available',
      statusMessage: 'Disponível.',
    },
  ];

  const changedStatus: ModelStatusInfo[] = [
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: 'Nemotron 3.5 Lightning 30B',
      description: 'Desc',
      tier: 'free',
      provider: 'nvidia',
      status: 'quota_exceeded',
      statusMessage: 'Cota de requisições excedida temporariamente.',
    },
  ];

  assert.equal(areModelsListsIdentical(base, changedStatus), false);
});

test('areModelsListsIdentical: detecta diferença em quantidade de modelos ou modelos ausentes', () => {
  const listA: ModelStatusInfo[] = [
    {
      id: 'a',
      name: 'A',
      description: 'Desc',
      tier: 'free',
      status: 'available',
      statusMessage: 'Ok',
    },
  ];

  const listB: ModelStatusInfo[] = [
    {
      id: 'a',
      name: 'A',
      description: 'Desc',
      tier: 'free',
      status: 'available',
      statusMessage: 'Ok',
    },
    {
      id: 'b',
      name: 'B',
      description: 'Desc',
      tier: 'free',
      status: 'available',
      statusMessage: 'Ok',
    },
  ];

  assert.equal(areModelsListsIdentical(listA, listB), false);
  assert.equal(areModelsListsIdentical(listA, null), false);
});

test('areModelsListsIdentical: compara por ID de forma estável mesmo se ordem vier invertida', () => {
  const item1: ModelStatusInfo = {
    id: 'm1',
    name: 'Model 1',
    description: 'D1',
    tier: 'free',
    status: 'available',
    statusMessage: 'Ok',
  };
  const item2: ModelStatusInfo = {
    id: 'm2',
    name: 'Model 2',
    description: 'D2',
    tier: 'paid',
    status: 'available',
    statusMessage: 'Ok',
  };

  assert.equal(areModelsListsIdentical([item1, item2], [item2, item1]), true);
});

test('modelsService: estado inicial e reset de testes funcionam de forma limpa', () => {
  _resetModelsServiceStateForTesting();
  assert.deepEqual(getCachedModels(), []);
});
