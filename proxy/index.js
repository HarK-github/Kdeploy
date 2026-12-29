const http = require('http');
const express = require('express')
const httpp = require('http-proxy')
const redis = require('redis');
const app = express()
// Reuse connections to storage: opening one per request was most of the work.
const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });
const proxy = httpp.createProxy({ agent });
const appsProxy = httpp.createProxy({ agent, xfwd: true });
const functionsProxy = httpp.createProxy({ agent, xfwd: true }); // xfwd keeps the visitor's Host in X-Forwarded-Host
const keys = require('./keys.js');

// disableOfflineQueue: without Redis, fail at once instead of leaving visitors waiting.
const client = redis.createClient({ url: keys.redisClient, disableOfflineQueue: true });
client.on('error', (err) => console.error('Redis Client Error:', err.message));
client.connect().catch(() => {});

const PORT = 8001
const BASE_PATH = `${keys.s3endpoint}/${keys.s3bucket}/__outputs`;

function serveFile(req, res, folder) {
    proxy.web(req, res, {
        target: `${BASE_PATH}/${folder}/`,
        changeOrigin: true,
        selfHandleResponse: true, // so a missing page can be replaced, see proxyRes
    });
}

// my-app.localhost -> live:my-app -> the folder of the live deployment.
// Without a pointer the name is the folder: a preview link (<deploymentId>.localhost),
// or a site deployed before versions existed.
async function findFolder(name) {
    return (await client.get(`live:${name}`)) || name;
}

// A live server's pointer is app:<deploymentId>. Its container has the same name on the apps network.
const appTarget = (folder) => folder.startsWith('app:') && `http://kdeploy-app-${folder.slice(4)}:3000`;

app.use(async (req, res) => {
    let folder;
    try {
        folder = await findFolder(req.hostname.split('.')[0]);
    } catch (err) {
        console.error('Live lookup failed:', err.message);
        return res.status(503).send('Try again in a moment');
    }
    if (appTarget(folder)) return appsProxy.web(req, res, { target: appTarget(folder) });
    if (req.path.startsWith('/api/')) {
        // The functions service has no Redis of its own, so it gets the folder and the variables from here.
        // The header is always set, so a visitor can't send their own.
        const env = await client.get(`env:${folder}`).catch(() => null);
        const headers = { host: `${folder}.localhost`, 'x-kdeploy-env': Buffer.from(env || '{}').toString('base64url') };
        return functionsProxy.web(req, res, { target: keys.functionsurl, headers });
    }
    const [path, query] = req.url.split('?');
    if (path.endsWith('/')) req.url = `${path}index.html${query ? `?${query}` : ''}`;
    res.locals.folder = folder;
    serveFile(req, res, folder);
})

proxy.on('proxyRes', (file, req, res) => {
    // Storage has no file called /about: the site's own JavaScript draws that page, so send index.html.
    // Only for pages. A missing script or image must stay a 404.
    const missing = file.statusCode === 404 || file.statusCode === 403;
    if (missing && req.url !== '/index.html' && req.headers.accept?.includes('text/html')) {
        file.resume();
        req.url = '/index.html';
        return serveFile(req, res, res.locals.folder);
    }
    // The same address shows another version after a deploy, so browsers must check before reusing a file.
    res.writeHead(file.statusCode, { ...file.headers, 'cache-control': 'no-cache' });
    file.pipe(res);
})

function sendError(err, req, res) {
    console.error(`${req.headers.host}${req.url} failed:`, err.message);
    if (res.headersSent || !res.status) return res.destroy(); // a WebSocket has no status
    res.status(502).send("Can't load this site right now");
}
proxy.on('error', sendError);
functionsProxy.on('error', sendError);
appsProxy.on('error', sendError);

const server = app.listen(PORT, () => console.log(`proxy running on :${PORT}`));

// WebSockets, for example Socket.IO. Only servers have them.
server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {});
    const folder = await findFolder((req.headers.host || '').split('.')[0]).catch(() => '');
    if (!appTarget(folder)) return socket.destroy();
    appsProxy.ws(req, socket, head, { target: appTarget(folder) });
});
