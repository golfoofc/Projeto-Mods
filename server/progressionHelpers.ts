import type { ConversationFileDelta } from '../src/types/addon.ts';
import { mergeCatalogContent } from '../src/utils/bedrockAddonRepair.ts';
import { isUnsafePath, normalizeProjectPath, slugifyIdentifier } from '../src/utils/pathUtils.ts';
import { generateDistinctUuids } from '../src/utils/uuid.ts';

export interface ProgressionTextureSpec {
  path: string;
  category: 'entity' | 'block' | 'item' | 'particle' | 'pack_icon';
  prompt: string;
  size: 16 | 32 | 64;
}

export interface NormalizedProgressionOutput {
  reply: string;
  fileChanges: ConversationFileDelta[];
  texturesToGenerate: ProgressionTextureSpec[];
  suggestedNextPrompts: string[];
}

const GENERIC_SUGGESTION_PATTERNS = [
  /adicionar um novo item especial/i,
  /criar evento em script api/i,
  /balancear atributos/i,
  /adicionar um novo bloco decorativo/i,
  /adicionar receita ou loot personalizado/i,
  /equilibrar atributos e testar/i,
  /adicionar script de boas-vindas/i,
  /adicionar um item especial/i,
  /adicionar um novo bloco/i,
  /criar script/i,
  /adicionar receita/i,
];

export function isGenericSuggestion(suggestion: string): boolean {
  if (!suggestion || typeof suggestion !== 'string') return true;
  const trimmed = suggestion.trim();
  if (trimmed.length < 10) return true;
  return GENERIC_SUGGESTION_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function generateContextualProgressionSuggestions(params: {
  instruction: string;
  projectName: string;
  namespace?: string;
  targetVersion?: string;
  history?: Array<{ role: string; content: string }>;
  existingFiles?: Array<{ path: string; content?: string }>;
}): string[] {
  const corpus = [
    params.instruction || '',
    ...(params.history || []).slice(-4).map((h) => h.content || ''),
    params.projectName || '',
  ]
    .join(' ')
    .toLowerCase();

  const isAquatic =
    corpus.includes('golfinho') ||
    corpus.includes('tubarão') ||
    corpus.includes('tubarao') ||
    corpus.includes('peixe') ||
    corpus.includes('lula') ||
    corpus.includes('água') ||
    corpus.includes('agua') ||
    corpus.includes('marinho');

  const isDragonOrMonster =
    corpus.includes('dragão') ||
    corpus.includes('dragao') ||
    corpus.includes('boss') ||
    corpus.includes('chefe') ||
    corpus.includes('monstro') ||
    corpus.includes('zumbi') ||
    corpus.includes('esqueleto') ||
    corpus.includes('golem') ||
    corpus.includes('mutante');

  const isWeapon =
    corpus.includes('espada') ||
    corpus.includes('katana') ||
    corpus.includes('machado') ||
    corpus.includes('arco') ||
    corpus.includes('besta') ||
    corpus.includes('adaga') ||
    corpus.includes('arma') ||
    corpus.includes('dano');

  const isBlock =
    corpus.includes('bloco') ||
    corpus.includes('minério') ||
    corpus.includes('minerio') ||
    corpus.includes('rubi') ||
    corpus.includes('ametista') ||
    corpus.includes('cristal') ||
    corpus.includes('pedra');

  let subj = params.projectName && params.projectName !== 'Projeto IA' ? params.projectName : 'este recurso';
  if (isAquatic) subj = corpus.includes('tubarão') || corpus.includes('tubarao') ? 'o tubarão' : 'o golfinho';
  else if (isDragonOrMonster) subj = corpus.includes('dragão') || corpus.includes('dragao') ? 'o dragão' : 'a criatura';
  else if (isWeapon) subj = corpus.includes('katana') ? 'a katana' : 'a espada';
  else if (isBlock) subj = corpus.includes('rubi') ? 'o minério de rubi' : 'o bloco';

  if (isAquatic) {
    return [
      `Fazer ${subj} conceder velocidade e impulso na água ao jogador próximo`,
      `Adicionar animação de salto acrobático com partículas ao nadar rápido`,
      `Criar item especial para alimentar e domesticar ${subj}`,
      `Adicionar som marinho personalizado e ecolocalização ao interagir`,
    ];
  }

  if (isWeapon) {
    return [
      `Adicionar ataque especial com partículas temáticas ao golpear com ${subj}`,
      `Criar receita na bancada com ingredientes raros para fabricar ${subj}`,
      `Fazer ${subj} causar efeito elemental e lentidão nos inimigos`,
      `Adicionar script em @minecraft/server para desferir habilidade com clique direito`,
    ];
  }

  if (isDragonOrMonster) {
    return [
      `Adicionar habilidade especial de ataque com projéteis para ${subj}`,
      `Permitir domesticar e montar ${subj} usando uma sela especial`,
      `Fazer ${subj} soltar itens e ingredientes raros ao ser derrotado`,
      `Adicionar barra de chefe (boss bar) e rugido no mundo quando ${subj} surgir`,
    ];
  }

  if (isBlock) {
    return [
      `Adicionar receita de fundição na fornalha para transformar ${subj} em lingote`,
      `Fazer ${subj} emitir luz e partículas quando o jogador passar por cima`,
      `Criar picareta especial recomendada para minerar ${subj} rapidamente`,
      `Configurar spawn natural de ${subj} nas cavernas subterrâneas`,
    ];
  }

  return [
    `Adicionar efeitos visuais de partículas e som ao ativar ${subj}`,
    `Criar receita balanceada na bancada para os itens de ${subj}`,
    `Adicionar script @minecraft/server com mensagem e interação para ${subj}`,
    `Balancear os atributos e testar compatibilidade no Minecraft ${params.targetVersion || '1.26.20'}`,
  ];
}

export function normalizeProgressionResponse(
  raw: unknown,
  existingPaths: Set<string>,
): NormalizedProgressionOutput {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const reply =
    (typeof obj.reply === 'string' && obj.reply.trim()) ||
    (typeof obj.explanation === 'string' && obj.explanation.trim()) ||
    (typeof obj.summary === 'string' && obj.summary.trim()) ||
    (typeof obj.message === 'string' && obj.message.trim()) ||
    'Atualização do mod processada com sucesso.';

  const rawChanges = (
    Array.isArray(obj.fileChanges)
      ? obj.fileChanges
      : Array.isArray(obj.changes)
        ? obj.changes
        : Array.isArray(obj.files)
          ? obj.files
          : []
  ) as Array<Record<string, unknown>>;

  const fileChanges: ConversationFileDelta[] = [];
  const seenPaths = new Set<string>();

  for (const item of rawChanges) {
    if (!item || typeof item !== 'object') continue;
    const rawPath = typeof item.path === 'string' ? item.path.trim() : '';
    if (!rawPath || isUnsafePath(rawPath)) continue;

    const cleanPath = normalizeProjectPath(rawPath);
    if (!cleanPath || seenPaths.has(cleanPath)) continue;
    seenPaths.add(cleanPath);

    const rawAction = typeof item.action === 'string' ? item.action.toLowerCase().trim() : '';
    let action: 'create' | 'update' | 'delete' =
      rawAction === 'delete' || rawAction === 'remove'
        ? 'delete'
        : rawAction === 'create'
          ? 'create'
          : rawAction === 'update' || rawAction === 'modify'
            ? 'update'
            : existingPaths.has(cleanPath)
              ? 'update'
              : 'create';

    if (action === 'create' && existingPaths.has(cleanPath)) {
      action = 'update';
    }

    let contentStr: string | undefined;
    if (action !== 'delete') {
      if (typeof item.content === 'string') {
        contentStr = item.content;
      } else if (item.content && typeof item.content === 'object') {
        contentStr = JSON.stringify(item.content, null, 2);
      } else {
        continue;
      }
    }

    fileChanges.push({
      path: cleanPath,
      action,
      kind: 'text',
      ...(action !== 'delete' ? { content: contentStr } : {}),
      explanation:
        (typeof item.explanation === 'string' && item.explanation.trim()) ||
        (action === 'delete'
          ? 'Arquivo removido do projeto.'
          : action === 'create'
            ? 'Novo arquivo criado para a atualização.'
            : 'Arquivo atualizado para aplicar a melhoria solicitada.'),
    });
  }

  const rawTextures = (
    Array.isArray(obj.texturesToGenerate)
      ? obj.texturesToGenerate
      : Array.isArray(obj.textures)
        ? obj.textures
        : []
  ) as Array<Record<string, unknown>>;

  const texturesToGenerate: ProgressionTextureSpec[] = [];
  for (const t of rawTextures.slice(0, 3)) {
    if (!t || typeof t !== 'object') continue;
    const rawPath = typeof t.path === 'string' ? t.path.trim() : '';
    if (!rawPath || isUnsafePath(rawPath)) continue;

    let clean = normalizeProjectPath(rawPath);
    if (!clean.startsWith('resource_pack/')) {
      clean = `resource_pack/${clean}`;
    }
    if (!clean.toLowerCase().endsWith('.png')) {
      clean = `${clean}.png`;
    }

    const rawCat = typeof t.category === 'string' ? t.category : 'item';
    const category: ProgressionTextureSpec['category'] =
      rawCat === 'entity' ||
      rawCat === 'block' ||
      rawCat === 'item' ||
      rawCat === 'particle' ||
      rawCat === 'pack_icon'
        ? rawCat
        : 'item';

    const sizeNum = Number(t.size);
    const size: 16 | 32 | 64 = sizeNum === 64 ? 64 : sizeNum === 32 ? 32 : 16;

    texturesToGenerate.push({
      path: clean,
      category,
      prompt: (typeof t.prompt === 'string' && t.prompt.trim()) || clean,
      size,
    });
  }

  const rawSuggestions = (
    Array.isArray(obj.suggestedNextPrompts)
      ? obj.suggestedNextPrompts
      : Array.isArray(obj.suggestions)
        ? obj.suggestions
        : []
  ) as unknown[];

  const suggestedNextPrompts = rawSuggestions
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) => s.trim())
    .slice(0, 4);

  return {
    reply,
    fileChanges,
    texturesToGenerate,
    suggestedNextPrompts,
  };
}

export function buildLocalProceduralProgression(params: {
  instruction: string;
  projectName: string;
  namespace: string;
  targetVersion: string;
  existingFiles: Array<{ path: string; content: string }>;
}): {
  reply: string;
  fileChanges: Array<{ path: string; action: 'create' | 'update' | 'delete'; content?: string; explanation: string }>;
  texturesToGenerate: ProgressionTextureSpec[];
  suggestedNextPrompts: string[];
} {
  const ns = slugifyIdentifier(params.namespace, 'studio_addon');
  const lower = params.instruction.toLowerCase();
  const ver = params.targetVersion || '1.26.20';
  const contextualPrompts = generateContextualProgressionSuggestions(params);

  // Caso o pedido envolva script @minecraft/server, comando, mensagem ou evento no mundo
  if (
    lower.includes('script') ||
    lower.includes('evento') ||
    lower.includes('mensagem') ||
    lower.includes('efeito') ||
    lower.includes('partícula') ||
    lower.includes('jogador')
  ) {
    const existingScript = params.existingFiles.find((f) => f.path.endsWith('scripts/main.js'));
    const scriptPath = existingScript?.path || 'behavior_pack/scripts/main.js';
    const nextScript = `${existingScript ? existingScript.content.trimEnd() + '\n\n' : "import { world, system } from '@minecraft/server';\n\n"}// Atualização via Progressão de Conversa: ${params.instruction.slice(0, 100)}
world.afterEvents.playerSpawn.subscribe((event) => {
  if (event.initialSpawn) {
    event.player.sendMessage('§a[${params.projectName}] Atualização ativa no mundo!');
  }
});
`;
    const fileChanges: Array<{ path: string; action: 'create' | 'update' | 'delete'; content?: string; explanation: string }> = [
      {
        path: scriptPath,
        action: existingScript ? 'update' : 'create',
        content: nextScript,
        explanation: 'Script @minecraft/server atualizado com o novo comportamento solicitado.',
      },
    ];

    const bpManifestFile = params.existingFiles.find((f) => f.path === 'behavior_pack/manifest.json');
    if (bpManifestFile) {
      try {
        const parsedManifest = JSON.parse(bpManifestFile.content) as Record<string, unknown>;
        const modules = Array.isArray(parsedManifest.modules)
          ? (parsedManifest.modules as Array<Record<string, unknown>>)
          : [];
        const hasScriptMod = modules.some((m) => m.type === 'script');
        if (!hasScriptMod) {
          const [scriptUuid] = generateDistinctUuids(1);
          modules.push({
            type: 'script',
            language: 'javascript',
            uuid: scriptUuid,
            version: [1, 0, 0],
            entry: 'scripts/main.js',
          });
          parsedManifest.modules = modules;
          const deps = Array.isArray(parsedManifest.dependencies)
            ? (parsedManifest.dependencies as Array<Record<string, unknown>>)
            : [];
          if (!deps.some((d) => d.module_name === '@minecraft/server')) {
            deps.push({ module_name: '@minecraft/server', version: '1.18.0' });
          }
          parsedManifest.dependencies = deps;
          fileChanges.push({
            path: 'behavior_pack/manifest.json',
            action: 'update',
            content: JSON.stringify(parsedManifest, null, 2),
            explanation: 'Módulo script e dependência @minecraft/server habilitados no manifest.json.',
          });
        }
      } catch {
        // Manter manifest atual se JSON estiver inválido
      }
    }

    return {
      reply: `Atualizei o comportamento em Script API (@minecraft/server) para "${params.projectName}" com base no seu pedido: "${params.instruction}".`,
      fileChanges,
      texturesToGenerate: [],
      suggestedNextPrompts: contextualPrompts,
    };
  }

  // Caso envolva bloco
  if (lower.includes('bloco') || lower.includes('minério') || lower.includes('ore')) {
    const slug = slugifyIdentifier(
      lower.includes('rubi')
        ? 'rubi_extra_block'
        : lower.includes('ametista')
          ? 'ametista_crystal_block'
          : 'expansion_block',
      'expansion_block',
    );
    const blockId = `${ns}:${slug}`;
    const existingTerrain = params.existingFiles.find(
      (f) => f.path === 'resource_pack/textures/terrain_texture.json',
    );
    const mergedTerrain = mergeCatalogContent(
      'resource_pack/textures/terrain_texture.json',
      existingTerrain?.content,
      JSON.stringify(
        {
          resource_pack_name: ns,
          texture_name: 'atlas.terrain',
          padding: 8,
          num_mip_levels: 4,
          texture_data: {
            [`${ns}_${slug}`]: { textures: `textures/blocks/${slug}` },
          },
        },
        null,
        2,
      ),
    );
    const existingLang = params.existingFiles.find(
      (f) => f.path === 'resource_pack/texts/pt_BR.lang',
    );
    const mergedLang = mergeCatalogContent(
      'resource_pack/texts/pt_BR.lang',
      existingLang?.content,
      `tile.${blockId}.name=${slug.replace(/_/g, ' ')}\n`,
    );
    return {
      reply: `Criei o novo bloco ${blockId} compatível com Bedrock ${ver} e registrei a textura no terrain_texture.json.`,
      fileChanges: [
        {
          path: `behavior_pack/blocks/${slug}.json`,
          action: params.existingFiles.some((f) => f.path === `behavior_pack/blocks/${slug}.json`)
            ? 'update'
            : 'create',
          content: JSON.stringify(
            {
              format_version: ver,
              'minecraft:block': {
                description: { identifier: blockId, menu_category: { category: 'construction' } },
                components: {
                  'minecraft:destructible_by_mining': { seconds_to_destroy: 1.5 },
                  'minecraft:destructible_by_explosion': { explosion_resistance: 6.0 },
                  'minecraft:light_emission': lower.includes('luz') || lower.includes('lumin') ? 10 : 0,
                  'minecraft:geometry': 'minecraft:geometry.full_block',
                  'minecraft:material_instances': {
                    '*': { texture: `${ns}_${slug}`, render_method: 'opaque' },
                  },
                  'minecraft:tags': [`${ns}:custom_block`],
                },
              },
            },
            null,
            2,
          ),
          explanation: `Definição do bloco ${blockId} criada.`,
        },
        {
          path: 'resource_pack/textures/terrain_texture.json',
          action: existingTerrain ? 'update' : 'create',
          content: mergedTerrain,
          explanation: 'Mapeamento de textura de bloco atualizado preservando entradas existentes.',
        },
        {
          path: 'resource_pack/texts/pt_BR.lang',
          action: existingLang ? 'update' : 'create',
          content: mergedLang,
          explanation: 'Nome do bloco adicionado à tradução pt_BR.',
        },
      ],
      texturesToGenerate: [
        {
          path: `resource_pack/textures/blocks/${slug}.png`,
          category: 'block',
          prompt: params.instruction,
          size: 16,
        },
      ],
      suggestedNextPrompts: contextualPrompts,
    };
  }

  // Caso padrão: novo item + receita de fabricação
  const itemSlug = slugifyIdentifier(
    lower.includes('espada')
      ? 'espada_evoluida'
      : lower.includes('amuleto')
        ? 'amuleto_poder'
        : 'item_evolucao',
    'item_evolucao',
  );
  const itemId = `${ns}:${itemSlug}`;
  const isWeapon = lower.includes('espada') || lower.includes('dano') || lower.includes('arma');
  const existingItemTex = params.existingFiles.find(
    (f) => f.path === 'resource_pack/textures/item_texture.json',
  );
  const mergedItemTex = mergeCatalogContent(
    'resource_pack/textures/item_texture.json',
    existingItemTex?.content,
    JSON.stringify(
      {
        resource_pack_name: ns,
        texture_name: 'atlas.items',
        texture_data: {
          [`${ns}_${itemSlug}`]: { textures: `textures/items/${itemSlug}` },
        },
      },
      null,
      2,
    ),
  );
  const existingLang = params.existingFiles.find(
    (f) => f.path === 'resource_pack/texts/pt_BR.lang',
  );
  const mergedLang = mergeCatalogContent(
    'resource_pack/texts/pt_BR.lang',
    existingLang?.content,
    `item.${itemId}.name=${itemSlug.replace(/_/g, ' ')}\n`,
  );

  return {
    reply: `Adicionei o novo item ${itemId} com receita na bancada de trabalho e textura 16x16 compatível com Minecraft Bedrock ${ver}.`,
    fileChanges: [
      {
        path: `behavior_pack/items/${itemSlug}.json`,
        action: params.existingFiles.some((f) => f.path === `behavior_pack/items/${itemSlug}.json`)
          ? 'update'
          : 'create',
        content: JSON.stringify(
          {
            format_version: ver,
            'minecraft:item': {
              description: { identifier: itemId, menu_category: { category: isWeapon ? 'equipment' : 'items' } },
              components: {
                'minecraft:icon': `${ns}_${itemSlug}`,
                'minecraft:display_name': { value: `item.${itemId}.name` },
                'minecraft:max_stack_size': isWeapon ? 1 : 16,
                ...(isWeapon ? { 'minecraft:damage': { value: 8 } } : {}),
              },
            },
          },
          null,
          2,
        ),
        explanation: `Definição do item ${itemId} criada.`,
      },
      {
        path: `behavior_pack/recipes/${itemSlug}.json`,
        action: params.existingFiles.some((f) => f.path === `behavior_pack/recipes/${itemSlug}.json`)
          ? 'update'
          : 'create',
        content: JSON.stringify(
          {
            format_version: '1.20.10',
            'minecraft:recipe_shaped': {
              description: { identifier: `${ns}:${itemSlug}_recipe` },
              tags: ['crafting_table'],
              pattern: [' # ', ' # ', ' S '],
              key: {
                '#': { item: 'minecraft:diamond' },
                S: { item: 'minecraft:stick' },
              },
              unlock: [{ item: 'minecraft:diamond' }],
              result: { item: itemId, count: 1 },
            },
          },
          null,
          2,
        ),
        explanation: `Receita shaped criada para fabricar ${itemId}.`,
      },
      {
        path: 'resource_pack/textures/item_texture.json',
        action: existingItemTex ? 'update' : 'create',
        content: mergedItemTex,
        explanation: 'Registro do ícone do item em item_texture.json preservando itens existentes.',
      },
      {
        path: 'resource_pack/texts/pt_BR.lang',
        action: existingLang ? 'update' : 'create',
        content: mergedLang,
        explanation: 'Nome do item adicionado à tradução pt_BR.',
      },
    ],
    texturesToGenerate: [
      {
        path: `resource_pack/textures/items/${itemSlug}.png`,
        category: 'item',
        prompt: params.instruction,
        size: 16,
      },
    ],
    suggestedNextPrompts: contextualPrompts,
  };
}
