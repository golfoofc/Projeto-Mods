import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KNOWN_MODELS,
  getModelsStatus,
  isSupportedModelId,
  setActiveModelOverride,
  getActiveModelOverride,
  getAllowModelFallback,
  setAllowModelFallback,
  getEffectiveActiveModel,
  runPlannerAgent,
} from './geminiService.ts';
import { clearModelCooldown, markModelCooldown } from './geminiHelpers.ts';

test('KNOWN_MODELS: contém apenas os modelos Coarena AI e remove modelos Google AI Studio', () => {
  const ids = KNOWN_MODELS.map((m) => m.id);
  assert.ok(ids.includes('deepseek-v4-1-flash-1017'));
  assert.ok(ids.includes('gemini-3-8-flash'));
  assert.ok(ids.includes('gpt-6-luna'));
  assert.equal(ids.includes('gemini-4-hydrogen'), false);
  assert.equal(ids.includes('gemini-3.1-flash-lite'), false);
  assert.equal(ids.includes('gemini-4-neon'), false);
  assert.equal(ids.includes('gemini-4-carbon'), false);

  assert.equal(isSupportedModelId('gemini-4-hydrogen'), false);
  assert.equal(isSupportedModelId('gpt-6-luna:free'), false);
  assert.equal(isSupportedModelId('nvidia/nemotron-3.5-lightning-30b-a3b'), true);
  assert.equal(isSupportedModelId('deepseek-v4-1-flash-1017'), true);
  assert.equal(isSupportedModelId('bazaarlink/beam-free'), true);
  assert.equal(isSupportedModelId('bazaarlink/gpt-6-luna'), false);
});

test('getModelsStatus (sem probe): retorna apenas modelos disponíveis nos planos ativos das APIs', async () => {
  const res = await getModelsStatus({ probe: false });
  assert.ok(res.models.length >= 15);
  const nvidiaModels = res.models.filter((m) => m.provider === 'nvidia');
  const coarenaModels = res.models.filter((m) => m.provider === 'coarena');
  const bazaarModels = res.models.filter((m) => m.provider === 'bazaarlink');
  assert.ok(nvidiaModels.length >= 6);
  assert.equal(coarenaModels.length, 3);
  assert.ok(bazaarModels.length >= 6);
  assert.equal(
    bazaarModels.every((m) => m.tier === 'free'),
    true,
  );
  assert.equal(res.models.some((m) => (m.provider as string) === 'gemini'), false);
  assert.equal(res.models.some((m) => (m.provider as string) === 'unorouter'), false);
  assert.ok(typeof res.effectiveModel === 'string');
});

test('setActiveModelOverride: respeita modelo estrito e rejeita modelos removidos', () => {
  setActiveModelOverride('gemini-4-hydrogen');
  assert.equal(getActiveModelOverride(), null);

  setActiveModelOverride('nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(getActiveModelOverride(), 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(getEffectiveActiveModel(), 'nvidia/nemotron-3.5-lightning-30b-a3b');

  markModelCooldown('nvidia/nemotron-3.5-lightning-30b-a3b', 429, 'retry in 30s');
  assert.equal(getEffectiveActiveModel(), 'nvidia/nemotron-3.5-lightning-30b-a3b');
  clearModelCooldown();

  setActiveModelOverride(null);
});

test('modo estrito sem fallback: utiliza apenas o modelo escolhido e nunca retorna local-procedural-fallback', async () => {
  clearModelCooldown();
  try {
    const plan = await runPlannerAgent({
      prompt: 'Criar bloco rubi simples',
      projectName: 'Rubi Estrito',
      namespace: 'rubi_estrito',
      targetVersion: '1.26.20',
      mode: 'complete',
      existingFiles: [],
      preferredModel: 'gemini-3-8-flash',
    });
    assert.equal(plan.modelUsed, 'gemini-3-8-flash');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.match(msg, /gemini-3-8-flash/);
    assert.doesNotMatch(msg, /local-procedural-fallback/);
  } finally {
    clearModelCooldown();
  }
});

test('setAllowModelFallback: inicia em false (estrito) e reflete alternância em getModelsStatus', async () => {
  const initial = getAllowModelFallback();
  assert.equal(initial, false);

  try {
    setAllowModelFallback(true);
    assert.equal(getAllowModelFallback(), true);
    const statusEnabled = await getModelsStatus({ probe: false });
    assert.equal(statusEnabled.allowFallback, true);

    setAllowModelFallback(false);
    assert.equal(getAllowModelFallback(), false);
    const statusStrict = await getModelsStatus({ probe: false });
    assert.equal(statusStrict.allowFallback, false);
  } finally {
    setAllowModelFallback(false);
  }
});

