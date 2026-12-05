import {
  clearModelCooldown,
  createRequestAbortScope,
  delayMs,
  extractErrorStatusCode,
  extractOpenAiChoiceResult,
  formatSchemaForPrompt,
  getModelCooldown,
  isTransientHttpStatus,
  isTransientNetworkError,
  markModelCooldown,
  redactSecretsFromText,
  safeParseModelJson,
  type OpenAiCompatibleResponse,
} from './geminiHelpers.ts';

export const COARENA_BASE_URL = 'https://coarena.ai/api/v1';

export const COARENA_MODELS = [
  'gemini-3-8-flash',
  'deepseek-v4-1-flash-1017',
  'gpt-6-luna',
] as const;

export type CoarenaModelId = (typeof COARENA_MODELS)[number];

export function isCoarenaModel(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  if ((COARENA_MODELS as readonly string[]).includes(trimmed)) {
    return true;
  }
  return Boolean(cachedCoarenaCatalog?.has(trimmed));
}

export function getCoarenaApiKey(): string {
  return process.env.COARENA_API_KEY?.trim() || '';
}

const MAX_CONCURRENT_COARENA = 2;
let activeCoarenaRequests = 0;
const coarenaWaitQueue: Array<() => void> = [];

async function withCoarenaSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeCoarenaRequests >= MAX_CONCURRENT_COARENA) {
    await new Promise<void>((resolve) => {
      coarenaWaitQueue.push(resolve);
    });
  }
  activeCoarenaRequests++;
  try {
    return await task();
  } finally {
    activeCoarenaRequests--;
    const next = coarenaWaitQueue.shift();
    if (next) next();
  }
}

export interface CoarenaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CoarenaChatResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    message?: {
      role?: string;
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string;
  }>;
  error?: {
    message?: string;
    code?: number | string;
    type?: string;
  };
}

interface RawCoarenaModel {
  id?: string;
  lifecycle?: string;
}

let cachedCoarenaCatalog: Set<string> | null = null;
let cachedCoarenaCatalogAt = 0;
let coarenaCatalogStatus: number | null = null;
let inFlightCoarenaCatalog: Promise<{ ok: boolean; status?: number; activeIds: Set<string> }> | null = null;
const COARENA_CATALOG_TTL_MS = 5 * 60 * 1000;

export async function fetchCoarenaCatalog(forceRefresh = false): Promise<{
  ok: boolean;
  status?: number;
  activeIds: Set<string>;
}> {
  if (
    !forceRefresh &&
    cachedCoarenaCatalog &&
    Date.now() - cachedCoarenaCatalogAt < COARENA_CATALOG_TTL_MS
  ) {
    return {
      ok: coarenaCatalogStatus === 200,
      status: coarenaCatalogStatus ?? 200,
      activeIds: cachedCoarenaCatalog,
    };
  }

  if (inFlightCoarenaCatalog) {
    return inFlightCoarenaCatalog;
  }

  inFlightCoarenaCatalog = (async () => {
    const apiKey = getCoarenaApiKey();
    if (!apiKey) {
      return {
        ok: false,
        status: 503,
        activeIds: cachedCoarenaCatalog ?? new Set<string>(COARENA_MODELS),
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    try {
      const res = await fetch(`${COARENA_BASE_URL}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      coarenaCatalogStatus = res.status;
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          activeIds: cachedCoarenaCatalog ?? new Set<string>(COARENA_MODELS),
        };
      }

      const json = (await res.json()) as { data?: RawCoarenaModel[] };
      const ids = new Set<string>();
      for (const item of Array.isArray(json?.data) ? json.data : []) {
        if (item?.id && item.lifecycle !== 'deprecated' && item.lifecycle !== 'retired') {
          ids.add(item.id);
        }
      }

      if (ids.size > 0) {
        cachedCoarenaCatalog = ids;
        cachedCoarenaCatalogAt = Date.now();
      }

      return {
        ok: true,
        status: 200,
        activeIds: ids.size > 0 ? ids : new Set<string>(COARENA_MODELS),
      };
    } catch {
      clearTimeout(timer);
      return {
        ok: false,
        status: 503,
        activeIds: cachedCoarenaCatalog ?? new Set<string>(COARENA_MODELS),
      };
    } finally {
      inFlightCoarenaCatalog = null;
    }
  })();

  return inFlightCoarenaCatalog;
}

const modelsWithoutJsonObjectFormat = new Set<string>();

function shouldUseJsonObjectFormat(model: string): boolean {
  return !modelsWithoutJsonObjectFormat.has(model);
}

async function postCoarenaCompletion(params: {
  apiKey: string;
  model: string;
  messages: CoarenaChatMessage[];
  maxTokens: number;
  useResponseFormat: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; data: OpenAiCompatibleResponse } | { ok: false; status: number; errorBody: string }> {
  const bodyPayload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    max_tokens: params.maxTokens,
  };
  if (params.useResponseFormat) {
    bodyPayload.response_format = { type: 'json_object' };
  }

  return await withCoarenaSlot(async () => {
    if (params.signal?.aborted) {
      const cancelErr = new Error('Requisição cancelada pelo usuário.') as Error & { statusCode?: number };
      cancelErr.name = 'AbortError';
      cancelErr.statusCode = 499;
      throw cancelErr;
    }

    const abortScope = createRequestAbortScope(params.timeoutMs, params.signal);
    try {
      const res = await fetch(`${COARENA_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
        signal: abortScope.signal,
      });

      if (!res.ok) {
        let errorBody = '';
        try {
          const jsonErr = (await res.json()) as { error?: { message?: string; code?: string } };
          errorBody =
            jsonErr?.error?.code && jsonErr?.error?.message
              ? `${jsonErr.error.code}: ${jsonErr.error.message}`
              : jsonErr?.error?.message || JSON.stringify(jsonErr);
        } catch {
          errorBody = await res.text();
        }
        return { ok: false, status: res.status, errorBody: redactSecretsFromText(errorBody) };
      }

      const data = (await res.json()) as OpenAiCompatibleResponse;
      return { ok: true, data };
    } catch (err: unknown) {
      const errObj = err as Error & { name?: string };
      if (abortScope.wasCancelled()) {
        const cancelErr = new Error('Requisição cancelada pelo usuário.') as Error & { statusCode?: number };
        cancelErr.name = 'AbortError';
        cancelErr.statusCode = 499;
        throw cancelErr;
      }
      if (abortScope.didTimeout() || errObj?.name === 'AbortError') {
        const timeoutErr = new Error(
          `Tempo limite excedido (${Math.round(params.timeoutMs / 1000)}s) ao consultar ${params.model} (Coarena).`,
        ) as Error & { statusCode?: number };
        timeoutErr.statusCode = 504;
        throw timeoutErr;
      }
      throw err;
    } finally {
      abortScope.cleanup();
    }
  });
}

export async function callCoarenaChatCompletion(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const apiKey = getCoarenaApiKey();
  if (!apiKey) {
    const err = new Error(
      'Chave COARENA_API_KEY não configurada nos secrets do servidor.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  const timeoutMs = params.timeoutMs ?? 25000;
  const maxTokens = params.maxTokens ?? 4000;

  let systemPrompt = `${params.systemInstruction}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON puro, sem blocos markdown extras ou conversa informal. Garanta que o JSON seja válido e completo.`;

  if (params.schema) {
    systemPrompt += `\n\nFORMATO JSON ESPERADO (preencha com os dados reais):\n${formatSchemaForPrompt(params.schema)}`;
  }

  const messages: CoarenaChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    {
      role: 'user',
      content: params.contents,
    },
  ];

  const runAttempt = async (attemptMaxTokens: number, useResponseFormat: boolean) => {
    try {
      return await postCoarenaCompletion({
        apiKey,
        model: params.model,
        messages,
        maxTokens: attemptMaxTokens,
        useResponseFormat,
        timeoutMs,
        signal: params.signal,
      });
    } catch (err) {
      if (!params.signal?.aborted && isTransientNetworkError(err)) {
        await delayMs(750);
        return await postCoarenaCompletion({
          apiKey,
          model: params.model,
          messages,
          maxTokens: attemptMaxTokens,
          useResponseFormat,
          timeoutMs,
          signal: params.signal,
        });
      }
      throw err;
    }
  };

  let useResponseFormat = shouldUseJsonObjectFormat(params.model);
  let response = await runAttempt(maxTokens, useResponseFormat);

  if (!response.ok && isTransientHttpStatus(response.status)) {
    await delayMs(750);
    response = await runAttempt(maxTokens, useResponseFormat);
  }

  if (!response.ok && response.status === 400 && useResponseFormat) {
    modelsWithoutJsonObjectFormat.add(params.model);
    useResponseFormat = false;
    response = await runAttempt(maxTokens, false);
  }

  if (!response.ok) {
    markModelCooldown(params.model, response.status, response.errorBody);
    const err = new Error(
      `Falha na chamada Coarena (${params.model}) [HTTP ${response.status}]: ${response.errorBody.slice(0, 300)}`,
    ) as Error & { statusCode?: number };
    err.statusCode = response.status;
    throw err;
  }

  let extracted = extractOpenAiChoiceResult(response.data, 'Coarena', params.model);
  const isTruncatedJson = (() => {
    if (extracted.finishReason !== 'length') return false;
    if (!extracted.text) return true;
    try {
      safeParseModelJson(extracted.text);
      return false;
    } catch {
      return true;
    }
  })();

  // Modelos com raciocínio (ex: gemini-3-8-flash) podem consumir max_tokens em reasoning antes de completar o JSON
  if (isTruncatedJson) {
    const boostedMaxTokens = Math.min(16384, Math.max(maxTokens * 2, 2048));
    const retryResp = await runAttempt(boostedMaxTokens, useResponseFormat);
    if (retryResp.ok) {
      extracted = extractOpenAiChoiceResult(retryResp.data, 'Coarena', params.model);
    }
  }

  if (extracted.text) {
    clearModelCooldown(params.model);
    return extracted.text;
  }

  throw new Error(`O modelo ${params.model} via Coarena retornou uma resposta sem conteúdo de texto válido.`);
}

export async function generateCoarenaJson<T>(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<T> {
  const rawText = await callCoarenaChatCompletion(params);
  return safeParseModelJson<T>(rawText);
}

export async function probeCoarenaModel(
  modelId: string,
  forceRefresh = false,
): Promise<{
  available: boolean;
  status: 'available' | 'quota_exceeded' | 'requires_paid_key' | 'unavailable';
  statusMessage: string;
}> {
  const cd = getModelCooldown(modelId);
  if (cd) {
    return {
      available: false,
      status: cd.status,
      statusMessage: cd.message,
    };
  }

  if (!getCoarenaApiKey()) {
    return {
      available: false,
      status: 'unavailable',
      statusMessage: 'Chave COARENA_API_KEY não configurada nos secrets do servidor.',
    };
  }

  // Verificação passiva via GET /models (sem consumir cota nem disparar completions "ping")
  const catalog = await fetchCoarenaCatalog(forceRefresh);
  if (!catalog.ok) {
    if (catalog.status === 401 || catalog.status === 403) {
      return {
        available: false,
        status: 'requires_paid_key',
        statusMessage: 'Chave Golfo AI não autorizada ou sem créditos no provedor.',
      };
    }
    return {
      available: false,
      status: 'unavailable',
      statusMessage: 'Não foi possível verificar o catálogo Golfo AI no momento.',
    };
  }

  if (catalog.activeIds.has(modelId)) {
    return {
      available: true,
      status: 'available',
      statusMessage: 'Disponível para uso imediato via Golfo AI.',
    };
  }

  return {
    available: false,
    status: 'unavailable',
    statusMessage: 'Modelo não listado como ativo no catálogo Golfo AI.',
  };
}

export function getCoarenaStatusErrorCode(err: unknown): number | undefined {
  return extractErrorStatusCode(err);
}
