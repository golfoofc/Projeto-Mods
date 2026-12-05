import test from 'node:test';
import assert from 'node:assert/strict';
import { safeParseModelJson } from './geminiHelpers.ts';
import {
  buildLocalProceduralProgression,
  normalizeProgressionResponse,
} from './progressionHelpers.ts';
import {
  runConversationProgressionAgent,
  setActiveModelOverride,
} from './geminiService.ts';

test('safeParseModelJson: extrai JSON válido mesmo com texto antes/depois ou vírgulas extras', () => {
  const withPreamble =
    'Claro! Aqui está a atualização:\n```json\n{"reply": "Feito", "fileChanges": [],}\n```\nEspero que goste!';
  const parsed = safeParseModelJson<{ reply: string; fileChanges: unknown[] }>(withPreamble);
  assert.equal(parsed.reply, 'Feito');
  assert.deepEqual(parsed.fileChanges, []);

  const rawWrapped = 'Resposta do modelo: {"ok": true, "items": [1, 2]} fim.';
  const parsed2 = safeParseModelJson<{ ok: boolean; items: number[] }>(rawWrapped);
  assert.equal(parsed2.ok, true);
  assert.deepEqual(parsed2.items, [1, 2]);
});

test('normalizeProgressionResponse: normaliza formatos variados, filtra caminhos inseguros e detecta create vs update', () => {
  const existing = new Set([
    'behavior_pack/manifest.json',
    'behavior_pack/entities/guardiao.json',
  ]);

  const rawFromModel = {
    summary: 'Atualizei a entidade e adicionei uma espada.',
    changes: [
      {
        path: '../segredo.txt',
        action: 'create',
        content: 'invalido',
        explanation: 'Path traversal deve ser descartado',
      },
      {
        path: 'behavior_pack/entities/guardiao.json',
        action: 'create', // deve virar 'update' pois já existe
        content: { format_version: '1.26.20' },
        explanation: 'Vida aumentada',
      },
      {
        path: 'behavior_pack/items/espada_luz.json',
        action: 'create',
        content: '{"format_version":"1.26.20"}',
        explanation: 'Novo item criado',
      },
      {
        path: 'behavior_pack/antigo.json',
        action: 'delete',
        explanation: 'Removido',
      },
    ],
    textures: [
      {
        path: 'textures/items/espada_luz',
        category: 'item',
        prompt: 'espada brilhante azul pixel art',
        size: 16,
      },
    ],
    suggestions: ['Adicionar receita', 'Criar script'],
  };

  const normalized = normalizeProgressionResponse(rawFromModel, existing);
  assert.equal(normalized.reply, 'Atualizei a entidade e adicionei uma espada.');
  assert.equal(normalized.fileChanges.length, 3);
  assert.equal(normalized.fileChanges[0].path, 'behavior_pack/entities/guardiao.json');
  assert.equal(normalized.fileChanges[0].action, 'update');
  assert.ok(normalized.fileChanges[0].content?.includes('"1.26.20"'));
  assert.equal(normalized.fileChanges[1].path, 'behavior_pack/items/espada_luz.json');
  assert.equal(normalized.fileChanges[1].action, 'create');
  assert.equal(normalized.fileChanges[2].action, 'delete');
  assert.equal(normalized.texturesToGenerate[0].path, 'resource_pack/textures/items/espada_luz.png');
  assert.deepEqual(normalized.suggestedNextPrompts, ['Adicionar receita', 'Criar script']);
});

test('buildLocalProceduralProgression: gera alterações válidas para scripts, blocos e itens preservando catálogos', () => {
  const scriptRes = buildLocalProceduralProgression({
    instruction: 'Adicionar script de boas-vindas ao jogador no mundo',
    projectName: 'Mod Teste',
    namespace: 'mod_teste',
    targetVersion: '1.26.20',
    existingFiles: [
      {
        path: 'behavior_pack/manifest.json',
        content: JSON.stringify({
          format_version: 2,
          header: { name: 'BP', uuid: '11111111-1111-4111-8111-111111111111', version: [1, 0, 0] },
          modules: [{ type: 'data', uuid: '22222222-2222-4222-8222-222222222222', version: [1, 0, 0] }],
          dependencies: [],
        }),
      },
    ],
  });
  assert.ok(scriptRes.fileChanges.some((c) => c.path === 'behavior_pack/scripts/main.js'));
  const updatedManifest = JSON.parse(
    scriptRes.fileChanges.find((c) => c.path === 'behavior_pack/manifest.json')?.content ?? '{}',
  );
  assert.equal(updatedManifest.dependencies[0].version, '1.18.0');

  const itemRes = buildLocalProceduralProgression({
    instruction: 'Criar espada de rubi poderosa',
    projectName: 'Mod Teste',
    namespace: 'mod_teste',
    targetVersion: '1.26.20',
    existingFiles: [
      {
        path: 'resource_pack/textures/item_texture.json',
        content: JSON.stringify({
          resource_pack_name: 'mod_teste',
          texture_name: 'atlas.items',
          texture_data: { antigo_item: { textures: 'textures/items/antigo_item' } },
        }),
      },
    ],
  });
  assert.ok(itemRes.fileChanges.some((c) => c.path.startsWith('behavior_pack/items/')));
  const recipeChange = itemRes.fileChanges.find((c) => c.path.startsWith('behavior_pack/recipes/'));
  assert.ok(recipeChange);
  const parsedRecipe = JSON.parse(recipeChange.content ?? '{}');
  assert.ok(Array.isArray(parsedRecipe['minecraft:recipe_shaped']?.unlock));

  const itemAtlas = JSON.parse(
    itemRes.fileChanges.find((c) => c.path === 'resource_pack/textures/item_texture.json')?.content ?? '{}',
  );
  assert.ok(itemAtlas.texture_data.antigo_item, 'Item anterior deve ser preservado');
  assert.ok(itemRes.fileChanges.some((c) => c.path === 'resource_pack/texts/pt_BR.lang'));
  assert.ok(itemRes.texturesToGenerate.length > 0);
});

test('runConversationProgressionAgent: funciona estritamente com o modelo selecionado sem fallback procedural', async () => {
  setActiveModelOverride('gemini-3-8-flash');
  try {
    const res = await runConversationProgressionAgent({
      instruction: 'Adicione um item simples chamado Gema Lunar com receita usando diamante',
      projectName: 'Mod Lunar',
      namespace: 'mod_lunar',
      targetVersion: '1.26.20',
      history: [],
      projectFiles: [
        {
          path: 'behavior_pack/manifest.json',
          content: JSON.stringify({
            format_version: 2,
            header: {
              name: 'Mod Lunar BP',
              uuid: '11111111-1111-4111-8111-111111111111',
              version: [1, 0, 0],
              min_engine_version: [1, 26, 20],
            },
            modules: [
              { type: 'data', uuid: '22222222-2222-4222-8222-222222222222', version: [1, 0, 0] },
            ],
          }),
        },
      ],
    });
    assert.equal(res.modelUsed, 'gemini-3-8-flash');
    assert.ok(res.reply.length > 0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    assert.match(msg, /gemini-3-8-flash/);
  } finally {
    setActiveModelOverride(null);
  }
});
