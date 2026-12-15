# Backend (`api-server`) & Edge Routing (`reverse-proxy`) Deep Dive

While `build-server` handles the heavy lifting of cloning and compiling code, **`api-server`** and **`reverse-proxy`** are the two always-on Node.js services that make Kdeploy feel like a real cloud platform.

---

## Part A: `api-server` (Control Plane, Dockerode & Real-Time Logs)

`api-server` replaces **AWS ECS** + **API Gateway** + **WebSocket log streaming** in a single lightweight Express + Socket.IO service.

### 1. ECS Emulation with `dockerode`

In the AWS version of this architecture, `api-server` sends a `RunTaskCommand` to AWS ECS Fargate. Locally, we use **`dockerode`** (the official Node.js client for the Docker Engine API).

#### Confusion #1: Remote TLS Config vs. Local Docker Desktop
Initially, `api-server/index.js` had a copy-pasted remote TLS configuration:
```js
const dockers = new Docker({
    host: '192.168.1.10',
    port: process.env.DOCKER_PORT || 2375,
    ca: fs.readFileSync('ca.pem'),
    cert: fs.readFileSync('cert.pem'),
    key: fs.readFileSync('key.pem'),
    version: 'v1.25'
});
```
This failed immediately because `fs` wasn't imported, `192.168.1.10` wasn't our machine, and `ca.pem`/`cert.pem`/`key.pem` didn't exist.

**How `new Docker()` actually works:**
Calling `new Docker()` with **no arguments** automatically detects the host OS:
- **On Windows (Docker Desktop):** Connects to the named pipe `//./pipe/docker_engine`.
- **On Linux / inside a Docker container:** Connects to `/var/run/docker.sock` (which we mounted in `docker-compose.yml`).

#### Spawning `build-server` on Demand
In `POST /project`:
```js
app.post('/project', (req, res) => {
    const { gitUrl, slug } = req.body;
    const projectSl = slug || generateSlug();
    const docker = new Docker();

    docker.createContainer({
        Image: 'build-server',
        Env: [`GIT_REPO_URL=${gitUrl}`, `PROJECT_ID=${projectSl}`],
        HostConfig: { AutoRemove: true }
    }).then((container) => {
        return container.start();
    }).catch((err) => {
        console.log(err);
    });

    return res.json({
        status: 'queued',
        data: { projectSlug: projectSl, url: `http://${projectSl}.localhost:8001` }
    });
});
```
Key details here:
- **`Image: 'build-server'`**: Docker looks up `build-server:latest` in your **local Docker image cache** (created by `docker build -t build-server .` or `docker compose --profile worker build`).
- **`HostConfig: { AutoRemove: true }`**: Equivalent to `docker run --rm`. Once `main.sh` and `script.js` finish and exit, Docker automatically deletes the stopped container so your disk doesn't fill up with dead build containers.
- **Immediate `res.json(...)`**: Earlier, `POST /project` didn't call `res.json(...)` at all, leaving clients hanging. Returning `{ status: 'queued', ... }` immediately lets the frontend start listening on Socket.IO while the build runs asynchronously.

---

### 2. Redis Pub/Sub Intuition & `subscriber` Mode

When we added Redis to `api-server`, two major questions came up:
1. *"Why are we creating `client` and then duplicating it into `subscriber`? It isn't using `client` to subscribe!"*
2. *"Are we really subscribing to the logs, and where are we revealing them?"*

Here is the exact reason:
- In `redis` v4+, once a Redis connection calls `.subscribe()` or `.pSubscribe()`, that connection enters **Subscriber Mode**. While in Subscriber Mode, Redis **rejects** normal commands (`GET`, `SET`, `PUBLISH`) on that connection.
- By keeping `client` for normal Redis commands (if you ever store deployment statuses like `QUEUED` / `READY` / `FAILED`) and calling `const subscriber = client.duplicate()` strictly for `pSubscribe`, you avoid locking yourself out.
- **`pSubscribe('log:*', ...)`** is a **pattern subscribe**. Even though `build-server` publishes to specific channels like `log:test-1` or `log:brave-lion`, `api-server` doesn't need to know the `PROJECT_ID` in advance—`log:*` catches *every* project's logs automatically!

```js
const client = redis.createClient({
    url: process.env.REDIS_CLIENT || 'redis://localhost:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));

const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
    });
}
initRedis();
```

---

### 3. Why `server.listen(PORT)` Instead of `app.listen(PORT)`?

When we added `socket.io` to `api-server`, we changed the last line from `app.listen(PORT, ...)` to `server.listen(PORT, ...)`. Here is why that matters:

```js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
```

- When you call `app.listen(9002)`, Express creates its own **private internal `http.Server`** under the hood and starts listening on it. `io` (Socket.IO) wouldn't be attached to that internal server, so WebSocket handshakes to `ws://localhost:9002/socket.io/` would fail with 404.
- By explicitly creating `const server = http.createServer(app)`, passing `server` to `new Server(server, ...)`, and calling **`server.listen(PORT)`**, **both Express REST routes and Socket.IO WebSockets share port `9002`**.

#### How Clients Receive Logs ("Where Are We Revealing It?")
1. Right now, `console.log(\`[\${channel}]\`, message)` reveals logs in your `api-server` terminal.
2. In `io.on('connection', ...)`, a frontend client joins a room matching the Redis channel name:
   ```js
   io.on('connection', (socket) => {
       socket.on('subscribe', (channel) => {
           socket.join(channel); // e.g., "log:test-1"
           socket.emit('message', `Joined ${channel}`);
       });
   });
   ```
3. Whenever Redis delivers a message to `pSubscribe('log:*')`, `io.to(channel).emit('message', message)` pushes that log line **only** to browsers watching that specific project.

---

### 4. Port Conflict Lesson (`PORT = 9000` vs `9002`)
`api-server` originally used `PORT = 9000`, which collided with MinIO's S3 API on `9000`. Moving `api-server` to `9002` kept `9000` (MinIO S3), `9001` (MinIO Console), `8001` (Reverse Proxy), and `9002` (API Server) cleanly separated.

---

## Part B: `reverse-proxy` (Subdomain Routing & Static Serving)

`reverse-proxy` is a tiny (~30-line) Node.js service using `express` and `http-proxy` that turns `http://test-1.localhost:8001` into a live website served from MinIO.

### 1. Bugs We Fixed in `reverse-proxy/index.js`

Our initial `reverse-proxy/index.js` had four subtle issues:

```js
const express = require('express');
const httpProxy = require('http-proxy');
const app = express();
const proxy = httpProxy.createProxy();
const keys = require('./keys.js');

const PORT = 8001;
const BASE_PATH = `${keys.s3endpoint}/${keys.s3bucket}/__outputs`;

app.use((req, res) => {
    const hostname = req.hostname;
    const subdomain = hostname.split('.')[0];
    const resolved = `${BASE_PATH}/${subdomain}`;

    return proxy.web(req, res, {
        target: resolved,
        changeOrigin: true
    });
});

proxy.on('proxyReq', (proxyReq, req, res) => {
    const path = req.url;
    if (path === '/') {
        proxyReq.path += 'index.html';
    }
});

app.listen(PORT, () => console.log(`Reverse proxy running on ${PORT}`));
```

1. **Variable Name Mismatches:**
   - Declared `const resolved = ...` but passed `target: resolvesTo` (`ReferenceError: resolvesTo is not defined`).
   - Declared `const path = req.url` but checked `if (url === '/')` (`ReferenceError: url is not defined`).
2. **Port `8000` Conflict (`relatepack`):**
   When we first opened `http://test-1.localhost:8000`, a completely different app (`relatepack-relatepack-chat-1`) answered! Checking `docker ps` showed `relatepack` was already bound to `0.0.0.0:8000->8000/tcp`. Switching `reverse-proxy` to port **`8001`** immediately resolved the conflict.
3. **Missing `--env-file=.env` (`Cannot read properties of null (reading 'split')`):**
   Running `node index.js` without `--env-file=.env` left `keys.s3endpoint` as `undefined`. `http-proxy` tried to parse `undefined/test-1` and crashed inside `requires-port` with `Cannot read properties of null (reading 'split')`.
4. **Missing Bucket & `__outputs` Prefix (`<BucketName>test-1</BucketName>`):**
   When `BASE_PATH` was only `http://localhost:9000`, MinIO received `/test-1/index.html` and returned XML:
   ```xml
   <Error>
     <Code>AccessDenied</Code>
     <Message>Access Denied.</Message>
     <Key>__outputs/index.html</Key>
     <BucketName>test-1</BucketName>
     <Resource>/test-1/__outputs/index.html</Resource>
   </Error>
   ```
   MinIO treats the **first path segment** after `http://localhost:9000/` as the bucket name! Including `/${keys.s3bucket}/__outputs` in `BASE_PATH` fixes the URL to `http://localhost:9000/build-bucket/__outputs/test-1/index.html`.
5. **MinIO Bucket Access Policy (`private` vs `public`):**
   Because `http-proxy` forwards plain unauthenticated HTTP `GET` requests to MinIO (without signing them with `S3Client` SigV4 headers), `build-bucket` in MinIO **must** have its **Access Policy** set to **`public`** (read-only public access) in the MinIO Console (`http://localhost:9001` → Buckets → `build-bucket` → Summary → Access Policy → `public`).

---

## Summary: Service Port & Endpoint Map

| Service | Host Port (Windows) | Internal Docker Address | Purpose |
| :--- | :--- | :--- | :--- |
| **`api-server`** | `9002` | `http://api-server:9002` | `POST /project` + Socket.IO live logs |
| **`reverse-proxy`** | `8001` | `http://reverse-proxy:8001` | Serves `http://<slug>.localhost:8001` |
| **`minio` (S3 API)** | `9000` | `http://minio:9000` (`host.docker.internal:9000` from `build-server`) | Stores `__outputs/<slug>/*` in `build-bucket` |
| **`minio` (Web UI)** | `9001` | `http://localhost:9001` | Bucket management & file browser |
| **`redis-server`** | `6379` | `redis://redis-server:6379` (`host.docker.internal:6379` from `build-server`) | Pub/Sub channel `log:<slug>` |

---

## Part C: Full Reference Code & Debugging Walkthroughs

### 1. Clean `api-server/index.js` (Ready for Both Local Node & Docker Compose)

```js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Docker = require('dockerode');
const { generateSlug } = require('random-word-slugs');
const redis = require('redis');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = 9002;

const client = redis.createClient({
    url: process.env.REDIS_CLIENT || 'redis://localhost:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));

const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
    });
}
initRedis();

io.on('connection', (socket) => {
    socket.on('subscribe', (channel) => {
        socket.join(channel);
        socket.emit('message', `Joined ${channel}`);
    });
});

app.use(express.json());

app.post('/project', (req, res) => {
    const { gitUrl, slug } = req.body;
    const projectSl = slug || generateSlug();
    const docker = new Docker();

    docker.createContainer({
        Image: 'build-server',
        Env: [
            `GIT_REPO_URL=${gitUrl}`,
            `PROJECT_ID=${projectSl}`,
            `S3_BUCKET=${process.env.S3_BUCKET || 'build-bucket'}`,
            `S3_ENDPOINT=${process.env.BUILD_S3_ENDPOINT || 'http://host.docker.internal:9000'}`,
            `S3_ACCESS_KEY=${process.env.S3_ACCESS_KEY || 'minioadmin'}`,
            `S3_SECRET_KEY=${process.env.S3_SECRET_KEY || 'minioadmin'}`,
            `REDIS_CLIENT=${process.env.BUILD_REDIS_CLIENT || 'redis://host.docker.internal:6379'}`
        ],
        HostConfig: { AutoRemove: true }
    }).then((container) => {
        return container.start();
    }).catch((err) => {
        console.error('Docker spawn error:', err);
    });

    return res.json({
        status: 'queued',
        data: { projectSlug: projectSl, url: `http://${projectSl}.localhost:8001` }
    });
});

server.listen(PORT, () => console.log(`API Server Running..${PORT}`));
```

### 2. Why Passing `Env` from `api-server` to `build-server` Is Even Better
Notice in the `Env` array above: instead of relying on a `.env` file baked into the `build-server` Docker image, `api-server` passes `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `REDIS_CLIENT` explicitly when creating the container. That way:
- `build-server` stays completely **stateless and credential-free** on disk.
- Switching from local MinIO to AWS S3 or Cloudflare R2 only requires updating `api-server`'s environment variables—you don't even have to rebuild `build-server`.

---

## Part D: End-to-End Troubleshooting Guide

When testing Kdeploy end-to-end, use this quick diagnostic table if anything goes wrong:

1. **`POST /project` returns `Cannot find module 'random-word-slugs'`**
   - Run `npm install random-word-slugs` inside `api-server/` (or rebuild the `api-server` Docker image after installing it so `package.json` and `package-lock.json` include it).
2. **`http://<slug>.localhost:8001` shows a completely different app (e.g., `relatepack`)**
   - Check `docker ps` to see if another container is bound to that port. We hit this on port `8000` and moved `reverse-proxy` to `8001`.
3. **`http://<slug>.localhost:8001` returns MinIO `<Code>AccessDenied</Code>` XML**
   - Check `<BucketName>` and `<Resource>` in the XML!
   - If `<BucketName>` is your project slug (`test-1`), `BASE_PATH` in `reverse-proxy/index.js` is missing `/${keys.s3bucket}/__outputs`.
   - If `<BucketName>` is `build-bucket` and it still says `AccessDenied`, open MinIO Console (`http://localhost:9001`), go to `build-bucket` → **Summary** → **Access Policy**, and set it to **`public`**.
4. **React / Vite SPA routes (like `/about` or `/dashboard`) return 404 on refresh**
   - Static object storage looks for `__outputs/test-1/about`, which doesn't exist as a file. In `reverse-proxy`, you can handle this later by intercepting 404 responses from MinIO and falling back to `/index.html`—just like Vercel's `rewrites`!
5. **`api-server` logs nothing from Redis**
   - Confirm `redis-server` is running (`docker ps`), `build-server` is publishing to `redis://host.docker.internal:6379`, and `api-server` is using `redis://redis-server:6379` (in Compose) or `redis://localhost:6379` (on Windows).

---

## Part E: How `reverse-proxy` Handles Assets, Root Paths, and SPA Routing

Understanding how `http-proxy` rewrites requests in `reverse-proxy/index.js` clears up a lot of confusion about how static sites load CSS, JS, and images from MinIO.

When your browser loads `http://test-1.localhost:8001/`, it actually makes **multiple** HTTP requests:
1. `GET /` (with `Host: test-1.localhost:8001`)
   - `reverse-proxy` extracts `subdomain = 'test-1'` and sets `target = 'http://minio:9000/build-bucket/__outputs/test-1'`.
   - `proxy.on('proxyReq', ...)` sees `req.url === '/'`, so it appends `'index.html'` to `proxyReq.path`.
   - MinIO receives `GET /build-bucket/__outputs/test-1/index.html` and returns the HTML.
2. Inside `index.html`, Vite generated tags like:
   ```html
   <script type="module" crossorigin src="/assets/index-D9JrGsnJ.js"></script>
   <link rel="stylesheet" crossorigin href="/assets/index-DvfQ-NUa.css">
   ```
3. The browser then sends:
   - `GET /assets/index-D9JrGsnJ.js` (with `Host: test-1.localhost:8001`)
   - `GET /assets/index-DvfQ-NUa.css` (with `Host: test-1.localhost:8001`)
4. For those asset requests, `req.url` is **not** `'/'`, so `proxyReq` leaves the path untouched and forwards:
   - `GET /build-bucket/__outputs/test-1/assets/index-D9JrGsnJ.js`
   - `GET /build-bucket/__outputs/test-1/assets/index-DvfQ-NUa.css`

### What Happens If `changeOrigin: true` Is Missing?
In `proxy.web(req, res, { target: resolved, changeOrigin: true })`, `changeOrigin: true` rewrites the outgoing `Host` header from `test-1.localhost:8001` to `minio:9000` (or `localhost:9000`). Without `changeOrigin: true`, MinIO or S3 sees `Host: test-1.localhost:8001`, which can cause virtual-host routing mismatches or signature errors on cloud S3 buckets. Keeping `changeOrigin: true` ensures the upstream S3/MinIO server always sees the expected host header.

### Handling `proxy.on('error', ...)` So `reverse-proxy` Never Crashes
In production or local demos, if a user visits a subdomain whose MinIO container isn't up yet, `http-proxy` emits an `'error'` event. Without an error listener, Node.js throws an uncaught exception and crashes `reverse-proxy`. Adding:
```js
proxy.on('error', (err, req, res) => {
    console.error('Proxy error:', err.message);
    if (!res.headersSent) res.status(502).send('Upstream storage unavailable');
});
```
keeps the proxy resilient.

---

## Part F: Latest `api-server` Fixes (Container Spawn & `Env` Forwarding)

During end-to-end Docker Compose testing, we uncovered three important `api-server` bugs and clarified how Compose `environment:` interacts with `dockerode`:

### 1. `SyntaxError: Identifier 'Server' has already been declared`
`const { Server } = require('socket.io');` appeared twice in `api-server/index.js`, crashing the container on startup until the duplicate declaration was removed.

### 2. Why `docker-compose.yml` `environment:` on `build-server` Is Ignored by `dockerode`
A common point of confusion: we set `S3_BUCKET`, `S3_ENDPOINT`, and `REDIS_CLIENT` under `build-server:` in `docker-compose.yml`, expecting `api-server` to pick them up automatically when spawning `build-server`.
- **`docker.createContainer(...)` talks directly to the Docker daemon and completely ignores `docker-compose.yml`.**
- To pass config cleanly without baking `.env` into `build-server`, `api-server/index.js` now reads its own `process.env` (with `host.docker.internal` defaults) and forwards `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `REDIS_CLIENT` inside `Env: [...]`.

### 3. `ReferenceError: container is not defined`
When adding `console.log('Spawned container:', container.id)` for observability, putting it outside the `docker.createContainer(...).then((container) => { ... })` Promise chain threw `ReferenceError: container is not defined` on every `POST /project` call. Moving it inside `.then((container) => { console.log('Spawned container:', container.id); return container.start(); })` fixed it and confirmed container IDs + live `[log:<slug>]` messages in `docker compose logs api-server`.

---

## Part G: Real-Time Status Events, `http.createServer` Wrapping & Frontend Integration (`api/`)

After renaming `api-server` → `api` and `reverse-proxy` → `proxy`, we connected the staged builder logs and instant status events directly to the Next.js frontend:

### 1. Why `express()` → `http.createServer(app)` → `new Server(server)`
- `const app = express()` is just a request-handler function `(req, res) => ...`, not a server itself (`app.listen(...)` creates a hidden `http.Server` internally).
- Port `9002` must handle **both** normal REST requests (Express) and WebSocket / `/socket.io/` upgrades (Socket.IO), so we expose `const server = http.createServer(app)` explicitly and pass it to `new Server(server, { cors: { origin: '*' } })`.
- Inside `io.on('connection', (socket) => ...)`, `io` represents the whole server while `socket` represents one connected browser tab joining a room (`socket.join('log:' + subDomain)`).

### 2. Why `updateStatus('FAIL').catch(() => {})` Uses a Second `.catch()`
- Inside Docker's `.catch(async (err) => ...)`, `updateStatus('FAIL')` makes a network call to Postgres.
- If Postgres is also unreachable when Docker fails, an uncaught rejection inside `.catch()` would crash the Node server. Chaining `.catch(() => {})` safely swallows that secondary DB error.

### 3. Live `stage`, `status`, and `files` in the Frontend (`frontend/`)
- **`api/index.js` `updateStatus(status)`** (scoped inside `app.post('/deploy')`) updates Postgres (`startedAt` on `INPROGRESS`, `finishedAt` on `READY`/`FAIL`) and emits `io.to('log:' + project.subDomain).emit('status', { deploymentId, status, startedAt, finishedAt })`.
- **`frontend/lib/logs.js` (`parseLog` + `cleanLogLine`):** Maps `stage` directly to pipeline steps (`clone: 0`, `install: 1`, `build: 2`, `upload: 3`, `ready: 4`, `fail: -1`), ignores messages whose `deploymentId` doesn't match the active build, and forwards `files` when present.
- **`frontend/lib/api.js` (`watchBuild`):** Subscribes to `log:<subDomain>`, calls `catchUp()` via `GET /deployments/:id` once the room join notice arrives (in case an early status was missed before joining), and handles `'message'` (`line`, `step`, `files`) + `'status'` events without 2-second polling loops.
- **`/workspace` & `/deployments/[id]`:** Display persisted logs, build duration (`startedAt` → `finishedAt`), and the real file count/bundle size in the 3D **Files** panel and deployment header.
