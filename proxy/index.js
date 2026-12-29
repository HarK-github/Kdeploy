const http = require('http');
const express = require('express')
const httpp = require('http-proxy')
const app = express()
// Reuse connections to storage: opening one per request was most of the work.
const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });
const proxy = httpp.createProxy({ agent });
const keys = require('./keys.js');

const PORT = 8001
const BASE_PATH = `${keys.s3endpoint}/${keys.s3bucket}/__outputs`;

function serveFile(req, res, folder) {
    proxy.web(req, res, {
        target: `${BASE_PATH}/${folder}/`,
        changeOrigin: true,
        selfHandleResponse: true, // so a missing page can be replaced, see proxyRes
    });
}

app.use((req, res) => {
    const folder = req.hostname.split('.')[0];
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
    res.writeHead(file.statusCode, file.headers);
    file.pipe(res);
})

proxy.on('error', (err, req, res) => {
    console.error(`${req.headers.host}${req.url} failed:`, err.message);
    if (res.headersSent) return res.destroy();
    res.status(502).send("Can't load this site right now");
})

app.listen(PORT, () => console.log(`proxy running on :${PORT}`));
