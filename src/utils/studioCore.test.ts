import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createProjectFromTemplate } from './projectTemplates.ts';
import { applyAutoFixToFiles, generateAutoFixForIssue, validateProject } from './bedrockValidator.ts';
import {
  buildAndVerifyExportArchive,
  buildProjectFromImportedArchive,
  inspectAndExtractArchive,
} from './packager.ts';
import { isUnsafePath, normalizeProjectPath } from './pathUtils.ts';
import {
  createPixelGridPngBase64,
  isPngHeaderValid,
  base64ToUint8Array,
  parseHexColor,
} from './pngHelper.ts';
import { parseBedrockGeometry, collectAllUvRects } from './bedrockGeometry.ts';

test('TESTE 1: Criar projeto vazio e validar estrutura inicial', () => {
  const project = createProjectFromTemplate({
    name: 'Meu Addon Vazio',
    templateId: 'empty',
  });
  assert.equal(project.name, 'Meu Addon Vazio');
  assert.ok(project.files['project.json']);
  assert.ok(project.files['behavior_pack/manifest.json']);
  assert.ok(project.files['resource_pack/manifest.json']);
  assert.ok(project.files['behavior_pack/pack_icon.png']);

  const validation = validateProject(project);
  assert.equal(validation.structurallyValid, true);
  assert.equal(validation.schemaValidated, true);
  assert.equal(validation.testedInMinecraft, false);
  assert.equal(validation.issues.filter((i) => i.severity === 'error').length, 0);
});

test('TESTE 3: Gerar PNG binário real e validar assinatura PNG', () => {
  const rows = Array.from({ length: 16 }, () => 'ABABABABABABABAB');
  const b64 = createPixelGridPngBase64(16, { A: '#10B981', B: '#0F172A' }, rows);
  const bytes = base64ToUint8Array(b64);
  assert.equal(isPngHeaderValid(bytes), true);
  assert.ok(bytes.length > 100);
});

test('TESTE 4, 5 e 6: Inserir erro JSON/UUID, detectar no validador e aplicar correção automática', () => {
  const project = createProjectFromTemplate({
    name: 'Teste Validacao',
    templateId: 'block',
  });

  // Inserir erro de vírgula sobressalente e propriedade descontinuada
  const brokenJson = `{
    "format_version": "1.21.50",
    "minecraft:block": {
      "description": { "identifier": "teste:bloco" },
      "components": {
        "minecraft:destroy_time": 2.0,
      }
    }
  }`;
  project.files['behavior_pack/blocks/jade_brick.json'] = {
    path: 'behavior_pack/blocks/jade_brick.json',
    kind: 'text',
    content: brokenJson,
    mimeType: 'application/json',
    updatedAt: Date.now(),
    userModified: true,
  };

  let val = validateProject(project);
  assert.equal(val.schemaValidated, false);
  const jsonErr = val.issues.find((i) => i.category === 'json' && i.severity === 'error');
  assert.ok(jsonErr);
  assert.ok(jsonErr.autoFixId === 'fix-json-trailing-comma');

  // Aplicar correção de vírgula
  const fix1 = generateAutoFixForIssue(project, jsonErr);
  assert.ok(fix1);
  project.files = applyAutoFixToFiles(project.files, fix1);

  val = validateProject(project);
  assert.equal(val.schemaValidated, true);

  // Agora detectar propriedade descontinuada
  const deprecatedWarn = val.issues.find((i) => i.autoFixId === 'fix-deprecated-block');
  assert.ok(deprecatedWarn);
  const fix2 = generateAutoFixForIssue(project, deprecatedWarn);
  assert.ok(fix2);
  project.files = applyAutoFixToFiles(project.files, fix2);

  val = validateProject(project);
  assert.equal(
    val.issues.filter((i) => i.autoFixId === 'fix-deprecated-block').length,
    0,
  );
});

test('TESTE 7, 8, 9 e 10: Exportar MCPACK, MCADDON e ZIP, verificar estrutura interna e reimportar preservando arquivos', async () => {
  const project = createProjectFromTemplate({
    name: 'Golfinho Oceano',
    templateId: 'entity',
  });

  const bpPack = await buildAndVerifyExportArchive(project, 'mcpack-bp');
  assert.equal(bpPack.verified, true);
  assert.ok(bpPack.filename.endsWith('_bp.mcpack'));
  assert.ok(bpPack.entries.some((e) => e.path === 'manifest.json'));
  assert.ok(bpPack.entries.some((e) => e.path === 'entities/custom_guardian.json'));

  const rpPack = await buildAndVerifyExportArchive(project, 'mcpack-rp');
  assert.equal(rpPack.verified, true);
  assert.ok(rpPack.filename.endsWith('_rp.mcpack'));
  assert.ok(rpPack.entries.some((e) => e.path === 'textures/entity/custom_guardian.png'));

  const mcaddon = await buildAndVerifyExportArchive(project, 'mcaddon');
  assert.equal(mcaddon.verified, true);
  assert.ok(mcaddon.filename.endsWith('.mcaddon'));
  assert.ok(mcaddon.entries.some((e) => e.path.endsWith('_bp/manifest.json')));
  assert.ok(mcaddon.entries.some((e) => e.path.endsWith('_rp/manifest.json')));

  const srcZip = await buildAndVerifyExportArchive(project, 'zip');
  assert.equal(srcZip.verified, true);
  assert.ok(srcZip.entries.some((e) => e.path === 'project.json'));

  // Reimportar .mcaddon e verificar preservação dos arquivos
  const inspected = await inspectAndExtractArchive(mcaddon.bytes, mcaddon.filename);
  assert.equal(inspected.rejectedPaths.length, 0);
  const restored = buildProjectFromImportedArchive(inspected);
  assert.ok(restored.files['behavior_pack/manifest.json']);
  assert.ok(restored.files['resource_pack/manifest.json']);
  assert.ok(restored.files['resource_pack/textures/entity/custom_guardian.png']?.binaryBase64);
  const reVal = validateProject(restored);
  assert.equal(reVal.structurallyValid, true);
});

test('Segurança de caminhos: Rejeitar traversal e caminhos inválidos em importação', async () => {
  assert.equal(isUnsafePath('../etc/passwd'), true);
  assert.equal(isUnsafePath('/abs/path.json'), true);
  assert.equal(isUnsafePath('C:\\windows\\system32'), true);
  assert.equal(normalizeProjectPath('behavior_pack//entities/mob.json'), 'behavior_pack/entities/mob.json');

  const maliciousZip = new JSZip();
  maliciousZip.file('../escape.txt', 'bad');
  maliciousZip.file('behavior_pack/manifest.json', '{"format_version":2}');
  const bytes = await maliciousZip.generateAsync({ type: 'uint8array' });

  const inspected = await inspectAndExtractArchive(bytes, 'test.zip');
  assert.equal(inspected.rejectedPaths.length, 1);
  assert.ok(inspected.files['behavior_pack/manifest.json']);
});

test('Geometria Bedrock: Analisar JSON de geometria e extrair retângulos UV', () => {
  const project = createProjectFromTemplate({ name: 'Geo Test', templateId: 'entity' });
  const rawGeo = project.files['resource_pack/models/entity/custom_guardian.geo.json']?.content ?? '';
  const { model, error } = parseBedrockGeometry(rawGeo);
  assert.equal(error, undefined);
  assert.ok(model);
  const rects = collectAllUvRects(model['minecraft:geometry'][0].bones);
  assert.ok(rects.length >= 6);
});

test('Compatibilidade Bedrock 2026: Versão padrão 1.26.20, min_engine_version [1, 26, 20] e suporte a 1.26.x', () => {
  const project = createProjectFromTemplate({
    name: 'Addon 2026',
    templateId: 'empty',
  });
  assert.equal(project.targetMinecraftVersion, '1.26.20');

  const bpManifest = JSON.parse(project.files['behavior_pack/manifest.json']?.content || '{}');
  assert.equal(bpManifest.format_version, 2);
  assert.deepEqual(bpManifest.header.min_engine_version, [1, 26, 20]);

  const rpManifest = JSON.parse(project.files['resource_pack/manifest.json']?.content || '{}');
  assert.equal(rpManifest.format_version, 2);
  assert.deepEqual(rpManifest.header.min_engine_version, [1, 26, 20]);

  const validation = validateProject(project);
  assert.equal(validation.structurallyValid, true);
  assert.equal(validation.issues.filter((i) => i.severity === 'error').length, 0);

  // Teste com versão específica 1.26.20
  const project2620 = createProjectFromTemplate({
    name: 'Addon 1.26.20',
    templateId: 'empty',
    targetMinecraftVersion: '1.26.20',
  });
  assert.equal(project2620.targetMinecraftVersion, '1.26.20');
  const bpManifest2620 = JSON.parse(project2620.files['behavior_pack/manifest.json']?.content || '{}');
  assert.deepEqual(bpManifest2620.header.min_engine_version, [1, 26, 20]);
  const validation2620 = validateProject(project2620);
  assert.equal(validation2620.structurallyValid, true);
  assert.equal(validation2620.issues.filter((i) => i.severity === 'error').length, 0);
});

test('Validador JS estático: suporta regex literals e template literals aninhados sem falsos positivos', () => {
  const project = createProjectFromTemplate({ name: 'Script Check', templateId: 'empty' });
  project.files['behavior_pack/scripts/main.js'] = {
    path: 'behavior_pack/scripts/main.js',
    kind: 'text',
    mimeType: 'application/javascript',
    content: [
      'const pattern = /\\{["\']([a-z/]+)\\}/g;',
      'const division = (10 + 2) / 3;',
      'const label = `status: ${division > 2 ? `ok-${pattern.source}` : "low"}`;',
      'export function run(x) { return `${label}:${x / 2}`; }',
    ].join('\n'),
    updatedAt: Date.now(),
    userModified: true,
  };
  const result = validateProject(project);
  assert.equal(
    result.issues.filter((i) => i.category === 'scripts' && i.severity === 'error').length,
    0,
  );
});

test('Validador JSON: verifica recipes, loot_tables, spawn_rules, animations e animation_controllers', () => {
  const project = createProjectFromTemplate({ name: 'Extra Schemas', templateId: 'empty' });
  project.files['behavior_pack/recipes/broken_recipe.json'] = {
    path: 'behavior_pack/recipes/broken_recipe.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({ format_version: '1.20.0' }),
    updatedAt: Date.now(),
    userModified: true,
  };
  project.files['behavior_pack/loot_tables/broken_loot.json'] = {
    path: 'behavior_pack/loot_tables/broken_loot.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({}),
    updatedAt: Date.now(),
    userModified: true,
  };
  project.files['behavior_pack/spawn_rules/broken_spawn.json'] = {
    path: 'behavior_pack/spawn_rules/broken_spawn.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({ format_version: '1.8.0' }),
    updatedAt: Date.now(),
    userModified: true,
  };
  project.files['resource_pack/animations/broken_anim.json'] = {
    path: 'resource_pack/animations/broken_anim.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({ format_version: '1.8.0' }),
    updatedAt: Date.now(),
    userModified: true,
  };
  project.files['resource_pack/animation_controllers/broken_ac.json'] = {
    path: 'resource_pack/animation_controllers/broken_ac.json',
    kind: 'text',
    mimeType: 'application/json',
    content: JSON.stringify({ format_version: '1.10.0' }),
    updatedAt: Date.now(),
    userModified: true,
  };

  const result = validateProject(project);
  const paths = new Set(result.issues.filter((i) => i.severity === 'error').map((i) => i.filePath));
  assert.ok(paths.has('behavior_pack/recipes/broken_recipe.json'));
  assert.ok(paths.has('behavior_pack/loot_tables/broken_loot.json'));
  assert.ok(paths.has('behavior_pack/spawn_rules/broken_spawn.json'));
  assert.ok(paths.has('resource_pack/animations/broken_anim.json'));
  assert.ok(paths.has('resource_pack/animation_controllers/broken_ac.json'));
});

test('PNG helper: parseHexColor preserva alfa 00 e evita NaN em alfa inválido', () => {
  assert.deepEqual(parseHexColor('#11223300'), [0x11, 0x22, 0x33, 0]);
  assert.deepEqual(parseHexColor('#112233ZZ'), [0x11, 0x22, 0x33, 255]);
});


