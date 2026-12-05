import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import type { BedrockGeometryModel, ProjectTemplateId } from '../types/addon.ts';
import {
  buildProjectFilesRecord,
  isPlaceholderProjectName,
  mergeAddonProjectFiles,
  mergeCatalogContent,
  repairAndLinkAddonFiles,
  sanitizeAndPackBedrockGeometry,
  syncProjectMetadataToFiles,
} from './bedrockAddonRepair.ts';
import { collectAllUvRects } from './bedrockGeometry.ts';
import { applyAutoFixToFiles, generateAutoFixForIssue, validateProject } from './bedrockValidator.ts';
import { inferSceneryTheme, selectImportantShowcaseSubject } from './packIconRenderer.ts';
import { buildAndVerifyExportArchive } from './packager.ts';
import { createProjectFromTemplate } from './projectTemplates.ts';

test('sanitizeAndPackBedrockGeometry: remove pais inválidos/cíclicos, corrige NaN e reempacota UVs fora dos limites', () => {
  const brokenGeo = {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier: 'invalid_geo_name',
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 1,
          visible_bounds_height: 1,
          visible_bounds_offset: [0, 0, 0] as [number, number, number],
        },
        bones: [
          {
            name: 'body',
            parent: 'inexistente',
            pivot: [Number.NaN, 8, 0] as [number, number, number],
            cubes: [{ origin: [-6, 4, -8], size: [12, 10, 16], uv: [-10, 58] as [number, number] }],
          },
          {
            name: 'cycle_a',
            parent: 'cycle_b',
            pivot: [0, 12, 0] as [number, number, number],
            cubes: [{ origin: [-4, 12, -4], size: [8, 8, 8], uv: [55, 55] as [number, number] }],
          },
          {
            name: 'cycle_b',
            parent: 'cycle_a',
            pivot: [0, 16, 0] as [number, number, number],
            cubes: [{ origin: [-2, 18, -2], size: [4, 4, 4], uv: [0, 0] as [number, number] }],
          },
        ],
      },
    ],
  } satisfies BedrockGeometryModel;

  const fixed = sanitizeAndPackBedrockGeometry(brokenGeo, {
    fallbackIdentifier: 'geometry.teste_criatura',
  });

  const entry = fixed['minecraft:geometry'][0];
  assert.equal(entry.description.identifier, 'geometry.teste_criatura');
  assert.ok((entry.description.visible_bounds_width ?? 0) >= 1);
  assert.ok((entry.description.visible_bounds_height ?? 0) >= 1);

  const body = entry.bones.find((b) => b.name === 'body');
  assert.ok(body);
  assert.equal(body.parent, undefined);
  assert.equal(Number.isFinite(body.pivot[0]), true);

  // Ciclo deve ser quebrado
  const cycleA = entry.bones.find((b) => b.name === 'cycle_a');
  const cycleB = entry.bones.find((b) => b.name === 'cycle_b');
  assert.ok(cycleA && cycleB);
  assert.ok(!cycleA.parent || !cycleB.parent);

  // Todos os retângulos UV devem caber dentro de texture_width x texture_height
  const rects = collectAllUvRects(entry.bones);
  for (const r of rects) {
    assert.ok(r.x >= 0 && r.y >= 0, `UV negativo em ${r.boneName}`);
    assert.ok(
      r.x + r.w <= entry.description.texture_width,
      `UV X estourou em ${r.boneName}: ${r.x + r.w} > ${entry.description.texture_width}`,
    );
    assert.ok(
      r.y + r.h <= entry.description.texture_height,
      `UV Y estourou em ${r.boneName}: ${r.y + r.h} > ${entry.description.texture_height}`,
    );
  }
});

test('repairAndLinkAddonFiles: repara entidades, blocos, itens, receitas, manifests e gera arquivos ausentes', () => {
  const sameUuid = '11111111-1111-4111-8111-111111111111';
  const repaired = repairAndLinkAddonFiles({
    addonName: 'Teste Marinho',
    description: 'Pacote completo de teste',
    namespace: 'teste_marinho',
    targetVersion: '1.26.20',
    binaryPaths: [
      'resource_pack/textures/entity/golfinho_azul.png',
      'resource_pack/textures/blocks/coral_luminoso.png',
      'resource_pack/textures/items/tridente_coral.png',
      'resource_pack/pack_icon.png',
      'behavior_pack/pack_icon.png',
    ],
    files: [
      {
        path: 'behavior_pack/manifest.json',
        content: JSON.stringify({
          format_version: 2,
          header: { name: 'BP', uuid: sameUuid, version: [1, 0, 0] },
          modules: [{ type: 'data', uuid: sameUuid, version: [1, 0, 0] }],
        }),
      },
      {
        path: 'resource_pack/manifest.json',
        content: JSON.stringify({
          format_version: 2,
          header: { name: 'RP', uuid: sameUuid, version: [1, 0, 0] },
          modules: [{ type: 'resources', uuid: sameUuid, version: [1, 0, 0] }],
        }),
      },
      {
        path: 'resource_pack/models/entity/golfinho_azul.geo.json',
        content: JSON.stringify({
          format_version: '1.12.0',
          'minecraft:geometry': [
            {
              description: { identifier: 'geometry.teste_marinho_golfinho_azul', texture_width: 64, texture_height: 64 },
              bones: [{ name: 'body', pivot: [0, 6, 0], cubes: [{ origin: [-4, 2, -6], size: [8, 6, 12], uv: [0, 0] }] }],
            },
          ],
        }),
      },
      {
        path: 'behavior_pack/entities/golfinho_azul.json',
        content: JSON.stringify({
          format_version: '1.26.20',
          'minecraft:entity': {
            description: { identifier: 'golfinho_azul' },
            components: {
              'minecraft:behavior.follow_target_captain': { priority: 2 },
            },
          },
        }),
      },
      {
        path: 'behavior_pack/blocks/coral_luminoso.json',
        content: JSON.stringify({
          format_version: '1.26.20',
          'minecraft:block': {
            description: { identifier: 'coral_luminoso' },
            components: {
              'minecraft:destroy_time': 2.0,
              'minecraft:explosion_resistance': 5.0,
              'minecraft:unit_cube': {},
              'tag:metal': {},
            },
          },
        }),
      },
      {
        path: 'behavior_pack/items/tridente_coral.json',
        content: JSON.stringify({
          format_version: '1.26.20',
          'minecraft:item': {
            description: { identifier: 'tridente_coral' },
            components: {
              'minecraft:icon': { textures: { default: 'resource_pack/textures/items/tridente_coral.png' } },
            },
          },
        }),
      },
      {
        path: 'behavior_pack/recipes/tridente_coral.json',
        content: JSON.stringify({
          format_version: '1.20.10',
          'minecraft:recipe_shaped': {
            description: { identifier: 'tridente_coral_recipe' },
            tags: ['crafting_table'],
            pattern: [' # ', ' S ', ' S '],
            key: { '#': { item: 'minecraft:prismarine_shard' }, S: { item: 'minecraft:stick' } },
            result: { item: 'teste_marinho:tridente_coral' },
          },
        }),
      },
    ],
  });

  const byPath = new Map(repaired.map((f) => [f.path, f.content]));

  // Entidade BP tem collision_box e comportamento migrado
  const bpEnt = JSON.parse(byPath.get('behavior_pack/entities/golfinho_azul.json')!);
  assert.equal(bpEnt['minecraft:entity'].description.identifier, 'teste_marinho:golfinho_azul');
  assert.ok(bpEnt['minecraft:entity'].components['minecraft:collision_box']);
  assert.ok(bpEnt['minecraft:entity'].components['minecraft:behavior.follow_target_leader']);
  assert.equal(bpEnt['minecraft:entity'].components['minecraft:behavior.follow_target_captain'], undefined);

  // client_entity e render_controller sintetizados e vinculados
  const rpEnt = JSON.parse(byPath.get('resource_pack/entity/golfinho_azul.entity.json')!);
  assert.equal(rpEnt.format_version, '1.10.0');
  assert.equal(rpEnt['minecraft:client_entity'].description.identifier, 'teste_marinho:golfinho_azul');
  assert.equal(rpEnt['minecraft:client_entity'].description.textures.default, 'textures/entity/golfinho_azul');
  assert.equal(rpEnt['minecraft:client_entity'].description.geometry.default, 'geometry.teste_marinho_golfinho_azul');
  assert.ok(byPath.has('resource_pack/render_controllers/golfinho_azul.render_controllers.json'));

  // Bloco migrado e registrado em terrain_texture.json
  const blk = JSON.parse(byPath.get('behavior_pack/blocks/coral_luminoso.json')!);
  assert.ok(blk['minecraft:block'].components['minecraft:destructible_by_mining']);
  assert.ok(blk['minecraft:block'].components['minecraft:destructible_by_explosion']);
  assert.deepEqual(blk['minecraft:block'].components['minecraft:tags'], ['teste_marinho:metal']);
  const terrain = JSON.parse(byPath.get('resource_pack/textures/terrain_texture.json')!);
  assert.ok(Object.keys(terrain.texture_data).length > 0);

  // Item limpo e registrado em item_texture.json
  const itemTex = JSON.parse(byPath.get('resource_pack/textures/item_texture.json')!);
  assert.equal(itemTex.texture_data.tridente_coral.textures, 'textures/items/tridente_coral');

  // Receita recebeu unlock automático
  const recipe = JSON.parse(byPath.get('behavior_pack/recipes/tridente_coral.json')!);
  assert.ok(Array.isArray(recipe['minecraft:recipe_shaped'].unlock));
  assert.ok(recipe['minecraft:recipe_shaped'].unlock.length > 0);

  // Traduções & languages.json presentes
  assert.ok(byPath.has('resource_pack/texts/languages.json'));
  assert.ok(byPath.get('resource_pack/texts/pt_BR.lang')?.includes('entity.teste_marinho:golfinho_azul.name='));

  // Validação completa sem erros
  const filesRecord = buildProjectFilesRecord(repaired);
  for (const binPath of [
    'resource_pack/textures/entity/golfinho_azul.png',
    'resource_pack/textures/blocks/coral_luminoso.png',
    'resource_pack/textures/items/tridente_coral.png',
    'resource_pack/pack_icon.png',
    'behavior_pack/pack_icon.png',
  ]) {
    filesRecord[binPath] = {
      path: binPath,
      kind: 'binary',
      // Minimal valid 8-byte PNG signature + dummy bytes for structural check
      binaryBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      mimeType: 'image/png',
      updatedAt: Date.now(),
    };
  }

  const project = createProjectFromTemplate({ name: 'Teste Marinho', templateId: 'empty' });
  project.files = filesRecord;
  const val = validateProject(project);
  const errors = val.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `Erros inesperados: ${errors.map((e) => e.message).join('; ')}`);
});

test('mergeAddonProjectFiles: preserva entradas existentes em catálogos, langs e UUIDs de manifestos', () => {
  const baseProj = createProjectFromTemplate({ name: 'Base', templateId: 'block', namespace: 'meu_mod' });
  const originalBpUuid = JSON.parse(baseProj.files['behavior_pack/manifest.json'].content!).header.uuid;

  const incoming = buildProjectFilesRecord([
    {
      path: 'resource_pack/textures/terrain_texture.json',
      content: JSON.stringify({
        resource_pack_name: 'meu_mod',
        texture_name: 'atlas.terrain',
        texture_data: { meu_mod_novo_bloco: { textures: 'resource_pack/textures/blocks/novo_bloco.png' } },
      }),
    },
    {
      path: 'resource_pack/texts/pt_BR.lang',
      content: 'tile.meu_mod:novo_bloco.name=Novo Bloco\n',
    },
    {
      path: 'behavior_pack/manifest.json',
      content: JSON.stringify({
        format_version: 2,
        header: { name: 'BP Novo', uuid: '99999999-9999-4999-8999-999999999999', version: [1, 0, 0] },
        modules: [{ type: 'data', uuid: '88888888-8888-4888-8888-888888888888', version: [1, 0, 0] }],
      }),
    },
  ]);

  const merged = mergeAddonProjectFiles(baseProj.files, incoming);
  const terrain = JSON.parse(merged['resource_pack/textures/terrain_texture.json'].content!);
  assert.ok(terrain.texture_data.meu_mod_jade_brick, 'Bloco original do template deve ser preservado');
  assert.equal(terrain.texture_data.meu_mod_novo_bloco.textures, 'textures/blocks/novo_bloco');

  const pt = merged['resource_pack/texts/pt_BR.lang'].content!;
  assert.ok(pt.includes('pack.name='));
  assert.ok(pt.includes('tile.meu_mod:novo_bloco.name=Novo Bloco'));

  const bpManifest = JSON.parse(merged['behavior_pack/manifest.json'].content!);
  assert.equal(bpManifest.header.uuid, originalBpUuid);

  const mergedLangs = JSON.parse(
    mergeCatalogContent(
      'resource_pack/texts/languages.json',
      '["en_US"]',
      '["pt_BR"]',
    ),
  );
  assert.deepEqual(mergedLangs, ['en_US', 'pt_BR']);
});

test('Validador + AutoFix: detecta e corrige collision_box, unlock de receita, UV fora da textura, caminhos RP e languages.json', () => {
  const project = createProjectFromTemplate({ name: 'Test Fix', templateId: 'entity' });
  delete project.files['resource_pack/texts/languages.json'];

  const bpEnt = JSON.parse(project.files['behavior_pack/entities/custom_guardian.json'].content!);
  delete bpEnt['minecraft:entity'].components['minecraft:collision_box'];
  project.files['behavior_pack/entities/custom_guardian.json'].content = JSON.stringify(bpEnt, null, 2);

  const rpEnt = JSON.parse(project.files['resource_pack/entity/custom_guardian.entity.json'].content!);
  rpEnt['minecraft:client_entity'].description.textures.default = 'resource_pack/textures/entity/custom_guardian.png';
  project.files['resource_pack/entity/custom_guardian.entity.json'].content = JSON.stringify(rpEnt, null, 2);

  const geo = JSON.parse(project.files['resource_pack/models/entity/custom_guardian.geo.json'].content!);
  const boneWithCube = geo['minecraft:geometry'][0].bones.find((b: { cubes?: unknown[] }) => Array.isArray(b.cubes) && b.cubes.length > 0);
  boneWithCube.cubes[0].uv = [200, 200];
  project.files['resource_pack/models/entity/custom_guardian.geo.json'].content = JSON.stringify(geo, null, 2);

  project.files['behavior_pack/recipes/test_recipe.json'] = {
    path: 'behavior_pack/recipes/test_recipe.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({
      format_version: '1.20.10',
      'minecraft:recipe_shaped': {
        description: { identifier: 'studio_addon:test_recipe' },
        tags: ['crafting_table'],
        pattern: ['#'],
        key: { '#': { item: 'minecraft:diamond' } },
        result: { item: 'minecraft:emerald' },
      },
    }),
    updatedAt: Date.now(),
  };

  let val = validateProject(project);
  const autoFixIds = new Set(val.issues.map((i) => i.autoFixId).filter(Boolean));
  assert.ok(autoFixIds.has('fix-entity-collision-box'));
  assert.ok(autoFixIds.has('fix-rp-texture-paths'));
  assert.ok(autoFixIds.has('fix-geo-uv-bounds'));
  assert.ok(autoFixIds.has('fix-recipe-unlock'));
  assert.ok(autoFixIds.has('fix-missing-languages-json'));

  for (const fixId of [
    'fix-entity-collision-box',
    'fix-rp-texture-paths',
    'fix-geo-uv-bounds',
    'fix-recipe-unlock',
    'fix-missing-languages-json',
  ]) {
    const issue = val.issues.find((i) => i.autoFixId === fixId);
    assert.ok(issue, `Issue não encontrada para ${fixId}`);
    const proposal = generateAutoFixForIssue(project, issue);
    assert.ok(proposal, `AutoFix nulo para ${fixId}`);
    project.files = applyAutoFixToFiles(project.files, proposal);
  }

  val = validateProject(project);
  assert.equal(val.issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(project.files['resource_pack/texts/languages.json']);
});

test('Todos os templates internos passam na validação com 0 erros', () => {
  const templates: ProjectTemplateId[] = [
    'empty',
    'entity',
    'block',
    'item',
    'biome',
    'structure',
    'recipe',
    'complete-addon',
  ];

  for (const tpl of templates) {
    const project = createProjectFromTemplate({
      name: `Tpl ${tpl}`,
      templateId: tpl,
      targetMinecraftVersion: '1.26.20',
    });
    const res = validateProject(project);
    const errors = res.issues.filter((i) => i.severity === 'error');
    assert.equal(
      errors.length,
      0,
      `Template "${tpl}" falhou na validação: ${errors.map((e) => e.message).join(' | ')}`,
    );
  }
});

test('syncProjectMetadataToFiles e repairAndLinkAddonFiles eliminam nome residual Guardião Inicial preservando UUIDs e traduções', () => {
  assert.equal(isPlaceholderProjectName('Guardião Inicial'), true);
  assert.equal(isPlaceholderProjectName('Guardião Inicial BP'), true);
  assert.equal(isPlaceholderProjectName('Projeto IA'), true);
  assert.equal(isPlaceholderProjectName('Dragão Rubi'), false);

  const staleStarter = createProjectFromTemplate({
    name: 'Guardião Inicial',
    namespace: 'guardiao_inicial',
    templateId: 'entity',
  });
  const originalBpUuid = JSON.parse(staleStarter.files['behavior_pack/manifest.json'].content!).header.uuid;

  const synced = syncProjectMetadataToFiles(
    staleStarter.files,
    {
      id: staleStarter.id,
      name: 'Dragão Rubi',
      description: 'Dragão épico de fogo',
      namespace: 'dragao_rubi',
      targetMinecraftVersion: staleStarter.targetMinecraftVersion,
    },
    { forceHeaderName: true },
  );

  const bpMan = JSON.parse(synced['behavior_pack/manifest.json'].content!);
  const rpMan = JSON.parse(synced['resource_pack/manifest.json'].content!);
  const projJson = JSON.parse(synced['project.json'].content!);
  assert.equal(bpMan.header.name, 'Dragão Rubi BP');
  assert.equal(bpMan.header.uuid, originalBpUuid);
  assert.equal(rpMan.header.name, 'Dragão Rubi RP');
  assert.equal(projJson.name, 'Dragão Rubi');
  assert.equal(projJson.namespace, 'dragao_rubi');
  assert.ok(synced['resource_pack/texts/pt_BR.lang'].content?.includes('pack.name=Dragão Rubi\n'));
  assert.ok(synced['resource_pack/texts/pt_BR.lang'].content?.includes('entity.guardiao_inicial:custom_guardian.name='));

  const repaired = repairAndLinkAddonFiles({
    addonName: 'Tubarão Abissal',
    description: 'Tubarão bioluminescente',
    namespace: 'tubarao_abissal',
    targetVersion: '1.26.20',
    existingFiles: Object.values(staleStarter.files)
      .filter((f) => f.kind === 'text' && typeof f.content === 'string')
      .map((f) => ({ path: f.path, content: f.content ?? '' })),
    files: [
      {
        path: 'behavior_pack/entities/tubarao_abissal.json',
        content: JSON.stringify({
          format_version: '1.26.20',
          'minecraft:entity': {
            description: { identifier: 'tubarao_abissal:tubarao_abissal' },
            components: {},
          },
        }),
      },
    ],
  });
  const byPath = new Map(repaired.map((f) => [f.path, f.content]));
  const repairedBp = JSON.parse(byPath.get('behavior_pack/manifest.json')!);
  assert.equal(repairedBp.header.name, 'Tubarão Abissal BP');
  assert.ok(byPath.get('resource_pack/texts/pt_BR.lang')?.includes('pack.name=Tubarão Abissal\n'));
});

test('buildAndVerifyExportArchive grava nome real do projeto nos manifests e .lang ao exportar .mcaddon e .mcpack-bp', async () => {
  const proj = createProjectFromTemplate({
    name: 'Guardião Inicial',
    namespace: 'guardiao_inicial',
    templateId: 'entity',
  });
  // Simula projeto renomeado antes do sync em disco
  proj.name = 'Espada Solar';
  proj.description = 'Lâmina solar lendária';
  proj.namespace = 'espada_solar';

  const mcaddon = await buildAndVerifyExportArchive(proj, 'mcaddon');
  assert.equal(mcaddon.filename, 'espada_solar.mcaddon');
  const zipAddon = await JSZip.loadAsync(mcaddon.bytes);
  const bpManifestRaw = await zipAddon.file('espada_solar_bp/manifest.json')?.async('string');
  const rpLangRaw = await zipAddon.file('espada_solar_rp/texts/pt_BR.lang')?.async('string');
  assert.ok(bpManifestRaw && JSON.parse(bpManifestRaw).header.name === 'Espada Solar BP');
  assert.ok(rpLangRaw && rpLangRaw.includes('pack.name=Espada Solar\n'));

  const mcpackBp = await buildAndVerifyExportArchive(proj, 'mcpack-bp');
  assert.equal(mcpackBp.filename, 'espada_solar_bp.mcpack');
  const zipBp = await JSZip.loadAsync(mcpackBp.bytes);
  const rootBpManifestRaw = await zipBp.file('manifest.json')?.async('string');
  assert.ok(rootBpManifestRaw && JSON.parse(rootBpManifestRaw).header.name === 'Espada Solar BP');
});

test('selectImportantShowcaseSubject e inferSceneryTheme priorizam destaque 3D e cenário temático do mod', () => {
  const proj = createProjectFromTemplate({
    name: 'Rei dos Mares',
    namespace: 'rei_mares',
    templateId: 'entity',
  });
  const subject = selectImportantShowcaseSubject(proj.files);
  assert.ok(subject);
  assert.equal(subject.subjectType, 'entity');
  assert.ok(subject.geoModel);
  assert.equal(subject.texturePath, 'resource_pack/textures/entity/custom_guardian.png');

  assert.equal(
    inferSceneryTheme({ addonName: 'Golfinho Oceânico', prompt: 'criatura do mar com coral' }),
    'ocean',
  );
  assert.equal(
    inferSceneryTheme({ addonName: 'Dragão do Nether', prompt: 'fogo e magma' }),
    'nether_fire',
  );
  assert.equal(
    inferSceneryTheme({ preferredScenery: 'end_void', addonName: 'Qualquer' }),
    'end_void',
  );
});

