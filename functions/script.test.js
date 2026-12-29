const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');

const PORT = 18002;
const GUESTS = ['hello', 'loop', 'oom', 'flood', 'exit1', 'badjson', 'hog', 'jserror'];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdeploy-'));

// Stands in for MinIO: /build-bucket/__outputs/demo/api/<name>.wasm
const storage = http.createServer((req, res) => {
    const file = path.join(dir, path.basename(req.url));
    if (!req.url.startsWith('/build-bucket/__outputs/demo/api/') || !fs.existsSync(file)) {
        return res.writeHead(404).end();
    }
    const data = fs.readFileSync(file);
    const etag = createHash('sha256').update(data).digest('hex');
    res.setHeader('ETag', `"${etag}"`);
    if (req.headers['if-none-match'] === `"${etag}"`) return res.writeHead(304).end();
    res.end(data);
});

function call(urlPath, { host = 'demo.localhost', body = '' } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ port: PORT, path: urlPath, method: 'POST', headers: { host } }, async (res) => {
            resolve({ status: res.statusCode, headers: res.headers, body: (await res.toArray()).join('') });
        });
        req.on('error', reject);
        req.end(body);
    });
}

test.before(async () => {
    for (const guest of GUESTS) {
        execFileSync('go', ['build', '-buildmode=c-shared', '-o', path.join(dir, guest + '.wasm'), './' + guest], {
            cwd: path.join(__dirname, 'examples'),
            env: { ...process.env, GOOS: 'wasip1', GOARCH: 'wasm', PATH: process.env.PATH + ';C:\\Program Files\\Go\\bin' },
        });
    }
    fs.writeFileSync(path.join(dir, 'notwasm.wasm'), 'junk');

    await new Promise((done) => storage.listen(0, done));
    process.env.S3_ENDPOINT = `http://localhost:${storage.address().port}`;
    process.env.S3_BUCKET = 'build-bucket';
    process.env.PORT = PORT;
    require('./script.js');
});

test.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    setImmediate(() => process.exit()); // script.js keeps its server open
});

test('compiles once, and again only after a redeploy', async (t) => {
    const compile = t.mock.method(WebAssembly, 'compile');
    const deploy = (guest) => fs.copyFileSync(path.join(dir, `${guest}.wasm`), path.join(dir, 'app.wasm'));
    deploy('hello');
    const results = await Promise.all(Array.from({ length: 4 }, () => call('/api/app')));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
    assert.equal((await call('/api/app')).status, 200);
    assert.equal(compile.mock.callCount(), 1);

    deploy('exit1');
    assert.equal((await call('/api/app')).status, 502);
    assert.equal(compile.mock.callCount(), 2);
});

test('logs the outcome of every run', async (t) => {
    const lines = [];
    t.mock.method(console, 'log', (line) => lines.push(line));
    t.mock.method(console, 'error', (line) => lines.push(line));
    for (const g of ['hello', 'flood', 'exit1', 'badjson', 'loop', 'oom', 'hog', 'jserror']) await call(`/api/${g}`);
    assert.deepEqual(lines.map((l) => l.split(' ').slice(0, 2).join(' ')), [
        'demo/hello ok', 'demo/flood output_too_large', 'demo/exit1 exit_error', 'demo/badjson bad_json', 'demo/loop timeout',
        'demo/oom error', 'demo/hog error', // only the memory limit stops these before the 2 seconds are over
        'demo/jserror exit_error',
    ]);
});

for (const [name, urlPath, options, status, body] of [
    ['works', '/api/hello?name=Ayu', {}, 200, 'Hello, Ayu'],
    ['missing', '/api/nope', {}, 404],
    ['other slug', '/api/hello', { host: 'other.localhost' }, 404],
    ['dot dot', '/api/..%2Fhello', {}, 400],
    ['bad slug', '/api/hello', { host: 'DEMO.localhost' }, 400],
    ['body too big', '/api/hello', { body: 'x'.repeat(2 << 20) }, 413],
    ['bad url', '//', {}, 400],
    ['not wasm', '/api/notwasm', {}, 502, 'function is not valid wasm'],
    ['out of memory', '/api/oom', {}, 502],
    ['too much output', '/api/flood', {}, 502],
    ['handler error', '/api/exit1', {}, 502],
    ['bad json', '/api/badjson', {}, 502],
]) {
    test(name, async () => {
        const res = await call(urlPath, options);
        assert.equal(res.status, status, res.body);
        if (body) assert.equal(res.body, body);
    });
}

test('stops endless loops, and a fifth call at once gets 503', async () => {
    const start = Date.now();
    const results = await Promise.all(Array.from({ length: 5 }, () => call('/api/loop')));
    assert.deepEqual(results.map((r) => r.status).sort(), [502, 502, 502, 502, 503]);
    assert.ok(results.find((r) => r.status === 503).headers['retry-after']);
    assert.ok(Date.now() - start < 5000);
    assert.equal((await call('/api/hello')).status, 200);
});
