import { getJson } from './apiClient.ts';

export interface ModelStatusInfo {
  id: string;
  name: string;
  description: string;
  tier: 'free' | 'paid';
  provider?: 'nvidia' | 'coarena' | 'bazaarlink' | 'mistral' | 'openrouter';
  status: 'available' | 'quota_exceeded' | 'requires_paid_key' | 'unavailable';
  statusMessage: string;
}

export interface ModelUpdateEvent {
  models: ModelStatusInfo[];
  effectiveModel: string | null;
  changed: boolean;
  isInitial: boolean;
}

export type ModelUpdateListener = (event: ModelUpdateEvent) => void;

/**
 * Compara dois conjuntos de modelos de forma profunda e determinística.
 * Retorna true se ambos contêm os mesmos modelos com os mesmos status, mensagens e propriedades,
 * garantindo que a interface NUNCA sofra re-renderização ou pisque sem necessidade.
 */
export function areModelsListsIdentical(
  a: ModelStatusInfo[] | null | undefined,
  b: ModelStatusInfo[] | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;

  const mapA = new Map<string, ModelStatusInfo>();
  for (const item of a) {
    mapA.set(item.id, item);
  }

  for (const itemB of b) {
    const itemA = mapA.get(itemB.id);
    if (!itemA) return false;
    if (
      itemA.status !== itemB.status ||
      itemA.statusMessage !== itemB.statusMessage ||
      itemA.tier !== itemB.tier ||
      itemA.provider !== itemB.provider ||
      itemA.name !== itemB.name ||
      itemA.description !== itemB.description
    ) {
      return false;
    }
  }

  return true;
}

let cachedModels: ModelStatusInfo[] = [];
let cachedEffectiveModel: string | null = null;
let lastFetchTimestamp = 0;
let inFlightFetch: Promise<{
  models: ModelStatusInfo[];
  effectiveModel?: string;
  changed: boolean;
}> | null = null;
let autoPollingTimer: ReturnType<typeof setInterval> | null = null;
let pollingSubscribersCount = 0;
const listeners = new Set<ModelUpdateListener>();

export function getCachedModels(): ModelStatusInfo[] {
  return cachedModels;
}

export function getCachedEffectiveModel(): string | null {
  return cachedEffectiveModel;
}

export function getLastFetchTimestamp(): number {
  return lastFetchTimestamp;
}

export function subscribeToModelUpdates(listener: ModelUpdateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let visibilityHandler: (() => void) | null = null;
let activeFetchSeq = 0;

/**
 * Busca o status dos modelos de forma silenciosa no fundo.
 * Atualiza a visualização dos modelos SOMENTE quando a requisição terminar,
 * e SOMENTE se os dados tiverem mudado, evitando qualquer piscamento ("flicker") a cada 10 segundos.
 */
export async function fetchModelsStatusSilent(options?: {
  forceRefresh?: boolean;
}): Promise<{
  models: ModelStatusInfo[];
  effectiveModel?: string;
  changed: boolean;
}> {
  const forceRefresh = options?.forceRefresh ?? false;

  if (inFlightFetch && !forceRefresh) {
    return inFlightFetch;
  }

  const mySeq = ++activeFetchSeq;
  inFlightFetch = (async () => {
    try {
      const data = await getJson<{
        models?: ModelStatusInfo[];
        effectiveModel?: string;
      }>(`/api/ai/models-status?probe=true&refresh=${forceRefresh ? 'true' : 'false'}`);

      const nextList = Array.isArray(data?.models) ? data.models : [];
      const effectiveModel = data?.effectiveModel;
      const isInitial = cachedModels.length === 0;
      const changed = isInitial || !areModelsListsIdentical(cachedModels, nextList);

      lastFetchTimestamp = Date.now();

      if (changed) {
        cachedModels = nextList;
        if (effectiveModel) {
          cachedEffectiveModel = effectiveModel;
        }
        for (const listener of listeners) {
          try {
            listener({
              models: nextList,
              effectiveModel: effectiveModel ?? cachedEffectiveModel,
              changed: true,
              isInitial,
            });
          } catch (listenerErr) {
            console.warn('[modelsService] Erro em listener:', listenerErr instanceof Error ? listenerErr.message : String(listenerErr));
          }
        }
      } else {
        for (const listener of listeners) {
          try {
            listener({
              models: cachedModels,
              effectiveModel: effectiveModel ?? cachedEffectiveModel,
              changed: false,
              isInitial: false,
            });
          } catch {
            // ignore
          }
        }
      }

      return {
        models: cachedModels,
        effectiveModel: cachedEffectiveModel ?? undefined,
        changed,
      };
    } catch (err) {
      console.warn('[modelsService] Falha silenciosa ao verificar modelos no fundo:', err);
      return {
        models: cachedModels,
        effectiveModel: cachedEffectiveModel ?? undefined,
        changed: false,
      };
    } finally {
      if (activeFetchSeq === mySeq) {
        inFlightFetch = null;
      }
    }
  })();

  return inFlightFetch;
}

/**
 * Inicia o ciclo de atualização automática (padrão a cada 10 segundos).
 * Pula ciclos com a aba oculta para economizar conexões e bateria, retomando ao voltar para a aba.
 */
export function startAutoPolling(intervalMs = 10000): () => void {
  pollingSubscribersCount++;
  if (autoPollingTimer === null) {
    if (cachedModels.length === 0) {
      fetchModelsStatusSilent({ forceRefresh: false }).catch(() => {});
    }
    autoPollingTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      fetchModelsStatusSilent({ forceRefresh: false }).catch(() => {});
    }, intervalMs);

    if (typeof document !== 'undefined' && !visibilityHandler) {
      visibilityHandler = () => {
        if (
          document.visibilityState === 'visible' &&
          Date.now() - lastFetchTimestamp >= intervalMs
        ) {
          fetchModelsStatusSilent({ forceRefresh: false }).catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', visibilityHandler);
    }
  }

  return () => {
    stopAutoPolling();
  };
}

export function stopAutoPolling(): void {
  pollingSubscribersCount = Math.max(0, pollingSubscribersCount - 1);
  if (pollingSubscribersCount === 0 && autoPollingTimer !== null) {
    clearInterval(autoPollingTimer);
    autoPollingTimer = null;
    if (typeof document !== 'undefined' && visibilityHandler) {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
  }
}

/**
 * Função utilitária para testes de unidade
 */
export function _resetModelsServiceStateForTesting(): void {
  cachedModels = [];
  cachedEffectiveModel = null;
  lastFetchTimestamp = 0;
  inFlightFetch = null;
  if (autoPollingTimer !== null) {
    clearInterval(autoPollingTimer);
    autoPollingTimer = null;
  }
  if (typeof document !== 'undefined' && visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
  pollingSubscribersCount = 0;
  listeners.clear();
}
