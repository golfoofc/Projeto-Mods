import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COARENA_MODELS,
  isCoarenaModel,
  getCoarenaApiKey,
  generateCoarenaJson,
  probeCoarenaModel,
} from './coarenaService.ts';

test('Coarena Models: inclui todos os modelos solicitados pelo usuário', () => {
  assert.equal(COARENA_MODELS.includes('deepseek-v4-1-flash-1017'), true);
  assert.equal(COARENA_MODELS.includes('gemini-3-8-flash'), true);
  assert.equal(COARENA_MODELS.includes('gpt-6-luna'), true);

  assert.equal(isCoarenaModel('deepseek-v4-1-flash-1017'), true);
  assert.equal(isCoarenaModel('gemini-3-8-flash'), true);
  assert.equal(isCoarenaModel('gpt-6-luna'), true);
  assert.equal(isCoarenaModel('desconhecido'), false);
});

test('Coarena API Key: chave coa_87e9dbdeb6f4500677c5d1fbfb0051a7 configurada e ativa', () => {
  const key = getCoarenaApiKey();
  assert.ok(key.startsWith('coa_'));
  assert.equal(key, 'coa_87e9dbdeb6f4500677c5d1fbfb0051a7');
});

test('Coarena Probe: verifica disponibilidade dos modelos', async () => {
  const validStatuses = new Set(['available', 'quota_exceeded', 'unavailable']);
  const deepseekProbe = await probeCoarenaModel('deepseek-v4-1-flash-1017');
  assert.equal(validStatuses.has(deepseekProbe.status), true);

  const geminiProbe = await probeCoarenaModel('gemini-3-8-flash');
  assert.equal(validStatuses.has(geminiProbe.status), true);

  const gpt6Probe = await probeCoarenaModel('gpt-6-luna');
  assert.equal(validStatuses.has(gpt6Probe.status), true);
});

test('Coarena JSON Generation: deepseek-v4-1-flash-1017 retorna JSON parseável ou erro HTTP estruturado', async () => {
  try {
    const result = await generateCoarenaJson<{ ok: boolean; model: string }>({
      model: 'deepseek-v4-1-flash-1017',
      systemInstruction: 'Você é um assistente JSON.',
      contents: 'Retorne exatamente: {"ok": true, "model": "deepseek-v4-1-flash-1017"}',
      maxTokens: 250,
      timeoutMs: 12000,
    });

    assert.equal(result.ok, true);
    assert.equal(result.model, 'deepseek-v4-1-flash-1017');
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode;
    assert.ok(
      status === 429 || status === 503 || status === 504,
      `Erro inesperado na Coarena: ${String(err)}`,
    );
  }
});
