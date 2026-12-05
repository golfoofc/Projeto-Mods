import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAttachmentSize,
  getAttachmentBadgeInfo,
  deduceDestinationPath,
  convertAttachmentToProjectFile,
  buildAttachmentsContextPrompt,
} from './fileAttachment.ts';
import type { AttachedFile } from '../types/addon.ts';

test('formatAttachmentSize: formata bytes, kilobytes e megabytes corretamente', () => {
  assert.equal(formatAttachmentSize(500), '500 B');
  assert.equal(formatAttachmentSize(1024), '1.0 KB');
  assert.equal(formatAttachmentSize(15360), '15.0 KB');
  assert.equal(formatAttachmentSize(1048576 * 2.5), '2.5 MB');
});

test('getAttachmentBadgeInfo: detecta categorias semânticas do Bedrock', () => {
  assert.equal(getAttachmentBadgeInfo('custom_dolphin.geo.json').category, 'geo');
  assert.equal(getAttachmentBadgeInfo('skin.png').category, 'texture');
  assert.equal(getAttachmentBadgeInfo('addon.mcaddon').category, 'pack');
  assert.equal(getAttachmentBadgeInfo('main.js').category, 'script');
  assert.equal(getAttachmentBadgeInfo('custom_dolphin.entity.json').category, 'entity_json');
  assert.equal(getAttachmentBadgeInfo('pt_BR.lang').category, 'text');
  assert.equal(getAttachmentBadgeInfo('readme.txt').category, 'file');
});

test('deduceDestinationPath: mapeia arquivos para pastas canônicas do Add-on', () => {
  assert.equal(
    deduceDestinationPath('golfinho.geo.json'),
    'resource_pack/models/entity/golfinho.geo.json',
  );
  assert.equal(
    deduceDestinationPath('golfinho.png'),
    'resource_pack/textures/entity/golfinho.png',
  );
  assert.equal(
    deduceDestinationPath('pack_icon.png'),
    'resource_pack/pack_icon.png',
  );
  assert.equal(
    deduceDestinationPath('main.js'),
    'behavior_pack/scripts/main.js',
  );
  assert.equal(
    deduceDestinationPath('pt_BR.lang'),
    'resource_pack/texts/pt_BR.lang',
  );
});

test('convertAttachmentToProjectFile: gera ProjectFile válido preservando texto ou binário', () => {
  const textAtt: AttachedFile = {
    id: 'att-1',
    name: 'custom_guardian.json',
    size: 120,
    type: 'application/json',
    lastModified: 1700000000,
    content: '{"format_version":"1.26.20"}',
    isBinary: false,
  };

  const projectFile = convertAttachmentToProjectFile(textAtt);
  assert.equal(projectFile.path, 'behavior_pack/entities/custom_guardian.json');
  assert.equal(projectFile.kind, 'text');
  assert.equal(projectFile.content, '{"format_version":"1.26.20"}');
  assert.equal(projectFile.mimeType, 'application/json');

  const binaryAtt: AttachedFile = {
    id: 'att-2',
    name: 'guardian.png',
    size: 2048,
    type: 'image/png',
    lastModified: 1700000000,
    binaryBase64: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHe',
    isBinary: true,
  };

  const binProjectFile = convertAttachmentToProjectFile(binaryAtt);
  assert.equal(binProjectFile.path, 'resource_pack/textures/entity/guardian.png');
  assert.equal(binProjectFile.kind, 'binary');
  assert.equal(binProjectFile.binaryBase64, 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHe');
  assert.equal(binProjectFile.mimeType, 'image/png');
});

test('buildAttachmentsContextPrompt: formata anexos para instrução da IA', () => {
  const attachments: AttachedFile[] = [
    {
      id: 'att-1',
      name: 'model_spec.json',
      size: 50,
      type: 'application/json',
      lastModified: 1700000000,
      content: '{"bones": ["body", "dorsal_fin"]}',
      isBinary: false,
    },
  ];

  const prompt = buildAttachmentsContextPrompt(attachments);
  assert.ok(prompt.includes('Total de anexos: 1'));
  assert.ok(prompt.includes('model_spec.json'));
  assert.ok(prompt.includes('{"bones": ["body", "dorsal_fin"]}'));

  // Array vazio retorna string vazia
  assert.equal(buildAttachmentsContextPrompt([]), '');
});
