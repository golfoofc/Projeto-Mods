import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFriendlyAiFailureMessage,
  clearModelCooldown,
  clearModelLocalUsage,
  clearTransientProbeCooldowns,
  extractOpenAiChoiceResult,
  formatSchemaForPrompt,
  getModelCooldown,
  markModelCooldown,
  recordModelLocalUsage,
  runWithModelCascade,
  safeParseModelJson,
  SchemaType,
  type ModelCandidate,
} from './geminiHelpers.ts';
import { postAiJob, postJson, registerAiTurnstileHandlers } from '../src/utils/apiClient.ts';

const TEST_CANDIDATES: ModelCandidate[] = [
  { model: 'gpt-6-luna:free', timeoutMs: 5000 },
  { model: 'deepseek-v4.1-flash-1017:free', timeoutMs: 5000 },
];

test('SchemaType: expõe tipos JSON Schema padrão', () => {
  assert.equal(SchemaType.OBJECT, 'object');
  assert.equal(SchemaType.ARRAY, 'array');
  assert.equal(SchemaType.STRING, 'string');
  assert.equal(SchemaType.NUMBER, 'number');
  assert.equal(SchemaType.INTEGER, 'integer');
});

test('safeParseModelJson: remove blocos markdown e valida resposta vazia', () => {
  const parsed = safeParseModelJson<{ ok: boolean }>('```json\n{"ok": true}\n```');
  assert.equal(parsed.ok, true);
  assert.throws(() => safeParseModelJson('   '), /resposta vazia/i);
});

test('markModelCooldown: trata 504, retry in Xs e consent_required', () => {
  clearModelCooldown();

  markModelCooldown('model-a', 429, 'Free tier allows 1 request(s) every 1 min. retry in 42s');
  const cdA = getModelCooldown('model-a');
  assert.equal(cdA?.status, 'quota_exceeded');
  assert.match(cdA?.message ?? '', /42s/);

  markModelCooldown('model-b', 504, 'Tempo limite excedido (6s)');
  const cdB = getModelCooldown('model-b');
  assert.equal(cdB?.status, 'unavailable');

  markModelCooldown('model-c', 403, 'CONSENT_REQUIRED by upstream provider');
  const cdC = getModelCooldown('model-c');
  assert.equal(cdC?.status, 'unavailable');
  assert.match(cdC?.message ?? '', /consentimento/i);

  clearModelCooldown();
});

test('runWithModelCascade: tenta modelos seguintes automaticamente quando há múltiplos candidatos', async () => {
  clearModelCooldown();
  const tried: string[] = [];
  const result = await runWithModelCascade(
    TEST_CANDIDATES,
    async (candidate) => {
      tried.push(candidate.model);
      if (candidate.model === 'gpt-6-luna:free') {
        const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      return { ok: true, from: candidate.model };
    },
  );

  assert.equal(result.modelUsed, 'deepseek-v4.1-flash-1017:free');
  assert.equal(result.data.ok, true);
  assert.deepEqual(tried, ['gpt-6-luna:free', 'deepseek-v4.1-flash-1017:free']);
});

test('runWithModelCascade: não repete modelo com 403/404 permanente', async () => {
  const tried: string[] = [];
  await assert.rejects(
    () =>
      runWithModelCascade(
        [
          { model: 'gpt-6-luna:free', timeoutMs: 5000 },
          { model: 'deepseek-v4.1-flash-1017:free', timeoutMs: 5000 },
          { model: 'gpt-6-luna:free', timeoutMs: 5000 },
        ],
        async (candidate) => {
          tried.push(candidate.model);
          const err = new Error('403 PERMISSION_DENIED') as Error & { status?: number };
          err.status = 403;
          throw err;
        },
      ),
    /não tem permissão/i,
  );
  assert.deepEqual(tried, ['gpt-6-luna:free', 'deepseek-v4.1-flash-1017:free']);
});

test('runWithModelCascade: respeita cooldown 429 entre chamadas e evita tentativas repetidas', async () => {
  clearModelCooldown();
  const triedRun1: string[] = [];
  const res1 = await runWithModelCascade(
    TEST_CANDIDATES,
    async (candidate) => {
      triedRun1.push(candidate.model);
      if (candidate.model === 'gpt-6-luna:free') {
        const err = new Error('429 RESOURCE_EXHAUSTED') as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      return { ok: true };
    },
    undefined,
    { respectCooldown: true },
  );
  assert.equal(res1.modelUsed, 'deepseek-v4.1-flash-1017:free');
  assert.deepEqual(triedRun1, ['gpt-6-luna:free', 'deepseek-v4.1-flash-1017:free']);
  assert.equal(getModelCooldown('gpt-6-luna:free')?.status, 'quota_exceeded');

  const triedRun2: string[] = [];
  const res2 = await runWithModelCascade(
    TEST_CANDIDATES,
    async (candidate) => {
      triedRun2.push(candidate.model);
      return { ok: true };
    },
    undefined,
    { respectCooldown: true },
  );
  assert.equal(res2.modelUsed, 'deepseek-v4.1-flash-1017:free');
  assert.deepEqual(triedRun2, ['deepseek-v4.1-flash-1017:free']);
  clearModelCooldown();
});

test('runWithModelCascade: interrompe imediatamente quando API_KEY_INVALID é reportado', async () => {
  const tried: string[] = [];
  await assert.rejects(
    () =>
      runWithModelCascade(TEST_CANDIDATES, async (candidate) => {
        tried.push(candidate.model);
        throw new Error('401 API_KEY_INVALID');
      }),
    /chave do provedor/i,
  );
  assert.deepEqual(tried, ['gpt-6-luna:free']);
});

test('buildFriendlyAiFailureMessage: diferencia cota compartilhada sem uso prévio de limite 1 req/min após uso', () => {
  clearModelLocalUsage();
  const unusedFriendly = buildFriendlyAiFailureMessage([
    { model: 'claude-haiku-4.5:free', statusCode: 429, message: 'retry in 60s' },
  ]);
  assert.equal(unusedFriendly.statusCode, 429);
  assert.match(unusedFriendly.message, /claude-haiku-4\.5:free/);
  assert.match(unusedFriendly.message, /sem uso prévio/i);
  assert.match(unusedFriendly.message, /60s/);

  recordModelLocalUsage('gpt-6-luna:free');
  const usedFriendly = buildFriendlyAiFailureMessage([
    { model: 'gpt-6-luna:free', statusCode: 429, message: 'retry in 55s' },
  ]);
  assert.equal(usedFriendly.statusCode, 429);
  assert.match(usedFriendly.message, /gpt-6-luna:free/);
  assert.match(usedFriendly.message, /1 req\/min/i);
  assert.match(usedFriendly.message, /55s/);
  clearModelLocalUsage();
});

test('postJson: exige prova Turnstile em /api/ai/* e converte resposta HTML de timeout em erro amigável pt-BR', async () => {
  await assert.rejects(
    () => postJson('/api/ai/plan', { prompt: 'teste' }),
    /Cloudflare Turnstile obrigatória/i,
  );

  const unregister = registerAiTurnstileHandlers({
    getProof: async () => 'test-turnstile-proof-token',
    clearProof: () => {},
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<!doctype html><html><body>504 Gateway Timeout</body></html>', {
      status: 504,
      headers: { 'Content-Type': 'text/html' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => postJson('/api/ai/plan', { prompt: 'teste' }),
      /demorou para responder ou sofreu timeout/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
    unregister();
  }
});

test('extractOpenAiChoiceResult: extrai conteúdo string/array, detecta error em HTTP 200 e sinaliza length', () => {
  const arrRes = extractOpenAiChoiceResult(
    {
      choices: [
        {
          finish_reason: 'stop',
          message: { content: [{ type: 'text', text: '{"ok":' }, { type: 'text', text: 'true}' }] },
        },
      ],
    },
    'Coarena',
    'gemini-3-8-flash',
  );
  assert.equal(arrRes.text, '{"ok":\ntrue}');
  assert.equal(arrRes.finishReason, 'stop');

  const lenRes = extractOpenAiChoiceResult(
    {
      choices: [{ finish_reason: 'length', message: { content: '', reasoning: 'thinking...' } }],
    },
    'BazaarLink',
    'auto:free',
  );
  assert.equal(lenRes.text, null);
  assert.equal(lenRes.finishReason, 'length');

  assert.throws(
    () =>
      extractOpenAiChoiceResult(
        { error: { code: 'payment_required', message: 'Not in free tier' } },
        'Coarena',
        'gemini-4-argon',
      ),
    (err: Error & { statusCode?: number }) => err.statusCode === 402 && /Coarena/.test(err.message),
  );
});

test('markModelCooldown: reconhece "Retry after 30 seconds" da BazaarLink', () => {
  clearModelCooldown();
  markModelCooldown(
    'bazaarlink/qwen/qwen3.7-flash:free',
    429,
    'free_global_rate_limited: Retry after 30 seconds',
  );
  const cd = getModelCooldown('bazaarlink/qwen/qwen3.7-flash:free');
  assert.equal(cd?.status, 'quota_exceeded');
  assert.match(cd?.message ?? '', /30s/);
  clearModelCooldown();
});

test('clearTransientProbeCooldowns: preserva consentimento 403 e cota 429 ativa, mas limpa falha 503', () => {
  clearModelCooldown();
  markModelCooldown('provider-consent-model', 403, 'CONSENT_REQUIRED by upstream provider');
  markModelCooldown('provider-rate-model', 429, 'Free tier allows 1 request(s) every 1 min. retry in 45s');
  markModelCooldown('transient-503-model', 503, '503 Service Unavailable');

  clearTransientProbeCooldowns();

  assert.equal(getModelCooldown('provider-consent-model')?.status, 'unavailable');
  assert.match(getModelCooldown('provider-consent-model')?.message ?? '', /consentimento/i);
  assert.equal(getModelCooldown('provider-rate-model')?.status, 'quota_exceeded');
  assert.equal(getModelCooldown('transient-503-model'), null);

  clearModelCooldown();
});

test('postJson: envia envelope _b64 em rotas /api/* com UTF-8 e diferencia HTML 403 de timeout', async () => {
  const unregister = registerAiTurnstileHandlers({
    getProof: async () => 'test-turnstile-proof-token',
    clearProof: () => {},
  });
  const originalFetch = globalThis.fetch;
  let capturedBody: string | undefined;
  let capturedEncodingHeader: string | null = null;
  let capturedCredentials: RequestCredentials | undefined;

  globalThis.fetch = (async (_input, init) => {
    capturedBody = typeof init?.body === 'string' ? init.body : undefined;
    const headers = new Headers(init?.headers);
    capturedEncodingHeader = headers.get('X-Payload-Encoding');
    capturedCredentials = init?.credentials;
    return new Response(JSON.stringify({ ok: true, echo: 'Dragão Oceânico' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const samplePayload = {
      instruction: 'Crie um Dragão Oceânico com script @minecraft/server',
      projectFiles: [
        {
          path: 'behavior_pack/scripts/main.js',
          content: 'import { world } from "@minecraft/server";\nconsole.warn("Atenção: ação!");',
        },
      ],
    };

    const res = await postJson<{ ok: boolean; echo: string }>('/api/ai/progression', samplePayload);
    assert.equal(res.ok, true);
    assert.equal(capturedEncodingHeader, 'b64-json');
    assert.equal(capturedCredentials, 'same-origin');
    assert.ok(capturedBody);

    const parsedEnvelope = JSON.parse(capturedBody) as { _b64: string };
    assert.equal(typeof parsedEnvelope._b64, 'string');
    const decodedPayload = JSON.parse(Buffer.from(parsedEnvelope._b64, 'base64').toString('utf8'));
    assert.deepEqual(decodedPayload, samplePayload);

    globalThis.fetch = (async () =>
      new Response('<!doctype html><html><body>403 Forbidden Cookie check</body></html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      })) as typeof fetch;

    await assert.rejects(
      () => postJson('/api/ai/progression', { instruction: 'teste' }),
      (err: Error) =>
        /sessão da pré-visualização expirou|proxy bloqueou/i.test(err.message) &&
        !/timeout/i.test(err.message),
    );
  } finally {
    globalThis.fetch = originalFetch;
    unregister();
  }
});

test('postJson: faz retry em Failed to fetch transitório e traduz falha persistente para pt-BR', async () => {
  const unregister = registerAiTurnstileHandlers({
    getProof: async () => 'test-turnstile-proof-token',
    clearProof: () => {},
  });
  const originalFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) {
      throw new TypeError('Failed to fetch');
    }
    return new Response(JSON.stringify({ ok: true, files: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const okRes = await postJson<{ ok: boolean }>('/api/ai/generate-files', { prompt: 'teste' });
    assert.equal(okRes.ok, true);
    assert.equal(calls, 2);

    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    await assert.rejects(
      () => postJson('/api/ai/generate-files', { prompt: 'teste' }),
      /falha de conexão com o servidor/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
    unregister();
  }
});

test('formatSchemaForPrompt e extractOpenAiChoiceResult: gera esqueleto conciso e ignora schema ecoado no reasoning', () => {
  const skeleton = formatSchemaForPrompt({
    type: 'OBJECT',
    properties: {
      files: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { path: { type: 'STRING' }, content: { type: 'STRING' } },
        },
      },
    },
  });
  assert.equal(skeleton, '{"files":[{"path":"string","content":"string"}]}');

  const truncated = extractOpenAiChoiceResult(
    {
      choices: [
        {
          finish_reason: 'length',
          message: {
            content: '',
            reasoning_content: '1. Analyze schema {"type":"OBJECT","properties":{"files":{"type":"ARRAY"}}}',
          },
        },
      ],
    },
    'NVIDIA NIM',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
  );
  assert.equal(truncated.text, null);
  assert.equal(truncated.finishReason, 'length');
});

test('postAiJob: inicia tarefa, tolera oscilação de rede no polling e retorna resultado', async () => {
  const unregister = registerAiTurnstileHandlers({
    getProof: async () => 'test-turnstile-proof-token',
    clearProof: () => {},
  });
  const originalFetch = globalThis.fetch;
  let pollCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/ai/jobs/start') {
      return new Response(JSON.stringify({ jobId: 'job-test-123', status: 'running' }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/api/ai/jobs/job-test-123') {
      pollCount++;
      if (pollCount === 1) {
        throw new TypeError('Failed to fetch');
      }
      if (pollCount === 2) {
        return new Response(JSON.stringify({ status: 'running' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          status: 'done',
          result: { files: [{ path: 'behavior_pack/manifest.json', content: '{}' }], modelUsed: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  try {
    const res = await postAiJob<{ files: Array<{ path: string }> }>('generate-files', { prompt: 'teste' });
    assert.equal(res.files.length, 1);
    assert.equal(res.files[0].path, 'behavior_pack/manifest.json');
    assert.ok(pollCount >= 3);
  } finally {
    globalThis.fetch = originalFetch;
    unregister();
  }
});

