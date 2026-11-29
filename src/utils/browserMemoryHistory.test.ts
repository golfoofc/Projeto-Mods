import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addBrowserMemoryHistoryEntry,
  buildProjectFromMemoryHistoryEntry,
  clearBrowserMemoryHistory,
  filterBrowserMemoryHistory,
  loadBrowserMemoryHistory,
  removeBrowserMemoryHistoryEntry,
  updateBrowserMemoryHistoryEntry,
} from './browserMemoryHistory.ts';

describe('Browser-Memory History (Zero Firebase)', () => {
  afterEach(() => {
    clearBrowserMemoryHistory();
  });

  it('stores, updates, filters, and removes entries strictly in browser memory', () => {
    clearBrowserMemoryHistory();
    assert.equal(loadBrowserMemoryHistory().length, 0);

    const added = addBrowserMemoryHistoryEntry({
      id: 'job-golfinho',
      projectId: 'proj-1',
      projectName: 'Golfinho Oceânico',
      namespace: 'oceano_pack',
      targetVersion: '1.26.20',
      prompt: 'Crie um golfinho amigável',
      mode: 'complete',
      modelUsed: 'deepseek-v4-1-flash-1017',
      status: 'running',
      summary: 'Em andamento',
      features: ['Geometria articulada'],
      files: {},
      appliedToProject: false,
    });

    assert.equal(added.length, 1);
    assert.equal(added[0].status, 'running');

    const updated = updateBrowserMemoryHistoryEntry('job-golfinho', {
      status: 'completed',
      summary: 'Golfinho completo criado',
      files: {
        'behavior_pack/manifest.json': {
          path: 'behavior_pack/manifest.json',
          kind: 'text',
          content: '{"format_version":2}',
          mimeType: 'application/json',
          updatedAt: Date.now(),
        },
      },
      appliedToProject: true,
    });

    assert.equal(updated[0].status, 'completed');
    assert.equal(updated[0].fileCount, 1);

    addBrowserMemoryHistoryEntry({
      id: 'job-dragao',
      projectId: 'proj-2',
      projectName: 'Dragão Rubi',
      namespace: 'rubi_pack',
      targetVersion: '1.26.20',
      prompt: 'Crie um dragão de rubi',
      mode: 'complete',
      modelUsed: 'gpt-6-luna',
      status: 'error',
      summary: 'Falha simulada',
      features: [],
      files: {},
      appliedToProject: false,
      errorMessage: 'Timeout',
    });

    const filteredDolphin = filterBrowserMemoryHistory(loadBrowserMemoryHistory(), 'golfinho', 'completed');
    assert.equal(filteredDolphin.length, 1);
    assert.equal(filteredDolphin[0].id, 'job-golfinho');

    const filteredErrors = filterBrowserMemoryHistory(loadBrowserMemoryHistory(), '', 'error');
    assert.equal(filteredErrors.length, 1);
    assert.equal(filteredErrors[0].id, 'job-dragao');

    const restored = buildProjectFromMemoryHistoryEntry(filteredDolphin[0]);
    assert.equal(restored.name, 'Golfinho Oceânico');
    assert.equal(Object.keys(restored.files).length, 1);

    const afterRemove = removeBrowserMemoryHistoryEntry('job-dragao');
    assert.equal(afterRemove.length, 1);

    const cleared = clearBrowserMemoryHistory();
    assert.equal(cleared.length, 0);
  });
});
