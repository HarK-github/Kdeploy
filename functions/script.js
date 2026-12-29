const http = require('http');
const { createPlugin } = require('@extism/extism');
const { safeFetch } = require('./safeFetch.js');
const keys = require('./keys.js');

const PORT = process.env.PORT || 8002;
const BASE_PATH = `${keys.s3endpoint}/${keys.s3bucket}/__outputs`;
const MB = 1024 * 1024;
const MAX_RUNS = 4;
const CACHE_SIZE = 32;
const MAX_PAGES = [0x80, 0x08]; // 1024 pages of 64 KB = 64 MB
const cache = new Map(); // "slug/name" -> { etag, compiled }
let running = 0;

function send(res, status, message) {
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end(message);
}

// WebAssembly stores numbers in groups of 7 bits. The top bit of a byte says whether another one follows.
function readNumber(bytes, at) {
    let value = 0;
    let scale = 1;
    let byte;
    do {
        byte = bytes[at++];
        value += (byte & 127) * scale; // 127 keeps the 7 number bits
        scale *= 128;
    } while (byte & 128); // 128 is the "another byte" bit
    return [value, at];
}

// Go doesn't set a maximum memory, and Extism's maxPages doesn't cover the function's own memory.
function limitMemory(wasm) {
    let at = 8; // skip the file's 8-byte header
    while (at < wasm.length) {
        const [size, start] = readNumber(wasm, at + 1);
        const end = start + size;
        if (wasm[at] === 5) {
            const [, minEnd] = readNumber(wasm, start + 2); // where the minimum ends
            const section = [1, 1, ...wasm.subarray(start + 2, minEnd), ...MAX_PAGES];
            return Buffer.concat([
                wasm.subarray(0, at),                         // everything before
                Buffer.from([5, section.length, ...section]), // our new memory section
                wasm.subarray(end),                           // everything after
            ]);
        }
        at = end; // not the memory section, so jump to the next one
    }
    return wasm;
}

// Asks storage every time, so a redeploy is live at once, but only downloads and compiles a changed file.
// Returns null when the function doesn't exist.
async function loadFunction(id) {
    const [slug, name] = id.split('/');
    const old = cache.get(id);
    const file = await fetch(`${BASE_PATH}/${slug}/api/${name}.wasm`, {
        headers: old?.etag ? { 'If-None-Match': old.etag } : {},
    });
    if (file.status === 304) return old.compiled;
    if (file.status === 404 || file.status === 403) return null;
    if (!file.ok) throw new Error(`storage answered ${file.status}`);
    const wasm = new Uint8Array(await file.arrayBuffer());
    if (wasm.length > 20 * MB) throw new Error('wasm file is over 20 MB');

    const etag = file.headers.get('etag');
    const latest = cache.get(id);
    if (etag && latest?.etag === etag) return latest.compiled; // another request got here first
    if (!latest && cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value);
    const compiled = WebAssembly.compile(limitMemory(wasm)); // cache the promise, so requests at the same time share it
    cache.set(id, { etag, compiled });
    return compiled;
}

function failure(outcome, message) {
    return Object.assign(new Error(message), { outcome });
}

function classifyError(message) {
    const text = message.toLowerCase();
    if (text.includes('timeout') || text.includes('timed out')) return 'timeout';
    if (text.includes('memory') || text.includes('out of bounds')) return 'memory';
    if (text.includes('plugin-originated error') || text.includes('non-zero') || text.includes('exit')) return 'exit_error';
    return 'error';
}

async function runFunction(compiled, request, env) {
    const plugin = await createPlugin(
        { wasm: [{ module: compiled }] },
        {
            useWasi: true,
            runInWorker: true,
            timeoutMs: 2000,
            memory: { maxPages: 1024, maxHttpResponseBytes: 4 * MB },
            config: env,
            // Names from the owner's ALLOWED_HOSTS variable. Without it a function can't reach anything.
            allowedHosts: (env.ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean),
            allowHttpResponseHeaders: true,
            fetch: safeFetch,
        }
    );
    try {
        const out = await plugin.call('handle', JSON.stringify(request));
        if (out?.byteLength > 4 * MB) throw failure('output_too_large', 'output is over 4 MB');
        let reply;
        try {
            reply = out.json();
        } catch {
            throw failure('bad_json', 'output is not JSON');
        }
        if (reply?.error) throw failure('exit_error', reply.error); // from a JavaScript function, see action/compile.js
        if (!Number.isInteger(reply?.status) || reply.status < 100 || reply.status > 599) {
            throw failure('bad_status', `status is ${reply?.status}`);
        }
        return reply;
    } finally {
        await plugin.close().catch(() => {});
    }
}

async function handle(req, res) {
    const slug = (req.headers.host || '').split(/[.:]/)[0];
    const url = new URL(req.url, 'http://localhost');
    const name = url.pathname.replace('/api/', '');
    if (!/^[a-z0-9-]{1,63}$/.test(slug) || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) {
        return send(res, 400, 'bad function name');
    }

    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size <= MB) chunks.push(chunk); // keep reading past the limit so the client gets the 413
    }
    if (size > MB) return send(res, 413, 'body too large');

    if (running >= MAX_RUNS) {
        res.setHeader('Retry-After', '1');
        return send(res, 503, 'server busy');
    }
    running++;
    try {
        const id = `${slug}/${name}`;
        let compiled;
        try {
            compiled = await loadFunction(id);
        } catch (err) {
            console.error(`${id} load failed: ${err.message}`, err.cause || '');
            const invalid = err instanceof WebAssembly.CompileError;
            return send(res, 502, invalid ? 'function is not valid wasm' : "can't load function");
        }
        if (!compiled) return send(res, 404, 'function not found');

        const start = Date.now();
        // The proxy adds the project's variables. They aren't part of the visitor's request.
        const { 'x-kdeploy-env': env, ...headers } = req.headersDistinct;
        try {
            const reply = await runFunction(compiled, {
                method: req.method,
                path: url.pathname,
                query: Object.fromEntries(url.searchParams),
                headers,
                body: Buffer.concat(chunks).toString(),
            }, JSON.parse(Buffer.from(env?.[0] || 'e30', 'base64url'))); // e30 is {}
            const body = String(reply.body ?? '');
            res.writeHead(reply.status, reply.headers); // throws on a bad header
            res.end(body);
            console.log(`${id} ok in ${Date.now() - start}ms`);
        } catch (err) {
            const outcome = err.outcome || classifyError(err.message);
            console.error(`${id} ${outcome} in ${Date.now() - start}ms: ${err.message}`);
            send(res, 502, 'function failed');
        }
    } finally {
        running--;
    }
}

http.createServer({ maxHeaderSize: 256 * 1024 }, (req, res) => { // room for the variables
    handle(req, res).catch((err) => {
        console.error(`${req.headers.host}${req.url} failed:`, err.message);
        send(res, 400, 'bad request');
    });
}).listen(PORT, () => console.log(`functions running on :${PORT}, loading from ${BASE_PATH}`));
