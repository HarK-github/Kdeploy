const http = require('http');
const express = require('express')
const httpp = require('http-proxy')
const redis = require('redis');
const app = express()
// Reuse connections to storage: opening one per request was most of the work.
const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });
const proxy = httpp.createProxy({ agent });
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

app.use(async (req, res) => {
    let folder;
    try {
        folder = await findFolder(req.hostname.split('.')[0]);
    } catch (err) {
        console.error('Live lookup failed:', err.message);
        return res.status(503).send('Try again in a moment');
    }
    if (req.path.startsWith('/api/')) {
        // The functions service reads the folder from the Host, so it needs no Redis of its own.
        return functionsProxy.web(req, res, { target: keys.functionsurl, headers: { host: `${folder}.localhost` } });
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
    if (res.headersSent) return res.destroy();
    res.status(502).send("Can't load this site right now");
}
proxy.on('error', sendError);
functionsProxy.on('error', sendError);

app.listen(PORT, () => console.log(`proxy running on :${PORT}`));
