import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLog } from './logs.js';

const message = (data) => JSON.stringify({ log: 'hello', stage: 'clone', deploymentId: 'a', ...data });

test('parseLog cleans the line and turns the stage into a step', () => {
  assert.deepEqual(parseLog(message({ log: 'Err: \u001b[32mdone\u001b[39m\n', stage: 'build' }), 'a'), { line: 'done', step: 2, files: undefined });
  const files = [{ path: 'index.html', size: 5 }];
  assert.deepEqual(parseLog(message({ stage: 'ready', files }), 'a'), { line: 'hello', step: 4, files });
  assert.equal(parseLog(message({ stage: 'fail' }), 'a').step, -1);
});

test('parseLog ignores other builds, blank lines and the join notice', () => {
  assert.equal(parseLog(message({ deploymentId: 'b' }), 'a'), null);
  assert.equal(parseLog(message({ log: '\n' }), 'a'), null);
  assert.equal(parseLog('Joined log:my-site', 'a'), null);
});
