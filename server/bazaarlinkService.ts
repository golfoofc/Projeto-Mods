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

export const BAZAARLINK_BASE_URL = 'https://api.bazaarlink.ai/v1';
export const BAZAARLINK_PREFIX = 'bazaarlink/';

export const BAZAARLINK_FALLBACK_FREE_MODELS: ReadonlyArray<{
  rawId: string;
  name: string;
}> = [
  { rawId: 'qwen/qwen3.7-flash:free', name: 'Qwen3.7 Flash (Free)' },
  { rawId: 'deepseek/deepseek-v4-flash-0731free:free', name: 'DeepSeek V4 Flash 0731 (Free)' },
  { rawId: 'beam-free', name: 'Beam Free' },
  { rawId: 'nemotron-3.5-lightning-free', name: 'Nemotron 3.5 Lightning Free' },
  { rawId: 'flint-v1.0', name: 'Flint V1.0' },
  { rawId: 'glyph-cluster', name: 'Glyph Cluster' },
  { rawId: 'ampersand-v0.1', name: 'Ampersand V0.1' },
  { rawId: 'auto:free', name: 'Auto Router (Free)' },
];

export interface BazaarLinkModelDescriptor {
  id: string;
  rawId: string;
  name: string;
  description: string;
  tier: 'free' | 'paid';
  ownedBy?: string;
}

interface RawBazaarLinkModel {
  id?: string;
  name?: string;
  description?: string;
  owned_by?: string;
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
  architecture?: {
    output_modalities?: string[];
  };
}

interface BazaarLinkChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface BazaarLinkChatResponse {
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

export function getBazaarLinkApiKey(): string {
  return process.env.BAZAARLINK_API_KEY?.trim() || '';
}

export function toBazaarLinkCatalogId(rawId: string): string {
  const trimmed = rawId.trim();
  return trimmed.startsWith(BAZAARLINK_PREFIX) ? trimmed : `${BAZAARLINK_PREFIX}${trimmed}`;
}

export function toBazaarLinkApiModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith(BAZAARLINK_PREFIX)
    ? trimmed.slice(BAZAARLINK_PREFIX.length)
    : trimmed;
}

function isTextCapableBazaarLinkModel(m: RawBazaarLinkModel): m is RawBazaarLinkModel & { id: string } {
  if (!m.id || typeof m.id !== 'string') return false;
  const out = m.architecture?.output_modalities;
  if (Array.isArray(out) && out.length > 0 && !out.includes('text')) {
    return false;
  }
  const lower = m.id.toLowerCase();
  if (lower.includes('embed') || lower.includes('whisper') || lower.includes('tts')) {
    return false;
  }
  return true;
}

function isFreeBazaarLinkModel(m: RawBazaarLinkModel): boolean {
  const promptPrice = Number(m.pricing?.prompt);
  const compPrice = Number(m.pricing?.completion);
  if (Number.isFinite(promptPrice) && Number.isFinite(compPrice)) {
    return promptPrice === 0 && compPrice === 0;
  }
  const rawId = (m.id ?? '').toLowerCase();
  return rawId.endsWith(':free') || rawId.endsWith('-free');
}

function canonicalSlug(rawId: string): string {
  return rawId
    .toLowerCase()
    .replace(/^[^/]+\//, '')
    .replace(/:free$/, '');
}

function buildDescriptor(
  rawId: string,
  opts?: { name?: string; description?: string; tier?: 'free' | 'paid'; ownedBy?: string },
): BazaarLinkModelDescriptor {
  const tier = opts?.tier ?? (rawId.endsWith(':free') || rawId.endsWith('-free') ? 'free' : 'paid');
  const displayName = opts?.name?.trim() || rawId;
  return {
    id: toBazaarLinkCatalogId(rawId),
    rawId,
    name: `${displayName} (Golfo AI)`,
    description:
      tier === 'free'
        ? `Modelo gratuito disponível via Golfo AI (${rawId}).`
        : `Modelo disponível via créditos Golfo AI (${rawId}).`,
    tier,
    ownedBy: opts?.ownedBy,
  };
}

function sortDescriptors(items: BazaarLinkModelDescriptor[]): BazaarLinkModelDescriptor[] {
  return [...items].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'free' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

const FALLBACK_FREE_DESCRIPTORS: BazaarLinkModelDescriptor[] = sortDescriptors(
  BAZAARLINK_FALLBACK_FREE_MODELS.map((m) =>
    buildDescriptor(m.rawId, { name: m.name, tier: 'free' }),
  ),
);

let cachedCatalog: BazaarLinkModelDescriptor[] | null = null;
let cachedCatalogAt = 0;
let catalogHealthy = true;
let catalogErrorMessage: string | null = null;
let inFlightCatalogPromise: Promise<{
  ok: boolean;
  models: BazaarLinkModelDescriptor[];
  remainingCredits: number;
  errorMessage?: string;
}> | null = null;
let lastRemainingCredits = 0;

const CATALOG_TTL_MS = 5 * 60 * 1000;

export function getCachedBazaarLinkModels(): BazaarLinkModelDescriptor[] {
  return cachedCatalog ?? FALLBACK_FREE_DESCRIPTORS;
}

export function isBazaarLinkModel(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed || !trimmed.startsWith(BAZAARLINK_PREFIX)) return false;
  return getCachedBazaarLinkModels().some((m) => m.id === trimmed);
}

async function fetchBazaarLinkRemainingCredits(apiKey: string): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${BAZAARLINK_BASE_URL}/credits`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return 0;
    const json = (await res.json()) as {
      data?: { total_credits?: number; total_usage?: number };
    };
    const total = Number(json?.data?.total_credits ?? 0);
    const usage = Number(json?.data?.total_usage ?? 0);
    if (!Number.isFinite(total) || !Number.isFinite(usage)) return 0;
    return Math.max(0, total - usage);
  } catch {
    clearTimeout(timer);
    return 0;
  }
}

export async function fetchBazaarLinkModels(forceRefresh = false): Promise<{
  ok: boolean;
  models: BazaarLinkModelDescriptor[];
  remainingCredits: number;
  errorMessage?: string;
}> {
  if (!forceRefresh && cachedCatalog && Date.now() - cachedCatalogAt < CATALOG_TTL_MS) {
    return {
      ok: catalogHealthy,
      models: cachedCatalog,
      remainingCredits: lastRemainingCredits,
      errorMessage: catalogErrorMessage ?? undefined,
    };
  }

  if (inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  inFlightCatalogPromise = (async () => {
    const apiKey = getBazaarLinkApiKey();
    if (!apiKey) {
      catalogHealthy = false;
      catalogErrorMessage = 'Chave BAZAARLINK_API_KEY não configurada nos secrets do servidor.';
      return {
        ok: false,
        models: getCachedBazaarLinkModels(),
        remainingCredits: 0,
        errorMessage: catalogErrorMessage,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const [res, remainingCredits] = await Promise.all([
        fetch(`${BAZAARLINK_BASE_URL}/models`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          signal: controller.signal,
        }),
        fetchBazaarLinkRemainingCredits(apiKey),
      ]);
      clearTimeout(timer);
      lastRemainingCredits = remainingCredits;

      if (!res.ok) {
        catalogHealthy = false;
        catalogErrorMessage = `BazaarLink retornou HTTP ${res.status} ao listar modelos.`;
        return {
          ok: false,
          models: getCachedBazaarLinkModels(),
          remainingCredits,
          errorMessage: catalogErrorMessage,
        };
      }

      const payload = (await res.json()) as { data?: RawBazaarLinkModel[] };
      const rawList = Array.isArray(payload?.data) ? payload.data : [];

      // Ordena dando preferência a IDs curtos (sem prefixo redundante) ao deduplicar aliases gratuitos
      const sortedRaw = [...rawList].sort((a, b) => {
        const aSlashed = (a.id ?? '').includes('/') ? 1 : 0;
        const bSlashed = (b.id ?? '').includes('/') ? 1 : 0;
        return aSlashed - bSlashed;
      });

      const seenSlugs = new Set<string>();
      const seenIds = new Set<string>();
      const descriptors: BazaarLinkModelDescriptor[] = [];

      for (const item of sortedRaw) {
        if (!isTextCapableBazaarLinkModel(item)) continue;
        const isFree = isFreeBazaarLinkModel(item);
        // Sem créditos pagos na conta: exibe apenas modelos gratuitos reais do plano
        if (!isFree && remainingCredits <= 0) continue;

        const catalogId = toBazaarLinkCatalogId(item.id);
        if (seenIds.has(catalogId)) continue;

        const slug = canonicalSlug(item.id);
        if (isFree && seenSlugs.has(slug)) continue;

        seenIds.add(catalogId);
        if (isFree) seenSlugs.add(slug);

        descriptors.push(
          buildDescriptor(item.id, {
            name: item.name,
            description: item.description,
            tier: isFree ? 'free' : 'paid',
            ownedBy: item.owned_by,
          }),
        );
      }

      const resolved =
        descriptors.length > 0 ? sortDescriptors(descriptors) : FALLBACK_FREE_DESCRIPTORS;
      cachedCatalog = resolved;
      cachedCatalogAt = Date.now();
      catalogHealthy = true;
      catalogErrorMessage = null;

      return {
        ok: true,
        models: resolved,
        remainingCredits,
      };
    } catch (err) {
      clearTimeout(timer);
      catalogHealthy = false;
      catalogErrorMessage =
        err instanceof Error ? err.message : 'Falha de conexão com BazaarLink.';
      return {
        ok: false,
        models: getCachedBazaarLinkModels(),
        remainingCredits: lastRemainingCredits,
        errorMessage: catalogErrorMessage,
      };
    } finally {
      inFlightCatalogPromise = null;
    }
  })();

  return inFlightCatalogPromise;
}

const MAX_CONCURRENT_BAZAARLINK = 1;
let activeBazaarLinkRequests = 0;
const bazaarLinkWaitQueue: Array<() => void> = [];

async function withBazaarLinkSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeBazaarLinkRequests >= MAX_CONCURRENT_BAZAARLINK) {
    await new Promise<void>((resolve) => {
      bazaarLinkWaitQueue.push(resolve);
    });
  }
  activeBazaarLinkRequests++;
  try {
    return await task();
  } finally {
    activeBazaarLinkRequests--;
    const next = bazaarLinkWaitQueue.shift();
    if (next) next();
  }
}

const modelsWithoutJsonObjectFormat = new Set<string>();

function shouldUseJsonObjectFormat(rawModelId: string): boolean {
  const lower = rawModelId.toLowerCase();
  if (lower.includes('claude')) return false;
  return !modelsWithoutJsonObjectFormat.has(rawModelId);
}

async function postBazaarLinkCompletion(params: {
  apiKey: string;
  rawModel: string;
  messages: BazaarLinkChatMessage[];
  maxTokens: number;
  useResponseFormat: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; data: BazaarLinkChatResponse } | { ok: false; status: number; errorBody: string }> {
  const bodyPayload: Record<string, unknown> = {
    model: params.rawModel,
    messages: params.messages,
    max_tokens: params.maxTokens,
  };
  if (params.useResponseFormat) {
    bodyPayload.response_format = { type: 'json_object' };
  }

  return await withBazaarLinkSlot(async () => {
    if (params.signal?.aborted) {
      const cancelErr = new Error('Requisição cancelada pelo usuário.') as Error & { statusCode?: number };
      cancelErr.name = 'AbortError';
      cancelErr.statusCode = 499;
      throw cancelErr;
    }

    const abortScope = createRequestAbortScope(params.timeoutMs, params.signal);
    try {
      const res = await fetch(`${BAZAARLINK_BASE_URL}/chat/completions`, {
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

      const data = (await res.json()) as BazaarLinkChatResponse;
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
          `Tempo limite excedido (${Math.round(params.timeoutMs / 1000)}s) ao consultar ${params.rawModel} (BazaarLink).`,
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

export async function callBazaarLinkChatCompletion(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const apiKey = getBazaarLinkApiKey();
  if (!apiKey) {
    const err = new Error(
      'Chave BAZAARLINK_API_KEY não configurada nos secrets do servidor.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  const rawModel = toBazaarLinkApiModelId(params.model);
  const timeoutMs = params.timeoutMs ?? 28000;
  const maxTokens = params.maxTokens ?? 4500;

  let systemPrompt = `${params.systemInstruction}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON puro, sem blocos markdown extras ou conversa informal. Garanta que o JSON seja válido e completo.`;

  if (params.schema) {
    systemPrompt += `\n\nFORMATO JSON ESPERADO (preencha com os dados reais):\n${formatSchemaForPrompt(params.schema)}`;
  }

  const messages: BazaarLinkChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: params.contents },
  ];

  const runAttempt = async (attemptMaxTokens: number, useResponseFormat: boolean) => {
    try {
      return await postBazaarLinkCompletion({
        apiKey,
        rawModel,
        messages,
        maxTokens: attemptMaxTokens,
        useResponseFormat,
        timeoutMs,
        signal: params.signal,
      });
    } catch (err) {
      if (!params.signal?.aborted && isTransientNetworkError(err)) {
        await delayMs(800);
        return await postBazaarLinkCompletion({
          apiKey,
          rawModel,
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

  const initialUseResponseFormat = shouldUseJsonObjectFormat(rawModel);
  let response = await runAttempt(maxTokens, initialUseResponseFormat);

  if (!response.ok && isTransientHttpStatus(response.status)) {
    await delayMs(800);
    response = await runAttempt(maxTokens, initialUseResponseFormat);
  }

  if (
    !response.ok &&
    response.status === 429 &&
    /concurrent|in-flight|in flight/i.test(response.errorBody)
  ) {
    await delayMs(1500);
    response = await runAttempt(maxTokens, initialUseResponseFormat);
  }

  if (!response.ok && response.status === 400 && initialUseResponseFormat) {
    modelsWithoutJsonObjectFormat.add(rawModel);
    response = await runAttempt(maxTokens, false);
  }

  if (!response.ok) {
    markModelCooldown(params.model, response.status, response.errorBody);
    const err = new Error(
      `Falha na chamada BazaarLink (${rawModel}) [HTTP ${response.status}]: ${response.errorBody.slice(0, 300)}`,
    ) as Error & { statusCode?: number };
    err.statusCode = response.status;
    throw err;
  }

  let extracted = extractOpenAiChoiceResult(
    response.data as OpenAiCompatibleResponse,
    'BazaarLink',
    rawModel,
  );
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

  if (isTruncatedJson) {
    const boostedMaxTokens = Math.min(16384, Math.max(maxTokens * 2, 2048));
    const retryResp = await runAttempt(boostedMaxTokens, false);
    if (retryResp.ok) {
      extracted = extractOpenAiChoiceResult(
        retryResp.data as OpenAiCompatibleResponse,
        'BazaarLink',
        rawModel,
      );
    }
  }

  if (extracted.text) {
    clearModelCooldown(params.model);
    return extracted.text;
  }

  throw new Error(
    `O modelo ${rawModel} via BazaarLink retornou uma resposta sem conteúdo de texto válido.`,
  );
}

export async function generateBazaarLinkJson<T>(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<T> {
  const rawText = await callBazaarLinkChatCompletion(params);
  return safeParseModelJson<T>(rawText);
}

export function getBazaarLinkModelStatusSummary(
  modelId: string,
  catalogReachable: boolean,
  tier: 'free' | 'paid',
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
    statusMessage:
      tier === 'free'
        ? 'Disponível gratuitamente via Golfo AI.'
        : 'Disponível via créditos Golfo AI ativos.',
  };
}

export function getBazaarLinkCooldownDiagnostics(err: unknown): number | undefined {
  return extractErrorStatusCode(err);
}
