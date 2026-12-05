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

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

export const NVIDIA_PRIORITY_MODELS = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'minimaxai/minimax-m3.1-flash',
  'mistralai/mistral-large-4-1t-a52b',
  'z-ai/glm-5.3-flash',
  'moonshotai/kimi-k3.1-pro',
] as const;

export type NvidiaModelId = (typeof NVIDIA_PRIORITY_MODELS)[number];

export interface NvidiaModelDescriptor {
  id: string;
  name: string;
  description: string;
  ownedBy?: string;
  tier: 'free' | 'paid';
}

interface RawNvidiaModel {
  id?: string;
  object?: string;
  created?: number;
  owned_by?: string;
}

interface NvidiaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function getNvidiaApiKey(customKey?: string): string {
  if (customKey && customKey.trim().startsWith('nvapi-')) {
    return customKey.trim();
  }
  return process.env.NVIDIA_API_KEY?.trim() || '';
}

const KNOWN_NVIDIA_METADATA: Record<string, { name: string; description: string }> = {
  'nvidia/nemotron-3.5-lightning-30b-a3b': {
    name: 'Nemotron 3.5 Lightning 30B (Golfo AI)',
    description:
      'Modelo ultra-rápido de última geração via Golfo AI com alta capacidade de raciocínio e resposta instantânea.',
  },
  'mistralai/mistral-large-4-1t-a52b': {
    name: 'Mistral Large 4 1T (Golfo AI)',
    description:
      'Modelo frontier via Golfo AI com contexto longo e raciocínio profundo.',
  },
  'z-ai/glm-5.3-flash': {
    name: 'GLM 5.3 Flash (Golfo AI)',
    description:
      'Modelo frontier bilíngue ultrarrápido com precisão para arquitetura de arquivos e JSON Bedrock.',
  },
  'moonshotai/kimi-k3.1-pro': {
    name: 'Kimi K3.1 Pro (Golfo AI)',
    description:
      'Modelo com grande janela de contexto e raciocínio avançado para Add-ons complexos e scripts.',
  },
  'google/gemma-3-12b-it': {
    name: 'Google Gemma 3 12B IT (Golfo AI)',
    description:
      'Modelo de instrução eficiente via Golfo AI para código e lógica.',
  },
  'google/gemma-3-4b-it': {
    name: 'Google Gemma 3 4B IT (Golfo AI)',
    description:
      'Modelo compacto via Golfo AI otimizado para baixa latência em operações rápidas de arquivo.',
  },
  'minimaxai/minimax-m3.1-flash': {
    name: 'MiniMax M3.1 Flash (Golfo AI)',
    description:
      'Modelo ágil via Golfo AI com alta fluência e geração estruturada.',
  },
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning': {
    name: 'Nemotron 3 Nano Omni 30B Reasoning (Golfo AI)',
    description:
      'Modelo especializado em raciocínio analítico com cadeia de pensamento detalhada.',
  },
};

export function isNvidiaModel(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  if ((NVIDIA_PRIORITY_MODELS as readonly string[]).includes(trimmed)) {
    return true;
  }
  const cached = getCachedNvidiaModels();
  return cached.some((m) => m.id === trimmed);
}

let cachedCatalog: NvidiaModelDescriptor[] | null = null;
let cachedCatalogAt = 0;
let catalogHealthy = true;
let catalogErrorMessage: string | null = null;
let inFlightCatalogPromise: Promise<{
  ok: boolean;
  models: NvidiaModelDescriptor[];
  errorMessage?: string;
}> | null = null;

const CATALOG_TTL_MS = 5 * 60 * 1000;

export function getCachedNvidiaModels(): NvidiaModelDescriptor[] {
  if (cachedCatalog) return cachedCatalog;
  return NVIDIA_PRIORITY_MODELS.map((id) => {
    const meta = KNOWN_NVIDIA_METADATA[id] ?? {
      name: `${id} (Golfo AI)`,
      description: `Modelo ativo disponível via Golfo AI (${id}).`,
    };
    return {
      id,
      name: meta.name,
      description: meta.description,
      tier: 'free',
      ownedBy: 'nvidia',
    };
  });
}

export async function fetchNvidiaModels(forceRefresh = false): Promise<{
  ok: boolean;
  models: NvidiaModelDescriptor[];
  errorMessage?: string;
}> {
  if (!forceRefresh && cachedCatalog !== null && Date.now() - cachedCatalogAt < CATALOG_TTL_MS) {
    return {
      ok: catalogHealthy,
      models: cachedCatalog,
      errorMessage: catalogErrorMessage ?? undefined,
    };
  }

  if (inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  inFlightCatalogPromise = (async () => {
    const apiKey = getNvidiaApiKey();
    if (!apiKey) {
      catalogHealthy = false;
      catalogErrorMessage = 'Chave NVIDIA_API_KEY não configurada nos secrets do servidor.';
      return {
        ok: false,
        models: getCachedNvidiaModels(),
        errorMessage: catalogErrorMessage,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const res = await fetch(`${NVIDIA_BASE_URL}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        catalogHealthy = false;
        catalogErrorMessage = `NVIDIA NIM retornou HTTP ${res.status} ao listar modelos.`;
        return {
          ok: false,
          models: getCachedNvidiaModels(),
          errorMessage: catalogErrorMessage,
        };
      }

      const payload = (await res.json()) as { data?: RawNvidiaModel[] };
      const rawList = Array.isArray(payload?.data) ? payload.data : [];
      const seen = new Set<string>();
      const descriptors: NvidiaModelDescriptor[] = [];

      const priorityOrder = new Map<string, number>(
        NVIDIA_PRIORITY_MODELS.map((id, idx) => [id, idx]),
      );

      for (const item of rawList) {
        if (!item.id || typeof item.id !== 'string') continue;
        const lower = item.id.toLowerCase();
        // Filtrar modelos exclusivos de embedding, NER/PII, visão sintética, áudio, guarda ou reranking
        if (
          lower.includes('embed') ||
          lower.includes('clip') ||
          lower.includes('video-detector') ||
          lower.includes('starcoder') ||
          lower.includes('calibration') ||
          lower.includes('translate') ||
          lower.includes('gliner') ||
          lower.includes('pii') ||
          lower.includes('cosmos-reason') ||
          lower.includes('guard') ||
          lower.includes('shield') ||
          lower.includes('rerank') ||
          lower.includes('nemoretriever') ||
          lower.includes('nemotron-parse') ||
          lower.includes('paddleocr') ||
          lower.includes('parakeet') ||
          lower.includes('canary') ||
          lower.includes('riva') ||
          lower.includes('whisper') ||
          lower.includes('diffusion') ||
          lower.includes('deplot') ||
          lower.includes('kosmos')
        ) {
          continue;
        }

        if (seen.has(item.id)) continue;
        seen.add(item.id);

        const meta = KNOWN_NVIDIA_METADATA[item.id] ?? {
          name: `${item.id.split('/').pop() || item.id} (Golfo AI)`,
          description: `Modelo ativo disponível via Golfo AI (${item.id}).`,
        };

        descriptors.push({
          id: item.id,
          name: meta.name,
          description: meta.description,
          tier: 'free',
          ownedBy: item.owned_by || 'nvidia',
        });
      }

      // Garante que os modelos prioritários venham no topo na ordem exata de NVIDIA_PRIORITY_MODELS
      descriptors.sort((a, b) => {
        const pa = priorityOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const pb = priorityOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.id.localeCompare(b.id);
      });

      cachedCatalog = descriptors.length > 0 ? descriptors : getCachedNvidiaModels();
      cachedCatalogAt = Date.now();
      catalogHealthy = true;
      catalogErrorMessage = null;

      return {
        ok: true,
        models: cachedCatalog,
      };
    } catch (err) {
      clearTimeout(timer);
      catalogHealthy = false;
      catalogErrorMessage =
        err instanceof Error ? err.message : 'Falha de conexão com NVIDIA NIM.';
      return {
        ok: false,
        models: getCachedNvidiaModels(),
        errorMessage: catalogErrorMessage,
      };
    } finally {
      inFlightCatalogPromise = null;
    }
  })();

  return inFlightCatalogPromise;
}

const MAX_CONCURRENT_NVIDIA = 3;
let activeNvidiaRequests = 0;
const nvidiaWaitQueue: Array<() => void> = [];

async function withNvidiaSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeNvidiaRequests >= MAX_CONCURRENT_NVIDIA) {
    await new Promise<void>((resolve) => {
      nvidiaWaitQueue.push(resolve);
    });
  }
  activeNvidiaRequests++;
  try {
    return await task();
  } finally {
    activeNvidiaRequests--;
    const next = nvidiaWaitQueue.shift();
    if (next) next();
  }
}

const modelsWithoutThinkingKwargs = new Set<string>();

async function postNvidiaCompletion(params: {
  apiKey: string;
  model: string;
  messages: NvidiaChatMessage[];
  maxTokens: number;
  useResponseFormat: boolean;
  useDisableThinking: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; data: OpenAiCompatibleResponse } | { ok: false; status: number; errorBody: string }> {
  const bodyPayload: Record<string, unknown> = {
    model: params.model,
    messages: params.messages,
    max_tokens: params.maxTokens,
    temperature: 0.2,
  };
  if (params.useResponseFormat) {
    bodyPayload.response_format = { type: 'json_object' };
  }
  if (params.useDisableThinking && !modelsWithoutThinkingKwargs.has(params.model)) {
    bodyPayload.chat_template_kwargs = { enable_thinking: false };
  }

  return await withNvidiaSlot(async () => {
    if (params.signal?.aborted) {
      const abortErr = new Error('Requisição cancelada pelo usuário.') as Error & { statusCode?: number };
      abortErr.name = 'AbortError';
      abortErr.statusCode = 499;
      throw abortErr;
    }

    const abortScope = createRequestAbortScope(params.timeoutMs, params.signal);
    try {
      const res = await fetch(`${NVIDIA_BASE_URL}/chat/completions`, {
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
          const jsonErr = (await res.json()) as { error?: { message?: string; code?: string }; message?: string };
          errorBody =
            jsonErr?.error?.message || jsonErr?.message || JSON.stringify(jsonErr);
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
          `Tempo limite excedido (${Math.round(params.timeoutMs / 1000)}s) ao consultar ${params.model} (NVIDIA NIM).`,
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

export async function callNvidiaChatCompletion(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const apiKey = getNvidiaApiKey(params.apiKey);
  if (!apiKey) {
    const err = new Error(
      'Chave NVIDIA_API_KEY não configurada nos secrets do servidor. Configure nos Secrets ou informe sua chave própria nvapi- nas Configurações.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  const timeoutMs = params.timeoutMs ?? 35000;
  // Aumentado para 4500 para permitir raciocínio prévio em modelos como Nemotron
  const maxTokens = Math.max(params.maxTokens ?? 4000, 2500);

  let systemPrompt = `${params.systemInstruction}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON puro, sem blocos markdown extras ou conversa informal. Garanta que o JSON seja válido e completo.`;

  if (params.schema) {
    systemPrompt += `\n\nFORMATO JSON ESPERADO (preencha com os dados reais):\n${formatSchemaForPrompt(params.schema)}`;
  }

  const messages: NvidiaChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: params.contents },
  ];

  const runAttempt = async (
    attemptMaxTokens: number,
    useResponseFormat: boolean,
    useDisableThinking: boolean,
  ) => {
    try {
      return await postNvidiaCompletion({
        apiKey,
        model: params.model,
        messages,
        maxTokens: attemptMaxTokens,
        useResponseFormat,
        useDisableThinking,
        timeoutMs,
        signal: params.signal,
      });
    } catch (err) {
      if (!params.signal?.aborted && isTransientNetworkError(err)) {
        await delayMs(750);
        return await postNvidiaCompletion({
          apiKey,
          model: params.model,
          messages,
          maxTokens: attemptMaxTokens,
          useResponseFormat,
          useDisableThinking,
          timeoutMs,
          signal: params.signal,
        });
      }
      throw err;
    }
  };

  let useDisableThinking = !modelsWithoutThinkingKwargs.has(params.model);
  let useResponseFormat = true;
  let response = await runAttempt(maxTokens, useResponseFormat, useDisableThinking);

  if (!response.ok && isTransientHttpStatus(response.status)) {
    await delayMs(750);
    response = await runAttempt(maxTokens, useResponseFormat, useDisableThinking);
  }

  // Se o modelo rejeitar chat_template_kwargs, memoriza e tenta sem ele
  if (!response.ok && (response.status === 400 || response.status === 422) && useDisableThinking) {
    modelsWithoutThinkingKwargs.add(params.model);
    useDisableThinking = false;
    response = await runAttempt(maxTokens, useResponseFormat, false);
  }

  // Se o modelo rejeitar `response_format: { type: 'json_object' }`, tentar sem o parâmetro
  if (!response.ok && response.status === 400 && useResponseFormat) {
    useResponseFormat = false;
    response = await runAttempt(maxTokens, false, useDisableThinking);
  }

  if (!response.ok) {
    markModelCooldown(params.model, response.status, response.errorBody);
    const err = new Error(
      `Falha na chamada NVIDIA NIM (${params.model}) [HTTP ${response.status}]: ${response.errorBody.slice(0, 300)}`,
    ) as Error & { statusCode?: number };
    err.statusCode = response.status;
    throw err;
  }

  let extracted = extractOpenAiChoiceResult(response.data, 'NVIDIA NIM', params.model);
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

  // Tratamento de truncamento em caso de tokens consumidos pelo reasoning
  if (isTruncatedJson) {
    const boosted = Math.min(16384, Math.max(maxTokens * 2, 4096));
    const retryResp = await runAttempt(boosted, useResponseFormat, useDisableThinking);
    if (retryResp.ok) {
      extracted = extractOpenAiChoiceResult(retryResp.data, 'NVIDIA NIM', params.model);
    }
  }

  if (extracted.text) {
    clearModelCooldown(params.model);
    return extracted.text;
  }

  throw new Error(
    `O modelo ${params.model} via NVIDIA NIM retornou uma resposta sem conteúdo de texto válido.`,
  );
}

export async function generateNvidiaJson<T>(params: {
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  apiKey?: string;
  signal?: AbortSignal;
}): Promise<T> {
  const rawText = await callNvidiaChatCompletion(params);
  return safeParseModelJson<T>(rawText);
}

export async function probeNvidiaModel(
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

  if (!getNvidiaApiKey()) {
    return {
      available: false,
      status: 'unavailable',
      statusMessage: 'Chave NVIDIA_API_KEY não configurada nos secrets do servidor.',
    };
  }

  const catalog = await fetchNvidiaModels(forceRefresh);
  if (!catalog.ok) {
    return {
      available: false,
      status: 'unavailable',
      statusMessage: catalog.errorMessage || 'Falha ao consultar catálogo Golfo AI.',
    };
  }

  const match = catalog.models.find((m) => m.id === modelId);
  if (match) {
    return {
      available: true,
      status: 'available',
      statusMessage: 'Disponível com chave oficial Golfo AI.',
    };
  }

  return {
    available: false,
    status: 'unavailable',
    statusMessage: 'Modelo não encontrado no catálogo Golfo AI ativo.',
  };
}

export function getNvidiaModelStatusSummary(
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
    statusMessage: 'Disponível via API Golfo AI ativa.',
  };
}

export function getNvidiaCooldownDiagnostics(err: unknown): number | undefined {
  return extractErrorStatusCode(err);
}
