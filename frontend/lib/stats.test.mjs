import assert from 'node:assert/strict';
import test from 'node:test';
import { fileKinds, projectStats } from './stats.js';

const at = (second) => new Date(second * 1000).toISOString();

test('projectStats counts finished builds only', () => {
  const stats = projectStats(
    [
      { id: 'c', status: 'INPROGRESS', startedAt: at(100), finishedAt: null },
      { id: 'b', status: 'FAIL', startedAt: at(50), finishedAt: at(60) },
      { id: 'a', status: 'READY', available: true, startedAt: at(0), finishedAt: at(36) },
    ],
    [{ path: 'index.html', size: 600 }, { path: 'app.js', size: 1400 }]
  );
  assert.deepEqual(stats.builds.map(({ id, worked, ms }) => [id, worked, ms]), [['b', false, 10000], ['a', true, 36000]]);
  assert.deepEqual([stats.worked, stats.versions, stats.fileCount, stats.bytes], [1, 1, 2, 2000]);
});

test('projectStats works before the first build', () => {
  assert.deepEqual(projectStats([], null), { builds: [], worked: 0, versions: 0, fileCount: 0, bytes: 0 });
});

test('fileKinds groups files by type, biggest first', () => {
  const kinds = fileKinds([
    { path: 'index.html', size: 10 },
    { path: 'assets/a.js', size: 300 },
    { path: 'assets/b.JS', size: 100 },
    { path: 'logo.svg', size: 50 },
  ]);
  assert.deepEqual(kinds.map(({ name, count, bytes }) => [name, count, bytes]), [['Scripts', 2, 400], ['Images', 1, 50], ['Pages and other files', 1, 10]]);
  assert.deepEqual(fileKinds(null), []);
});
