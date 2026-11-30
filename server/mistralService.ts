import {
  clearModelCooldown,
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

export const MISTRAL_BASE_URL = 'https://api.mistral.ai/v1';

export const MISTRAL_PRIORITY_MODELS = [
  'codestral-latest',
  'mistral-medium-latest',
  'mistral-small-latest',
  'magistral-medium-latest',
  'magistral-small-latest',
  'ministral-14b-latest',
  'ministral-8b-latest',
  'ministral-3b-latest',
] as const;

export interface MistralModelDescriptor {
  id: string;
  name: string;
  description: string;
  ownedBy?: string;
}

interface RawMistralModel {
  id?: string;
  name?: string;
  description?: string;
  owned_by?: string;
  deprecation?: string | null;
  capabilities?: {
    completion_chat?: boolean;
  };
}

interface MistralChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface MistralChatResponse {
  id?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    message?: {
      role?: string;
      content?: string | Array<{ type?: string; text?: string }> | null;
    };
    finish_reason?: string;
  }>;
  error?: {
    message?: string;
    code?: number | string;
    type?: string;
  };
}

export function getMistralApiKey(): string {
  return process.env.MISTRAL_API_KEY?.trim() || '';
}

function isChatCapableMistralModel(m: RawMistralModel): m is RawMistralModel & { id: string } {
  if (!m.id || typeof m.id !== 'string') return false;
  if (m.deprecation) return false;
  if (m.capabilities && m.capabilities.completion_chat !== true) return false;
  const lower = m.id.toLowerCase();
  if (lower.includes('-fim-') || lower.includes('embed') || lower.includes('moderation') || lower.includes('ocr')) {
    return false;
  }
  return true;
}

function formatMistralDisplayName(modelId: string): string {
  return modelId
    .split('-')
    .map((p) => (p === 'latest' ? 'Latest' : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function buildDescriptor(
  id: string,
  opts?: { name?: string; description?: string; ownedBy?: string },
): MistralModelDescriptor {
  return {
    id,
    name: `${opts?.name?.trim() || formatMistralDisplayName(id)} (Golfo AI)`,
    description:
      opts?.description?.trim() ||
      `Modelo disponível via Golfo AI (${id}) no plano ativo.`,
    ownedBy: opts?.ownedBy || 'mistralai',
  };
}

const PRIORITY_SET = new Set<string>(MISTRAL_PRIORITY_MODELS);

function sortDescriptors(items: MistralModelDescriptor[]): MistralModelDescriptor[] {
  return [...items].sort((a, b) => {
    const pa = PRIORITY_SET.has(a.id) ? 0 : 1;
    const pb = PRIORITY_SET.has(b.id) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  });
}

let cachedCatalog: MistralModelDescriptor[] | null = null;
let cachedCatalogAt = 0;
let catalogHealthy = true;
let planActive = false;
let catalogErrorMessage: string | null = null;
let inFlightCatalogPromise: Promise<{
  ok: boolean;
  planActive: boolean;
  models: MistralModelDescriptor[];
  errorMessage?: string;
}> | null = null;

const CATALOG_TTL_MS = 5 * 60 * 1000;

export function getCachedMistralModels(): MistralModelDescriptor[] {
  return planActive ? (cachedCatalog ?? []) : [];
}

export function isMistralPlanActive(): boolean {
  return planActive;
}

export function isMistralModel(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('bazaarlink/') || /:free(\[\d+[mk]\])?$/i.test(trimmed)) {
    return false;
  }
  return getCachedMistralModels().some((m) => m.id === trimmed);
}

async function verifyMistralPlanEligibility(apiKey: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${MISTRAL_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'ministral-3b-latest',
        messages: [{ role: 'user', content: 'ok' }],
        max_tokens: 1,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.status === 401 || res.status === 402 || res.status === 403) {
      return false;
    }
    return res.ok || res.status === 429;
  } catch {
    clearTimeout(timer);
    return false;
  }
}

export async function fetchMistralModels(forceRefresh = false): Promise<{
  ok: boolean;
  planActive: boolean;
  models: MistralModelDescriptor[];
  errorMessage?: string;
}> {
  if (!forceRefresh && cachedCatalog !== null && Date.now() - cachedCatalogAt < CATALOG_TTL_MS) {
    return {
      ok: catalogHealthy,
      planActive,
      models: planActive ? cachedCatalog : [],
      errorMessage: catalogErrorMessage ?? undefined,
    };
  }

  if (inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  inFlightCatalogPromise = (async () => {
    const apiKey = getMistralApiKey();
    if (!apiKey) {
      planActive = false;
      catalogHealthy = false;
      catalogErrorMessage = 'Chave MISTRAL_API_KEY não configurada nos secrets do servidor.';
      return {
        ok: false,
        planActive: false,
        models: [],
        errorMessage: catalogErrorMessage,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const [res, hasActiveSubscription] = await Promise.all([
        fetch(`${MISTRAL_BASE_URL}/models`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
        }),
        verifyMistralPlanEligibility(apiKey),
      ]);
      clearTimeout(timer);
      planActive = hasActiveSubscription;

      if (!res.ok) {
        catalogHealthy = false;
        catalogErrorMessage = `Mistral AI retornou HTTP ${res.status} ao listar modelos.`;
        return {
          ok: false,
          planActive,
          models: [],
          errorMessage: catalogErrorMessage,
        };
      }

      if (!hasActiveSubscription) {
        cachedCatalog = [];
        cachedCatalogAt = Date.now();
        catalogHealthy = true;
        catalogErrorMessage = 'Conta Mistral AI sem assinatura ou orçamento ativo (HTTP 402).';
        return {
          ok: true,
          planActive: false,
          models: [],
          errorMessage: catalogErrorMessage,
        };
      }

      const payload = (await res.json()) as { data?: RawMistralModel[] };
      const rawList = Array.isArray(payload?.data) ? payload.data : [];
      const seen = new Set<string>();
      const descriptors: MistralModelDescriptor[] = [];

      for (const item of rawList) {
        if (!isChatCapableMistralModel(item)) continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        descriptors.push(
          buildDescriptor(item.id, {
            name: item.name,
            description: item.description,
            ownedBy: item.owned_by,
          }),
        );
      }

      const resolved = sortDescriptors(descriptors);
      cachedCatalog = resolved;
      cachedCatalogAt = Date.now();
      catalogHealthy = true;
      catalogErrorMessage = null;

      return {
        ok: true,
        planActive: true,
        models: resolved,
      };
    } catch (err) {
      clearTimeout(timer);
      catalogHealthy = false;
      catalogErrorMessage =
        err instanceof Error ? err.message : 'Falha de conexão com Mistral AI.';
      return {
        ok: false,
        planActive: false,
        models: [],
        errorMessage: catalogErrorMessage,
      };
    } finally {
      inFlightCatalogPromise = null;
    }
  })();

  return inFlightCatalogPromise;
}

const MAX_CONCURRENT_MISTRAL = 2;
let activeMistralRequests = 0;
const mistralWaitQueue: Array<() => void> = [];

async function withMistralSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeMistralRequests >= MAX_CONCURRENT_MISTRAL) {
    await new Promise<void>((resolve) => {
      mistralWaitQueue.push(resolve);
    });
  }
  activeMistralRequests++;
  try {
    return await task();
  } finally {
    activeMistralRequests--;
    const next = mistralWaitQueue.shift();
    if (next) next();
  }
}

async function postMistralCompletion(params: {
  apiKey: string;
  model: string;
  messages: MistralChatMessage[];
  maxTokens: number;
  useResponseFormat: boolean;
  timeoutMs: number;
}): Promise<{ ok: true; data: MistralChatResponse } | { ok: false; status: number; errorBody: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  const bodyPayload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    max_tokens: params.maxTokens,
  };
  if (params.useResponseFormat) {
    bodyPayload.response_format = { type: 'json_object' };
  }

  try {
    const res = await withMistralSlot(() =>
      fetch(`${MISTRAL_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      }),
    );

    clearTimeout(timer);

    if (!res.ok) {
      let errorBody = '';
      try {
        const jsonErr = (await res.json()) as { message?: string; error?: { message?: string } };
        errorBody = jsonErr?.error?.message || jsonErr?.message || JSON.stringify(jsonErr);
      } catch {
        errorBody = await res.text();
      }
      return { ok: false, status: res.status, errorBody: redactSecretsFromText(errorBody) };
    }

    const data = (await res.json()) as MistralChatResponse;
    return { ok: true, data };
  } catch (err: unknown) {
    clearTimeout(timer);
    const errObj = err as Error & { name?: string };
    if (errObj?.name === 'AbortError') {
      const timeoutErr = new Error(
        `Tempo limite excedido (${Math.round(params.timeoutMs / 1000)}s) ao consultar ${params.model} (Mistral AI).`,
      ) as Error & { statusCode?: number };
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  }
}

export async function callMistralChatCompletion(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
}): Promise<string> {
  const apiKey = getMistralApiKey();
  if (!apiKey) {
    const err = new Error(
      'Chave MISTRAL_API_KEY não configurada nos secrets do servidor.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  const timeoutMs = params.timeoutMs ?? 28000;
  const maxTokens = params.maxTokens ?? 4500;

  let systemPrompt = `${params.systemInstruction}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON puro, sem blocos markdown extras ou conversa informal. Garanta que o JSON seja válido e completo.`;

  if (params.schema) {
    systemPrompt += `\n\nFORMATO JSON ESPERADO (preencha com os dados reais):\n${formatSchemaForPrompt(params.schema)}`;
  }

  const messages: MistralChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: params.contents },
  ];

  const runAttempt = async (attemptMaxTokens: number, useResponseFormat: boolean) => {
    try {
      return await postMistralCompletion({
        apiKey,
        model: params.model,
        messages,
        maxTokens: attemptMaxTokens,
        useResponseFormat,
        timeoutMs,
      });
    } catch (err) {
      if (isTransientNetworkError(err)) {
        await delayMs(750);
        return await postMistralCompletion({
          apiKey,
          model: params.model,
          messages,
          maxTokens: attemptMaxTokens,
          useResponseFormat,
          timeoutMs,
        });
      }
      throw err;
    }
  };

  let response = await runAttempt(maxTokens, true);

  if (!response.ok && isTransientHttpStatus(response.status)) {
    await delayMs(750);
    response = await runAttempt(maxTokens, true);
  }

  if (!response.ok && response.status === 400) {
    response = await runAttempt(maxTokens, false);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      planActive = false;
      cachedCatalog = [];
      cachedCatalogAt = Date.now();
    }
    markModelCooldown(params.model, response.status, response.errorBody);
    const err = new Error(
      `Falha na chamada Mistral AI (${params.model}) [HTTP ${response.status}]: ${response.errorBody.slice(0, 300)}`,
    ) as Error & { statusCode?: number };
    err.statusCode = response.status;
    throw err;
  }

  const extracted = extractOpenAiChoiceResult(
    response.data as OpenAiCompatibleResponse,
    'Mistral AI',
    params.model,
  );
  if (extracted.text) {
    clearModelCooldown(params.model);
    return extracted.text;
  }

  throw new Error(
    `O modelo ${params.model} via Mistral AI retornou uma resposta sem conteúdo de texto válido.`,
  );
}

export async function generateMistralJson<T>(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
}): Promise<T> {
  const rawText = await callMistralChatCompletion(params);
  return safeParseModelJson<T>(rawText);
}

export function getMistralModelStatusSummary(
  modelId: string,
  catalogReachable: boolean,
): {
  status: 'available' | 'quota_exceeded' | 'requires_paid_key' | 'unavailable';
  statusMessage: string;
} {
  const cd = getModelCooldown(modelId);
  if (cd) {
    return {
      status: cd.status,
      statusMessage: cd.message,
    };
  }
  if (!catalogReachable) {
    return {
      status: 'unavailable',
      statusMessage: 'Não foi possível verificar o catálogo Golfo AI no momento.',
    };
  }
  return {
    status: 'available',
    statusMessage: 'Disponível via plano ativo Golfo AI.',
  };
}

export function getMistralCooldownDiagnostics(err: unknown): number | undefined {
  return extractErrorStatusCode(err);
}
