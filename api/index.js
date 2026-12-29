const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const Docker = require('dockerode');
const {generateSlug} = require('random-word-slugs');
const redis = require("redis")
const {
    sameText, validWebhook, pushedRepo, SESSION_MS, createSession, readSession, readCookie, fetchLogin,
} = require('./github.js');
const servers = require('./servers.js');
const { S3Client, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const app = express()
const server = http.createServer(app);

const FRONTEND_URL = process.env.FRONTEND_URL || `http://${process.env.SITE_DOMAIN || 'localhost'}:3000`;
// Sign-in is on when these are set. Without them the API is open, which is only fine on your own computer.
const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET } = process.env;
const ALLOWED_USERS = (process.env.GITHUB_USERS || '').toLowerCase().split(',').map((name) => name.trim()).filter(Boolean);
if (GITHUB_CLIENT_ID && (!GITHUB_CLIENT_SECRET || ALLOWED_USERS.length === 0)) {
    throw new Error('Sign-in needs GITHUB_CLIENT_SECRET and GITHUB_USERS too');
}

// Deployed sites share a domain with the API, so browsers send them our cookie.
// Checking the Origin stops those sites from using it.
const allowedOrigin = (req) => !req.headers.origin || req.headers.origin === FRONTEND_URL;

function signedInUser(req) {
    const login = readSession(GITHUB_CLIENT_SECRET, readCookie(req, 'session'));
    return login && ALLOWED_USERS.includes(login.toLowerCase()) ? login : null; // removing a name signs them out
}

const io = new Server(server, {
    cors: { origin: FRONTEND_URL, credentials: true },
    allowRequest: (req, done) => done(null, allowedOrigin(req) && (!GITHUB_CLIENT_ID || Boolean(signedInUser(req)))),
});
const cors = require('cors')
const {z} = require('zod');
const {PrismaClient} = require('@prisma/client');

// env is left out of every answer unless a query asks for it, so it can't leak through /projects.
const prisma = new PrismaClient({ omit: { project: { env: true } } });
const docker = new Docker();
const S3_BUCKET = process.env.S3_BUCKET || 'build-bucket';
const s3 = new S3Client({
    region: 'us-east-1', // MinIO ignores it, but the client needs one
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    forcePathStyle: true,
    credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY || 'minioadmin',
    },
});



const client = redis.createClient({
    url:process.env.REDIS_CLIENT || 'redis://localhost:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));
const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

const PORT = 9002
const BUILDER_IMAGE = process.env.BUILDER_IMAGE || 'harshkkk/kdeploy-builder:latest';

const KEEP_VERSIONS = 5;
const MAX_BUILDS = 2;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
let building = 0;

let saving = Promise.resolve();

async function saveLog(message) {
    const { deploymentId, log, stage, files, commit } = JSON.parse(message);
    await prisma.deployment.update({
        where: { id: deploymentId },
        data: { files, commitSha: commit, logs: { create: { log, stage } } },
    });
}

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
        // One at a time, so logs are saved in the order they were printed.
        saving = saving.then(() => saveLog(message)).catch((err) => console.error('Save log error:', err));
    });
}

const containerName = (deploymentId) => `kdeploy-build-${deploymentId}`;

// Goes the same way as build output: to the browser and to the saved logs.
const publishLog = (deployment, log, stage) =>
    client.publish(`log:${deployment.project.subDomain}`, JSON.stringify({ log, stage, deploymentId: deployment.id }));

// What the proxy reads: a folder in storage, or a server's container.
const livePointer = ({ id, isServer }) => (isServer ? `app:${id}` : id);

// Postgres is the source of truth, Redis is the fast copy the proxy reads on every visit.
async function makeLive(project, deployment) {
    const { liveDeploymentId: old } = await prisma.project.findUnique({ where: { id: project.id } });
    await prisma.project.update({ where: { id: project.id }, data: { liveDeploymentId: deployment.id } });
    await client.set(`live:${project.subDomain}`, livePointer(deployment));
    // Not awaited: the old server gets 10 seconds to finish its last answers.
    if (old && old !== deployment.id) servers.stop(old).catch((err) => console.error(`Stop ${old} error:`, err));
}

// Functions read the project's variables while they run, so every version gets the newest ones.
async function publishEnv(projectId) {
    const { env, Deployment } = await prisma.project.findUnique({
        where: { id: projectId },
        select: { env: true, Deployment: { where: { available: true, isServer: false }, select: { id: true } } },
    });
    for (const { id } of Deployment) await client.set(`env:${id}`, JSON.stringify(env));
}

// Redis keeps nothing on disk, so write everything again each time it connects.
client.on('ready', async () => {
    try {
        const projects = await prisma.project.findMany({ where: { liveDeploymentId: { not: null } } });
        const live = await prisma.deployment.findMany({ where: { id: { in: projects.map((p) => p.liveDeploymentId) } } });
        for (const project of projects) {
            const deployment = live.find(({ id }) => id === project.liveDeploymentId);
            if (deployment) await client.set(`live:${project.subDomain}`, livePointer(deployment));
            await publishEnv(project.id);
        }
    } catch (err) {
        console.error('Restore live pointers error:', err);
    }
});

async function deleteFiles(deploymentId) {
    await servers.remove(deploymentId);
    await client.del(`env:${deploymentId}`);
    const Prefix = `__outputs/${deploymentId}/`;
    for (;;) {
        // Lists and deletes up to 1000 files at a time, until none are left.
        const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix }));
        if (Contents.length === 0) return;
        const { Errors = [] } = await s3.send(new DeleteObjectsCommand({
            Bucket: S3_BUCKET,
            Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
        }));
        if (Errors.length > 0) throw new Error(`${Errors[0].Key}: ${Errors[0].Message}`);
    }
}

// Keeps the newest versions, plus the live one however old it is.
async function deleteOldVersions(projectId) {
    const { liveDeploymentId } = await prisma.project.findUnique({ where: { id: projectId } });
    const versions = await prisma.deployment.findMany({
        where: { projectId, available: true },
        orderBy: { createdAt: 'desc' },
    });
    for (const { id } of versions.slice(KEEP_VERSIONS)) {
        if (id === liveDeploymentId) continue;
        // First stop offering it for rollback, then delete.
        await prisma.deployment.update({ where: { id }, data: { available: false } });
        await deleteFiles(id);
    }
}

async function finishDeployment(deployment, status) {
    const { finishedAt, available, commitSha } = await prisma.deployment.update({
        where: { id: deployment.id },
        data: { status, finishedAt: new Date(), available: status === 'READY' },
    });
    if (status === 'READY') {
        await publishEnv(deployment.projectId);
        // Two builds can overlap. A slow old one must not replace a newer version.
        const newer = await prisma.deployment.findFirst({
            where: { projectId: deployment.projectId, status: 'READY', createdAt: { gt: deployment.createdAt } },
        });
        if (!newer) await makeLive(deployment.project, deployment);
        else if (deployment.isServer) await servers.stop(deployment.id);
    }
    const { liveDeploymentId } = await prisma.project.findUnique({ where: { id: deployment.projectId } });
    io.to(`log:${deployment.project.subDomain}`).emit('status', {
        deploymentId: deployment.id,
        status,
        startedAt: deployment.startedAt,
        finishedAt,
        available,
        commitSha,
        isServer: deployment.isServer,
        liveDeploymentId,
    });
}

async function queueDeployment(project) {
    const deployment = await prisma.deployment.create({
        data: { projectId: project.id, status: 'QUEUED' },
    });
    io.to(`log:${project.subDomain}`).emit('status', { deploymentId: deployment.id, status: 'QUEUED' });
    startBuilds();
    return deployment;
}

// The queue is the QUEUED rows in Postgres, oldest first, so it survives a restart.
// shortcut: building is counted in memory, move it to the database to run more than one API.
async function startBuilds() {
    while (building < MAX_BUILDS) {
        building++; // before any await, so two calls can't both take the last place
        let deployment;
        try {
            deployment = await takeNextDeployment();
        } catch (err) {
            console.error('Queue error:', err);
        }
        if (!deployment) {
            building--;
            return;
        }
        runBuild(deployment)
            .catch((err) => console.error(`Build ${deployment.id} error:`, err))
            .finally(() => {
                building--;
                startBuilds();
            });
    }
}

async function takeNextDeployment() {
    const next = await prisma.deployment.findFirst({
        where: { status: 'QUEUED' },
        orderBy: { createdAt: 'asc' },
        include: { project: { omit: { env: false } } },
    });
    if (!next) return null;
    const startedAt = new Date();
    // Only one caller can change it from QUEUED, so a deployment never builds twice.
    const { count } = await prisma.deployment.updateMany({
        where: { id: next.id, status: 'QUEUED' },
        data: { status: 'INPROGRESS', startedAt },
    });
    if (count === 0) return takeNextDeployment();
    io.to(`log:${next.project.subDomain}`).emit('status', { deploymentId: next.id, status: 'INPROGRESS', startedAt });
    return { ...next, startedAt };
}

// The first start is part of the build: a server that doesn't answer never replaces the live one.
async function startServer(deployment) {
    deployment.isServer = true;
    await prisma.deployment.update({ where: { id: deployment.id }, data: { isServer: true } });
    await publishLog(deployment, 'Starting the server...', 'upload');
    try {
        await servers.start(deployment.id);
        await publishLog(deployment, 'The server answers.', 'ready');
        return true;
    } catch (err) {
        console.error(`Start ${deployment.id} error:`, err.message);
        await publishLog(deployment, await servers.readLog(deployment.id, 50), 'upload');
        await publishLog(deployment, "Err: The server didn't answer within 60 seconds. It must listen on process.env.PORT, on all addresses.", 'fail');
        return false;
    }
}

async function runBuild(deployment) {
    const { project } = deployment;
    let ok = false;
    let container;
    try {
        container = await docker.createContainer({
            name: containerName(deployment.id),
            Image: BUILDER_IMAGE,
            Env: [
                `GIT_REPO_URL=${project.gitURL}`,
                `PROJECT_ID=${project.subDomain}`,
                `DEPLOYMENT_ID=${deployment.id}`,
                `BUILD_ENV=${JSON.stringify(project.env)}`,
                `S3_BUCKET=${S3_BUCKET}`,
                `S3_ENDPOINT=${process.env.BUILD_S3_ENDPOINT || 'http://host.docker.internal:9000'}`,
                `S3_ACCESS_KEY=${process.env.S3_ACCESS_KEY || 'minioadmin'}`,
                `S3_SECRET_KEY=${process.env.S3_SECRET_KEY || 'minioadmin'}`,
                `REDIS_CLIENT=${process.env.BUILD_REDIS_URL || 'redis://host.docker.internal:6379'}`,
            ],
            HostConfig: { NetworkMode: process.env.BUILD_NETWORK },
        });
        const exit = container.wait({ condition: 'next-exit' });
        exit.catch(() => {}); // when start() fails, nobody awaits it
        await container.start();
        // Without a limit, one stuck build would block its place in the queue forever.
        const timer = setTimeout(() => {
            publishLog(deployment, `Err: Stopped after ${BUILD_TIMEOUT_MS / 60000} minutes.`).catch(() => {});
            container.kill().catch(() => {});
        }, BUILD_TIMEOUT_MS);
        const result = await exit.finally(() => clearTimeout(timer));
        ok = result.StatusCode === 0;
        if (ok && (await servers.create(deployment, container, BUILDER_IMAGE))) ok = await startServer(deployment);
    } catch (err) {
        console.error(`Build ${deployment.id} error:`, err);
        ok = false;
        await publishLog(deployment, "Err: Couldn't run the build container. Check the API logs.").catch(() => {});
    } finally {
        await container?.remove({ force: true }).catch(() => {});
    }
    await finishDeployment(deployment, ok ? 'READY' : 'FAIL');
    if (ok) await deleteOldVersions(deployment.projectId);
    else await deleteFiles(deployment.id); // whatever was uploaded before it failed
}

// After a restart nobody is waiting for the old build containers, so end them and say so.
async function failInterruptedBuilds() {
    const interrupted = await prisma.deployment.findMany({
        where: { status: 'INPROGRESS' },
        include: { project: true },
    });
    for (const deployment of interrupted) {
        await docker.getContainer(containerName(deployment.id)).remove({ force: true }).catch(() => {});
        await publishLog(deployment, 'Err: The API restarted during this build. Deploy again.');
        await finishDeployment(deployment, 'FAIL');
        await deleteFiles(deployment.id);
    }
}

initRedis()
    .then(failInterruptedBuilds)
    .then(startBuilds)
    .catch((err) => console.error('Startup error:', err));


io.on('connection', (socket) => {
    socket.on('subscribe', (channel) => {
        socket.join(channel);
        socket.emit('message', `Joined ${channel}`);
    });
});



// Deploy on push. Before express.json(), because the signature covers the raw bytes.
app.post('/webhooks/github', express.raw({ type: '*/*', limit: '25mb' }), async (req, res) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) return res.status(404).json({ error: 'Webhooks are not set up' });
    if (!validWebhook(secret, req.body, req.get('x-hub-signature-256'))) {
        return res.status(401).json({ error: 'Wrong signature' });
    }
    if (req.get('x-github-event') !== 'push') return res.json({ status: 'ignored' });

    let push;
    try {
        push = JSON.parse(req.body);
    } catch {
        return res.status(400).json({ error: 'Set the webhook content type to application/json' });
    }
    const projects = await prisma.project.findMany({
        where: { OR: pushedRepo(push).map((url) => ({ gitURL: { equals: url, mode: 'insensitive' } })) },
    });
    const deployments = [];
    for (const project of projects) deployments.push((await queueDeployment(project)).id);
    return res.json({ status: 'queued', data: { deployments } });
});

app.use(express.json());
app.use(cors({ origin: FRONTEND_URL, credentials: true }))

const COOKIE = { httpOnly: true, sameSite: 'lax', secure: FRONTEND_URL.startsWith('https:') };

app.get('/auth/github', (req, res) => {
    if (!GITHUB_CLIENT_ID) return res.redirect(FRONTEND_URL);
    // The same random value must come back, so nobody can finish a sign-in they didn't start.
    const state = crypto.randomUUID();
    res.cookie('state', state, { ...COOKIE, maxAge: 10 * 60 * 1000 });
    res.redirect(`https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: GITHUB_CLIENT_ID, state })}`);
});

app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    const expected = readCookie(req, 'state');
    if (!GITHUB_CLIENT_ID || !code || !expected || !sameText(expected, state)) {
        return res.status(400).send('This sign-in link has expired. Go back and try again.');
    }
    res.clearCookie('state', COOKIE);
    let login;
    try {
        login = await fetchLogin(GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, code);
    } catch (err) {
        console.error('Sign-in error:', err.message);
        return res.status(502).send("GitHub couldn't sign you in. Go back and try again.");
    }
    if (!ALLOWED_USERS.includes(login.toLowerCase())) {
        return res.status(403).send('This account may not use this server. Its owner can add you to GITHUB_USERS.');
    }
    res.cookie('session', createSession(GITHUB_CLIENT_SECRET, login), { ...COOKIE, maxAge: SESSION_MS });
    res.redirect(`${FRONTEND_URL}/projects`);
});

// Everything below this line needs a signed-in user, when sign-in is on.
app.use((req, res, next) => {
    if (!allowedOrigin(req)) return res.status(403).json({ error: 'Wrong origin' });
    if (GITHUB_CLIENT_ID) {
        req.user = signedInUser(req);
        if (!req.user) return res.status(401).json({ error: 'Sign in first' });
    }
    next();
});

app.get('/me', (req, res) => res.json({ status: 'success', data: { login: req.user || null } }));

app.post('/logout', (req, res) => {
    res.clearCookie('session', COOKIE);
    return res.json({ status: 'success', data: {} });
});

app.post('/project',async (req,res)=>{
    const schema = z.object({
        name: z.string(),
        gitURL: z.string()
    });
    const safeParseResult = schema.safeParse(req.body);

    if(!safeParseResult.success){
        return res.status(400).json({error:safeParseResult.error});
    }
    const {name,gitURL} = safeParseResult.data;
    const project = await prisma.project.create({
        data: {
            name,
            gitURL,
            subDomain: generateSlug()
        }
    });

    return res.json({ status: 'success', data: { project } });
})

app.get('/projects/:id/env', async (req, res) => {
    const project = await prisma.project.findUnique({ where: { id: req.params.id }, select: { env: true } });
    if (!project) return res.status(404).json({ error: 'Project not found' });
    return res.json({ status: 'success', data: { env: project.env } });
});

// Replaces all variables. Functions use them at once, builds and servers from the next deploy on.
// shortcut: stored as plain text, encrypt them before storing real secrets.
app.post('/projects/:id/env', async (req, res) => {
    const schema = z.object({ env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(5000)) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'Names can only use letters, numbers and _, and values must be text' });
    }
    const { count } = await prisma.project.updateMany({ where: { id: req.params.id }, data: { env: parsed.data.env } });
    if (count === 0) return res.status(404).json({ error: 'Project not found' });
    await publishEnv(req.params.id);
    return res.json({ status: 'success', data: { env: parsed.data.env } });
});

app.post('/deploy', async (req,res)=>{
    const { projectId } = req.body || {};
    if (typeof projectId !== 'string') {
        return res.status(400).json({ error: 'projectId is required' });
    }

    const project = await prisma.project.findUnique({
        where: {id:projectId}
    })
    if(!project){
        return res.status(404).json({error:'Project not found'});
    }
    const deployment = await queueDeployment(project);

    return res.json({ status: 'queued', data: { deploymentid: deployment.id,projectSlug: project.subDomain, url: `http://${project.subDomain}.${process.env.SITE_DOMAIN || 'localhost'}:8001` } });
})

// Rollback, or forward again: only the pointer moves, nothing is rebuilt.
app.post('/deployments/:id/live', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({
        where: { id: req.params.id },
        include: { project: true },
    });
    if (!deployment) return res.status(404).json({ error: 'Deployment not found' });
    if (!deployment.available) return res.status(409).json({ error: 'The files of this version are gone. Deploy again instead.' });
    try {
        if (deployment.isServer) await servers.start(deployment.id); // before visitors are sent to it
    } catch (err) {
        console.error(`Start ${deployment.id} error:`, err);
        return res.status(502).json({ error: "This version didn't start, so the live one stays." });
    }
    await makeLive(deployment.project, deployment);
    return res.json({ status: 'success', data: { liveDeploymentId: deployment.id } });
});

app.get('/projects', async (req, res) => {
    const projects = await prisma.project.findMany({
        include: {
            Deployment: {
                orderBy: { createdAt: 'desc' },
            },
        },
    });
    return res.json({ status: 'success', data: { projects } });
});

app.get('/deployments/:id', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({
        where: { id: req.params.id },
        include: {
            project: true,
            logs: { orderBy: { createdAt: 'asc' } },
        },
    });
    if (!deployment) {
        return res.status(404).json({ error: 'Deployment not found' });
    }
    return res.json({ status: 'success', data: { deployment } });
});

// What a deployed server printed, newest lines last.
app.get('/deployments/:id/output', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    if (!deployment?.isServer) return res.status(404).json({ error: 'This version is not a server' });
    return res.json({ status: 'success', data: { text: await servers.readLog(deployment.id) } });
});

const FILE_VIEW_BYTES = 200_000;

// The start of one published file, as text for the workspace.
app.get('/deployments/:id/file', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({ where: { id: req.params.id } });
    // Only paths from the saved list, so nobody can ask for something else in storage.
    const file = deployment?.available && deployment.files?.find(({ path }) => path === req.query.path);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (!file.size) return res.json({ status: 'success', data: { text: '', cut: false } }); // storage refuses a range of nothing
    const { Body } = await s3.send(new GetObjectCommand({
        Bucket: S3_BUCKET,
        Key: `__outputs/${deployment.id}/${file.path}`,
        Range: `bytes=0-${FILE_VIEW_BYTES - 1}`,
    }));
    return res.json({ status: 'success', data: { text: await Body.transformToString(), cut: file.size > FILE_VIEW_BYTES } });
});




server.listen(PORT, () => console.log(`API Server Running..${PORT}`))