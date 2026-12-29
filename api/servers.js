// Runs deployed Node servers, such as Express apps. Each version has its own container: the live one
// runs and the older ones are stopped, ready for a rollback.
const Docker = require('dockerode');

const docker = new Docker();
const PORT = 3000; // the proxy uses the same one
const MB = 1024 * 1024;
const get = (deploymentId) => docker.getContainer(`kdeploy-app-${deploymentId}`);

const ignore = (...codes) => (err) => {
    if (!codes.includes(err.statusCode)) throw err;
};

// Copies the built app out of its build container. False when the build made a static site instead.
async function create(deployment, buildContainer, image) {
    let files;
    try {
        files = await buildContainer.getArchive({ path: '/home/app/server' });
    } catch (err) {
        if (err.statusCode === 404) return false;
        throw err;
    }
    // Only the owner's own variables, never the storage and Redis settings a build container has.
    const env = { NODE_ENV: 'production', ...deployment.project.env, PORT };
    const container = await docker.createContainer({
        name: `kdeploy-app-${deployment.id}`,
        Image: image,
        Entrypoint: ['npm', 'start'],
        WorkingDir: '/home/app/server',
        Env: Object.entries(env).map(([name, value]) => `${name}=${value}`),
        Tty: true, // plain text logs
        HostConfig: {
            NetworkMode: process.env.APPS_NETWORK,
            Memory: 512 * MB,
            NanoCpus: 1e9, // 1 processor
            PidsLimit: 256,
            CapDrop: ['ALL'],
            SecurityOpt: ['no-new-privileges'],
            Init: true,
            LogConfig: { Type: 'json-file', Config: { 'max-size': '5m', 'max-file': '1' } },
        },
    });
    await container.putArchive(files, { path: '/home/app' });
    return true;
}

// Runs inside the container. It uses the container's own address, because an app that only
// listens on 127.0.0.1 would answer here but not to the proxy.
const WAIT = `
const url = 'http://' + require('os').hostname() + ':${PORT}';
const end = Date.now() + 60000;
(async () => {
  while (Date.now() < end) {
    try { await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) }); process.exit(0); }
    catch { await new Promise((done) => setTimeout(done, 200)); }
  }
  process.exit(1);
})();`;

// Starts a version and waits until it answers. Any answer counts, also a 404.
async function start(deploymentId) {
    const container = get(deploymentId);
    await container.start().catch(ignore(304)); // 304: it's already running
    const wait = await container.exec({ Cmd: ['node', '-e', WAIT] });
    await wait.start({ Detach: true });
    let state;
    do {
        await new Promise((done) => setTimeout(done, 200));
        state = await wait.inspect();
    } while (state.Running);
    if (state.ExitCode !== 0) throw new Error(`no answer on port ${PORT}`);
    // Only now, so an app that can't start isn't started again and again.
    await container.update({ RestartPolicy: { Name: 'unless-stopped' } });
}

// 404: a static site has no container.
const stop = (deploymentId) => get(deploymentId).stop().catch(ignore(304, 404));
const remove = (deploymentId) => get(deploymentId).remove({ force: true }).catch(ignore(404));

async function readLog(deploymentId, lines = 200) {
    const log = await get(deploymentId).logs({ stdout: true, stderr: true, tail: lines }).catch(ignore(404));
    return log ? log.toString() : '';
}

module.exports = { create, start, stop, remove, readLog };
