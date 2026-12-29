// Checks the whole running stack: API, queue, builder, storage, proxy.
// Start it first (docker compose up -d --build), then: node --test test/
// It makes a small Git repo that builds in seconds and serves it to the build container.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHmac } = require('crypto');
const { execFileSync } = require('child_process');

const API = 'http://localhost:9002';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kdeploy-e2e-'));
const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' }).toString().trim();

const gitServer = http.createServer((req, res) => {
    const file = path.join(dir, '.git', path.normalize(req.url.split('?')[0].replace('/repo.git', '')));
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
    fs.createReadStream(file).pipe(res);
});

function commit(version, files = {}) {
    // The build is one Node script, so npm has nothing to install.
    const all = {
        'package.json': JSON.stringify({ name: 'e2e', scripts: { build: 'node build.js' } }),
        'build.js': "require('fs').cpSync('public', 'dist', { recursive: true })",
        'public/index.html': `<h1>${version}</h1>`,
        'public/docs/index.html': `<h1>docs ${version}</h1>`,
        ...files,
    };
    for (const [name, content] of Object.entries(all)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), content);
    }
    git('add', '-A');
    git('-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', '-c', 'core.safecrlf=false', 'commit', '-qm', version);
    git('update-server-info'); // lets a plain file server act as a Git server
    return git('rev-parse', 'HEAD');
}

async function api(url, body) {
    const res = await fetch(API + url, body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()).data };
}

// http.get instead of fetch, because fetch doesn't let us choose the Host header.
function visit(name, url = '/', accept = 'text/html') {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: 8001, path: url, headers: { host: `${name}.localhost:8001`, accept } }, async (res) => {
            resolve({ status: res.statusCode, headers: res.headers, body: (await res.toArray()).join('') });
        }).on('error', reject);
    });
}

async function finished(id) {
    for (;;) {
        const { deployment } = await api(`/deployments/${id}`);
        if (['READY', 'FAIL'].includes(deployment.status)) return deployment;
        await new Promise((done) => setTimeout(done, 500));
    }
}

let project;
const deploy = async () => (await api('/deploy', { projectId: project.id })).deploymentid;

test.before(async () => {
    git('init', '-q');
    await new Promise((done) => gitServer.listen(0, done));
    const gitURL = `http://host.docker.internal:${gitServer.address().port}/repo.git`;
    project = (await api('/project', { name: 'e2e', gitURL })).project;
});

test.after(() => {
    gitServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

let first;
let second;

test('a deploy is live on the project address', async () => {
    const sha = commit('v1');
    first = await finished(await deploy());
    assert.equal(first.status, 'READY', JSON.stringify(first.logs));
    assert.equal(first.commitSha, sha);
    assert.equal(first.project.liveDeploymentId, first.id);
    assert.equal((await visit(project.subDomain)).body, '<h1>v1</h1>');
});

test('pages, folders and missing files', async () => {
    assert.equal((await visit(project.subDomain, '/about')).body, '<h1>v1</h1>');
    assert.equal((await visit(project.subDomain, '/docs/')).body, '<h1>docs v1</h1>');
    assert.equal((await visit(project.subDomain, '/missing.js', '*/*')).status, 404);
    assert.equal((await visit('no-such-site')).status, 404);
});

test('a new deploy replaces it, and both have a preview link', async () => {
    commit('v2');
    second = await finished(await deploy());
    assert.equal((await visit(project.subDomain)).body, '<h1>v2</h1>');
    assert.equal((await visit(first.id)).body, '<h1>v1</h1>');
    assert.equal((await visit(second.id)).body, '<h1>v2</h1>');
});

// Needs Go. Files in public/api/ end up in dist/api/, and *.wasm there become functions.
test('a .wasm file in dist/api/ answers /api/ requests', async (t) => {
    const wasm = path.join(dir, 'public', 'api', 'hello.wasm');
    fs.mkdirSync(path.dirname(wasm), { recursive: true });
    try {
        execFileSync('go', ['build', '-buildmode=c-shared', '-o', wasm, './hello'], {
            cwd: path.join(__dirname, '../functions/examples'),
            env: { ...process.env, GOOS: 'wasip1', GOARCH: 'wasm' },
            stdio: 'pipe',
        });
    } catch (err) {
        if (err.code === 'ENOENT') return t.skip('Go is not installed');
        throw err;
    }
    commit('with function');
    const deployed = await finished(await deploy());
    assert.equal(deployed.status, 'READY');
    const res = await visit(project.subDomain, '/api/hello?name=Ayu');
    assert.deepEqual([res.status, res.body], [200, 'Hello, Ayu']);
    assert.equal((await visit(project.subDomain, '/api/nope')).status, 404);
    assert.equal((await visit(first.id, '/api/hello')).status, 404, 'the first version had no function');
});

test('rollback changes the site without a build', async () => {
    const start = performance.now();
    assert.equal((await api(`/deployments/${first.id}/live`, {})).status, 200);
    assert.equal((await visit(project.subDomain)).body, '<h1>v1</h1>');
    console.log(`rollback and first visit: ${Math.round(performance.now() - start)} ms`);
});

test('a failed build leaves the live site alone', async () => {
    commit('broken', { 'build.js': 'process.exit(1)' });
    const failed = await finished(await deploy());
    assert.equal(failed.status, 'FAIL');
    assert.equal((await visit(project.subDomain)).body, '<h1>v1</h1>');
    assert.equal((await api(`/deployments/${failed.id}/live`, {})).status, 409);
});

test('the queue runs 2 at once, and old versions are deleted but never the live one', async () => {
    commit('v3');
    await api(`/deployments/${first.id}/live`, {});
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await deploy());
    let most = 0;
    for (;;) {
        const all = await Promise.all(ids.map(async (id) => (await api(`/deployments/${id}`)).deployment.status));
        most = Math.max(most, all.filter((status) => status === 'INPROGRESS').length);
        if (all.every((status) => status === 'READY')) break;
        assert.ok(!all.includes('FAIL'));
        await new Promise((done) => setTimeout(done, 200));
    }
    assert.equal(most, 2);
    await new Promise((done) => setTimeout(done, 1000)); // cleanup runs just after READY

    const { projects } = await api('/projects');
    const saved = projects.find((p) => p.id === project.id);
    assert.equal(saved.liveDeploymentId, ids.at(-1), 'the newest build is live, whichever finished last');
    assert.equal(saved.Deployment.filter((d) => d.available).length, 5);
    assert.equal((await visit(first.id)).status, 404, 'files of the oldest version are gone');
});

test('build variables reach the build, and nothing else does', async () => {
    const url = `/projects/${project.id}/env`;
    assert.equal((await api(url, { env: { 'BAD NAME': 'x' } })).status, 400);
    assert.equal((await api(url, { env: { VITE_TITLE: 'from env = "ok"' } })).status, 200);
    commit('env', {
        'build.js': "const fs = require('fs'); fs.mkdirSync('dist', { recursive: true });"
            + "fs.writeFileSync('dist/index.html', JSON.stringify([process.env.VITE_TITLE, process.env.S3_SECRET_KEY]))",
    });
    const deployed = await finished(await deploy());
    assert.equal(deployed.status, 'READY', JSON.stringify(deployed.logs));
    assert.deepEqual(JSON.parse((await visit(project.subDomain)).body), ['from env = "ok"', null]);
    assert.equal(deployed.project.env, undefined);
    assert.deepEqual((await api(url)).env, { VITE_TITLE: 'from env = "ok"' });
});

test('a Node server runs, with its variables, and a broken one never replaces it', async () => {
    const app = (await api('/project', { name: 'e2e server', gitURL: `http://host.docker.internal:${gitServer.address().port}/repo.git` })).project;
    await api(`/projects/${app.id}/env`, { env: { GREETING: 'hi' } });
    const deployServer = async (version, listen = 'process.env.PORT') => {
        commit(version, {
            'package.json': JSON.stringify({ name: 'e2e', scripts: { start: 'node server.js' } }),
            'server.js': `require('http').createServer((req, res) => res.end(JSON.stringify(
                ['${version}', req.method, req.url, req.headers.host, process.env.GREETING, process.env.S3_SECRET_KEY]))).listen(${listen})`,
        });
        return finished((await api('/deploy', { projectId: app.id })).deploymentid);
    };
    const answer = async () => JSON.parse((await visit(app.subDomain, '/api/x?y=1')).body);
    const expected = (version) => [version, 'GET', '/api/x?y=1', `${app.subDomain}.localhost:8001`, 'hi', null];

    const one = await deployServer('one');
    assert.equal(one.status, 'READY', JSON.stringify(one.logs));
    assert.deepEqual(await answer(), expected('one'));

    const two = await deployServer('two');
    assert.deepEqual(await answer(), expected('two'));

    const crash = await deployServer('crash', '(() => { throw new Error("no database"); })()');
    assert.equal(crash.status, 'FAIL');
    assert.match(JSON.stringify(crash.logs), /no database/); // the reason is in the build log
    assert.deepEqual(await answer(), expected('two'));

    assert.equal((await api(`/deployments/${one.id}/live`, {})).status, 200);
    assert.deepEqual(await answer(), expected('one'));
    assert.equal(two.isServer, true);
});

test('a push to the default branch deploys', async (t) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) return t.skip('Set GITHUB_WEBHOOK_SECRET to the same value as the API');
    const push = async (ref, key = secret) => {
        const clone_url = `http://host.docker.internal:${gitServer.address().port}/repo.git`;
        const body = JSON.stringify({ ref, repository: { default_branch: 'main', clone_url, html_url: clone_url.slice(0, -4) } });
        const signature = `sha256=${createHmac('sha256', key).update(body).digest('hex')}`;
        const headers = { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': signature };
        const res = await fetch(`${API}/webhooks/github`, { method: 'POST', headers, body });
        return { status: res.status, ...(await res.json()).data };
    };
    assert.equal((await push('refs/heads/main', 'wrong')).status, 401);
    assert.deepEqual((await push('refs/heads/other')).deployments, []);
    commit('pushed', { 'build.js': "require('fs').cpSync('public', 'dist', { recursive: true })" });
    const { deployments } = await push('refs/heads/main');
    assert.equal(deployments.length, 1);
    assert.equal((await finished(deployments[0])).status, 'READY');
    assert.equal((await visit(project.subDomain)).body, '<h1>pushed</h1>');
});

test('bad input', async () => {
    assert.equal((await api('/deploy', {})).status, 400);
    assert.equal((await fetch(`${API}/deployments/nope/live`, { method: 'POST' })).status, 404);
});
