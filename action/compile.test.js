const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { createPlugin } = require('@extism/extism');

function compile(functions) {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
    fs.mkdirSync(path.join(repo, 'api'));
    fs.mkdirSync(path.join(repo, 'node_modules/shout'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'node_modules/shout/index.js'), 'module.exports = (text) => text.toUpperCase();');
    for (const [name, code] of Object.entries(functions)) fs.writeFileSync(path.join(repo, 'api', name), code);
    const { status, stdout, stderr } = spawnSync('node', [path.join(__dirname, 'compile.js'), repo], { encoding: 'utf8' });
    return { status, output: stdout + stderr, wasm: (name) => fs.readFileSync(path.join(repo, `dist/api/${name}.wasm`)) };
}

async function call(wasm, request) {
    const plugin = await createPlugin({ wasm: [{ data: wasm }] }, { useWasi: true, runInWorker: true });
    try {
        return (await plugin.call('handle', JSON.stringify(request))).json();
    } finally {
        await plugin.close();
    }
}

test('compiles handlers that answer, with async code and npm packages', async () => {
    const built = compile({
        'hello.js': 'export default (req) => ({ status: 200, body: `Hello, ${req.query.name}` });',
        'later.js': "import shout from 'shout';\nexport default async (req) => ({ status: 201, body: shout(await Promise.resolve(req.body)) });",
        'broken.js': "export default async () => { throw new Error('my bug'); };",
        'notes.txt': 'not a function',
    });
    assert.equal(built.status, 0, built.output);
    assert.deepEqual(await call(built.wasm('hello'), { query: { name: 'Ayu' } }), { status: 200, body: 'Hello, Ayu' });
    assert.deepEqual(await call(built.wasm('later'), { body: 'hi' }), { status: 201, body: 'HI' });
    assert.deepEqual(await call(built.wasm('broken'), {}), { error: 'Error: my bug' });
});

for (const [name, file, code, message] of [
    ['a syntax error', 'bad.js', 'export default (', /api\/bad\.js/],
    ['no default export', 'bad.js', 'export const handler = 1;', /default/],
    ['a Node module', 'bad.js', "import fs from 'fs';\nexport default () => fs.readFileSync('/etc/passwd');", /fs/],
    ['a name the runner refuses', 'my.fn.js', 'export default () => ({ status: 200 });', /letters, digits/],
]) {
    test(`fails the build for ${name}`, () => {
        const built = compile({ [file]: code });
        assert.notEqual(built.status, 0);
        assert.match(built.output, message);
    });
}
