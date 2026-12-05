import {
  createRequestAbortScope,
  extractOpenAiChoiceResult,
  formatSchemaForPrompt,
  redactSecretsFromText,
  safeParseModelJson,
  type OpenAiCompatibleResponse,
} from './geminiHelpers.ts';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export interface OpenRouterChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function isOpenRouterKey(key?: string | null): boolean {
  if (!key || typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.startsWith('nvapi-')) return false;
  return trimmed.startsWith('sk-or-') && trimmed.length > 16;
}

export async function callOpenRouterChatCompletion(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const timeoutMs = params.timeoutMs ?? 40000;
  const maxTokens = params.maxTokens ?? 4000;

  if (params.signal?.aborted) {
    const cancelErr = new Error('Requisição cancelada pelo usuário.') as Error & { statusCode?: number };
    cancelErr.name = 'AbortError';
    cancelErr.statusCode = 499;
    throw cancelErr;
  }

  const abortScope = createRequestAbortScope(timeoutMs, params.signal);

  let systemPrompt = `${params.systemInstruction}\n\nIMPORTANTE: Responda ESTRITAMENTE em formato JSON puro, sem blocos markdown extras ou conversa informal. Garanta que o JSON seja válido e completo.`;
  if (params.schema) {
    systemPrompt += `\n\nFORMATO JSON ESPERADO (preencha com os dados reais):\n${formatSchemaForPrompt(params.schema)}`;
  }

  const messages: OpenRouterChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: params.contents },
  ];

  const bodyPayload: Record<string, unknown> = {
    model: params.model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.2,
    response_format: { type: 'json_object' },
  };

  try {
    const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey.trim()}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://modsgolfo.app',
        'X-Title': 'Mods Golfo Studio Bedrock',
      },
      body: JSON.stringify(bodyPayload),
      signal: abortScope.signal,
    });

    if (!res.ok) {
      let errorBody = '';
      try {
        const jsonErr = (await res.json()) as { error?: { message?: string; code?: string }; message?: string };
        errorBody = jsonErr?.error?.message || jsonErr?.message || JSON.stringify(jsonErr);
      } catch {
        errorBody = await res.text();
      }

      // Se rejeitar response_format, tenta uma vez sem (com o mesmo AbortSignal/timeout)
      if (res.status === 400 && bodyPayload.response_format) {
        delete bodyPayload.response_format;
        const retryRes = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${params.apiKey.trim()}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://modsgolfo.app',
            'X-Title': 'Mods Golfo Studio Bedrock',
          },
          body: JSON.stringify(bodyPayload),
          signal: abortScope.signal,
        });
        if (retryRes.ok) {
          const retryData = (await retryRes.json()) as OpenAiCompatibleResponse;
          const extracted = extractOpenAiChoiceResult(retryData, 'OpenRouter', params.model);
          if (extracted.text) return extracted.text;
        }
      }

      const safeErrorBody = redactSecretsFromText(errorBody).slice(0, 300);
      const err = new Error(
        `Falha na chamada OpenRouter (${params.model}) [HTTP ${res.status}]: ${safeErrorBody}`,
      ) as Error & { statusCode?: number };
      err.statusCode = res.status;
      throw err;
    }

    const data = (await res.json()) as OpenAiCompatibleResponse;
    const extracted = extractOpenAiChoiceResult(data, 'OpenRouter', params.model);
    if (extracted.text) {
      return extracted.text;
    }

    throw new Error(`OpenRouter retornou resposta sem conteúdo de texto válido para ${params.model}.`);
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
        `Tempo limite excedido (${Math.round(timeoutMs / 1000)}s) ao consultar OpenRouter.`,
      ) as Error & { statusCode?: number };
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    abortScope.cleanup();
  }
}

export async function generateOpenRouterJson<T>(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: string;
  schema?: Record<string, unknown>;
  timeoutMs?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<T> {
  const rawText = await callOpenRouterChatCompletion(params);
  return safeParseModelJson<T>(rawText);
}
