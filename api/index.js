const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');
const {generateSlug} = require('random-word-slugs');
const {
    sameText, validWebhook, pushedRepo, SESSION_MS, createSession, readSession, readCookie, fetchLogin,
} = require('./github.js');
const servers = require('./servers.js');
const { prisma, client, s3, S3_BUCKET, livePointer, makeLive, queueDeployment } = require('./store.js');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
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


const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

const PORT = 9002

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    // The worker and the builds publish these. It saves the logs, so nothing is lost while the API restarts.
    await subscriber.pSubscribe('status:*', (message, channel) => {
        io.to(channel.replace('status:', 'log:')).emit('status', JSON.parse(message));
    });
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
    });
}

// Redis keeps nothing on disk, so write every pointer again each time it connects.
client.on('ready', async () => {
    try {
        const projects = await prisma.project.findMany({ where: { liveDeploymentId: { not: null } } });
        const live = await prisma.deployment.findMany({ where: { id: { in: projects.map((p) => p.liveDeploymentId) } } });
        for (const project of projects) {
            const deployment = live.find(({ id }) => id === project.liveDeploymentId);
            if (deployment) await client.set(`live:${project.subDomain}`, livePointer(deployment));
        }
    } catch (err) {
        console.error('Restore live pointers error:', err);
    }
});

initRedis().catch((err) => console.error('Startup error:', err));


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

// Replaces all variables. They're used from the next deploy on.
// shortcut: stored as plain text, encrypt them before storing real secrets.
app.post('/projects/:id/env', async (req, res) => {
    const schema = z.object({ env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(5000)) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'Names can only use letters, numbers and _, and values must be text' });
    }
    const { count } = await prisma.project.updateMany({ where: { id: req.params.id }, data: { env: parsed.data.env } });
    if (count === 0) return res.status(404).json({ error: 'Project not found' });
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
            events: { orderBy: { id: 'asc' } },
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