import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findError, parseLog, stepTimes } from './logs.js';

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

test('findError shows the reason, not the warnings before it', () => {
  const lines = ['npm warn deprecated error-thing', "src/App.tsx(1,1): error TS6133: 'x' is never read.\nsrc/B.tsx(2,2): error TS7006: y", 'npm run exited with code 2'];
  assert.deepEqual(findError(lines), ["src/App.tsx(1,1): error TS6133: 'x' is never read.", 'src/B.tsx(2,2): error TS7006: y', 'npm run exited with code 2']);
  assert.deepEqual(findError(['all good', 'npm notice']), []);
});

test('stepTimes measures from one step to the next', () => {
  const at = (s) => new Date(s * 1000).toISOString();
  const entries = [
    { stage: 'clone', createdAt: at(0) }, { stage: 'clone', createdAt: at(1) },
    { stage: 'install', createdAt: at(2) }, { stage: 'build', createdAt: at(10) }, { stage: null, createdAt: at(11) },
  ];
  assert.deepEqual(stepTimes(entries, at(15)), [2000, 8000, 5000, undefined]);
});
