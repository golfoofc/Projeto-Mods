import { BEDROCK_COMPATIBILITY_REGISTRY } from '../data/compatibilityKnowledgeBase';
import type { AddonProject, ProjectFile, ProjectTemplateId } from '../types/addon';
import { createDefaultEntityGeometry } from './bedrockGeometry';
import { slugifyIdentifier } from './pathUtils';
import { createPixelGridPngBase64, createProceduralIconPngBase64 } from './pngHelper';
import { generateDistinctUuids, generateUuid } from './uuid';

export interface ProjectTemplateInfo {
  id: ProjectTemplateId;
  title: string;
  description: string;
  packs: string;
}

export const PROJECT_TEMPLATES: ProjectTemplateInfo[] = [
  {
    id: 'empty',
    title: 'Add-on vazio',
    description: 'Estrutura mínima limpa com manifests independentes de BP e RP prontos para edição.',
    packs: 'BP + RP',
  },
  {
    id: 'entity',
    title: 'Entidade personalizada',
    description: 'Criatura customizada completa com entidade BP, client_entity, geometria, textura e spawn.',
    packs: 'BP + RP',
  },
  {
    id: 'block',
    title: 'Bloco personalizado',
    description: 'Bloco estável 1.21+ com textura PNG, terrain_texture.json e propriedades de mineração.',
    packs: 'BP + RP',
  },
  {
    id: 'item',
    title: 'Item personalizado',
    description: 'Item customizado com ícone PNG, item_texture.json e receita de fabricação.',
    packs: 'BP + RP',
  },
  {
    id: 'biome',
    title: 'Bioma personalizado',
    description: 'Configuração base de bioma Bedrock com parâmetros climáticos e aviso de compatibilidade.',
    packs: 'BP',
  },
  {
    id: 'structure',
    title: 'Estrutura personalizada',
    description: 'Feature e feature_rule prontas para posicionamento procedural e arquivos de estrutura.',
    packs: 'BP',
  },
  {
    id: 'recipe',
    title: 'Receita personalizada',
    description: 'Receita shaped e shapeless compatível com desbloqueio automático de receita.',
    packs: 'BP',
  },
  {
    id: 'resource-pack',
    title: 'Resource Pack',
    description: 'Pacote apenas visual para texturas, sons, modelos 3D e textos de idioma.',
    packs: 'RP',
  },
  {
    id: 'behavior-pack',
    title: 'Behavior Pack',
    description: 'Pacote de lógica com suporte opcional à Script API (@minecraft/server) e funções.',
    packs: 'BP',
  },
  {
    id: 'complete-addon',
    title: 'Add-on completo',
    description: 'Projeto completo com entidade, bloco, item, receita, Script API, texturas e tradução.',
    packs: 'BP + RP + Script',
  },
];

function textFile(path: string, content: string, mimeType = 'application/json'): ProjectFile {
  return {
    path,
    kind: 'text',
    content,
    mimeType,
    updatedAt: Date.now(),
    userModified: false,
  };
}

function pngFile(path: string, base64: string): ProjectFile {
  return {
    path,
    kind: 'binary',
    binaryBase64: base64,
    mimeType: 'image/png',
    updatedAt: Date.now(),
    userModified: false,
  };
}

function parseVersionTuple(versionStr: string): [number, number, number] {
  const parts = versionStr.split('.').map((n) => parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 26;
  const patch = Number.isFinite(parts[2]) ? parts[2] : (minor === 26 ? 20 : 0);
  return [major, minor, patch];
}

function buildManifest(params: {
  name: string;
  description: string;
  type: 'data' | 'resources';
  headerUuid: string;
  moduleUuid: string;
  minEngine: [number, number, number];
  dependencyUuid?: string;
  includeScriptModule?: { scriptUuid: string; entry: string; serverVersion: string };
}) {
  const modules: Array<Record<string, unknown>> = [
    {
      type: params.type,
      uuid: params.moduleUuid,
      version: [1, 0, 0],
    },
  ];
  if (params.includeScriptModule) {
    modules.push({
      type: 'script',
      language: 'javascript',
      uuid: params.includeScriptModule.scriptUuid,
      version: [1, 0, 0],
      entry: params.includeScriptModule.entry,
    });
  }

  const dependencies: Array<Record<string, unknown>> = [];
  if (params.dependencyUuid) {
    dependencies.push({
      uuid: params.dependencyUuid,
      version: [1, 0, 0],
    });
  }
  if (params.includeScriptModule) {
    dependencies.push({
      module_name: '@minecraft/server',
      version: params.includeScriptModule.serverVersion,
    });
  }

  const manifest: Record<string, unknown> = {
    format_version: 2,
    header: {
      name: params.name,
      description: params.description,
      uuid: params.headerUuid,
      version: [1, 0, 0],
      min_engine_version: params.minEngine,
    },
    modules,
  };

  if (dependencies.length > 0) {
    manifest.dependencies = dependencies;
  }

  return JSON.stringify(manifest, null, 2);
}

export function createProjectFromTemplate(params: {
  name: string;
  description?: string;
  namespace?: string;
  templateId: ProjectTemplateId;
  targetMinecraftVersion?: string;
}): AddonProject {
  const now = Date.now();
  const projectId = generateUuid();
  const targetVersion =
    params.targetMinecraftVersion || BEDROCK_COMPATIBILITY_REGISTRY.recommendedMinecraftVersion;
  const minEngine = parseVersionTuple(targetVersion);
  const ns = slugifyIdentifier(params.namespace || params.name, 'studio_addon');
  const desc =
    params.description?.trim() ||
    `Add-on para Minecraft Bedrock ${targetVersion} criado no Bedrock Add-on Studio.`;

  const [bpHeaderUuid, bpModuleUuid, bpScriptUuid, rpHeaderUuid, rpModuleUuid] =
    generateDistinctUuids(5);

  const files: Record<string, ProjectFile> = {};
  const includeBp = params.templateId !== 'resource-pack';
  const includeRp =
    params.templateId !== 'behavior-pack' &&
    params.templateId !== 'biome' &&
    params.templateId !== 'structure' &&
    params.templateId !== 'recipe';

  const includeScript =
    params.templateId === 'behavior-pack' || params.templateId === 'complete-addon';

  const projectMeta = {
    id: projectId,
    name: params.name,
    namespace: ns,
    description: desc,
    templateId: params.templateId,
    targetMinecraftVersion: targetVersion,
    createdAt: now,
  };
  files['project.json'] = textFile('project.json', JSON.stringify(projectMeta, null, 2));

  if (includeBp) {
    files['behavior_pack/manifest.json'] = textFile(
      'behavior_pack/manifest.json',
      buildManifest({
        name: `${params.name} BP`,
        description: desc,
        type: 'data',
        headerUuid: bpHeaderUuid,
        moduleUuid: bpModuleUuid,
        minEngine,
        dependencyUuid: includeRp ? rpHeaderUuid : undefined,
        includeScriptModule: includeScript
          ? {
              scriptUuid: bpScriptUuid,
              entry: 'scripts/main.js',
              serverVersion: BEDROCK_COMPATIBILITY_REGISTRY.scriptModules[0].stableVersion,
            }
          : undefined,
      }),
    );
    files['behavior_pack/pack_icon.png'] = pngFile(
      'behavior_pack/pack_icon.png',
      createProceduralIconPngBase64('#10B981', '#111827', 64),
    );
  }

  if (includeRp) {
    files['resource_pack/manifest.json'] = textFile(
      'resource_pack/manifest.json',
      buildManifest({
        name: `${params.name} RP`,
        description: desc,
        type: 'resources',
        headerUuid: rpHeaderUuid,
        moduleUuid: rpModuleUuid,
        minEngine,
        dependencyUuid: includeBp ? bpHeaderUuid : undefined,
      }),
    );
    files['resource_pack/pack_icon.png'] = pngFile(
      'resource_pack/pack_icon.png',
      createProceduralIconPngBase64('#38BDF8', '#111827', 64),
    );
    files['resource_pack/texts/languages.json'] = textFile(
      'resource_pack/texts/languages.json',
      JSON.stringify(['pt_BR', 'en_US'], null, 2),
    );
    files['resource_pack/texts/pt_BR.lang'] = textFile(
      'resource_pack/texts/pt_BR.lang',
      `pack.name=${params.name}\npack.description=${desc}\n`,
      'text/plain',
    );
  }

  // Template-specific files
  if (params.templateId === 'entity' || params.templateId === 'complete-addon') {
    const entitySlug = 'custom_guardian';
    const entityId = `${ns}:${entitySlug}`;
    const geoId = `geometry.${ns}_${entitySlug}`;

    files[`behavior_pack/entities/${entitySlug}.json`] = textFile(
      `behavior_pack/entities/${entitySlug}.json`,
      JSON.stringify(
        {
          format_version: targetVersion,
          'minecraft:entity': {
            description: {
              identifier: entityId,
              is_spawnable: true,
              is_summonable: true,
              is_experimental: false,
            },
            components: {
              'minecraft:type_family': {
                family: ['mob', ns],
              },
              'minecraft:health': {
                value: 20,
                max: 20,
              },
              'minecraft:movement': {
                value: 0.28,
              },
              'minecraft:navigation.walk': {
                can_path_over_water: true,
                avoid_water: false,
              },
              'minecraft:movement.basic': {},
              'minecraft:jump.static': {},
              'minecraft:physics': {},
              'minecraft:pushable': {
                is_pushable: true,
                is_pushable_by_piston: true,
              },
              'minecraft:behavior.random_stroll': {
                priority: 4,
                speed_multiplier: 1.0,
              },
              'minecraft:behavior.look_at_player': {
                priority: 5,
                look_distance: 6.0,
              },
            },
          },
        },
        null,
        2,
      ),
    );

    files[`resource_pack/entity/${entitySlug}.entity.json`] = textFile(
      `resource_pack/entity/${entitySlug}.entity.json`,
      JSON.stringify(
        {
          format_version: '1.10.0',
          'minecraft:client_entity': {
            description: {
              identifier: entityId,
              materials: {
                default: 'entity_alphatest',
              },
              textures: {
                default: `textures/entity/${entitySlug}`,
              },
              geometry: {
                default: geoId,
              },
              render_controllers: [`controller.render.${ns}_${entitySlug}`],
              spawn_egg: {
                base_color: '#10B981',
                overlay_color: '#0F172A',
              },
            },
          },
        },
        null,
        2,
      ),
    );

    files[`resource_pack/models/entity/${entitySlug}.geo.json`] = textFile(
      `resource_pack/models/entity/${entitySlug}.geo.json`,
      JSON.stringify(createDefaultEntityGeometry(geoId), null, 2),
    );

    files[`resource_pack/render_controllers/${entitySlug}.render_controllers.json`] = textFile(
      `resource_pack/render_controllers/${entitySlug}.render_controllers.json`,
      JSON.stringify(
        {
          format_version: '1.8.0',
          render_controllers: {
            [`controller.render.${ns}_${entitySlug}`]: {
              geometry: 'Geometry.default',
              materials: [{ '*': 'Material.default' }],
              textures: ['Texture.default'],
            },
          },
        },
        null,
        2,
      ),
    );

    files[`resource_pack/textures/entity/${entitySlug}.png`] = pngFile(
      `resource_pack/textures/entity/${entitySlug}.png`,
      createProceduralIconPngBase64('#34D399', '#1E293B', 64),
    );
  }

  if (params.templateId === 'block' || params.templateId === 'complete-addon') {
    const blockSlug = 'jade_brick';
    const blockId = `${ns}:${blockSlug}`;
    files[`behavior_pack/blocks/${blockSlug}.json`] = textFile(
      `behavior_pack/blocks/${blockSlug}.json`,
      JSON.stringify(
        {
          format_version: targetVersion,
          'minecraft:block': {
            description: {
              identifier: blockId,
              menu_category: {
                category: 'construction',
              },
            },
            components: {
              'minecraft:destructible_by_mining': {
                seconds_to_destroy: 1.5,
              },
              'minecraft:destructible_by_explosion': {
                explosion_resistance: 6.0,
              },
              'minecraft:geometry': 'minecraft:geometry.full_block',
              'minecraft:material_instances': {
                '*': {
                  texture: `${ns}_${blockSlug}`,
                  render_method: 'opaque',
                },
              },
            },
          },
        },
        null,
        2,
      ),
    );

    files['resource_pack/textures/terrain_texture.json'] = textFile(
      'resource_pack/textures/terrain_texture.json',
      JSON.stringify(
        {
          resource_pack_name: ns,
          texture_name: 'atlas.terrain',
          padding: 8,
          num_mip_levels: 4,
          texture_data: {
            [`${ns}_${blockSlug}`]: {
              textures: `textures/blocks/${blockSlug}`,
            },
          },
        },
        null,
        2,
      ),
    );

    const blockRows = [
      'BBBBBBBBBBBBBBBB',
      'BAAAAAAAAAAAAAAB',
      'BACCCCCCCCCCCCAB',
      'BACDDDDDDDDDDCAB',
      'BACDCCCCCCCCDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCAAAAAABDCAB',
      'BACDCCCCCCCCDCAB',
      'BACDDDDDDDDDDCAB',
      'BACCCCCCCCCCCCAB',
      'BAAAAAAAAAAAAAAB',
      'BBBBBBBBBBBBBBBB',
    ];
    files[`resource_pack/textures/blocks/${blockSlug}.png`] = pngFile(
      `resource_pack/textures/blocks/${blockSlug}.png`,
      createPixelGridPngBase64(
        16,
        {
          A: '#10B981',
          B: '#064E3B',
          C: '#047857',
          D: '#34D399',
        },
        blockRows,
      ),
    );
  }

  if (params.templateId === 'item' || params.templateId === 'complete-addon') {
    const itemSlug = 'emerald_relic';
    const itemId = `${ns}:${itemSlug}`;
    files[`behavior_pack/items/${itemSlug}.json`] = textFile(
      `behavior_pack/items/${itemSlug}.json`,
      JSON.stringify(
        {
          format_version: targetVersion,
          'minecraft:item': {
            description: {
              identifier: itemId,
              menu_category: {
                category: 'items',
              },
            },
            components: {
              'minecraft:icon': `${ns}_${itemSlug}`,
              'minecraft:max_stack_size': 16,
              'minecraft:display_name': {
                value: `item.${itemId}.name`,
              },
            },
          },
        },
        null,
        2,
      ),
    );

    files['resource_pack/textures/item_texture.json'] = textFile(
      'resource_pack/textures/item_texture.json',
      JSON.stringify(
        {
          resource_pack_name: ns,
          texture_name: 'atlas.items',
          texture_data: {
            [`${ns}_${itemSlug}`]: {
              textures: `textures/items/${itemSlug}`,
            },
          },
        },
        null,
        2,
      ),
    );

    const itemRows = [
      '................',
      '.......AA.......',
      '......ABBA......',
      '.....ABCCBA.....',
      '....ABCCCCBA....',
      '...ABCDDDDCBA...',
      '...ABCDDDDCBA...',
      '...ABCDDDDCBA...',
      '....ABCCCCBA....',
      '.....ABCCBA.....',
      '......ABBA......',
      '.......AA.......',
      '.......EE.......',
      '.......EE.......',
      '......EEEE......',
      '................',
    ];
    files[`resource_pack/textures/items/${itemSlug}.png`] = pngFile(
      `resource_pack/textures/items/${itemSlug}.png`,
      createPixelGridPngBase64(
        16,
        {
          '.': 'transparent',
          A: '#065F46',
          B: '#10B981',
          C: '#34D399',
          D: '#A7F3D0',
          E: '#92400E',
        },
        itemRows,
      ),
    );
  }

  if (params.templateId === 'recipe' || params.templateId === 'complete-addon') {
    const recipeTarget =
      params.templateId === 'complete-addon' ? `${ns}:emerald_relic` : 'minecraft:emerald';
    files['behavior_pack/recipes/emerald_relic_recipe.json'] = textFile(
      'behavior_pack/recipes/emerald_relic_recipe.json',
      JSON.stringify(
        {
          format_version: '1.20.10',
          'minecraft:recipe_shaped': {
            description: {
              identifier: `${ns}:emerald_relic_recipe`,
            },
            tags: ['crafting_table'],
            pattern: [' E ', 'ESE', ' S '],
            key: {
              E: { item: 'minecraft:emerald' },
              S: { item: 'minecraft:stick' },
            },
            unlock: [{ item: 'minecraft:emerald' }],
            result: {
              item: recipeTarget,
              count: 1,
            },
          },
        },
        null,
        2,
      ),
    );
  }

  if (params.templateId === 'biome') {
    files[`behavior_pack/biomes/${ns}_meadow.biome.json`] = textFile(
      `behavior_pack/biomes/${ns}_meadow.biome.json`,
      JSON.stringify(
        {
          format_version: '1.20.60',
          'minecraft:biome': {
            description: {
              identifier: `${ns}_meadow`,
            },
            components: {
              'minecraft:climate': {
                downfall: 0.4,
                snow_accumulation: [0.0, 0.125],
                temperature: 0.7,
              },
              'minecraft:overworld_height': {
                noise_type: 'default',
              },
              'minecraft:surface_parameters': {
                sea_floor_depth: 7,
                sea_floor_material: 'minecraft:gravel',
                foundation_material: 'minecraft:stone',
                mid_material: 'minecraft:dirt',
                top_material: 'minecraft:grass_block',
              },
            },
          },
        },
        null,
        2,
      ),
    );
  }

  if (params.templateId === 'structure') {
    files[`behavior_pack/features/${ns}_pillar_feature.json`] = textFile(
      `behavior_pack/features/${ns}_pillar_feature.json`,
      JSON.stringify(
        {
          format_version: '1.20.30',
          'minecraft:structure_template_feature': {
            description: {
              identifier: `${ns}:pillar_feature`,
            },
            structure_name: `${ns}:pillar`,
            adjustment_radius: 4,
            facing_direction: 'random',
            constraints: {
              grounded: {},
            },
          },
        },
        null,
        2,
      ),
    );
    files[`behavior_pack/feature_rules/${ns}_pillar_rule.json`] = textFile(
      `behavior_pack/feature_rules/${ns}_pillar_rule.json`,
      JSON.stringify(
        {
          format_version: '1.13.0',
          'minecraft:feature_rules': {
            description: {
              identifier: `${ns}:pillar_rule`,
              places_feature: `${ns}:pillar_feature`,
            },
            conditions: {
              placement_pass: 'surface_pass',
              'minecraft:biome_filter': [{ test: 'has_biome_tag', operator: '==', value: 'plains' }],
            },
            distribution: {
              iterations: 1,
              scatter_chance: 5,
              x: { distribution: 'uniform', extent: [0, 16] },
              y: 'query.heightmap(variable.worldx, variable.worldz)',
              z: { distribution: 'uniform', extent: [0, 16] },
            },
          },
        },
        null,
        2,
      ),
    );
  }

  if (includeScript) {
    files['behavior_pack/scripts/main.js'] = textFile(
      'behavior_pack/scripts/main.js',
      `import { world } from '@minecraft/server';\n\nworld.afterEvents.worldInitialize.subscribe(() => {\n  console.warn('[${params.name}] Add-on inicializado com sucesso.');\n});\n`,
      'application/javascript',
    );
  }

  return {
    id: projectId,
    name: params.name,
    namespace: ns,
    description: desc,
    templateId: params.templateId,
    targetMinecraftVersion: targetVersion,
    createdAt: now,
    updatedAt: now,
    dirty: false,
    files,
    snapshots: [],
    validation: {
      structurallyValid: true,
      schemaValidated: true,
      aiAnalyzed: false,
      testedInMinecraft: false,
      lastRunAt: null,
      issues: [],
    },
  };
}
