import assert from 'node:assert/strict';
import test from 'node:test';
import { POOL, shapes, towerHeight } from './voxels.js';

const files = Array.from({ length: 40 }, (_, i) => ({ path: `assets/${i}.js`, size: 4 ** (i % 12) }));
const versions = ['new', 'live', 'old'].map((id) => ({ id, files }));
const project = { status: 'READY', live: true, liveDeploymentId: 'live' };
const build = (change) => shapes({ project, versions, shown: versions[1], working: null, lines: 0, ...change });

test('every part fits in its pool, also at its fullest', () => {
  const full = Array.from({ length: 6 }, (_, i) => ({ id: String(i), files: files.map((f) => ({ ...f, size: 1e9 })) }));
  const parts = build({ versions: full, shown: full[0], working: 'build', lines: 5000 });
  for (const [part, cubes] of Object.entries(parts)) assert.ok(cubes.length <= POOL[part], `${part}: ${cubes.length}`);
});

test('a bigger file is a taller tower, up to a limit', () => {
  assert.equal(towerHeight(0), 1);
  assert.ok(towerHeight(400_000) > towerHeight(25_000));
  assert.equal(towerHeight(1e12), 12);
});

test('older versions stand behind the shown one, newer ones are hidden', () => {
  const at = (id) => build().site.find((cube) => cube.tag?.version.id === id);
  assert.equal(at('new').size, 0);
  assert.ok(at('live').z === 0);
  assert.ok(at('old').z < 0);
});

test('the container only holds blocks while it is open', () => {
  assert.equal(build({ working: 'build', lines: 10 }).build.length - build({ lines: 10 }).build.length, 30);
});

test('a project without files or versions still has a full scene', () => {
  const parts = shapes({ project: { status: 'NOT_STARTED' }, versions: [], working: null, lines: 0 });
  for (const cubes of Object.values(parts)) assert.ok(cubes.length > 0);
});
