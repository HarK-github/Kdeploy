import test from 'node:test';
import assert from 'node:assert/strict';
import { formatEnv, parseEnv } from './env.js';

test('parseEnv reads .env style text', () => {
  assert.deepEqual(parseEnv('# title\r\nA=1\r\n\nB = "two words"\nURL=https://x.test/?a=b'), {
    A: '1',
    B: 'two words',
    URL: 'https://x.test/?a=b',
  });
  assert.deepEqual(parseEnv(''), {});
  assert.throws(() => parseEnv('not a variable'), /NAME=value/);
});

test('formatEnv and parseEnv are opposites', () => {
  const env = { A: '1', B: 'x=y' };
  assert.deepEqual(parseEnv(formatEnv(env)), env);
});
