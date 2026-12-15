import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBrowserProject, loadBrowserProjects } from './browserProjects.js';

test('browser projects are saved, newest first, and survive broken storage', () => {
  let stored = null;
  globalThis.localStorage = { getItem: () => stored, setItem: (key, value) => (stored = value) };
  assert.deepEqual(loadBrowserProjects().map((p) => p.name), ['viterc']);
  createBrowserProject('one', 'https://github.com/a/one');
  createBrowserProject('two', 'https://github.com/a/two');
  createBrowserProject('one', 'https://github.com/a/one'); // already there
  assert.deepEqual(loadBrowserProjects().map((p) => p.name), ['two', 'one', 'viterc']);
  assert.throws(() => createBrowserProject('bad', 'https://example.com/a/b'));
  stored = 'not json';
  assert.equal(loadBrowserProjects().length, 1);
});
