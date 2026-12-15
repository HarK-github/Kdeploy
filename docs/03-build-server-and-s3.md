# `build-server` & S3/MinIO Deep Dive

The `build-server` is the workhorse of **Kdeploy**. Its job is deceptively simple on paper:
1. Clone a Git repository into `/home/app/output`.
2. Run `npm install && npm run build`.
3. Stream every line of build output to Redis (`log:<PROJECT_ID>`).
4. Recursively walk `/home/app/output/dist` and upload every file to S3/MinIO under `__outputs/<PROJECT_ID>/...` with the correct `Content-Type`.
5. Exit cleanly so Docker (`--rm` / `AutoRemove: true`) destroys the container.

In practice, almost every subtle bug in the project happened right here. Documenting each one gives a complete picture of Node.js filesystem APIs, AWS SDK v3 internals, and S3 URL resolution.

---

## 1. `main.sh`: The Container Entrypoint

Our `build-server/main.sh` is a minimal shell script:

```sh
#!/bin/sh
set -e

export GIT_REPO_URL="$GIT_REPO_URL"
git clone "$GIT_REPO_URL" /home/app/output
exec node script.js
```

### Bug We Hit: `fatal: repository '' does not exist`
When we first ran:
```powershell
docker run --rm -e GIT_REPOSITORY__URL="https://github.com/patrickjmeurer/viterc.git" -e PROJECT_ID="test-1" build-server
```
It failed immediately with:
```text
fatal: repository '' does not exist
```
**Why:** `main.sh` reads `$GIT_REPO_URL`, while our `docker run` command passed `GIT_REPOSITORY__URL` (the name used in some online tutorials). Because `$GIT_REPO_URL` was unset, `git clone "" /home/app/output` failed.

**Also note `set -e` and `exec`:**
- `set -e` ensures that if `git clone` fails (bad URL, private repo, network timeout), the container exits immediately instead of running `script.js` on an empty folder.
- `exec node script.js` replaces the shell process (PID 1) with Node.js, so signals and exit codes propagate cleanly to Docker.

---

## 2. `script.js`: Every Bug We Found and Fixed

Here is our initial `script.js` compared against every fix we had to make:

### Bug 1: Variable Shadowing (`const S3Client = new S3Client(...)`)
Initially, line 4 imported the class and line 8 created the instance with the **exact same name**:
```js
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const S3Client = new S3Client({ ... });
```
In JavaScript, `const` is block-scoped and subject to the **Temporal Dead Zone (TDZ)**. Declaring `const S3Client` shadows the imported `S3Client` across the entire file scope, throwing:
```text
ReferenceError: Cannot access 'S3Client' before initialization
```
**Fix:** Rename the instance to lowercase `s3Client` (`const s3Client = new S3Client(...)`) and update `S3Client.send(command)` to `s3Client.send(command)`.

### Bug 2: `PutObjectCoomand` Typo
`new PutObjectCoomand({...})` would throw `ReferenceError: PutObjectCoomand is not defined` after the build finished. Fixed to `PutObjectCommand`.

### Bug 3: `p.stdout.on('error', ...)` & `data.toString()`
Initially we wrote:
```js
p.stdout.on('error', function(error) {
    console.log('Err:', data.toString());
})
```
Two issues here:
1. `error` was the parameter, but the body referenced `data.toString()` (`ReferenceError: data is not defined`).
2. `npm install` and `vite build` write warnings and build errors to **`p.stderr`** (`'data'` event), not `p.stdout` (`'error'` event).
3. Later, when we switched to `publishLog`, calling `publishLog('Err:', error.toString())` dropped the error message because `publishLog(log)` only accepted one parameter!

**Fix:**
```js
p.stderr.on('data', function(error) {
    publishLog(`Err: ${error.toString()}`);
});
```

### Bug 4: `fs.readdirSync` Relative Paths & `fs.lstat().isDirector()`
Initially, the upload loop looked like:
```js
const distFolderContents = fs.readdirSync(distFolderPath, { recursive: true });

for (const filePath of distFolderContents) {
    if (fs.lstat(filePath).isDirector()) continue;
    const fileStrem = fs.createReadStream(filePath);
    ...
}
```
Three separate bugs were hiding in those 4 lines:
1. **`fs.lstat` is asynchronous** (returns `undefined` without a callback/promise), so `.isDirector()` throws `TypeError: Cannot read properties of undefined`. It must be synchronous **`fs.lstatSync(...)`**.
2. **`isDirector()` is a typo** for **`isDirectory()`**.
3. **`readdirSync(distFolderPath, { recursive: true })` returns paths relative to `distFolderPath`** (e.g., `index.html`, `assets/index-D9JrGsnJ.js`), **not** full paths. Passing `assets/index-D9JrGsnJ.js` directly to `fs.lstatSync` or `fs.createReadStream` looks in `/home/app/assets/...` instead of `/home/app/output/dist/assets/...`, throwing `ENOENT`.

**Fix:**
```js
for (const filePath of distFolderContents) {
    const fullPath = path.join(distFolderPath, filePath);
    if (fs.lstatSync(fullPath).isDirectory()) continue;

    const fileStream = fs.createReadStream(fullPath);
    const s3Key = `__outputs/${PROJECT_ID}/${filePath.replace(/\\/g, '/')}`;
    ...
}
```
*(Notice `.replace(/\\/g, '/')`: if you ever run `script.js` directly on Windows for local debugging, `path` uses backslashes `\` which would break S3 URLs; normalizing to `/` makes it cross-platform.)*

### Bug 5: Missing `ContentType` Fallback
`mime.lookup(fullPath)` returns `false` (boolean) for files with unknown or missing extensions (like `CNAME`, `.nojekyll`, or extensionless files). Passing `ContentType: false` to `@aws-sdk/client-s3` fails request validation.
**Fix:** `ContentType: mime.lookup(fullPath) || 'application/octet-stream'`.

### Bug 6: Never Calling `init()` & Checking Exit Code
In the very first version of `script.js`, `async function init()` was defined but never called at the bottom of the file. And in `p.on('close', async function(code) { ... })`, if `npm run build` failed (exit code non-zero), it still tried to read `output/dist` and crashed with `ENOENT`. Adding `if (code !== 0) { ... return; }` prevents crashing on failed user builds.

---

## 3. Debugging AWS SDK v3 + MinIO Errors

Once `npm install` and `vite build` succeeded (`dist/index.html`, `dist/assets/*.js` built in ~6–10 seconds), we hit **three consecutive AWS SDK errors** before the first successful upload to MinIO. Each one taught us something important about how `@aws-sdk/client-s3` works:

### Error 1: `Error: Resolved credential object is not valid`
```text
Error: Resolved credential object is not valid
    at SignatureV4SignWithCredentials.validateResolvedCredentials
```
**Cause:** `keys.s3accesskey` and `keys.s3secretkey` were `undefined` inside the container because `.env` wasn't passed via `--env-file .env`. AWS SDK SigV4 signing requires non-empty `accessKeyId` and `secretAccessKey` strings.

### Error 2: `TypeError: Invalid URL` (`input: 'minioadmin'`)
```text
TypeError: Invalid URL
  code: 'ERR_INVALID_URL',
  input: 'minioadmin'
```
**Cause:** `endpoint` in `new S3Client({...})` was accidentally wired to `keys.s3accesskey` (`'minioadmin'`) instead of `keys.s3endpoint` (`'http://host.docker.internal:9000'`). The SDK tried to `new URL('minioadmin')` and threw `ERR_INVALID_URL`.

### Error 3: `Error: getaddrinfo ENOTFOUND build-bucket.host.docker.internal`
This is a classic S3 gotcha!
```text
Error: getaddrinfo ENOTFOUND build-bucket.host.docker.internal
```
**Cause:** By default, AWS S3 uses **virtual-hosted-style** URLs: it prepends the bucket name as a subdomain in front of your endpoint:
- Virtual-hosted style: `http://build-bucket.host.docker.internal:9000/__outputs/test-1/index.html`
- Path style: `http://host.docker.internal:9000/build-bucket/__outputs/test-1/index.html`

DNS has no idea what `build-bucket.host.docker.internal` is, so DNS lookup fails with `ENOTFOUND`.

**Fix:** Add **`forcePathStyle: true`** to `S3Client`:
```js
const s3Client = new S3Client({
    region: 'us-east-1',
    endpoint: keys.s3endpoint, // http://host.docker.internal:9000
    forcePathStyle: true,
    credentials: {
        accessKeyId: keys.s3accesskey,
        secretAccessKey: keys.s3secretkey
    }
});
```

---

## 4. Redis Log Publishing & Clean Container Exit

To stream logs from inside the ephemeral `build-server` container to `api-server`, we added `redis`:

```js
const redis = require('redis');
const client = redis.createClient({
    url: process.env.REDIS_CLIENT || 'redis://host.docker.internal:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));
```

### Two Remaining Gotchas to Remember in `build-server/script.js`:
1. **No Top-Level `await` in CommonJS:**
   Putting `await client.connect();` at the top level of a `.js` file with `"type": "commonjs"` in `package.json` throws `SyntaxError: await is only valid in async functions`. Always call `await client.connect()` **inside `async function init()`**.
2. **Use `host.docker.internal:6379`, Not `localhost:6379`:**
   Inside the `build-server` container, `localhost` is the container itself. Connecting to `redis://host.docker.internal:6379` reaches Redis on the host.
3. **Call `await client.quit()` When Done:**
   An open Redis TCP socket keeps Node.js's event loop alive forever—meaning your `build-server` container would never exit after finishing the upload! Always `await client.quit()` in a `finally` block (or both after the upload loop and inside the `code !== 0` failure path) so `AutoRemove: true` can clean up the container.

---

## 5. Reference: Clean `build-server/script.js`

```js
const keys = require('./keys.js');
const { exec } = require('child_process');
const fs = require('fs');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const path = require('path');
const mime = require('mime-types');
const redis = require('redis');

const client = redis.createClient({
    url: process.env.REDIS_CLIENT || 'redis://host.docker.internal:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));

const s3Client = new S3Client({
    region: 'us-east-1',
    endpoint: keys.s3endpoint || 'http://host.docker.internal:9000',
    forcePathStyle: true,
    credentials: {
        accessKeyId: keys.s3accesskey,
        secretAccessKey: keys.s3secretkey
    }
});

const PROJECT_ID = process.env.PROJECT_ID;

async function publishLog(log) {
    await client.publish(`log:${PROJECT_ID}`, JSON.stringify({ log }));
}

async function init() {
    await client.connect();
    await publishLog('Executing script.js');

    const outDirPath = path.join(__dirname, 'output');
    const p = exec(`cd ${outDirPath} && npm install && npm run build`);

    p.stdout.on('data', (data) => publishLog(data.toString()));
    p.stderr.on('data', (error) => publishLog(`Err: ${error.toString()}`));

    p.on('close', async (code) => {
        try {
            if (code !== 0) {
                await publishLog(`Build failed with exit code ${code}`);
                return;
            }
            await publishLog('Build complete');
            const distFolderPath = path.join(__dirname, 'output', 'dist');
            const distFolderContents = fs.readdirSync(distFolderPath, { recursive: true });

            for (const filePath of distFolderContents) {
                const fullPath = path.join(distFolderPath, filePath);
                if (fs.lstatSync(fullPath).isDirectory()) continue;

                const fileStream = fs.createReadStream(fullPath);
                const s3Key = `__outputs/${PROJECT_ID}/${filePath.replace(/\\/g, '/')}`;
                const command = new PutObjectCommand({
                    Bucket: keys.s3bucket || 'build-bucket',
                    Key: s3Key,
                    Body: fileStream,
                    ContentType: mime.lookup(fullPath) || 'application/octet-stream'
                });
                await s3Client.send(command);
            }
            await publishLog('Upload complete');
        } finally {
            await client.quit();
        }
    });
}

init();
```

---

## 6. How `build-server` Handles Different Frontend Frameworks

Right now, `build-server/script.js` hardcodes two assumptions:
1. The build command is `npm install && npm run build`.
2. The compiled static assets land in `/home/app/output/dist`.

Let's understand how this behaves across real-world JavaScript frameworks so you know what works out of the box and how to extend it later:

| Framework | Default Build Command | Default Output Folder | Works Out of the Box? |
| :--- | :--- | :--- | :--- |
| **Vite (React, Vue, Svelte)** | `npm run build` | `dist/` | **Yes** (`viterc.git` built to `dist/` in ~6–10s) |
| **Create React App (CRA)** | `npm run build` | `build/` | Needs `build/` fallback if `dist/` doesn't exist |
| **Next.js (`output: 'export'`)** | `npm run build` | `out/` | Needs `out/` fallback (dynamic SSR Next.js requires a Node runtime, not static S3) |
| **Plain HTML/CSS/JS** | None | `./` (root) | Needs a check for `package.json` |

A clean 5-line improvement you can add to `script.js` later is auto-detecting the output folder:
```js
const possibleDirs = ['dist', 'build', 'out'].map(d => path.join(__dirname, 'output', d));
const distFolderPath = possibleDirs.find(d => fs.existsSync(d));
if (!distFolderPath) {
    await publishLog('Err: No dist/, build/, or out/ directory found');
    return;
}
```

---

## 7. Understanding `fs.readdirSync(..., { recursive: true })` & MIME Types

Why did we use `fs.readdirSync(distFolderPath, { recursive: true })` instead of writing a manual recursive directory walker?
- Added in **Node.js 18.17 / 20+**, `{ recursive: true }` returns every file and subdirectory path inside `dist/` in a single array, e.g.:
  ```js
  [
    'index.html',
    'assets',
    'assets/react-CHdo91hT.svg',
    'assets/index-DvfQ-NUa.css',
    'assets/index-D9JrGsnJ.js'
  ]
  ```
- Notice that `'assets'` (the directory itself) is included in that array! That is **why** `if (fs.lstatSync(fullPath).isDirectory()) continue;` is mandatory—if you tried to `fs.createReadStream` on a directory and send it to MinIO, Node would throw `EISDIR: illegal operation on a directory, read`.

### Why `ContentType` Matters When Uploading to S3/MinIO
If you omit `ContentType` in `PutObjectCommand`, S3/MinIO defaults every file to `binary/octet-stream` or `application/octet-stream`. When a browser requests `index.html` or `index-D9JrGsnJ.js` with `application/octet-stream`:
- The browser **downloads** `index.html` instead of rendering it!
- Strict ES module `<script type="module" src="...">` tags **refuse to execute** JavaScript files unless the server returns `application/javascript` or `text/javascript`.

Using `mime.lookup(fullPath) || 'application/octet-stream'` guarantees:
- `.html` → `text/html`
- `.js` → `application/javascript`
- `.css` → `text/css`
- `.svg` → `image/svg+xml`

And `reverse-proxy` simply passes MinIO's `Content-Type` header straight through to the browser!

---

## 8. Verifying `build-server` Uploads in MinIO

Whenever you test `build-server`, here is the 3-step verification checklist:
1. **Check build logs:** Confirm `✓ built in ...s` and `Build complete` appear without `ENOENT` or `ERR_INVALID_URL`.
2. **Inspect MinIO Console (`http://localhost:9001`):**
   Open `Buckets` → `build-bucket` → `__outputs` → `<PROJECT_ID>` (`test-1`). You should see `index.html` and the `assets/` folder with non-zero file sizes.
3. **Verify `docker ps -a`:** If you ran with `--rm` (or `AutoRemove: true` via `dockerode`), the `build-server` container should automatically disappear once `client.quit()` runs. If a container stays stuck in `Up` state after `Upload complete`, it means an open handle (almost always an unclosed Redis `client`) is keeping Node.js alive.

---

## 9. Testing `build-server` Locally Without Docker (Fast Iteration Loop)

When you are actively debugging `build-server/script.js`, rebuilding the Docker image on every tiny change can feel slow. You can test `script.js` directly on Windows in 2 seconds:

1. **Clone any test repository** into `build-server/output`:
   ```powershell
   cd build-server
   git clone https://github.com/patrickjmeurer/viterc.git output
   ```
2. **Run `script.js` with PowerShell environment variables** pointing to `localhost` (not `host.docker.internal`, since you're on Windows directly):
   ```powershell
   $env:PROJECT_ID="local-test"
   $env:S3_BUCKET="build-bucket"
   $env:S3_ENDPOINT="http://localhost:9000"
   $env:S3_ACCESS_KEY="minioadmin"
   $env:S3_SECRET_KEY="minioadmin"
   $env:REDIS_CLIENT="redis://localhost:6379"
   node script.js
   ```
3. **Once it works cleanly on Windows**, delete `build-server/output` (so you don't accidentally copy a 100 MB `node_modules` folder into the Docker build context!), add `output` to `build-server/.dockerignore`, and run `docker build -t build-server .` to package it into the container.

### Why Adding `output` and `node_modules` to `.dockerignore` Matters
If you ever run `script.js` locally on Windows, `build-server/output/node_modules` and `build-server/node_modules` will exist on your disk. Without a `.dockerignore` file, `docker build` sends those hundreds of megabytes to the Docker daemon on every build (`transferring context: ...`). Adding:
```text
node_modules
output
.env
```
to `build-server/.dockerignore` keeps the build context under a few kilobytes (`155B`) and prevents local test artifacts from leaking into your image.

---

## 10. Later Updates: Removing `main.sh` & `.env` from `build-server`

In our final cleanup of `build-server`, we made the image **stateless and self-contained** by removing both `COPY .env .env` and `main.sh` from `build-server/Dockerfile`:

```dockerfile
WORKDIR /home/app

COPY package*.json .
RUN npm install

COPY script.js script.js
COPY keys.js keys.js
RUN chmod 777 script.js
ENTRYPOINT [ "sh", "-c", "git clone \"$GIT_REPO_URL\" /home/app/output && exec node script.js" ]
```

### Why This Was Better (and What Broke Along the Way)
1. **Inlining `main.sh` into `ENTRYPOINT`:**
   - Removes an extra script file and completely avoids Windows CRLF (`\r\n`) line-ending errors inside Linux containers.
   - **Gotcha we hit:** After removing `COPY main.sh main.sh`, we left `RUN chmod 777 main.sh` in the `Dockerfile`, which failed the build until we removed that line too.
2. **Removing `COPY .env .env`:**
   - Keeps credentials out of the Docker image layer.
   - **Gotcha we hit:** Removing `.env` while `api-server` only passed `GIT_REPO_URL` and `PROJECT_ID` meant `keys.redisClient` and `keys.s3endpoint` became `undefined`, causing `build-server` to fail with `ECONNREFUSED 127.0.0.1:6379`.
   - **Final Solution:** `api-server` now passes `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `REDIS_CLIENT` explicitly in `docker.createContainer({ Env: [...] })`, and `build-server/script.js` also uses `keys.redisClient` (with `REDIS_CLIENT=redis://host.docker.internal:6379`) and `await client.quit()` after the upload loop so the container exits with code `0` and auto-removes cleanly.
3. **End-to-End Verification Result:**
   - Verified `viterc.git` cloned, built 36 modules in `6.28s`, streamed all logs via Redis (`[log:test-project]`), uploaded all 5 `dist/` files to MinIO (`build-bucket/__outputs/test-project/*`), and served HTTP `200` at `http://test-project.localhost:8001`.

---

## 11. Staged Execution (`spawn`) & Published File Manifest (`builder/`)

After renaming `build-server` → `builder`, we upgraded the runner from a single shell command to structured, per-stage execution:

1. **Moved `git clone` into `builder/script.js`:**
   - `builder/Dockerfile` now uses `ENTRYPOINT [ "node", "script.js" ]` so `script.js` connects to Redis *before* cloning and streams `clone` logs live too.
   - Replaced `exec('cd output && npm install && npm run build')` with a Promise-based `run(cmd, args, options, stage)` helper built on `spawn()`. Using `spawn` avoids shell-quoting issues with `GIT_REPO_URL` and lets us emit explicit stages: `'clone'` → `'install'` → `'build'` → `'upload'` → `'ready'` (or `'fail'`).
   - Added `p.on('error', reject)` inside `run()` so binary spawn errors reject cleanly, and placed `'ready'` at the end of `try` (never in `finally`, which also runs on failure).

2. **Sending the `files` manifest without `exec` or extra S3 reads:**
   - Why not `docker exec`? Containers launch with `AutoRemove: true` and vanish the instant a build exits.
   - Why not have `api/` call S3 `ListObjectsV2` on every page load? `builder/script.js` already calls `fs.lstatSync(fullPath)` while walking `dist/` to upload to MinIO, so recording `{ path: filePath.replace(/\\/g, '/'), size: stat.size }` costs zero extra I/O and keeps `api/` free of `@aws-sdk/client-s3`.
   - On completion, `builder/script.js` attaches `files` to the `'ready'` Redis payload (`publishLog('Upload Complete', 'ready', { files })`), keeping `files` cleanly separated from log text as its own JSON key.
