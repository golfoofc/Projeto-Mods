import { PNG } from 'pngjs';
import type {
  AIProjectPlan,
  BedrockBone,
  BedrockGeometryModel,
  ConversationFileDelta,
} from '../src/types/addon.ts';
import { isUnsafePath, normalizeProjectPath, slugifyIdentifier } from '../src/utils/pathUtils.ts';
import { createPixelGridPngBase64 } from '../src/utils/pngHelper.ts';
import {
  createGeometryForPrompt,
  detectGeometryArchetype,
} from '../src/utils/bedrockGeometry.ts';
import { buildThematicTextureGrid } from '../src/utils/proceduralArt.ts';
import {
  buildFriendlyAiFailureMessage,
  clearModelCooldown,
  clearTransientProbeCooldowns,
  extractErrorStatusCode,
  getModelCooldown,
  markModelCooldown,
  recordModelLocalUsage,
  SchemaType as Type,
  withTimeout,
  type ModelAttemptFailure,
} from './geminiHelpers.ts';
import {
  COARENA_MODELS,
  generateCoarenaJson,
  getCoarenaApiKey,
  isCoarenaModel,
  probeCoarenaModel,
} from './coarenaService.ts';
import {
  fetchBazaarLinkModels,
  generateBazaarLinkJson,
  getBazaarLinkApiKey,
  getBazaarLinkModelStatusSummary,
  getCachedBazaarLinkModels,
  isBazaarLinkModel,
} from './bazaarlinkService.ts';
import {
  fetchMistralModels,
  generateMistralJson,
  getCachedMistralModels,
  getMistralApiKey,
  getMistralModelStatusSummary,
  isMistralModel,
} from './mistralService.ts';
import {
  fetchNvidiaModels,
  generateNvidiaJson,
  getCachedNvidiaModels,
  getNvidiaApiKey,
  getNvidiaModelStatusSummary,
  isNvidiaModel,
  NVIDIA_PRIORITY_MODELS,
  probeNvidiaModel,
} from './nvidiaService.ts';
import {
  generateOpenRouterJson,
  isOpenRouterKey,
} from './openrouterService.ts';
import {
  normalizeProgressionResponse,
  isGenericSuggestion,
  generateContextualProgressionSuggestions,
} from './progressionHelpers.ts';

export function getProvidersConnectionSummary() {
  const nvidia = Boolean(getNvidiaApiKey());
  const coarena = Boolean(getCoarenaApiKey());
  const bazaarlink = Boolean(getBazaarLinkApiKey());
  const mistral = Boolean(getMistralApiKey());
  return {
    aiConfigured: nvidia || coarena || bazaarlink || mistral,
    nvidiaConfigured: nvidia,
    coarenaConfigured: coarena,
    bazaarlinkConfigured: bazaarlink,
    mistralConfigured: mistral,
  };
}

let activeModelOverride: string | null = null;
let allowFallbackOverride = false;

export interface ModelStatusItem {
  id: string;
  name: string;
  description: string;
  tier: 'free' | 'paid';
  provider: 'nvidia' | 'coarena' | 'bazaarlink' | 'mistral' | 'openrouter';
  status: 'available' | 'quota_exceeded' | 'requires_paid_key' | 'unavailable';
  statusMessage: string;
}

export const KNOWN_MODELS: readonly {
  id: string;
  name: string;
  description: string;
  tier: 'free' | 'paid';
  provider: 'coarena';
}[] = [
  // Modelos Coarena adicionados com a chave dedicada
  {
    id: 'gemini-3-8-flash',
    name: 'Gemini 3.8 Flash (Golfo AI)',
    description: 'Versão rápida 3.8 via Golfo AI, ideal para criação contínua e respostas ágeis.',
    tier: 'free',
    provider: 'coarena',
  },
  {
    id: 'deepseek-v4-1-flash-1017',
    name: 'DeepSeek V4.1 Flash 1017 (Golfo AI)',
    description: 'Modelo frontier via Golfo AI com alto raciocínio para arquitetura de código.',
    tier: 'free',
    provider: 'coarena',
  },
  {
    id: 'gpt-6-luna',
    name: 'GPT-6 Luna (Golfo AI)',
    description: 'Modelo de próxima geração Luna via Golfo AI com geração estruturada precisa.',
    tier: 'free',
    provider: 'coarena',
  },
];

export function isSupportedModelId(modelId: string): boolean {
  const id = modelId.trim();
  if (!id) return false;
  if (
    isNvidiaModel(id) ||
    isBazaarLinkModel(id) ||
    isMistralModel(id) ||
    isCoarenaModel(id) ||
    id.startsWith('openrouter/')
  ) {
    return true;
  }
  return KNOWN_MODELS.some((m) => m.id === id);
}

export function setActiveModelOverride(modelId: string | null) {
  if (!modelId || !modelId.trim()) {
    activeModelOverride = null;
    return;
  }
  const trimmed = modelId.trim();
  if (!isSupportedModelId(trimmed)) {
    activeModelOverride = null;
    return;
  }
  activeModelOverride = trimmed;
}

export function getActiveModelOverride(): string | null {
  return activeModelOverride;
}

export function setAllowModelFallback(allow: boolean) {
  allowFallbackOverride = Boolean(allow);
}

export function getAllowModelFallback(): boolean {
  return allowFallbackOverride;
}

let cachedProbeResults: ModelStatusItem[] | null = null;
let cachedProbeAt = 0;

export function getEffectiveActiveModel(statuses?: ModelStatusItem[]): string {
  if (activeModelOverride && isSupportedModelId(activeModelOverride)) {
    return activeModelOverride;
  }
  if (statuses) {
    const firstNvidiaOrCoarena = statuses.find(
      (m) =>
        (m.provider === 'nvidia' || m.provider === 'coarena') &&
        m.tier === 'free' &&
        m.status === 'available',
    );
    if (firstNvidiaOrCoarena) return firstNvidiaOrCoarena.id;
    const firstAvailableFree = statuses.find((m) => m.tier === 'free' && m.status === 'available');
    if (firstAvailableFree) return firstAvailableFree.id;
    const firstAvailableAny = statuses.find((m) => m.status === 'available');
    if (firstAvailableAny) return firstAvailableAny.id;
  }

  // Prioriza o modelo oficial de alto desempenho da NVIDIA NIM com a chave oficial ativa do Mods Golfo
  if (!getModelCooldown('nvidia/nemotron-3.5-lightning-30b-a3b')) {
    return 'nvidia/nemotron-3.5-lightning-30b-a3b';
  }

  // Fallbacks: Coarena AI e BazaarLink
  for (const cm of COARENA_MODELS) {
    if (!getModelCooldown(cm)) {
      return cm;
    }
  }

  for (const bm of getCachedBazaarLinkModels()) {
    if (bm.tier === 'free' && !getModelCooldown(bm.id)) {
      return bm.id;
    }
  }

  return 'nvidia/nemotron-3.5-lightning-30b-a3b';
}

export async function getModelsStatus(options?: {
  probe?: boolean;
  forceRefresh?: boolean;
}): Promise<{ models: ModelStatusItem[]; effectiveModel: string; allowFallback: boolean }> {
  const shouldProbe = options?.probe ?? false;
  const forceRefresh = options?.forceRefresh ?? false;

  const mergeWithLiveCooldown = (base: ModelStatusItem[]): ModelStatusItem[] =>
    base.map((item) => {
      const cd = getModelCooldown(item.id);
      if (cd) {
        return {
          ...item,
          status: cd.status,
          statusMessage: cd.message,
        };
      }
      return item;
    });

  if (!shouldProbe) {
    const nvidiaConfigured = Boolean(getNvidiaApiKey());
    const coarenaConfigured = Boolean(getCoarenaApiKey());
    const bazaarConfigured = Boolean(getBazaarLinkApiKey());
    const mistralConfigured = Boolean(getMistralApiKey());

    const nvidiaCached = getCachedNvidiaModels().map((nm): ModelStatusItem => {
      const summary = getNvidiaModelStatusSummary(nm.id, nvidiaConfigured);
      return {
        id: nm.id,
        name: nm.name,
        description: nm.description,
        tier: nm.tier,
        provider: 'nvidia',
        status: summary.status,
        statusMessage: nvidiaConfigured
          ? summary.statusMessage
          : 'Chave NVIDIA_API_KEY não configurada nos secrets do servidor (ou informe sua nvapi-).',
      };
    });

    const bazaarCached = getCachedBazaarLinkModels().map((bm): ModelStatusItem => {
      const summary = getBazaarLinkModelStatusSummary(bm.id, bazaarConfigured, bm.tier);
      return {
        id: bm.id,
        name: bm.name,
        description: bm.description,
        tier: bm.tier,
        provider: 'bazaarlink',
        status: summary.status,
        statusMessage: bazaarConfigured
          ? summary.statusMessage
          : 'Chave BAZAARLINK_API_KEY não configurada nos secrets do servidor.',
      };
    });

    const mistralCached = getCachedMistralModels().map((mm): ModelStatusItem => {
      const summary = getMistralModelStatusSummary(mm.id, mistralConfigured);
      return {
        id: mm.id,
        name: mm.name,
        description: mm.description,
        tier: 'paid',
        provider: 'mistral',
        status: summary.status,
        statusMessage: mistralConfigured
          ? summary.statusMessage
          : 'Chave MISTRAL_API_KEY não configurada nos secrets do servidor.',
      };
    });

    const base: ModelStatusItem[] =
      cachedProbeResults ?? [
        ...nvidiaCached,
        ...KNOWN_MODELS.map((m) => ({
          ...m,
          status: (coarenaConfigured ? 'available' : 'unavailable') as
            | 'available'
            | 'unavailable',
          statusMessage: coarenaConfigured
            ? 'Disponível via API Golfo AI ativa.'
            : 'Chave COARENA_API_KEY não configurada nos secrets do servidor.',
        })),
        ...bazaarCached,
        ...mistralCached,
      ];
    const models = mergeWithLiveCooldown(base);
    return {
      models,
      effectiveModel: getEffectiveActiveModel(models),
      allowFallback: allowFallbackOverride,
    };
  }

  if (!forceRefresh && cachedProbeResults && Date.now() - cachedProbeAt < 90_000) {
    const models = mergeWithLiveCooldown(cachedProbeResults);
    return {
      models,
      effectiveModel: getEffectiveActiveModel(models),
      allowFallback: allowFallbackOverride,
    };
  }

  if (forceRefresh) {
    clearTransientProbeCooldowns();
  }

  const [probedKnown, nvidiaCatalog, bazaarCatalog, mistralCatalog] = await Promise.all([
    Promise.all(
      KNOWN_MODELS.map(async (m): Promise<ModelStatusItem> => {
        if (!forceRefresh) {
          const existingCd = getModelCooldown(m.id);
          if (existingCd) {
            return {
              ...m,
              status: existingCd.status,
              statusMessage: existingCd.message,
            };
          }
        }

        const probe = await probeCoarenaModel(m.id, forceRefresh);
        return {
          ...m,
          status: probe.status,
          statusMessage: probe.statusMessage,
        };
      }),
    ),
    fetchNvidiaModels(forceRefresh),
    fetchBazaarLinkModels(forceRefresh),
    fetchMistralModels(forceRefresh),
  ]);

  const nvidiaModels: ModelStatusItem[] = nvidiaCatalog.models.map((nm) => {
    const summary = getNvidiaModelStatusSummary(nm.id, nvidiaCatalog.ok);
    return {
      id: nm.id,
      name: nm.name,
      description: nm.description,
      tier: nm.tier,
      provider: 'nvidia',
      status: summary.status,
      statusMessage: nvidiaCatalog.ok
        ? summary.statusMessage
        : nvidiaCatalog.errorMessage || summary.statusMessage,
    };
  });

  const bazaarModels: ModelStatusItem[] = bazaarCatalog.models.map((bm) => {
    const summary = getBazaarLinkModelStatusSummary(bm.id, bazaarCatalog.ok, bm.tier);
    return {
      id: bm.id,
      name: bm.name,
      description: bm.description,
      tier: bm.tier,
      provider: 'bazaarlink',
      status: summary.status,
      statusMessage: bazaarCatalog.ok
        ? summary.statusMessage
        : bazaarCatalog.errorMessage || summary.statusMessage,
    };
  });

  const mistralModels: ModelStatusItem[] = mistralCatalog.models.map((mm) => {
    const summary = getMistralModelStatusSummary(mm.id, mistralCatalog.ok);
    return {
      id: mm.id,
      name: mm.name,
      description: mm.description,
      tier: 'paid',
      provider: 'mistral',
      status: summary.status,
      statusMessage: mistralCatalog.ok
        ? summary.statusMessage
        : mistralCatalog.errorMessage || summary.statusMessage,
    };
  });

  const probed = [...nvidiaModels, ...probedKnown, ...bazaarModels, ...mistralModels];
  cachedProbeResults = probed;
  cachedProbeAt = Date.now();
  return {
    models: probed,
    effectiveModel: getEffectiveActiveModel(probed),
    allowFallback: allowFallbackOverride,
  };
}

async function ensureSupportedModelWarmed(modelId: string): Promise<void> {
  if (isSupportedModelId(modelId)) return;
  const tasks: Promise<unknown>[] = [];
  if (modelId.startsWith('nvidia/')) {
    tasks.push(fetchNvidiaModels(false));
  } else if (modelId.startsWith('bazaarlink/')) {
    tasks.push(fetchBazaarLinkModels(false));
  } else {
    tasks.push(fetchMistralModels(false), fetchNvidiaModels(false));
  }
  await Promise.allSettled(tasks);
}

async function executeSingleModelJson<T>(params: {
  targetModel: string;
  systemInstruction: string;
  contents: string;
  responseSchema: Record<string, unknown>;
  timeoutMs: number;
  resolvedMaxTokens: number;
  customApiKey?: string;
  customProvider?: string;
}): Promise<T> {
  const {
    targetModel,
    systemInstruction,
    contents,
    responseSchema,
    timeoutMs,
    resolvedMaxTokens,
    customApiKey,
    customProvider,
  } = params;

  // Se o cliente forneceu chave própria do OpenRouter ou selecionou o provedor OpenRouter
  if (customApiKey && (isOpenRouterKey(customApiKey) || customProvider === 'openrouter')) {
    return generateOpenRouterJson<T>({
      apiKey: customApiKey,
      model: targetModel,
      systemInstruction,
      contents,
      schema: responseSchema,
      timeoutMs,
      maxTokens: resolvedMaxTokens,
    });
  }

  // Se o modelo é do provedor oficial NVIDIA NIM (ou chave própria NVIDIA)
  if (isNvidiaModel(targetModel)) {
    return generateNvidiaJson<T>({
      model: targetModel,
      systemInstruction,
      contents,
      schema: responseSchema,
      timeoutMs,
      maxTokens: resolvedMaxTokens,
      apiKey: customApiKey && customApiKey.startsWith('nvapi-') ? customApiKey : undefined,
    });
  }

  if (isBazaarLinkModel(targetModel)) {
    return generateBazaarLinkJson<T>({
      model: targetModel,
      systemInstruction,
      contents,
      schema: responseSchema,
      timeoutMs,
      maxTokens: resolvedMaxTokens,
    });
  }
  if (isMistralModel(targetModel)) {
    return generateMistralJson<T>({
      model: targetModel,
      systemInstruction,
      contents,
      schema: responseSchema,
      timeoutMs,
      maxTokens: resolvedMaxTokens,
    });
  }
  if (isCoarenaModel(targetModel)) {
    return generateCoarenaJson<T>({
      model: targetModel,
      systemInstruction,
      contents,
      schema: responseSchema,
      timeoutMs,
      maxTokens: resolvedMaxTokens,
    });
  }

  const err = new Error(
    `Modelo "${targetModel}" não pertence aos provedores ativos (NVIDIA NIM, Coarena, BazaarLink, Mistral ou OpenRouter).`,
  ) as Error & { statusCode?: number };
  err.statusCode = 400;
  throw err;
}

function buildFallbackCandidates(primaryModel: string): string[] {
  const orderedBackups: string[] = [
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    'minimaxai/minimax-m3.1-flash',
    'mistralai/mistral-large-4-1t-a52b',
    ...COARENA_MODELS,
    'z-ai/glm-5.3-flash',
    'bazaarlink/beam-free',
    'bazaarlink/qwen/qwen3.7-flash:free',
    'bazaarlink/ampersand-v0.1',
    'bazaarlink/glyph-cluster',
    'bazaarlink/flint-v1.0',
  ];

  const candidates = [primaryModel];
  for (const backup of orderedBackups) {
    if (backup === primaryModel) continue;
    if (!isSupportedModelId(backup)) continue;
    if (getModelCooldown(backup)) continue;
    candidates.push(backup);
  }
  return candidates;
}

async function generateJsonWithStrictModel<T>(params: {
  agentName: string;
  systemInstruction: string;
  contents: string;
  responseSchema: Record<string, unknown>;
  preferredModel?: string;
  allowFallback?: boolean;
  timeoutBoostMs?: number;
  maxTokens?: number;
  customApiKey?: string;
  customProvider?: string;
  validateParsed?: (parsed: T) => string | null;
}): Promise<{ parsed: T; modelUsed: string }> {
  const hasCustomOpenRouter = Boolean(
    params.customApiKey?.trim() &&
      !params.customApiKey.trim().startsWith('nvapi-') &&
      (isOpenRouterKey(params.customApiKey) || params.customProvider === 'openrouter'),
  );

  const requestedRaw = params.preferredModel?.trim() || activeModelOverride;
  if (!hasCustomOpenRouter && requestedRaw && !isSupportedModelId(requestedRaw)) {
    await ensureSupportedModelWarmed(requestedRaw);
  }
  if (!hasCustomOpenRouter && requestedRaw && !isSupportedModelId(requestedRaw)) {
    const err = new Error(
      `O modelo "${requestedRaw}" não pertence aos provedores ativos (NVIDIA NIM, Coarena AI, BazaarLink ou Mistral AI). Selecione outro modelo.`,
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  let targetModel = requestedRaw || getEffectiveActiveModel();
  if (hasCustomOpenRouter) {
    // Mapeia IDs internos de outros provedores para um modelo OpenRouter válido caso o usuário não tenha informado um slug OpenRouter
    const looksLikeOpenRouterSlug =
      targetModel.includes('/') &&
      !targetModel.startsWith('bazaarlink/') &&
      !targetModel.startsWith('nvidia/');
    if (!looksLikeOpenRouterSlug) {
      targetModel = 'openrouter/auto';
    }
  }

  const effectiveAllowFallback = hasCustomOpenRouter ? false : (params.allowFallback ?? allowFallbackOverride);
  const timeoutMs = Math.min(95000, 65000 + (params.timeoutBoostMs ?? 0));
  const resolvedMaxTokens = params.maxTokens ?? 8000;

  const candidates = effectiveAllowFallback ? buildFallbackCandidates(targetModel) : [targetModel];
  const failures: ModelAttemptFailure[] = [];

  for (const candidateModel of candidates) {
    try {
      const data = await executeSingleModelJson<T>({
        targetModel: candidateModel,
        systemInstruction: params.systemInstruction,
        contents: params.contents,
        responseSchema: params.responseSchema,
        timeoutMs,
        resolvedMaxTokens,
        customApiKey: params.customApiKey,
        customProvider: params.customProvider,
      });

      const validationIssue = params.validateParsed ? params.validateParsed(data) : null;
      if (validationIssue) {
        throw new Error(validationIssue);
      }

      clearModelCooldown(candidateModel);
      recordModelLocalUsage(candidateModel);
      console.info(
        `[IA ${effectiveAllowFallback ? 'Fallback' : 'Strict'}] ${params.agentName} concluído via ${candidateModel}`,
      );
      return { parsed: data, modelUsed: candidateModel };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const statusCode = extractErrorStatusCode(err);
      markModelCooldown(candidateModel, statusCode, msg);
      failures.push({ model: candidateModel, statusCode, message: msg });
    }
  }

  const friendly = buildFriendlyAiFailureMessage(failures);
  const finalErr = new Error(friendly.message) as Error & { statusCode?: number };
  finalErr.statusCode = friendly.statusCode;
  throw finalErr;
}

function parseHexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.trim().replace('#', '').toLowerCase();
  if (clean === 'transparent' || clean === 'none' || clean === '') {
    return [0, 0, 0, 0];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
      255,
    ];
  }
  if (clean.length === 8) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
      parseInt(clean.slice(6, 8), 16) ?? 255,
    ];
  }
  return [0, 0, 0, 0];
}

export async function runPlannerAgent(params: {
  prompt: string;
  projectName: string;
  namespace: string;
  targetVersion: string;
  mode: 'complete' | 'component';
  existingFiles: string[];
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<AIProjectPlan & { modelUsed?: string }> {
  const systemInstruction = `Você é a IA Planejadora especialista em Add-ons exclusivos do Minecraft Bedrock Edition (${params.targetVersion}).
Analise o pedido do usuário e crie um projeto TOTALMENTE EXCLUSIVO e marcante (identificadores snake_case fiéis ao tema, nome criativo em "addonName", resumo técnico rico e arquitetura BP + RP fiel à documentação Microsoft Learn Creator).
Regras obrigatórias:
- PROIBIDO usar nomes genéricos como "custom_entity" ou "criatura_customizada": dê identidade própria ao que foi pedido (ex.: se pedir um golfinho, planeje "golfinho_oceanico", geometria com focinho/rostro, barbatana dorsal, nadadeiras peitorais, cauda articulada, animação de salto/nado e textura UV 64x64 com olhos e barriga clara; se pedir um dragão, asas articuladas, chifres, focinho, mandíbula e cauda).
- Nunca invente métodos não documentados da Script API ou componentes inexistentes.
- Use caminhos relativos válidos iniciando com "behavior_pack/" ou "resource_pack/".
- Para blocos use format_version "${params.targetVersion}" e componentes estáveis (minecraft:destructible_by_mining, minecraft:geometry, minecraft:material_instances, minecraft:chest_obstruction, minecraft:tags).
- Para entidades BP use format_version "${params.targetVersion}"; para client_entity RP use format_version "1.10.0"; para geometrias use "1.12.0"; para animações "1.8.0"; para render_controllers "1.8.0".
- Em 1.26.20+, use "minecraft:tags": ["namespace:tag"] em blocos e entidades. Para IA de líder use "minecraft:behavior.follow_target_leader" em vez de "behavior.follow_target_captain".
- Inclua sempre "resource_pack/pack_icon.png" (64px, pack_icon) e arquivos de texto/idioma "resource_pack/texts/pt_BR.lang" para que os nomes no jogo fiquem exclusivos.
- Mantenha todos os nomes de arquivos minúsculos em snake_case sem espaços.
- "addonName", "summary" e "features" DEVEM estar em Português do Brasil criativo e marcante (ex.: "Golfinho Oceânico Guardião").`;

  const userContent = `Projeto: ${params.projectName}
Namespace sugerido: ${slugifyIdentifier(params.namespace, 'studio_addon')}
Modo de geração: ${params.mode === 'complete' ? 'Add-on completo' : 'Componente específico'}
Versão alvo do Minecraft Bedrock: ${params.targetVersion}
Arquivos já existentes no projeto: ${params.existingFiles.slice(0, 40).join(', ') || 'nenhum'}

Solicitação do usuário:
${params.prompt}`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<AIProjectPlan>({
    agentName: 'IA Planejadora',
    systemInstruction,
    contents: userContent,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        addonName: { type: Type.STRING },
        namespace: { type: Type.STRING },
        summary: { type: Type.STRING },
        minecraftVersion: { type: Type.STRING },
        features: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        identifiers: {
          type: Type.OBJECT,
          properties: {
            entity: { type: Type.STRING },
            block: { type: Type.STRING },
            item: { type: Type.STRING },
            geometry: { type: Type.STRING },
            renderController: { type: Type.STRING },
            animation: { type: Type.STRING },
          },
        },
        behaviorPackFiles: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              role: { type: Type.STRING },
              description: { type: Type.STRING },
            },
            required: ['path', 'role', 'description'],
          },
        },
        resourcePackFiles: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              role: { type: Type.STRING },
              description: { type: Type.STRING },
            },
            required: ['path', 'role', 'description'],
          },
        },
        texturesToGenerate: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              category: { type: Type.STRING },
              prompt: { type: Type.STRING },
              size: { type: Type.INTEGER },
            },
            required: ['path', 'category', 'prompt', 'size'],
          },
        },
        modelToGenerate: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING },
            identifier: { type: Type.STRING },
            description: { type: Type.STRING },
          },
        },
      },
      required: [
        'addonName',
        'namespace',
        'summary',
        'minecraftVersion',
        'features',
        'behaviorPackFiles',
        'resourcePackFiles',
        'texturesToGenerate',
      ],
    },
  });

  const sanitizeSpecList = (
    list: Array<{ path: string; role: string; description: string }> | undefined,
    prefix: 'behavior_pack' | 'resource_pack',
  ) =>
    (list ?? [])
      .filter((item) => item?.path && !isUnsafePath(item.path))
      .map((item) => {
        const clean = normalizeProjectPath(item.path);
        const normalizedPath =
          clean.startsWith('behavior_pack/') || clean.startsWith('resource_pack/')
            ? clean
            : `${prefix}/${clean}`;
        return {
          path: normalizedPath,
          pack: prefix,
          role: item.role,
          description: item.description,
        };
      });

  const rawParsed = parsed as unknown as Record<string, unknown>;
  const rawBp = (rawParsed.behaviorPackFiles || rawParsed.behavior_pack_files || rawParsed.behaviorFiles) as
    | Array<{ path: string; role: string; description: string }>
    | undefined;
  const rawRp = (rawParsed.resourcePackFiles || rawParsed.resource_pack_files || rawParsed.resourceFiles) as
    | Array<{ path: string; role: string; description: string }>
    | undefined;

  let bpFiles = sanitizeSpecList(rawBp, 'behavior_pack');
  let rpFiles = sanitizeSpecList(rawRp, 'resource_pack');

  if (bpFiles.length === 0) {
    bpFiles = [
      { path: 'behavior_pack/manifest.json', pack: 'behavior_pack', role: 'manifest', description: 'Manifesto do Behavior Pack.' },
    ];
  }
  if (rpFiles.length === 0) {
    rpFiles = [
      { path: 'resource_pack/manifest.json', pack: 'resource_pack', role: 'manifest', description: 'Manifesto do Resource Pack.' },
    ];
  }

  const sanitizedTextures = (parsed.texturesToGenerate ?? [])
    .filter((t) => t?.path && !isUnsafePath(t.path))
    .map((t) => {
      const clean = normalizeProjectPath(t.path);
      const path = clean.startsWith('resource_pack/') ? clean : `resource_pack/${clean}`;
      const validSize: 16 | 32 | 64 = t.size === 32 ? 32 : t.size === 64 ? 64 : 16;
      const cat =
        t.category === 'entity' ||
        t.category === 'block' ||
        t.category === 'item' ||
        t.category === 'particle' ||
        t.category === 'pack_icon'
          ? t.category
          : 'entity';
      return {
        path: path.endsWith('.png') ? path : `${path}.png`,
        category: cat,
        prompt: t.prompt,
        size: validSize,
      };
    });

  if (!sanitizedTextures.some((t) => t.path === 'resource_pack/pack_icon.png')) {
    sanitizedTextures.push({
      path: 'resource_pack/pack_icon.png',
      category: 'pack_icon',
      prompt: params.prompt,
      size: 64,
    });
  }

  if (!rpFiles.some((f) => f.path.endsWith('pt_BR.lang'))) {
    rpFiles.push({
      path: 'resource_pack/texts/pt_BR.lang',
      pack: 'resource_pack',
      role: 'localization',
      description: 'Nomes traduzidos em português brasileiro.',
    });
  }

  return {
    addonName: parsed.addonName || params.projectName,
    namespace: slugifyIdentifier(parsed.namespace || params.namespace, 'studio_addon'),
    summary: parsed.summary || 'Plano técnico gerado pela IA Planejadora.',
    minecraftVersion: parsed.minecraftVersion || params.targetVersion,
    features: parsed.features ?? [],
    identifiers: parsed.identifiers ?? {},
    behaviorPackFiles: bpFiles,
    resourcePackFiles: rpFiles,
    texturesToGenerate: sanitizedTextures,
    modelToGenerate:
      parsed.modelToGenerate?.path && !isUnsafePath(parsed.modelToGenerate.path)
        ? {
            path: normalizeProjectPath(parsed.modelToGenerate.path).startsWith('resource_pack/')
              ? normalizeProjectPath(parsed.modelToGenerate.path)
              : `resource_pack/${normalizeProjectPath(parsed.modelToGenerate.path)}`,
            identifier: parsed.modelToGenerate.identifier || `geometry.${params.namespace}_model`,
            description: parsed.modelToGenerate.description || params.prompt,
          }
        : undefined,
    modelUsed,
  };
}

export async function runModelingAgent(params: {
  prompt: string;
  identifier: string;
  textureWidth?: number;
  textureHeight?: number;
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{ geometry: BedrockGeometryModel; animationJson?: string; modelUsed?: string }> {
  const archetype = detectGeometryArchetype(params.prompt);
  if (archetype !== 'humanoid') {
    const geometry = createGeometryForPrompt(params.prompt, params.identifier);
    return { geometry, modelUsed: 'procedural-anatomy' };
  }

  const texW = params.textureWidth || 64;
  const texH = params.textureHeight || 64;

  const systemInstruction = `Você é a IA de Modelagem 3D especialista em anatomia de criaturas para Minecraft Bedrock (format_version "1.12.0").
Sua missão é fazer cada modelo ter silhueta IMEDIATAMENTE RECONHECÍVEL (se for um golfinho, precisa ter cara de golfinho: cabeça arredondada + rostro/bico alongado em cubos separados, mandíbula inferior, barbatana dorsal inclinada, nadadeiras peitorais inclinadas, pedúnculo caudal e nadadeira caudal horizontal bifurcada; se for dragão, focinho, mandíbula, chifres, pescoço, asas articuladas, 4 patas e cauda; se for lobo/raposa, orelhas pontudas, focinho, 4 patas e cauda felpuda).
Regras técnicas estritas:
- Escala Minecraft: 16 unidades = 1 bloco, Y+ para cima, Z- para frente (rosto olhando para -Z).
- Crie de 6 a 12 ossos (bones) bem articulados com pivôs coerentes para animação e cubos sem sobreposição excessiva.
- Mapeamento UV [u, v] estritamente dentro de 0..${texW} e 0..${texH}, sem estourar os limites da textura (largura UV do cubo = 2*d + 2*w, altura = d + h).
- Nunca gere apenas um bloco quadrado genérico! Retorne JSON válido estrito no esquema solicitado.`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<{
    bones?: Array<{
      name: string;
      parent?: string;
      pivot: number[];
      rotation?: number[];
      cubes?: Array<{
        origin: number[];
        size: number[];
        uv: number[];
        pivot?: number[];
        rotation?: number[];
      }>;
    }>;
  }>({
    agentName: 'IA de Modelagem',
    systemInstruction,
    contents: `Identificador da geometria: ${params.identifier}
Dimensões da textura: ${texW}x${texH}
Descrição anatômica e tema do modelo 3D: ${params.prompt}`,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        bones: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              parent: { type: Type.STRING },
              pivot: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              rotation: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              cubes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    origin: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                    size: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                    uv: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                    pivot: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                    rotation: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                  },
                  required: ['origin', 'size', 'uv'],
                },
              },
            },
            required: ['name', 'pivot'],
          },
        },
        idleAnimationDescription: { type: Type.STRING },
      },
      required: ['bones'],
    },
  });

  const toVec3 = (arr: number[] | undefined, fallback: [number, number, number]): [number, number, number] => [
    Number(arr?.[0] ?? fallback[0]),
    Number(arr?.[1] ?? fallback[1]),
    Number(arr?.[2] ?? fallback[2]),
  ];

  const bonesList = Array.isArray(parsed.bones) ? parsed.bones : [];
  const bones = bonesList.map((b) => ({
    name: b.name || 'bone',
    ...(b.parent ? { parent: b.parent } : {}),
    pivot: toVec3(b.pivot, [0, 0, 0]),
    ...(b.rotation && b.rotation.length === 3 ? { rotation: toVec3(b.rotation, [0, 0, 0]) } : {}),
    ...(b.cubes && b.cubes.length > 0
      ? {
          cubes: b.cubes.map((c) => ({
            origin: toVec3(c.origin, [-4, 0, -4]),
            size: [
              Math.max(0.5, Number(c.size?.[0] ?? 4)),
              Math.max(0.5, Number(c.size?.[1] ?? 4)),
              Math.max(0.5, Number(c.size?.[2] ?? 4)),
            ] as [number, number, number],
            uv: [Math.max(0, Math.round(c.uv?.[0] ?? 0)), Math.max(0, Math.round(c.uv?.[1] ?? 0))] as [
              number,
              number,
            ],
            ...(c.pivot && c.pivot.length === 3 ? { pivot: toVec3(c.pivot, [0, 0, 0]) } : {}),
            ...(c.rotation && c.rotation.length === 3 ? { rotation: toVec3(c.rotation, [0, 0, 0]) } : {}),
          })),
        }
      : {}),
  }));

  const geometry: BedrockGeometryModel = {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier: params.identifier,
          texture_width: texW,
          texture_height: texH,
          visible_bounds_width: 3,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 1, 0],
        },
        bones:
          bones.length > 0
            ? bones
            : [{ name: 'body', pivot: [0, 0, 0], cubes: [{ origin: [-4, 0, -4], size: [8, 8, 8], uv: [0, 0] }] }],
      },
    ],
  };

  return { geometry, modelUsed };
}

function extractDeveloperFiles(
  rawItems: unknown,
): Array<{ path: string; content: string; explanation: string }> {
  const rawItemArray: Array<Record<string, unknown>> = Array.isArray(rawItems)
    ? (rawItems as Array<Record<string, unknown>>)
    : rawItems && typeof rawItems === 'object'
      ? (() => {
          const obj = rawItems as Record<string, unknown>;
          const candidate =
            obj.files ?? obj.generated_files ?? obj.items ?? obj.changes ?? obj.results ?? obj.data ?? obj.output;
          if (Array.isArray(candidate)) {
            return candidate as Array<Record<string, unknown>>;
          }
          if (typeof obj.path === 'string') {
            return [obj];
          }
          // Fallback caso o modelo retorne um mapa { "behavior_pack/...": conteudo }
          const entries = Object.entries(obj).filter(
            ([k]) => k.includes('/') && !isUnsafePath(k),
          );
          if (entries.length > 0) {
            return entries.map(([filePath, content]) => ({
              path: filePath,
              content,
              explanation: 'Arquivo gerado pela IA Desenvolvedora.',
            }));
          }
          return [];
        })()
      : [];

  return rawItemArray
    .filter((item) => item && typeof item.path === 'string' && !isUnsafePath(item.path))
    .map((item) => ({
      path: normalizeProjectPath(String(item.path)),
      content:
        typeof item.content === 'string'
          ? item.content
          : JSON.stringify(item.content ?? {}, null, 2),
      explanation:
        typeof item.explanation === 'string' && item.explanation.trim()
          ? item.explanation
          : 'Arquivo gerado pela IA Desenvolvedora.',
    }));
}

export async function runDeveloperAgent(params: {
  prompt: string;
  plan: AIProjectPlan;
  targetFiles: Array<{ path: string; role: string; description: string }>;
  existingManifests?: Record<string, string>;
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{
  files: Array<{ path: string; content: string; explanation: string }>;
  modelUsed: string;
}> {
  if (params.targetFiles.length > 3) {
    const mergedFiles: Array<{ path: string; content: string; explanation: string }> = [];
    let lastModelUsed = params.preferredModel || getEffectiveActiveModel();
    for (let i = 0; i < params.targetFiles.length; i += 3) {
      const subBatch = params.targetFiles.slice(i, i + 3);
      const subResult = await runDeveloperAgent({
        ...params,
        targetFiles: subBatch,
      });
      mergedFiles.push(...subResult.files);
      if (subResult.modelUsed) lastModelUsed = subResult.modelUsed;
    }
    return { files: mergedFiles, modelUsed: lastModelUsed };
  }

  const systemInstruction = `Você é a IA Desenvolvedora especialista em Minecraft Bedrock Edition (${params.plan.minecraftVersion}).
Gere o conteúdo completo, válido e bem formatado dos arquivos solicitados (JSON, JavaScript da Script API @minecraft/server, Molang, arquivos .lang).
Regras críticas:
- NÃO gere manifests inválidos; não altere UUIDs existentes se não for solicitado.
- Todos os identificadores (entidades, blocos, itens, geometrias, texturas, render_controllers, animações) DEVEM corresponder exatamente entre Behavior Pack e Resource Pack.
- Os caminhos de texturas nos JSONs do Resource Pack não levam extensão ".png" nem o prefixo "resource_pack/" (ex: "textures/entity/golfinho_oceano").
- Para entidades, sempre garanta que "render_controllers" e "geometry" correspondam aos arquivos do Resource Pack.
- Não use propriedades obsoletas (use minecraft:destructible_by_mining em blocos, @minecraft/server em scripts, minecraft:tags para tags no 1.26.20, behavior.follow_target_leader para IA de líder).
- Retorne um objeto JSON com a chave "files" contendo um array de objetos { "path", "content", "explanation" } com cada arquivo completo (nunca truncado com "...").`;

  const userContent = `Pedido original: ${params.prompt}
Plano técnico: ${JSON.stringify({
    addonName: params.plan.addonName,
    namespace: params.plan.namespace,
    minecraftVersion: params.plan.minecraftVersion,
    identifiers: params.plan.identifiers,
    texturesToGenerate: params.plan.texturesToGenerate.map((t) => t.path),
    modelToGenerate: params.plan.modelToGenerate,
  })}

Arquivos a gerar nesta etapa:
${params.targetFiles.map((f) => `- ${f.path} (${f.role}): ${f.description}`).join('\n')}`;

  const { parsed: rawItems, modelUsed } = await generateJsonWithStrictModel<unknown>({
    agentName: 'IA Desenvolvedora',
    systemInstruction,
    contents: userContent,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    timeoutBoostMs: 0,
    maxTokens: 9000,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        files: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              content: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: ['path', 'content', 'explanation'],
          },
        },
      },
      required: ['files'],
    },
    validateParsed: (data) => {
      const extracted = extractDeveloperFiles(data);
      if (params.targetFiles.length > 0 && extracted.length === 0) {
        return 'O modelo retornou JSON sem nenhum arquivo gerado em "files".';
      }
      return null;
    },
  });

  const files = extractDeveloperFiles(rawItems);
  return { files, modelUsed };
}

export async function runTextureAgent(params: {
  prompt: string;
  category: 'entity' | 'block' | 'item' | 'particle' | 'pack_icon';
  size: 16 | 32 | 64;
  mode: 'pixel-art' | 'hd-image';
  bones?: BedrockBone[];
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{ base64: string; mimeType: string; width: number; height: number; modelUsed?: string }> {
  // Em modo pixel-art, usar motor temático 1:1 (alinhado aos ossos UV para entidades e silhuetas recortadas para itens/blocos/ícones)
  if (params.mode === 'pixel-art') {
    const generated = buildThematicTextureGrid({
      prompt: params.prompt,
      category: params.category,
      size: params.size,
      bones: params.bones,
    });
    const colorMap = new Map<string, [number, number, number, number]>();
    for (const entry of generated.palette) {
      colorMap.set(entry.symbol[0], parseHexToRgba(entry.hex));
    }
    const png = new PNG({ width: params.size, height: params.size });
    for (let y = 0; y < params.size; y++) {
      const row = generated.rows[y] ?? '';
      for (let x = 0; x < params.size; x++) {
        const [r, g, b, a] = colorMap.get(row[x] ?? '.') ?? [0, 0, 0, 0];
        const idx = (y * params.size + x) * 4;
        png.data[idx] = r;
        png.data[idx + 1] = g;
        png.data[idx + 2] = b;
        png.data[idx + 3] = a;
      }
    }
    return {
      base64: PNG.sync.write(png).toString('base64'),
      mimeType: 'image/png',
      width: params.size,
      height: params.size,
      modelUsed: 'procedural-pixel-art',
    };
  }

  // Pixel-art estruturada gerada via modelo selecionado (NVIDIA NIM / Coarena / OpenRouter) e codificada em PNG real via pngjs
  const gridDim = params.size === 64 ? 32 : params.size;
  const systemInstruction = `Você é a IA Visual especialista em Pixel Art e folhas UV para Minecraft Bedrock.
Crie uma matriz exata de ${gridDim}x${gridDim} pixels usando símbolos de 1 caractere mapeados para cores hexadecimais (#RRGGBB ou "transparent").
Regras visuais obrigatórias:
- Cada textura precisa ter CARA e IDENTIDADE próprias (ex.: para criaturas/entidades desenhe olhos escuros com brilho branco, gradiente dorsal + ventre claro/contrasombreamento e detalhes nas nadadeiras/asas; para itens crie silhueta nítida com contorno escuro e fundo "transparent"; para blocos crie padrões minerais/cristalinos reconhecíveis).
- Nunca gere quadrados monocromáticos ou xadrez genérico!
- Cada string em "rows" deve ter exatamente ${gridDim} caracteres, e "rows" deve ter exatamente ${gridDim} linhas.`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<{
    palette?: Array<{ symbol: string; hex: string }>;
    rows?: string[];
  }>({
    agentName: 'IA Visual',
    systemInstruction,
    contents: `Categoria: ${params.category}
Tamanho da grade: ${gridDim}x${gridDim}
Descrição e identidade visual obrigatória da textura: ${params.prompt}`,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        palette: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              symbol: { type: Type.STRING },
              hex: { type: Type.STRING },
            },
            required: ['symbol', 'hex'],
          },
        },
        rows: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['palette', 'rows'],
    },
  });

  const colorMap = new Map<string, [number, number, number, number]>();
  for (const entry of Array.isArray(parsed.palette) ? parsed.palette : []) {
    if (entry?.symbol && typeof entry.hex === 'string') {
      colorMap.set(String(entry.symbol)[0], parseHexToRgba(entry.hex));
    }
  }
  if (!colorMap.has('.')) {
    colorMap.set('.', [0, 0, 0, 0]);
  }

  const outSize = params.size;
  const scale = outSize / gridDim;
  const png = new PNG({ width: outSize, height: outSize });
  const rows = Array.isArray(parsed.rows) ? parsed.rows : [];

  for (let gy = 0; gy < gridDim; gy++) {
    const row = rows[gy] ?? '';
    for (let gx = 0; gx < gridDim; gx++) {
      const ch = row[gx] ?? '.';
      const [r, g, b, a] = colorMap.get(ch) ?? [30, 41, 59, 255];
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const px = gx * scale + sx;
          const py = gy * scale + sy;
          const idx = (py * outSize + px) * 4;
          png.data[idx] = r;
          png.data[idx + 1] = g;
          png.data[idx + 2] = b;
          png.data[idx + 3] = a;
        }
      }
    }
  }

  const buffer = PNG.sync.write(png);
  return {
    base64: buffer.toString('base64'),
    mimeType: 'image/png',
    width: outSize,
    height: outSize,
    modelUsed,
  };
}

export async function runValidatorOptimizerAgent(params: {
  projectName: string;
  targetVersion: string;
  filesSummary: Array<{ path: string; content: string }>;
  deterministicIssues: Array<{ filePath: string; severity: string; message: string }>;
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{
  issues: Array<{
    category: 'structure' | 'json' | 'manifest' | 'resources' | 'scripts' | 'compatibility';
    severity: 'error' | 'warning' | 'info';
    filePath: string;
    message: string;
    suggestedFix: string;
  }>;
  optimizations: Array<{
    title: string;
    impact: string;
    description: string;
  }>;
  summary: string;
  modelUsed?: string;
}> {
  const systemInstruction = `Você é a IA Validadora e Otimizadora especialista em Minecraft Bedrock (${params.targetVersion}).
Analise os arquivos do projeto e aponte somente problemas reais de compatibilidade, lógica Molang/Script API, referências cruzadas e otimizações práticas de desempenho/organização.
Nunca afirme que o projeto foi testado dentro do Minecraft real.`;

  const contents = `Projeto: ${params.projectName} (${params.targetVersion})
Problemas determinísticos já detectados: ${JSON.stringify(params.deterministicIssues.slice(0, 12))}

Resumo dos arquivos (${params.filesSummary.length}):
${params.filesSummary
  .slice(0, 10)
  .map((f) => `--- ${f.path} ---\n${f.content.slice(0, 800)}`)
  .join('\n\n')}`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<{
    summary?: string;
    issues?: Array<{
      category: string;
      severity: string;
      filePath: string;
      message: string;
      suggestedFix: string;
    }>;
    optimizations?: Array<{ title: string; impact: string; description: string }>;
  }>({
    agentName: 'IA Validadora & Otimizadora',
    systemInstruction,
    contents,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        issues: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              severity: { type: Type.STRING },
              filePath: { type: Type.STRING },
              message: { type: Type.STRING },
              suggestedFix: { type: Type.STRING },
            },
            required: ['category', 'severity', 'filePath', 'message', 'suggestedFix'],
          },
        },
        optimizations: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              impact: { type: Type.STRING },
              description: { type: Type.STRING },
            },
            required: ['title', 'impact', 'description'],
          },
        },
      },
      required: ['summary', 'issues', 'optimizations'],
    },
  });

  const validCats = new Set(['structure', 'json', 'manifest', 'resources', 'scripts', 'compatibility']);
  const validSevs = new Set(['error', 'warning', 'info']);

  const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
  const rawOptimizations = Array.isArray(parsed.optimizations) ? parsed.optimizations : [];

  return {
    summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary : 'Análise de IA concluída.',
    issues: rawIssues.map((i) => ({
      category: (validCats.has(i.category) ? i.category : 'compatibility') as
        | 'structure'
        | 'json'
        | 'manifest'
        | 'resources'
        | 'scripts'
        | 'compatibility',
      severity: (validSevs.has(i.severity) ? i.severity : 'info') as 'error' | 'warning' | 'info',
      filePath: i.filePath,
      message: i.message,
      suggestedFix: i.suggestedFix,
    })),
    optimizations: rawOptimizations,
    modelUsed,
  };
}

export async function runFileAssistAgent(params: {
  action: 'explain' | 'edit' | 'regenerate' | 'fix';
  filePath: string;
  currentContent: string;
  instruction: string;
  targetVersion: string;
  projectContextFiles: string[];
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{ explanation: string; updatedContent?: string; modelUsed?: string }> {
  const systemInstruction = `Você é um engenheiro especialista em Add-ons para Minecraft Bedrock (${params.targetVersion}).
Responda sempre em português brasileiro.
Se a ação for "explain", preencha apenas "explanation" e deixe "updatedContent" vazio.
Se a ação for "edit", "regenerate" ou "fix", retorne o arquivo completo e válido em "updatedContent" além da explicação das mudanças em "explanation".`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<{
    explanation?: string;
    updatedContent?: string;
  }>({
    agentName: 'Assistente de Arquivo',
    systemInstruction,
    contents: `Ação: ${params.action}
Arquivo: ${params.filePath}
Outros arquivos no projeto: ${params.projectContextFiles.slice(0, 30).join(', ')}
Instrução do usuário: ${params.instruction}

Conteúdo atual:
${params.currentContent.slice(0, 12000)}`,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        explanation: { type: Type.STRING },
        updatedContent: { type: Type.STRING },
      },
      required: ['explanation'],
    },
  });

  return {
    explanation: parsed.explanation || 'Análise concluída.',
    updatedContent: parsed.updatedContent?.trim() ? parsed.updatedContent : undefined,
    modelUsed,
  };
}

export async function runConversationProgressionAgent(params: {
  instruction: string;
  projectName: string;
  namespace: string;
  targetVersion: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  projectFiles: Array<{ path: string; content: string }>;
  textureMode?: 'pixel-art' | 'hd-image';
  preferredModel?: string;
  allowFallback?: boolean;
  customApiKey?: string;
  customProvider?: string;
}): Promise<{
  reply: string;
  modelUsed: string;
  fileChanges: ConversationFileDelta[];
  suggestedNextPrompts: string[];
}> {
  const ns = slugifyIdentifier(params.namespace, 'studio_addon');
  const existingPaths = new Set(params.projectFiles.map((f) => normalizeProjectPath(f.path)));

  // Priorizar arquivos principais do projeto no contexto (manifests, entidades, blocos, itens, scripts, receitas, texturas json)
  const prioritizedFiles = [...params.projectFiles]
    .sort((a, b) => {
      const score = (p: string) => {
        if (p.endsWith('manifest.json')) return 0;
        if (p.includes('/entities/') || p.includes('/blocks/') || p.includes('/items/')) return 1;
        if (p.includes('/scripts/')) return 2;
        if (p.includes('/recipes/') || p.includes('/spawn_rules/') || p.includes('/entity/')) return 3;
        if (p.includes('texture.json') || p.includes('/render_controllers/') || p.includes('/animations/')) return 4;
        return 5;
      };
      return score(a.path) - score(b.path);
    })
    .slice(0, 10);

  const filesContext =
    prioritizedFiles.length > 0
      ? prioritizedFiles
          .map((f) => `--- ${f.path} ---\n${f.content.slice(0, 1200)}`)
          .join('\n\n')
      : '(Nenhum arquivo de texto existente ainda no projeto)';

  const recentHistory = params.history
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Usuário' : 'Assistente'}: ${h.content.slice(0, 600)}`)
    .join('\n');

  const systemInstruction = `Você é o Agente de Progressão Contínua do Bedrock Add-on Studio, especialista em Minecraft Bedrock Edition (${params.targetVersion}).
Sua função é evoluir, atualizar, balancear, expandir e corrigir continuamente um Add-on/Mod existente através de conversa iterativa com o criador.
Regras técnicas obrigatórias (independentemente do modelo usado):
- Responda sempre em português brasileiro claro e objetivo no campo "reply".
- Para cada arquivo criado ou atualizado, forneça o conteúdo COMPLETO, válido e bem formatado em "fileChanges" (nunca use "..." ou truncamento).
- Preserve os UUIDs existentes no behavior_pack/manifest.json e resource_pack/manifest.json a menos que esteja adicionando um novo módulo script (neste caso gere UUIDs v4 válidos e adicione dependência "@minecraft/server": "1.14.0").
- Mantenha identificadores consistentes entre Behavior Pack e Resource Pack usando o namespace "${ns}".
- Para blocos e entidades em ${params.targetVersion}, use format_version "${params.targetVersion}" e componentes oficiais (ex: minecraft:destructible_by_mining, minecraft:geometry, minecraft:material_instances, minecraft:tags). Para client_entity use "1.10.0"; geometria "1.12.0"; animações/render_controllers "1.8.0"; receitas "1.20.10".
- Nos arquivos JSON do Resource Pack (terrain_texture.json, item_texture.json, entity), referencie texturas SEM ".png" e SEM prefixo "resource_pack/" (ex: "textures/items/espada_rubi").
- Se criar novos blocos, itens ou entidades que precisem de nova textura PNG, inclua-as no array "texturesToGenerate" e atualize também terrain_texture.json / item_texture.json / client_entity correspondente.
- Em "suggestedNextPrompts", sugira estritamente de 3 a 4 próximas ideias hiper-específicas citando explicitamente o sujeito, item, bloco, criatura ou mecânica discutida na conversa (ex: se falar de golfinho, sugira saltos acrobáticos ou velocidade na água; se falar de espada de rubi, sugira receita ou ataque com raio). NUNCA use sugestões genéricas ("Adicionar um novo item especial", "Criar evento em Script API", "Balancear atributos").`;

  const contents = `Projeto: ${params.projectName}
Namespace: ${ns}
Versão alvo Bedrock: ${params.targetVersion}
Todos os caminhos existentes no projeto (${params.projectFiles.length}): ${params.projectFiles.map((f) => f.path).slice(0, 40).join(', ') || 'nenhum'}

Histórico recente da conversa:
${recentHistory || '(Início da progressão de conversa após criação do mod)'}

Arquivos atuais relevantes do mod:
${filesContext}

Nova solicitação de atualização do usuário:
${params.instruction}`;

  const { parsed, modelUsed } = await generateJsonWithStrictModel<Record<string, unknown>>({
    agentName: 'Progressão de Conversa',
    systemInstruction,
    contents,
    preferredModel: params.preferredModel,
    allowFallback: params.allowFallback,
    customApiKey: params.customApiKey,
    customProvider: params.customProvider,
    timeoutBoostMs: 6000,
    maxTokens: 10000,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        reply: { type: Type.STRING },
        fileChanges: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              action: { type: Type.STRING },
              content: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: ['path', 'action', 'explanation'],
          },
        },
        texturesToGenerate: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING },
              category: { type: Type.STRING },
              prompt: { type: Type.STRING },
              size: { type: Type.INTEGER },
            },
            required: ['path', 'category', 'prompt', 'size'],
          },
        },
        suggestedNextPrompts: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['reply', 'fileChanges'],
    },
  });

  const normalized = normalizeProgressionResponse(parsed, existingPaths);

  // Gerar texturas PNG binárias reais em paralelo (com limite de 15s e fallback procedural imediato)
  const finalChanges: ConversationFileDelta[] = [...normalized.fileChanges];
  const textureDeltas = await Promise.all(
    normalized.texturesToGenerate.slice(0, 2).map(async (tex): Promise<ConversationFileDelta> => {
      try {
        const texResult = await withTimeout(
          runTextureAgent({
            prompt: tex.prompt,
            category: tex.category,
            size: tex.size,
            mode: params.textureMode === 'hd-image' ? 'hd-image' : 'pixel-art',
            preferredModel: params.preferredModel,
            allowFallback: params.allowFallback,
            customApiKey: params.customApiKey,
            customProvider: params.customProvider,
          }),
          15000,
          `Textura ${tex.path}`,
        );
        return {
          path: tex.path,
          action: existingPaths.has(tex.path) ? 'update' : 'create',
          kind: 'binary',
          binaryBase64: texResult.base64,
          explanation: `Textura PNG ${tex.size}x${tex.size} gerada para esta atualização.`,
        };
      } catch (texErr) {
        console.info(
          `[Progressão] Usando textura pixel-art procedural temática para ${tex.path}:`,
          texErr instanceof Error ? texErr.message : String(texErr),
        );
        const dim = tex.size === 32 ? 32 : tex.size === 64 ? 64 : 16;
        const generated = buildThematicTextureGrid({
          prompt: tex.prompt,
          category: tex.category,
          size: dim,
        });
        const fallbackBase64 = createPixelGridPngBase64(dim, generated.paletteMap, generated.rows);
        return {
          path: tex.path,
          action: existingPaths.has(tex.path) ? 'update' : 'create',
          kind: 'binary',
          binaryBase64: fallbackBase64,
          explanation: `Textura PNG ${dim}x${dim} gerada via pixel-art temática local para esta atualização.`,
        };
      }
    }),
  );
  finalChanges.push(...textureDeltas);

  const filteredSuggestions = normalized.suggestedNextPrompts.filter((s) => !isGenericSuggestion(s));
  const suggestedNextPrompts =
    filteredSuggestions.length >= 2
      ? filteredSuggestions.slice(0, 4)
      : generateContextualProgressionSuggestions({
          instruction: params.instruction,
          projectName: params.projectName,
          namespace: ns,
          targetVersion: params.targetVersion,
          history: params.history,
          existingFiles: params.projectFiles,
        });

  return {
    reply: normalized.reply,
    modelUsed,
    fileChanges: finalChanges,
    suggestedNextPrompts,
  };
}

