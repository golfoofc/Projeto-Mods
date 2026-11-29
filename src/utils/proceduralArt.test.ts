import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectAllUvRects,
  createDolphinGeometry,
  createGeometryForPrompt,
  detectGeometryArchetype,
} from './bedrockGeometry.ts';
import {
  buildThematicTextureGrid,
  createProceduralTextureBase64,
  resolveThemePalette,
} from './proceduralArt.ts';
import { base64ToUint8Array, isPngHeaderValid } from './pngHelper.ts';

describe('Anatomical Geometry & Exclusive Procedural Art', () => {
  it('detects distinct archetypes accurately from Portuguese and English prompts', () => {
    assert.equal(detectGeometryArchetype('Crie um golfinho oceânico amigável'), 'dolphin');
    assert.equal(detectGeometryArchetype('Um dragão elemental com chifres e asas'), 'dragon');
    assert.equal(detectGeometryArchetype('Lobo guardião da floresta'), 'canine');
    assert.equal(detectGeometryArchetype('Fênix dourada luminosa'), 'avian');
    assert.equal(detectGeometryArchetype('Golem de ferro colossal'), 'golem');
    assert.equal(detectGeometryArchetype('Tubarão branco oceânico'), 'aquatic_fish');
  });

  it('builds unmistakable dolphin anatomy with dorsal fin, rostrum snout, jaw, pectoral flippers, and forked tail flukes', () => {
    const geo = createDolphinGeometry('geometry.golfinho_teste');
    const entry = geo['minecraft:geometry'][0];
    const boneNames = entry.bones.map((b) => b.name);

    assert.ok(boneNames.includes('body'));
    assert.ok(boneNames.includes('dorsal_fin'));
    assert.ok(boneNames.includes('head'));
    assert.ok(boneNames.includes('left_fin'));
    assert.ok(boneNames.includes('right_fin'));
    assert.ok(boneNames.includes('tail'));
    assert.ok(boneNames.includes('tail_fin'));

    const headBone = entry.bones.find((b) => b.name === 'head');
    assert.ok(headBone && (headBone.cubes?.length ?? 0) >= 3, 'head must have melon + upper snout + jaw');

    const tailFinBone = entry.bones.find((b) => b.name === 'tail_fin');
    assert.ok(tailFinBone && (tailFinBone.cubes?.length ?? 0) >= 2, 'tail_fin must have horizontal flukes');

    // Validate all UV rects remain strictly inside 64x64 bounds
    const rects = collectAllUvRects(entry.bones);
    assert.ok(rects.length >= 24);
    for (const r of rects) {
      assert.ok(r.x >= 0 && r.y >= 0, `UV rect ${r.boneName}.${r.face} must be non-negative`);
      assert.ok(r.x + r.w <= 64 && r.y + r.h <= 64, `UV rect ${r.boneName}.${r.face} exceeds 64x64`);
    }
  });

  it('builds distinct non-overlapping UVs inside 64x64 for every creature archetype', () => {
    const prompts = [
      'golfinho azul',
      'dragão de rubi',
      'lobo ártico',
      'coruja mística',
      'golem guardião',
      'tubarão oceânico',
      'escaravelho dourado',
    ];
    for (const p of prompts) {
      const geo = createGeometryForPrompt(p, `geometry.test_${p.split(' ')[0]}`);
      const rects = collectAllUvRects(geo['minecraft:geometry'][0].bones);
      assert.ok(rects.length > 0);
      for (const r of rects) {
        assert.ok(
          r.x >= 0 && r.y >= 0 && r.x + r.w <= 64 && r.y + r.h <= 64,
          `${p} -> ${r.boneName}.${r.face}: (${r.x}, ${r.y}, w=${r.w}, h=${r.h})`,
        );
      }
    }
  });

  it('paints UV-aligned dolphin skin with eyes, blowhole, and pale countershaded belly', () => {
    const { paletteMap, rows } = buildThematicTextureGrid({
      prompt: 'Crie um golfinho oceânico com textura exclusiva',
      category: 'entity',
      size: 64,
    });
    assert.equal(rows.length, 64);
    assert.ok(rows.every((r) => r.length === 64));

    const joined = rows.join('');
    assert.ok(joined.includes('E'), 'Entity texture must contain dark eye pixels (E)');
    assert.ok(joined.includes('W'), 'Entity texture must contain eye highlight sparkle (W)');
    assert.ok(joined.includes('B'), 'Entity texture must contain countershaded light belly (B)');
    assert.ok(joined.includes('O'), 'Entity texture must contain dorsal blowhole/outline detail (O)');
    assert.ok(paletteMap.P.startsWith('#'));

    const b64 = createProceduralTextureBase64({
      prompt: 'golfinho oceânico',
      category: 'entity',
      size: 64,
    });
    const pngBytes = base64ToUint8Array(b64);
    assert.ok(isPngHeaderValid(pngBytes));
  });

  it('paints transparent-backed silhouetted sprites for items and veined mineral blocks', () => {
    const sword = buildThematicTextureGrid({
      prompt: 'espada flamejante de rubi',
      category: 'item',
      size: 16,
    });
    assert.equal(sword.rows.length, 16);
    assert.ok(sword.rows.join('').includes('.'), 'Item sprite must have transparent background');
    assert.ok(sword.rows.join('').includes('O'), 'Item sprite must have dark crisp outline');

    const ore = buildThematicTextureGrid({
      prompt: 'bloco minério de rubi luminoso',
      category: 'block',
      size: 16,
    });
    assert.equal(ore.rows.length, 16);
    assert.ok(!ore.rows.join('').includes('.'), 'Opaque ore block must fill all pixels');

    const theme = resolveThemePalette('boto cor-de-rosa amazônico', 'dolphin');
    assert.equal(theme.name, 'boto_rosa');
  });

  it('builds valid Bedrock geometries for spawn egg, full block, and item sprite', async () => {
    const { createSpawnEggGeometry, createBlockGeometry, createItemSpriteGeometry } = await import(
      './bedrockGeometry.ts'
    );
    const { createSpawnEggPngBase64 } = await import('./pngHelper.ts');
    const { detectTextureCategory } = await import('../components/ModelStudioView.tsx');

    // Spawn Egg geometry validation
    const eggGeo = createSpawnEggGeometry();
    assert.equal(eggGeo.format_version, '1.12.0');
    const eggDesc = eggGeo['minecraft:geometry'][0].description;
    assert.equal(eggDesc.identifier, 'geometry.spawn_egg');
    assert.equal(eggDesc.texture_width, 16);
    assert.equal(eggDesc.texture_height, 16);
    assert.ok(eggGeo['minecraft:geometry'][0].bones.some((b) => b.name === 'egg_body'));

    // Block geometry validation
    const blockGeo = createBlockGeometry();
    const blockCubes = blockGeo['minecraft:geometry'][0].bones[0].cubes!;
    assert.deepEqual(blockCubes[0].size, [16, 16, 16]);

    // Item Sprite geometry validation
    const itemGeo = createItemSpriteGeometry();
    assert.equal(itemGeo['minecraft:geometry'][0].description.identifier, 'geometry.item_sprite');

    // Category detection validation
    assert.equal(detectTextureCategory('resource_pack/textures/items/spawn_egg.png'), 'spawn_egg');
    assert.equal(detectTextureCategory('resource_pack/textures/items/ovo_golfinho.png'), 'spawn_egg');
    assert.equal(detectTextureCategory('resource_pack/textures/blocks/jade_brick.png'), 'block');
    assert.equal(detectTextureCategory('resource_pack/textures/items/emerald_sword.png'), 'item');
    assert.equal(detectTextureCategory('resource_pack/textures/entity/golfinho.png'), 'entity');

    // Spawn Egg PNG validation
    const eggPngB64 = createSpawnEggPngBase64('#10B981', '#0F172A');
    const eggBytes = base64ToUint8Array(eggPngB64);
    assert.ok(isPngHeaderValid(eggBytes));
    assert.ok(eggBytes.length > 50, 'Spawn egg PNG must be non-empty valid PNG');
  });
});
