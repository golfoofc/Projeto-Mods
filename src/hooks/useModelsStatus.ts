import { useCallback, useEffect, useState } from 'react';
import {
  getCachedEffectiveModel,
  getCachedModels,
  fetchModelsStatusSilent,
  startAutoPolling,
  subscribeToModelUpdates,
  type ModelStatusInfo,
} from '../utils/modelsService.ts';

export interface UseModelsStatusOptions {
  autoPoll?: boolean;
  intervalMs?: number;
}

export function useModelsStatus(options?: UseModelsStatusOptions) {
  const autoPoll = options?.autoPoll ?? true;
  const intervalMs = options?.intervalMs ?? 10000;

  const [models, setModels] = useState<ModelStatusInfo[]>(() => getCachedModels());
  const [effectiveModel, setEffectiveModel] = useState<string | null>(() => getCachedEffectiveModel());
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(() => getCachedModels().length === 0);
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  useEffect(() => {
    // Inscreve-se nas notificações do serviço de modelos
    const unsubscribe = subscribeToModelUpdates((event) => {
      // Regra de ouro: "mas só atualizar a visualização dos modelos quando terminar, para não ficar piscando pra modelos a cada 10 segundos"
      // Se a lista permaneceu idêntica, NUNCA dispara atualização de estado nem causa re-renderização
      if (!event.changed) {
        return;
      }

      setModels(event.models);
      if (event.effectiveModel) {
        setEffectiveModel(event.effectiveModel);
      }
      setIsInitialLoading(false);
    });

    let stopPolling: (() => void) | undefined;
    if (autoPoll) {
      stopPolling = startAutoPolling(intervalMs);
    }

    // Se ainda não temos nenhum modelo em cache, dispara a carga inicial
    if (getCachedModels().length === 0) {
      fetchModelsStatusSilent({ forceRefresh: false })
        .then((res) => {
          setModels(res.models);
          if (res.effectiveModel) {
            setEffectiveModel(res.effectiveModel);
          }
        })
        .finally(() => {
          setIsInitialLoading(false);
        });
    }

    return () => {
      unsubscribe();
      if (stopPolling) {
        stopPolling();
      }
    };
  }, [autoPoll, intervalMs]);

  const refreshStatus = useCallback(async (forceRefresh = true) => {
    setIsManualRefreshing(true);
    try {
      const res = await fetchModelsStatusSilent({ forceRefresh });
      if (res.changed) {
        setModels(res.models);
        if (res.effectiveModel) {
          setEffectiveModel(res.effectiveModel);
        }
      }
      return res;
    } finally {
      setIsManualRefreshing(false);
      setIsInitialLoading(false);
    }
  }, []);

  return {
    models,
    effectiveModel,
    isInitialLoading,
    isManualRefreshing,
    refreshStatus,
  };
}
