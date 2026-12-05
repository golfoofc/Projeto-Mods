export const SchemaType = {
  OBJECT: 'object',
  ARRAY: 'array',
  STRING: 'string',
  NUMBER: 'number',
  INTEGER: 'integer',
  BOOLEAN: 'boolean',
} as const;

export interface ModelCandidate {
  model: string;
  timeoutMs: number;
  retryDelayMs?: number;
}

export interface ModelAttemptFailure {
  model: string;
  statusCode?: number;
  message: string;
}

export interface ModelCooldownEntry {
  status: 'quota_exceeded' | 'requires_paid_key' | 'unavailable';
  until: number;
  message: string;
}

const modelCooldownMap = new Map<string, ModelCooldownEntry>();
const modelLastSuccessUsageMap = new Map<string, number>();

export function recordModelLocalUsage(model: string): void {
  modelLastSuccessUsageMap.set(model, Date.now());
}

export function wasModelUsedLocallyRecently(model: string, windowMs = 90_000): boolean {
  const last = modelLastSuccessUsageMap.get(model);
  if (!last) return false;
  if (Date.now() - last > windowMs) {
    modelLastSuccessUsageMap.delete(model);
    return false;
  }
  return true;
}

export function clearModelLocalUsage(model?: string): void {
  if (model) {
    modelLastSuccessUsageMap.delete(model);
  } else {
    modelLastSuccessUsageMap.clear();
  }
}

export function markModelCooldown(
  model: string,
  statusCode: number | undefined,
  rawMessage: string,
): void {
  const upper = rawMessage.toUpperCase();
  if (upper.includes('IN FLIGHT') || upper.includes('AT A TIME')) {
    return;
  }

  if (upper.includes('CONSENT_REQUIRED')) {
    modelCooldownMap.set(model, {
      status: 'unavailable',
      until: Date.now() + 60 * 60 * 1000,
      message: 'Requer consentimento ou autorização prévia no painel do provedor.',
    });
    return;
  }

  const usedLocally = wasModelUsedLocallyRecently(model);
  const retryMatch = rawMessage.match(/retry\s+(?:in|after)\s+(\d+)\s*(?:s|sec|seconds)?/i);
  if (statusCode === 429 && retryMatch) {
    const retrySec = Math.max(5, Math.min(180, Number(retryMatch[1]) || 60));
    const isAccountRpm = upper.includes('FREE_RPM_LIMIT');
    const isSharedPool =
      !isAccountRpm &&
      (upper.includes('FREE_GLOBAL_RATE_LIMITED') ||
        upper.includes('SITE-WIDE CAPACITY') ||
        !usedLocally);
    modelCooldownMap.set(model, {
      status: 'quota_exceeded',
      until: Date.now() + (retrySec + 2) * 1000,
      message: isSharedPool
        ? `Cota compartilhada da API ocupada no provedor — libera em ${retrySec}s.`
        : isAccountRpm
          ? `Limite por minuto do plano gratuito atingido — libera em ${retrySec}s.`
          : `Limite gratuito (1 req/min) — libera em ${retrySec}s.`,
    });
    return;
  }

  if (statusCode === 429 && (upper.includes('AT CAPACITY RIGHT NOW') || upper.includes('FREE_QUOTA_EXHAUSTED'))) {
    modelCooldownMap.set(model, {
      status: 'quota_exceeded',
      until: Date.now() + 45 * 1000,
      message: 'Modelo gratuito temporariamente sem capacidade ou cota esgotada no provedor.',
    });
    return;
  }

  if (statusCode === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA') || upper.includes('RATE_LIMIT')) {
    const isDailyLimit =
      upper.includes("TODAY'S FREE USAGE") ||
      upper.includes('DAILY') ||
      upper.includes('INSUFFICIENT_QUOTA') ||
      upper.includes('CREDITS');
    modelCooldownMap.set(model, {
      status: 'quota_exceeded',
      until: Date.now() + (isDailyLimit ? 10 * 60 * 1000 : 60 * 1000),
      message: isDailyLimit
        ? 'Cota diária do plano gratuito atingida no provedor.'
        : 'Limite temporário de requisições (aguarde ~60s).',
    });
  } else if (
    statusCode === 402 ||
    upper.includes('BILLING_NO_API_BUDGET') ||
    upper.includes('NEED A SUBSCRIPTION')
  ) {
    modelCooldownMap.set(model, {
      status: 'requires_paid_key',
      until: Date.now() + 15 * 60 * 1000,
      message: 'Conta exige assinatura ou orçamento de API ativo (HTTP 402).',
    });
  } else if (statusCode === 401 || statusCode === 403 || upper.includes('PERMISSION_DENIED')) {
    modelCooldownMap.set(model, {
      status: 'requires_paid_key',
      until: Date.now() + 30 * 60 * 1000,
      message: 'Chave sem permissão ou saldo para este modelo.',
    });
  } else if (statusCode === 404 || upper.includes('NOT_FOUND')) {
    modelCooldownMap.set(model, {
      status: 'unavailable',
      until: Date.now() + 30 * 60 * 1000,
      message: 'Modelo não disponível para esta chave.',
    });
  } else if (
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    upper.includes('TEMPO LIMITE') ||
    upper.includes('ABORT')
  ) {
    modelCooldownMap.set(model, {
      status: 'unavailable',
      until: Date.now() + 90 * 1000,
      message: 'Provedor temporariamente lento ou indisponível.',
    });
  }
}

export function getModelCooldown(model: string): ModelCooldownEntry | null {
  const entry = modelCooldownMap.get(model);
  if (!entry) return null;
  if (Date.now() > entry.until) {
    modelCooldownMap.delete(model);
    return null;
  }
  return entry;
}

export function clearModelCooldown(model?: string): void {
  if (model) {
    modelCooldownMap.delete(model);
  } else {
    modelCooldownMap.clear();
  }
}

/**
 * Limpa apenas cooldowns temporários de rede/latência ou entradas já expiradas,
 * preservando bloqueios reais conhecidos (ex: consent_required 403 ou cota 429 ainda ativa).
 */
export function clearTransientProbeCooldowns(): void {
  const now = Date.now();
  for (const [model, entry] of modelCooldownMap.entries()) {
    if (now > entry.until) {
      modelCooldownMap.delete(model);
      continue;
    }
    const isConsentOrBilling =
      entry.status === 'requires_paid_key' ||
      entry.message.toLowerCase().includes('consentimento');
    const isActiveQuota = entry.status === 'quota_exceeded';
    if (!isConsentOrBilling && !isActiveQuota) {
      modelCooldownMap.delete(model);
    }
  }
}

export function extractJsonPayload(rawText: string | undefined): string {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    throw new Error('O modelo retornou uma resposta vazia.');
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed;
  }

  const firstBrace = trimmed.indexOf('{');
  const firstBracket = trimmed.indexOf('[');
  let start = -1;
  let closeChar = '}';
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    start = firstBrace;
    closeChar = '}';
  } else if (firstBracket !== -1) {
    start = firstBracket;
    closeChar = ']';
  }

  if (start !== -1) {
    const end = trimmed.lastIndexOf(closeChar);
    if (end > start) {
      return trimmed.slice(start, end + 1).trim();
    }
  }

  return trimmed;
}

export function safeParseModelJson<T>(rawText: string | undefined): T {
  const cleaned = extractJsonPayload(rawText);
  try {
    return JSON.parse(cleaned) as T;
  } catch (firstErr) {
    const noTrailingCommas = cleaned.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(noTrailingCommas) as T;
    } catch {
      throw firstErr;
    }
  }
}

export function extractErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: number; statusCode?: number; code?: number; message?: string };
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.code === 'number') return e.code;
  const msg = e.message ?? '';
  const match = msg.match(/\b(400|401|402|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

export function isNonRecoverableApiKeyError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toUpperCase();
  const status = extractErrorStatusCode(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('INVALID_API_KEY')) return true;
  if (status === 401 && msg.includes('INCORRECT API KEY')) return true;
  return false;
}

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(
            `Tempo limite excedido (${Math.round(timeoutMs / 1000)}s) ao consultar ${label}.`,
          ) as Error & { statusCode?: number };
          timeoutErr.statusCode = 504;
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function redactSecretsFromText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/\bnvapi-[A-Za-z0-9_-]{12,}/g, 'nvapi-[REDACTED]')
    .replace(/\bsk-or-(?:v\d+-)?[A-Za-z0-9_-]{12,}/g, 'sk-or-[REDACTED]')
    .replace(/\bsk-bl-[A-Za-z0-9_-]{12,}/g, 'sk-bl-[REDACTED]')
    .replace(/\bcoa_[A-Za-z0-9_-]{12,}/g, 'coa_[REDACTED]')
    .replace(/\bmstrl_[A-Za-z0-9_-]{12,}/g, 'mstrl_[REDACTED]')
    .replace(/\b0x4AAAA[A-Za-z0-9_-]{16,}/g, '0x4AAAA[REDACTED]');
}

export function buildFriendlyAiFailureMessage(
  attempts: ModelAttemptFailure[],
): { message: string; statusCode: number } {
  const uniqueModels = Array.from(new Set(attempts.map((a) => a.model)));
  const modelsList = uniqueModels.join(' → ');
  const combined = attempts.map((a) => redactSecretsFromText(a.message).toUpperCase()).join(' | ');
  const statuses = attempts
    .map((a) => a.statusCode)
    .filter((s): s is number => typeof s === 'number');

  if (combined.includes('API_KEY_INVALID') || combined.includes('INVALID_API_KEY') || combined.includes('INCORRECT API KEY')) {
    return {
      statusCode: 401,
      message: `A chave do provedor para ${modelsList} foi rejeitada ou é inválida.`,
    };
  }

  if (combined.includes('CONSENT_REQUIRED')) {
    return {
      statusCode: 403,
      message: `O modelo ${modelsList} exige consentimento ou autorização prévia no painel do provedor antes de responder.`,
    };
  }

  if (
    statuses.some((s) => s === 402) ||
    combined.includes('BILLING_NO_API_BUDGET') ||
    combined.includes('NEED A SUBSCRIPTION')
  ) {
    return {
      statusCode: 402,
      message: `A conta da chave configurada para ${modelsList} exige assinatura ou saldo/orçamento de API ativo no provedor (HTTP 402).`,
    };
  }

  if ((statuses.length > 0 && statuses.every((s) => s === 403)) || combined.includes('PERMISSION_DENIED')) {
    return {
      statusCode: 403,
      message: `A chave de API não tem permissão para os modelos consultados (${modelsList}).`,
    };
  }

  const retryMatch =
    attempts.map((a) => a.message).join(' ').match(/retry\s+(?:in|after)\s+(\d+)\s*(?:s|sec|seconds)?/i) ||
    attempts.map((a) => a.message).join(' ').match(/libera em\s+(\d+)\s*s/i);
  if (
    statuses.some((s) => s === 429) ||
    combined.includes('RESOURCE_EXHAUSTED') ||
    combined.includes('QUOTA') ||
    combined.includes('RATE_LIMIT') ||
    combined.includes('FREE_GLOBAL_RATE_LIMITED') ||
    combined.includes('FREE_RPM_LIMIT') ||
    combined.includes('CONCURRENT FREE REQUESTS')
  ) {
    if (combined.includes('CONCURRENT FREE REQUESTS') || combined.includes('TOO MANY CONCURRENT')) {
      return {
        statusCode: 429,
        message: `O provedor gratuito de ${modelsList} permite apenas 1 requisição por vez e havia outra em andamento. Aguarde alguns segundos e tente novamente, ou escolha outro modelo da Golfo AI (ex: gemini-3-8-flash).`,
      };
    }

    const anyUsedLocally = uniqueModels.some((m) => wasModelUsedLocallyRecently(m));
    const isAccountRpm = combined.includes('FREE_RPM_LIMIT');
    const isSharedPoolError =
      !isAccountRpm &&
      (!anyUsedLocally ||
        combined.includes('FREE_GLOBAL_RATE_LIMITED') ||
        combined.includes('SITE-WIDE CAPACITY'));
    if (retryMatch) {
      if (!isSharedPoolError) {
        return {
          statusCode: 429,
          message: `O modelo ${modelsList} atingiu o limite do plano gratuito (1 req/min). Aguarde ${retryMatch[1]}s para reutilizar este modelo ou selecione outro modelo no seletor.`,
        };
      }
      return {
        statusCode: 429,
        message: `A conta/pool gratuito da API externa para ${modelsList} está temporariamente ocupado no provedor (mesmo sem uso prévio seu nesta sessão). Aguarde ${retryMatch[1]}s ou selecione outro modelo da Golfo AI (ex: gemini-3-8-flash) no seletor.`,
      };
    }
    if (isSharedPoolError) {
      return {
        statusCode: 429,
        message: `O servidor externo da API retornou limite temporário de tráfego para ${modelsList} (mesmo sem uso prévio seu). Tente novamente em alguns segundos ou escolha outro modelo da Golfo AI no seletor.`,
      };
    }
    return {
      statusCode: 429,
      message: `O modelo ${modelsList} atingiu temporariamente a cota ou limite de requisições no provedor.`,
    };
  }

  if (combined.includes('NÃO CONFIGURADA') || combined.includes('NAO CONFIGURADA') || combined.includes('NOT_CONFIGURED')) {
    return {
      statusCode: 503,
      message: `A chave de servidor para ${modelsList} ainda não foi configurada nos Secrets do ambiente. Configure a variável correspondente no servidor ou utilize sua chave própria (BYOK) nas Configurações.`,
    };
  }

  if (statuses.some((s) => s === 503) || combined.includes('HIGH DEMAND') || combined.includes('UNAVAILABLE')) {
    return {
      statusCode: 503,
      message: `O modelo ${modelsList} está temporariamente indisponível no provedor. Tente novamente ou selecione outro modelo.`,
    };
  }

  if (statuses.length > 0 && statuses.every((s) => s === 504)) {
    return {
      statusCode: 504,
      message: `O modelo ${modelsList} demorou demais para responder. Tente novamente ou selecione outro modelo.`,
    };
  }

  const last = attempts[attempts.length - 1];
  const safeLastMessage = last?.message ? redactSecretsFromText(last.message) : 'falha desconhecida';
  return {
    statusCode: last?.statusCode && last.statusCode >= 400 ? last.statusCode : 502,
    message: `Não foi possível concluir a geração via ${modelsList}: ${safeLastMessage}.`,
  };
}

export async function runWithModelCascade<T>(
  models: readonly ModelCandidate[],
  executor: (candidate: ModelCandidate) => Promise<T>,
  onAttemptFailed?: (failure: ModelAttemptFailure) => void,
  options?: { respectCooldown?: boolean },
): Promise<{ data: T; modelUsed: string }> {
  const failures: ModelAttemptFailure[] = [];
  const permanentFailedModels = new Set<string>();
  const respectCooldown = options?.respectCooldown ?? false;

  for (const candidate of models) {
    if (permanentFailedModels.has(candidate.model)) {
      continue;
    }

    if (respectCooldown) {
      const cd = getModelCooldown(candidate.model);
      if (cd) {
        failures.push({
          model: candidate.model,
          statusCode: cd.status === 'quota_exceeded' ? 429 : cd.status === 'requires_paid_key' ? 403 : 503,
          message: cd.message,
        });
        continue;
      }
    }

    if (candidate.retryDelayMs && candidate.retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, candidate.retryDelayMs));
    }

    try {
      const data = await withTimeout(
        executor(candidate),
        candidate.timeoutMs,
        candidate.model,
      );
      if (respectCooldown) {
        clearModelCooldown(candidate.model);
      }
      return { data, modelUsed: candidate.model };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const statusCode = extractErrorStatusCode(err);
      const failure: ModelAttemptFailure = {
        model: candidate.model,
        statusCode,
        message: msg,
      };
      failures.push(failure);
      onAttemptFailed?.(failure);

      if (isNonRecoverableApiKeyError(err)) {
        const friendly = buildFriendlyAiFailureMessage([failure]);
        const apiErr = new Error(friendly.message) as Error & { statusCode?: number };
        apiErr.statusCode = friendly.statusCode;
        throw apiErr;
      }

      if (respectCooldown) {
        markModelCooldown(candidate.model, statusCode, msg);
      }

      if (statusCode === 403 || statusCode === 404 || statusCode === 429) {
        permanentFailedModels.add(candidate.model);
      }
    }
  }

  const friendly = buildFriendlyAiFailureMessage(failures);
  const finalErr = new Error(friendly.message) as Error & { statusCode?: number };
  finalErr.statusCode = friendly.statusCode;
  throw finalErr;
}

export interface OpenAiCompatibleChoice {
  index?: number;
  message?: {
    role?: string;
    content?: string | Array<{ type?: string; text?: string }> | null;
    reasoning?: string | null;
    reasoning_content?: string | null;
  };
  finish_reason?: string | null;
}

export interface OpenAiCompatibleResponse {
  id?: string;
  model?: string;
  choices?: OpenAiCompatibleChoice[];
  error?: {
    message?: string;
    code?: number | string;
    type?: string;
  };
}

function inferStatusCodeFromPayloadError(
  code: number | string | undefined,
  type: string | undefined,
  message: string,
): number {
  if (typeof code === 'number' && code >= 400 && code < 600) return code;
  const numeric = typeof code === 'string' ? Number(code) : NaN;
  if (Number.isFinite(numeric) && numeric >= 400 && numeric < 600) return numeric;
  const upper = `${code ?? ''} ${type ?? ''} ${message}`.toUpperCase();
  if (upper.includes('PAYMENT_REQUIRED') || upper.includes('INSUFFICIENT_QUOTA') || upper.includes('BILLING')) {
    return 402;
  }
  if (upper.includes('RATE_LIMIT') || upper.includes('TOO MANY REQUESTS') || upper.includes('FREE_GLOBAL_RATE_LIMITED')) {
    return 429;
  }
  if (upper.includes('CONSENT_REQUIRED') || upper.includes('PERMISSION')) {
    return 403;
  }
  if (upper.includes('MODEL_NOT_FOUND') || upper.includes('NOT_FOUND')) {
    return 404;
  }
  if (upper.includes('INVALID_API_KEY') || upper.includes('UNAUTHORIZED')) {
    return 401;
  }
  return 502;
}

function isLikelySchemaEcho(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const rec = obj as Record<string, unknown>;
  const t = typeof rec.type === 'string' ? rec.type.toUpperCase() : '';
  return (t === 'OBJECT' || t === 'ARRAY') && 'properties' in rec;
}

function buildSchemaSkeleton(node: unknown, depth = 0): unknown {
  if (!node || typeof node !== 'object' || depth > 5) return '...';
  const rec = node as Record<string, unknown>;
  const t = typeof rec.type === 'string' ? rec.type.toUpperCase() : '';
  if (t === 'OBJECT' || (rec.properties && typeof rec.properties === 'object')) {
    const out: Record<string, unknown> = {};
    const props = (rec.properties ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(props)) {
      out[k] = buildSchemaSkeleton(v, depth + 1);
    }
    return out;
  }
  if (t === 'ARRAY' || rec.items) {
    return [buildSchemaSkeleton(rec.items, depth + 1)];
  }
  if (t === 'INTEGER' || t === 'NUMBER') return 0;
  if (t === 'BOOLEAN') return true;
  if (Array.isArray(rec.enum) && rec.enum.length > 0) {
    return rec.enum.join(' | ');
  }
  return 'string';
}

export function formatSchemaForPrompt(schema?: Record<string, unknown>): string {
  if (!schema) return '';
  try {
    const skeleton = buildSchemaSkeleton(schema);
    return JSON.stringify(skeleton);
  } catch {
    return JSON.stringify(schema);
  }
}

export function extractOpenAiChoiceResult(
  data: OpenAiCompatibleResponse,
  providerLabel: string,
  modelLabel: string,
): { text: string | null; finishReason: string | null } {
  if (data?.error) {
    const errMsg = redactSecretsFromText(data.error.message || JSON.stringify(data.error));
    const errStatus = inferStatusCodeFromPayloadError(data.error.code, data.error.type, errMsg);
    const err = new Error(
      `Falha na chamada ${providerLabel} (${modelLabel}) [HTTP ${errStatus}]: ${errMsg.slice(0, 300)}`,
    ) as Error & { statusCode?: number };
    err.statusCode = errStatus;
    throw err;
  }

  const choice = data?.choices?.[0];
  const finishReason = choice?.finish_reason ?? null;
  const rawContent = choice?.message?.content;

  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent.trim();
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
  }

  if (text) {
    return { text, finishReason };
  }

  // Se truncou por max_tokens antes de produzir content, sinaliza null para permitir retry com max_tokens maior
  if (finishReason === 'length') {
    return { text: null, finishReason };
  }

  const reasoning = choice?.message?.reasoning_content || choice?.message?.reasoning;
  if (typeof reasoning === 'string' && reasoning.trim()) {
    const fencedMatches = [...reasoning.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)];
    for (let i = fencedMatches.length - 1; i >= 0; i--) {
      const candidate = fencedMatches[i]?.[1]?.trim();
      if (!candidate) continue;
      try {
        const parsed = JSON.parse(candidate);
        if (!isLikelySchemaEcho(parsed)) {
          return { text: candidate, finishReason };
        }
      } catch {
        // continua procurando bloco válido
      }
    }
  }

  return { text: null, finishReason };
}

export function isTransientHttpStatus(status: number | undefined): boolean {
  return status === 502 || status === 503 || status === 504 || status === 408;
}

export function isTransientNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = ((err as Error).message || '').toUpperCase();
  const code = ((err as { code?: string; cause?: { code?: string } }).code ||
    (err as { cause?: { code?: string } }).cause?.code ||
    '').toUpperCase();
  return (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_SOCKET' ||
    msg.includes('FETCH FAILED') ||
    msg.includes('SOCKET HANG UP') ||
    msg.includes('ECONNRESET')
  );
}

export function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RequestAbortScope {
  signal: AbortSignal;
  didTimeout: () => boolean;
  wasCancelled: () => boolean;
  cleanup: () => void;
}

export function createRequestAbortScope(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): RequestAbortScope {
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = Boolean(externalSignal?.aborted);

  const onExternalAbort = () => {
    cancelled = true;
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort(new Error(`Timeout after ${timeoutMs}ms`));
    }
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    wasCancelled: () => cancelled || Boolean(externalSignal?.aborted),
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}
