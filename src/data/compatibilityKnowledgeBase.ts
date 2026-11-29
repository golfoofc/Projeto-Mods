export interface FormatCompatibilityEntry {
  id: string;
  domain: string;
  title: string;
  formatVersion: string;
  minEngineVersion?: string;
  experimental: boolean;
  experimentalFlag?: string;
  supportedVersions: string[];
  docUrl: string;
  notes: string;
}

export interface ScriptModuleCompatibility {
  moduleName: string;
  stableVersion: string;
  betaAvailable: boolean;
  experimental: boolean;
  docUrl: string;
  notes: string;
}

export interface CompatibilityRegistry {
  maintenanceMode: 'manual';
  maintenanceNotice: string;
  lastVerifiedDate: string;
  officialDocRoot: string;
  recommendedMinecraftVersion: string;
  availableMinecraftTargets: string[];
  manifestFormatVersion: number;
  formats: FormatCompatibilityEntry[];
  scriptModules: ScriptModuleCompatibility[];
  deprecatedPatterns: Array<{
    pattern: string;
    area: string;
    replacement: string;
    reason: string;
  }>;
}

export const BEDROCK_COMPATIBILITY_REGISTRY: CompatibilityRegistry = {
  maintenanceMode: 'manual',
  maintenanceNotice:
    'Base de compatibilidade mantida manualmente com base na documentação oficial do Minecraft Creator. Recuperação automática online não está ativa neste ambiente.',
  lastVerifiedDate: '2026-11-24',
  officialDocRoot: 'https://learn.microsoft.com/en-us/minecraft/creator/',
  recommendedMinecraftVersion: '1.26.20',
  availableMinecraftTargets: [
    '1.26.20',
    '1.21.130',
    '1.21.120',
    '1.21.100',
    '1.21.80',
    '1.21.70',
    '1.21.60',
    '1.21.50',
    '1.21.40',
    '1.21.0',
    '1.20.80',
  ],
  manifestFormatVersion: 2,
  formats: [
    {
      id: 'manifest',
      domain: 'Manifests',
      title: 'Manifesto de Pacote (BP / RP)',
      formatVersion: '2',
      minEngineVersion: '1.26.20',
      experimental: false,
      supportedVersions: ['2'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/examples/addonmanifest',
      notes: 'Sempre exige UUIDs v4 exclusivos para header e cada módulo, além de version [major, minor, patch] e min_engine_version.',
    },
    {
      id: 'entity-bp',
      domain: 'Behavior Pack',
      title: 'Definição de Entidade (Server)',
      formatVersion: '1.26.20',
      minEngineVersion: '1.26.20',
      experimental: false,
      supportedVersions: [
        '1.26.20',
        '1.21.130',
        '1.21.120',
        '1.21.100',
        '1.21.80',
        '1.21.70',
        '1.21.60',
        '1.21.50',
        '1.21.40',
        '1.21.0',
        '1.20.80',
      ],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/entityreference/',
      notes: 'No formato 1.26.20, suporta minecraft:tags [\"namespace:tag\"], novas metas como behavior.follow_target_leader (substituindo follow_target_captain), minecraft:on_equipment_changed e minecraft:spawn_on_death.',
    },
    {
      id: 'entity-rp',
      domain: 'Resource Pack',
      title: 'Definição Visual de Entidade (Client)',
      formatVersion: '1.10.0',
      experimental: false,
      supportedVersions: ['1.10.0', '1.8.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/documents/minecraftentitymodeling',
      notes: 'Formato 1.10.0 é o padrão estável e independente para minecraft:client_entity conectando texturas, geometrias, animações e render_controllers.',
    },
    {
      id: 'block-bp',
      domain: 'Behavior Pack',
      title: 'Definição de Bloco Personalizado',
      formatVersion: '1.26.20',
      experimental: false,
      supportedVersions: [
        '1.26.20',
        '1.21.130',
        '1.21.120',
        '1.21.100',
        '1.21.80',
        '1.21.70',
        '1.21.60',
        '1.21.50',
        '1.21.40',
        '1.21.0',
        '1.20.80',
      ],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/blockreference/',
      notes: 'No formato 1.26.20, minecraft:tags usa lista [\"namespace:tag\"], minecraft:chest_obstruction e minecraft:block_entity são totalmente estáveis sem flags experimentais, além de destructible_by_mining e geometry.',
    },
    {
      id: 'item-bp',
      domain: 'Behavior Pack',
      title: 'Definição de Item Personalizado',
      formatVersion: '1.26.20',
      experimental: false,
      supportedVersions: [
        '1.26.20',
        '1.21.130',
        '1.21.120',
        '1.21.100',
        '1.21.80',
        '1.21.70',
        '1.21.60',
        '1.21.50',
        '1.21.40',
        '1.21.0',
        '1.20.80',
      ],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/itemreference/',
      notes: 'Usa minecraft:icon, minecraft:max_stack_size, minecraft:display_name, minecraft:custom_components e propriedades alimentares/equipáveis.',
    },
    {
      id: 'recipe-bp',
      domain: 'Behavior Pack',
      title: 'Receitas (Shaped / Shapeless / Furnace)',
      formatVersion: '1.20.10',
      experimental: false,
      supportedVersions: ['1.20.10', '1.21.0', '1.16.0', '1.12.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/recipesreference/',
      notes: 'Suporta minecraft:recipe_shaped, minecraft:recipe_shapeless e minecraft:recipe_furnace com desbloqueio automático de receita (unlock).',
    },
    {
      id: 'spawn-rules',
      domain: 'Behavior Pack',
      title: 'Regras de Geração Natural (Spawn Rules)',
      formatVersion: '1.8.0',
      experimental: false,
      supportedVersions: ['1.8.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/spawnrulesreference/',
      notes: 'Formato independente 1.8.0 para minecraft:spawn_rules com population_control e filtros de bioma/luz.',
    },
    {
      id: 'loot-tables',
      domain: 'Behavior Pack',
      title: 'Tabelas de Saque (Loot Tables)',
      formatVersion: 'N/A (sem format_version)',
      experimental: false,
      supportedVersions: ['pools'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/documents/loottablesoverhaul',
      notes: 'Arquivos de loot table utilizam objeto raiz { "pools": [...] } sem format_version obrigatório.',
    },
    {
      id: 'geometry',
      domain: 'Resource Pack',
      title: 'Geometria 3D (.geo.json)',
      formatVersion: '1.12.0',
      experimental: false,
      supportedVersions: ['1.12.0', '1.16.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.12.0',
      notes: 'Usa minecraft:geometry com description.identifier (geometry.*) e hierarquia de ossos (bones) e cubos (cubes) com UVs 16x16 ou superiores.',
    },
    {
      id: 'animation',
      domain: 'Resource Pack',
      title: 'Animações (.animation.json)',
      formatVersion: '1.8.0',
      experimental: false,
      supportedVersions: ['1.8.0', '1.10.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/animationsreference/',
      notes: 'Formato 1.8.0/1.10.0 com keyframes e expressões Molang (query.anim_time, math.sin) aplicadas por osso.',
    },
    {
      id: 'animation-controller',
      domain: 'Resource Pack / BP',
      title: 'Controladores de Animação',
      formatVersion: '1.10.0',
      experimental: false,
      supportedVersions: ['1.10.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/animationsreference/examples/animationcontroller',
      notes: 'Gerencia máquinas de estado com transições baseadas em queries Molang.',
    },
    {
      id: 'render-controller',
      domain: 'Resource Pack',
      title: 'Controladores de Renderização',
      formatVersion: '1.8.0',
      experimental: false,
      supportedVersions: ['1.8.0', '1.10.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/documents/rendercontrollers',
      notes: 'Define geometry, materials e textures mapeados ao client_entity.',
    },
    {
      id: 'particle',
      domain: 'Resource Pack',
      title: 'Sistemas de Partículas (.particle.json)',
      formatVersion: '1.10.0',
      experimental: false,
      supportedVersions: ['1.10.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/particlesreference/',
      notes: 'Define particle_effect com basic_render_parameters e curvas/componentes de emissão.',
    },
    {
      id: 'sounds',
      domain: 'Resource Pack',
      title: 'Definições de Som (sound_definitions.json)',
      formatVersion: '1.14.0',
      experimental: false,
      supportedVersions: ['1.14.0', '1.20.20'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/reference/content/soundsreference/',
      notes: 'Mapeia eventos de áudio para arquivos em sounds/... dentro do Resource Pack.',
    },
    {
      id: 'biome',
      domain: 'Behavior Pack',
      title: 'Biomas Personalizados',
      formatVersion: '1.21.60',
      experimental: false,
      supportedVersions: ['1.21.60', '1.20.60', '1.13.0'],
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/documents/biomes/biomesoverview',
      notes: 'Biomas modernos com componentes de climate, surface_parameters e geração de terreno.',
    },
  ],
  scriptModules: [
    {
      moduleName: '@minecraft/server',
      stableVersion: '1.18.0',
      betaAvailable: true,
      experimental: false,
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/minecraft-server',
      notes: 'Versão estável 2026 da Script API (@minecraft/server 1.18.0). Suporta world.afterEvents, custom components e dimension queries sem flags experimentais.',
    },
    {
      moduleName: '@minecraft/server-ui',
      stableVersion: '1.4.0',
      betaAvailable: true,
      experimental: false,
      docUrl: 'https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server-ui/minecraft-server-ui',
      notes: 'Interfaces modais nativas (ActionFormData, ModalFormData, MessageFormData) para servidores Bedrock.',
    },
  ],
  deprecatedPatterns: [
    {
      pattern: 'behavior.follow_target_captain',
      area: 'Entidades (IA)',
      replacement: 'behavior.follow_target_leader',
      reason: 'No formato 1.26.20+, follow_target_captain foi substituído pela nova IA follow_target_leader com filtros de líder e cooldown configuráveis.',
    },
    {
      pattern: 'tag:<nome> (em componentes de bloco)',
      area: 'Blocos',
      replacement: 'minecraft:tags: ["namespace:nome"]',
      reason: 'No formato 1.26.20+, tags isoladas como componentes de bloco foram consolidadas no componente oficial minecraft:tags.',
    },
    {
      pattern: 'minecraft:destroy_time',
      area: 'Blocos',
      replacement: 'minecraft:destructible_by_mining',
      reason: 'Substituído nos formatos de bloco modernos 1.21+ / 1.26.20.',
    },
    {
      pattern: 'minecraft:explosion_resistance',
      area: 'Blocos',
      replacement: 'minecraft:destructible_by_explosion',
      reason: 'Substituído nos formatos de bloco modernos 1.21+ / 1.26.20.',
    },
    {
      pattern: 'Holiday Creator Features',
      area: 'Experimental',
      replacement: 'Componentes estáveis 1.21+ / 1.26.20',
      reason: 'Recursos experimentais antigos foram totalmente removidos e estabilizados no Minecraft Bedrock.',
    },
    {
      pattern: 'gametest / mojang-minecraft',
      area: 'Script API',
      replacement: '@minecraft/server 1.18.0',
      reason: 'Namespace legado mojang-minecraft foi substituído permanentemente por @minecraft/server.',
    },
  ],
};
