import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useModelsStatus } from '../hooks/useModelsStatus.ts';
import type { AppSettings } from '../types/addon.ts';
import type { ModelStatusInfo } from '../utils/modelsService.ts';
import { getSyncLocalApiConfig, loadSettings, saveSettings } from '../utils/storage.ts';
import { DolphinIcon } from './DolphinIcon';

export type { ModelStatusInfo };

type ModelFamilyFilter =
  | 'all'
  | 'claude'
  | 'gpt'
  | 'gemini'
  | 'deepseek'
  | 'qwen'
  | 'llama'
  | 'mistral'
  | 'grok'
  | 'glm'
  | 'nemotron'
  | 'other';

function getModelFamily(modelId: string): ModelFamilyFilter {
  const lower = modelId.toLowerCase();
  if (lower.includes('claude')) return 'claude';
  if (lower.includes('gpt') || lower.includes('o1') || lower.includes('o3') || lower.includes('oss')) return 'gpt';
  if (lower.includes('gemini') || lower.includes('gemma')) return 'gemini';
  if (lower.includes('deepseek')) return 'deepseek';
  if (lower.includes('qwen')) return 'qwen';
  if (lower.includes('llama')) return 'llama';
  if (lower.includes('mistral') || lower.includes('codestral')) return 'mistral';
  if (lower.includes('grok')) return 'grok';
  if (lower.includes('glm')) return 'glm';
  if (lower.includes('nemotron')) return 'nemotron';
  return 'other';
}

interface ModelSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentModel: string;
  onSelectModel: (modelId: string) => void;
  allowFallback?: boolean;
  onToggleAllowFallback?: (allow: boolean) => void;
  settings?: AppSettings;
  onUpdateSettings?: (next: AppSettings) => void;
}

function getProviderLabel(provider?: ModelStatusInfo['provider']): string {
  if (provider === 'openrouter') return 'OpenRouter';
  return 'Golfo AI';
}

function getProviderAccentClass(provider?: ModelStatusInfo['provider']): string {
  if (provider === 'openrouter') return 'text-indigo-300';
  return 'text-sky-300';
}

export const ModelSelectorModal: React.FC<ModelSelectorModalProps> = ({
  isOpen,
  onClose,
  currentModel,
  onSelectModel,
  allowFallback = false,
  onToggleAllowFallback,
  settings,
  onUpdateSettings,
}) => {
  // Atualização automática a cada 10 segundos com sincronização silenciosa sem "flicker"
  const {
    models,
    effectiveModel,
    isInitialLoading,
    isManualRefreshing,
    refreshStatus,
  } = useModelsStatus({ autoPoll: isOpen, intervalMs: 10000 });

  const [familyFilter, setFamilyFilter] = useState<ModelFamilyFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [showKeyText, setShowKeyText] = useState(false);

  const initialLocal = getSyncLocalApiConfig();
  const [localApiMode, setLocalApiMode] = useState<'mods_golfo' | 'custom_openrouter' | 'custom_nvidia'>(
    settings?.apiMode ?? initialLocal.apiMode,
  );
  const [localCustomKey, setLocalCustomKey] = useState(
    settings?.customApiKey ?? initialLocal.customApiKey,
  );
  const [localOpenRouterModel, setLocalOpenRouterModel] = useState(
    settings?.customOpenRouterModel ?? initialLocal.customOpenRouterModel,
  );

  useEffect(() => {
    if (settings) {
      setLocalApiMode(settings.apiMode ?? 'mods_golfo');
      setLocalCustomKey(settings.customApiKey ?? '');
      setLocalOpenRouterModel(settings.customOpenRouterModel ?? 'openrouter/auto');
    }
  }, [settings, isOpen]);

  const persistApiPrefs = async (patch: Partial<AppSettings>) => {
    const nextMode = patch.apiMode ?? localApiMode;
    const nextKey = patch.customApiKey ?? localCustomKey;
    const nextOrModel = patch.customOpenRouterModel ?? localOpenRouterModel;

    setLocalApiMode(nextMode);
    if (patch.customApiKey !== undefined) setLocalCustomKey(patch.customApiKey);
    if (patch.customOpenRouterModel !== undefined) setLocalOpenRouterModel(patch.customOpenRouterModel);

    if (onUpdateSettings && settings) {
      onUpdateSettings({
        ...settings,
        apiMode: nextMode,
        customApiKey: nextKey,
        customOpenRouterModel: nextOrModel,
        ...patch,
      });
    } else {
      const current = await loadSettings();
      await saveSettings({
        ...current,
        apiMode: nextMode,
        customApiKey: nextKey,
        customOpenRouterModel: nextOrModel,
        ...patch,
      });
    }
  };

  // Se o modelo ativo selecionado não existe mais no catálogo carregado, sincroniza com o effectiveModel
  useEffect(() => {
    if (effectiveModel && models.length > 0 && !models.some((m) => m.id === currentModel)) {
      onSelectModel(effectiveModel);
    }
  }, [effectiveModel, models, currentModel, onSelectModel]);

  const handleManualRefresh = async () => {
    setErrorMsg(null);
    try {
      await refreshStatus(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao atualizar status dos modelos.');
    }
  };

  const counts = useMemo(() => {
    let claude = 0;
    let gpt = 0;
    let gemini = 0;
    let deepseek = 0;
    let qwen = 0;
    let llama = 0;
    let mistral = 0;
    let grok = 0;
    let glm = 0;
    let nemotron = 0;
    let other = 0;
    for (const m of models) {
      const fam = getModelFamily(m.id);
      if (fam === 'claude') claude++;
      else if (fam === 'gpt') gpt++;
      else if (fam === 'gemini') gemini++;
      else if (fam === 'deepseek') deepseek++;
      else if (fam === 'qwen') qwen++;
      else if (fam === 'llama') llama++;
      else if (fam === 'mistral') mistral++;
      else if (fam === 'grok') grok++;
      else if (fam === 'glm') glm++;
      else if (fam === 'nemotron') nemotron++;
      else other++;
    }
    return {
      all: models.length,
      claude,
      gpt,
      gemini,
      deepseek,
      qwen,
      llama,
      mistral,
      grok,
      glm,
      nemotron,
      other,
    };
  }, [models]);

  const filteredAndSortedModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = models.filter((m) => {
      const fam = getModelFamily(m.id);
      if (familyFilter !== 'all' && fam !== familyFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      );
    });

    const statusScore = (status: ModelStatusInfo['status']) => {
      if (status === 'available') return 0;
      if (status === 'quota_exceeded') return 1;
      if (status === 'requires_paid_key') return 2;
      return 3;
    };

    const providerRank = (provider?: ModelStatusInfo['provider']) => {
      if (provider === 'nvidia') return 0;
      if (provider === 'coarena') return 1;
      if (provider === 'bazaarlink') return 2;
      if (provider === 'mistral') return 3;
      return 4;
    };

    const priorityIds = [
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'mistralai/mistral-large-4-1t-a52b',
      'z-ai/glm-5.3-flash',
      'moonshotai/kimi-k3.1-pro',
      'gemini-3-8-flash',
      'deepseek-v4-1-flash-1017',
      'gpt-6-luna',
    ];

    return [...filtered].sort((a, b) => {
      if (a.id === currentModel && b.id !== currentModel) return -1;
      if (b.id === currentModel && a.id !== currentModel) return 1;
      const diff = statusScore(a.status) - statusScore(b.status);
      if (diff !== 0) return diff;
      const provDiff = providerRank(a.provider) - providerRank(b.provider);
      if (provDiff !== 0) return provDiff;
      const idxA = priorityIds.indexOf(a.id);
      const idxB = priorityIds.indexOf(b.id);
      const prioA = idxA === -1 ? Number.MAX_SAFE_INTEGER : idxA;
      const prioB = idxB === -1 ? Number.MAX_SAFE_INTEGER : idxB;
      if (prioA !== prioB) return prioA - prioB;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [models, familyFilter, searchQuery, currentModel]);

  if (!isOpen) return null;

  const filterTabs: Array<{ id: ModelFamilyFilter; label: string; count: number }> = [
    { id: 'all', label: 'Todos', count: counts.all },
    { id: 'claude', label: 'Claude', count: counts.claude },
    { id: 'gpt', label: 'GPT', count: counts.gpt },
    { id: 'gemini', label: 'Gemini', count: counts.gemini },
    { id: 'deepseek', label: 'DeepSeek', count: counts.deepseek },
    { id: 'qwen', label: 'Qwen', count: counts.qwen },
    { id: 'llama', label: 'Llama', count: counts.llama },
    { id: 'mistral', label: 'Mistral', count: counts.mistral },
    { id: 'grok', label: 'Grok', count: counts.grok },
    { id: 'glm', label: 'GLM', count: counts.glm },
    { id: 'nemotron', label: 'Nemotron', count: counts.nemotron },
    { id: 'other', label: 'Outros', count: counts.other },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Seleção de Modelo de Inteligência Artificial"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs animate-fade-in sm:p-4"
    >
      <div className="flex h-[min(86dvh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#232B3B] bg-[#121722] shadow-2xl animate-scale-up sm:rounded-xl">
        {/* Pinned Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#232B3B] px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-100 sm:text-base">
                Seleção de Modelo de IA
              </h2>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-400 sm:text-xs">
                Catálogo Golfo AI ou sua própria chave OpenRouter.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="btn-interactive flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-[#232B3B] bg-[#171D2B] text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Pinned Controls: BYOK Banner + Search & Filter Tabs */}
        <div className="shrink-0 space-y-2.5 border-b border-[#232B3B]/80 px-4 py-3 sm:px-6">
          {/* BYOK vs Mods Golfo Banner */}
          <div className="max-h-[38dvh] overflow-y-auto rounded-xl border border-[#232B3B] bg-[#0B0E14] p-3 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                {localApiMode === 'custom_openrouter' && localCustomKey.trim() ? (
                  <>
                    <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="truncate font-semibold text-emerald-300">
                      Sua chave OpenRouter ({localOpenRouterModel || 'openrouter/auto'})
                    </span>
                  </>
                ) : localApiMode === 'custom_nvidia' && localCustomKey.trim() ? (
                  <>
                    <Sparkles className="h-4 w-4 shrink-0 text-lime-400" />
                    <span className="truncate font-semibold text-lime-300">
                      Sua chave própria (nvapi-)
                    </span>
                  </>
                ) : (
                  <>
                    <DolphinIcon className="h-4 w-4 shrink-0 text-sky-400 animate-float" />
                    <span className="font-semibold text-sky-300">
                      Usando a API Golfo AI (Mods Golfo)
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowKeyPanel((v) => !v)}
                  className="btn-interactive inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>{showKeyPanel ? 'Ocultar chave própria' : 'Usar chave própria (OpenRouter)'}</span>
                </button>
                {localApiMode !== 'mods_golfo' && (
                  <button
                    type="button"
                    onClick={() =>
                      persistApiPrefs({ apiMode: 'mods_golfo', modsGolfoLossAcknowledged: true })
                    }
                    className="btn-interactive inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                  >
                    <Flame className="h-3 w-3" />
                    <span>Continuar com a API do Mods Golfo e dar prejuízos</span>
                  </button>
                )}
              </div>
            </div>

            {showKeyPanel && (
              <div className="mt-3 space-y-2.5 border-t border-[#232B3B] pt-3 animate-slide-up">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-300">
                    <strong className="text-emerald-300">OpenRouter é a melhor opção:</strong> mais modelos e velocidade dedicada.
                  </span>
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-emerald-400 underline hover:text-emerald-300"
                  >
                    <span>Obter chave OpenRouter</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="relative flex items-center">
                    <input
                      type={showKeyText ? 'text' : 'password'}
                      value={localCustomKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        persistApiPrefs({
                          customApiKey: val,
                          apiMode: val.trim().startsWith('nvapi-')
                            ? 'custom_nvidia'
                            : 'custom_openrouter',
                        });
                      }}
                      placeholder="Chave sk-or-v1-... ou nvapi-..."
                      className="w-full rounded-md border border-[#232B3B] bg-[#121722] py-2 pl-2.5 pr-8 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKeyText((v) => !v)}
                      className="absolute right-2 text-slate-400 hover:text-slate-200"
                      aria-label="Alternar visibilidade da chave"
                    >
                      {showKeyText ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={localOpenRouterModel}
                    onChange={(e) =>
                      persistApiPrefs({
                        customOpenRouterModel: e.target.value,
                        apiMode: localCustomKey.trim().startsWith('nvapi-')
                          ? 'custom_nvidia'
                          : 'custom_openrouter',
                      })
                    }
                    placeholder="Modelo OpenRouter (ex: openrouter/auto)"
                    className="w-full rounded-md border border-[#232B3B] bg-[#121722] px-2.5 py-2 font-mono text-xs text-emerald-300 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      persistApiPrefs({ apiMode: 'mods_golfo', modsGolfoLossAcknowledged: true });
                      setShowKeyPanel(false);
                    }}
                    className="btn-interactive inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20"
                  >
                    <Flame className="h-3.5 w-3.5 text-amber-400" />
                    <span>Continuar com a API do Mods Golfo e dar prejuízos</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Search & Provider Segmented Tabs */}
          <div className="space-y-2">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar modelo por nome ou ID (ex: nemotron, claude, gpt, gemini)..."
                aria-label="Buscar modelo de IA"
                className="w-full rounded-lg border border-[#232B3B] bg-[#0B0E14] py-2 pl-9 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div
              role="tablist"
              aria-label="Filtrar modelos por família"
              className="flex items-center gap-1 overflow-x-auto flex-nowrap rounded-lg border border-[#232B3B] bg-[#0B0E14] p-1 sm:flex-wrap"
            >
              {filterTabs.map((tab) => {
                const active = familyFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFamilyFilter(tab.id)}
                    className={`flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      active
                        ? 'bg-[#171F2E] text-emerald-300 border border-[#2A3549]'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Scrollable Models List (fills remaining fixed modal height without shifting controls) */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3 sm:px-6">
          {isInitialLoading && models.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-slate-400 animate-fade-in">
              <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
              <p className="mt-3 text-xs">Carregando catálogo e verificando provedores...</p>
            </div>
          ) : errorMsg ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-300 animate-fade-in">
              {errorMsg}
            </div>
          ) : filteredAndSortedModels.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-lg border border-[#232B3B] bg-[#0E131C] px-4 py-8 text-center animate-fade-in">
              <p className="text-xs font-medium text-slate-300">
                Nenhum modelo encontrado para os filtros aplicados.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFamilyFilter('all');
                }}
                className="btn-interactive mt-3 rounded-md border border-[#2A3549] bg-[#171D2B] px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-[#1E2638]"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            filteredAndSortedModels.map((m) => {
              const isSelected = m.id === currentModel;
              const isAvailable = m.status === 'available';
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onSelectModel(m.id);
                    onClose();
                  }}
                  className={`card-interactive w-full rounded-lg border p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isSelected
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : isAvailable
                        ? 'border-[#232B3B] bg-[#0E131C] hover:border-emerald-500/50 hover:bg-[#161D2A]'
                        : 'border-[#232B3B]/80 bg-[#0A0D14]/80 opacity-80 hover:border-amber-500/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs font-semibold text-slate-100">
                        {m.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={`font-medium ${getProviderAccentClass(m.provider)}`}>
                          {getProviderLabel(m.provider)}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span className={m.tier === 'free' ? 'text-emerald-400' : 'text-purple-300'}>
                          {m.tier === 'free' ? 'Plano Gratuito' : 'Requer Faturamento'}
                        </span>
                        {(m.provider === 'nvidia' || m.provider === 'coarena') && m.status === 'available' && (
                          <>
                            <span aria-hidden="true" className="text-slate-600">
                              ·
                            </span>
                            <span className="font-semibold text-sky-300">Recomendado</span>
                          </>
                        )}
                      </div>
                    </div>

                    {isSelected && (
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-emerald-400 whitespace-nowrap">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Ativo
                      </span>
                    )}

                    {!isAvailable && (
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-amber-400 whitespace-nowrap">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {m.status === 'quota_exceeded'
                          ? 'Cota em espera'
                          : m.status === 'requires_paid_key'
                            ? 'Chave paga'
                            : 'Indisponível'}
                      </span>
                    )}
                  </div>

                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{m.description}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
                    <span className="truncate">ID: {m.id}</span>
                    <span className={isAvailable ? 'text-emerald-400/90' : 'text-amber-300/90'}>
                      {m.statusMessage}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Pinned Bottom Options & Footer */}
        {onToggleAllowFallback && (() => {
          const hasCustomByok = localApiMode !== 'mods_golfo' && Boolean(localCustomKey.trim());
          return (
            <div className="shrink-0 border-t border-[#232B3B] bg-[#0E131C]/80 px-4 py-2.5 sm:px-6 space-y-1">
              <label className={`flex items-center gap-2.5 text-xs ${hasCustomByok ? 'cursor-not-allowed text-slate-500' : 'cursor-pointer text-slate-300'}`}>
                <input
                  type="checkbox"
                  disabled={hasCustomByok}
                  checked={hasCustomByok ? false : allowFallback}
                  onChange={(e) => onToggleAllowFallback(e.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-[#232B3B] bg-[#0B0E14] accent-emerald-500 disabled:opacity-50"
                />
                <span>
                  Trocar automaticamente para outro modelo disponível da Golfo AI se o selecionado falhar ou atingir limite
                </span>
              </label>
              {hasCustomByok && (
                <p className="pl-6 text-[11px] text-amber-300/90">
                  Chave própria (BYOK) ativa: o fallback automático para servidores compartilhados da Golfo AI permanece desativado para garantir isolamento total.
                </p>
              )}
            </div>
          );
        })()}

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#232B3B] bg-[#10151F] px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isManualRefreshing}
              className="btn-interactive flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232B3B] bg-[#171D2B] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-[#1E2638] disabled:opacity-50 whitespace-nowrap"
            >
              {isManualRefreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span>{isManualRefreshing ? 'Atualizando...' : 'Atualizar Status'}</span>
            </button>

            <div className="hidden items-center gap-1.5 font-mono text-[11px] text-slate-500 sm:flex">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400/80 animate-pulse" />
              <span>Sincronização a cada 10s</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn-interactive min-h-[38px] rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
          >
            Concluído
          </button>
        </div>
      </div>
    </div>
  );
};
