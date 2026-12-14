import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inferStep, parseLog } from './logs.js';

test('parseLog cleans real logs and ignores other messages', () => {
  assert.equal(parseLog('{"log":"Err: \\u001b[32mdone\\u001b[39m\\n"}'), 'done');
  assert.equal(parseLog('Joined log:my-site'), '');
  assert.equal(parseLog('{}'), '');
});

test('inferStep follows a build and never goes back', () => {
  const lines = ['Executing script.js', 'added 142 packages', '> vite build', 'dist/index.html', 'added late', 'hello'];
  let step = 0;
  assert.deepEqual(lines.map((line) => (step = inferStep(line, step))), [1, 1, 2, 3, 3, 3]);
});
