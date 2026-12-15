import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPackage, inlineSite, parseRepo, toTree } from './browserBuild.js';

const file = (path, text) => ({ path, contents: new TextEncoder().encode(text) });
const decode = (url) => atob(url.split(',')[1]);

test('parseRepo accepts GitHub repo URLs only', () => {
  assert.equal(parseRepo(' https://github.com/you/my.site.git '), 'you/my.site');
  assert.equal(parseRepo('https://github.com/you/my-site/'), 'you/my-site');
  for (const bad of ['', 'https://gitlab.com/a/b', 'https://github.com/a', 'https://github.com/a/b/tree/main']) {
    assert.throws(() => parseRepo(bad));
  }
});

test('checkPackage stops Next.js apps and projects without a build script', () => {
  assert.deepEqual(checkPackage('{"scripts":{"build":"tsc && vite build"}}'), ['run', 'build', '--', '--base=/']);
  assert.deepEqual(checkPackage('{"scripts":{"build":"vite build && node after.js"}}'), ['run', 'build']);
  assert.throws(() => checkPackage('{"scripts":{"build":"next build"},"dependencies":{"next":"14"}}'), /Next\.js/);
  assert.throws(() => checkPackage('{}'), /"build" script/);
});

test('toTree nests folders', () => {
  assert.deepEqual(toTree([{ path: 'a.txt', contents: '1' }, { path: 'src/lib/b.txt', contents: '2' }]), {
    'a.txt': { file: { contents: '1' } },
    src: { directory: { lib: { directory: { 'b.txt': { file: { contents: '2' } } } } } },
  });
});

test('inlineSite lets split scripts import each other and puts images into CSS and JS', () => {
  const html = inlineSite([
    file('index.html', '<html><head><link href="/assets/a.css"><script src="/assets/a.js"></script></head></html>'),
    file('assets/a.css', 'body{background:url(/assets/x.svg)}'),
    file('assets/a.js', 'img.src="/assets/x.svg";import("./b.js");import("./missing.js")'),
    file('assets/b.js', 'import"./a.js"'),
    file('assets/x.svg', '<svg/>'),
  ]);
  assert.ok(html.startsWith('<html><head><script>')); // before the site's own scripts
  const [css, js] = html.slice(html.indexOf('</script>')).match(/data:[^"]+/g);
  assert.match(decode(css), /url\(data:image\/svg\+xml;base64,/);
  assert.match(decode(js), /src="data:image\/svg\+xml;base64,.*import\("site\/assets\/b\.js"\);import\("\.\/missing\.js"\)/);
});
