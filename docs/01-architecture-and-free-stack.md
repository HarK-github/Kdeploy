# Kdeploy Architecture & Zero-Cost Stack Journey

Building a Vercel clone from scratch is one of the best ways to understand how modern cloud deployment platforms actually work under the hood. Most tutorials teach this architecture using paid AWS services—specifically **AWS ECS (Elastic Container Service)** with Fargate for running builds, **AWS S3** for storing static build artifacts, and sometimes **AWS CloudFront** or an EC2 instance for routing. While those services have free tiers, they almost always require a **credit card** for account verification and carry the risk of surprise bills if a container loops or storage spikes.

In **Kdeploy**, we set out to build the exact same production-grade microservice architecture **completely free, with zero credit card required**, running locally on Windows with Docker Desktop.

---

## 1. What Vercel Actually Does (The Mental Model)

When you push code to GitHub or click **Deploy** on Vercel, three distinct problems have to be solved:

1. **Orchestration (The Control Plane):** Someone needs to accept your GitHub repository URL, assign your project a unique subdomain (like `brave-lion`), spin up an isolated build environment, and stream live build logs back to your browser.
2. **Isolated Execution (The Build Runner):** You cannot run `npm install && npm run build` from untrusted user repositories directly on your API server—it would crash your server, leak environment variables, or cause dependency conflicts. Every build must run inside an **ephemeral, isolated container** that clones the repo, installs dependencies, runs the build, uploads the `dist/` folder to object storage, and destroys itself.
3. **Edge Routing (The Reverse Proxy):** When a user visits `https://test-1.yourplatform.com`, a lightweight HTTP proxy must inspect the incoming `Host` header, extract the subdomain (`test-1`), map it to the right folder in object storage (`__outputs/test-1/`), rewrite `/` to `/index.html`, and stream the HTML/CSS/JS back to the browser.

In Kdeploy, those three responsibilities map cleanly to three independent services:

```text
User / Frontend
   │
   ├── POST /project { gitUrl, slug } ──────────────────► api-server (Port 9002)
   │                                                            │
   │                                            spawns via Dockerode
   │                                                            ▼
   │                                                     build-server (ephemeral container)
   │                                                            │
   │                                        ┌───────────────────┴───────────────────┐
   │                                        ▼                                       ▼
   │                                  Redis Pub/Sub                           MinIO (S3 API)
   │                               (channel: log:<id>)                    (build-bucket/__outputs/<id>/)
   │                                        │                                       ▲
   │◄── Socket.IO (live logs) ────── api-server                                     │
   │                                                                                │
   └── GET http://<slug>.localhost:8001 ──────────────► reverse-proxy (Port 8001) ──┘
```

---

## 2. Swapping Paid Cloud Services for Free Local Equivalents

One of the earliest questions we asked was: *"How can I build a Vercel clone for free, without any cost or credit card?"* Here is how every AWS/cloud component was mapped to a 100% free local equivalent without changing the core architecture:

| Cloud Component (Paid / Card Required) | Kdeploy Free Local Equivalent | Why It Works as a 1:1 Drop-In |
| :--- | :--- | :--- |
| **AWS ECS / Fargate** | **Local Docker + `dockerode`** | Instead of calling `ECSClient.send(new RunTaskCommand(...))`, `api-server` talks directly to the Docker daemon (`//./pipe/docker_engine` on Windows or `/var/run/docker.sock` inside Linux containers) to launch `build-server` containers on demand with `AutoRemove: true`. |
| **AWS S3** | **MinIO (`pgsty/minio` / `minio.exe`)** | MinIO implements the exact same AWS S3 REST API. Your `build-server/script.js` still uses `@aws-sdk/client-s3` (`S3Client`, `PutObjectCommand`), just pointed at a local `endpoint` with `forcePathStyle: true`. |
| **AWS ElastiCache / Upstash** | **Redis (`redis` Docker image)** | Standard Redis Pub/Sub on port `6379`. Zero account setup, zero latency, and identical `ioredis` / `redis` client code. |
| **Custom Wildcard Domain + DNS** | **`*.localhost:8001`** | Modern browsers (Chrome, Edge, Firefox) automatically resolve any `*.localhost` subdomain (like `test-1.localhost`, `my-app.localhost`) to `127.0.0.1` without editing `C:\Windows\System32\drivers\etc\hosts`. |
| **Public Internet Exposure (Optional)** | **Cloudflare Tunnel / ngrok** | When you want to demo Kdeploy to someone outside your laptop, a free tunnel exposes your local `reverse-proxy` or `api-server` over HTTPS with no credit card. |

---

## 3. Why Use S3/MinIO at All? ("Can't I Just Save to a Folder?")

During our journey, a very smart question came up:

> *"Wait—aren't MinIO, LocalStack, and S3Mock just pretending to be S3? Can't I just skip S3 and write files to a local folder? Isn't using those a missed opportunity or overkill?"*

Let's break down the real engineering trade-off here:

### Option A: Local Folder / Shared Docker Volume
If everything runs on a **single machine**, `build-server` could mount a host folder (e.g., `-v ./outputs:/home/app/outputs`), copy `dist/` into `/home/app/outputs/<PROJECT_ID>/`, and `reverse-proxy` could simply serve files with `express.static('./outputs')`.
- **Pros:** Zero extra containers, zero S3 SDK boilerplate, fastest possible disk I/O.
- **Cons:** Tightly couples `build-server` and `reverse-proxy` to the **same physical hard drive**. The moment you scale `build-server` onto a separate worker VM or deploy `reverse-proxy` to a cloud server, a local folder stops working.

### Option B: Object Storage (MinIO / S3)
By keeping `@aws-sdk/client-s3` and talking to **MinIO**:
- **Decoupled architecture:** `build-server` and `reverse-proxy` only communicate over HTTP with an S3-compatible endpoint.
- **Production parity:** Moving Kdeploy from your laptop to AWS S3, Cloudflare R2, or Supabase Storage later requires changing **three environment variables** (`S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`)—zero code changes.
- **Resume value:** Interviewers immediately recognize S3 object-key patterns (`__outputs/${PROJECT_ID}/index.html`), `Content-Type` MIME headers, and path-style vs virtual-hosted-style S3 routing.

We decided to keep the S3 architecture and run **MinIO** locally—which led to one of our most educational debugging detours!

---

## 4. The S3 Emulator Detour: Docker Registry Blocks & License Tokens

Trying to run a free local S3 server taught us a real-world DevOps lesson: **Docker images and open-source licensing change over time.**

1. **Attempt 1: `minio/minio` on Docker Hub**
   We ran:
   ```powershell
   docker run -d --name minio -p 9000:9000 -p 9001:9001 -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin minio/minio server /data --console-address ":9001"
   ```
   **Result:** `pull access denied for minio/minio, repository does not exist or may require 'docker login'`. MinIO had pulled their official community images from Docker Hub.

2. **Attempt 2: `quay.io/minio/minio`**
   We tried Quay.io, MinIO's secondary registry.
   **Result:** `unexpected status from HEAD request to https://quay.io/v2/minio/minio/manifests/latest: 401 Unauthorized`.

3. **Attempt 3: `localstack/localstack`**
   We pulled `localstack/localstack:latest`, which downloaded cleanly, started, and **immediately exited**. Running `docker logs localstack` revealed:
   ```text
   Localstack returning with exit code 55. Reason:
   License activation failed!
   No credentials were found in the environment. Please set the LOCALSTACK_AUTH_TOKEN variable...
   ```
   Newer `localstack/localstack` images now gate startup behind an auth token.

4. **Solutions that worked 100% free with zero tokens:**
   - **MinIO Windows Binary (`minio.exe`):** Downloading `minio.exe` directly and running `.\minio.exe server C:\minio-data --console-address ":9001"` bypassed Docker registries completely.
   - **Community MinIO Image (`pgsty/minio`):** In Docker, `pgsty/minio` pulled cleanly without auth or tokens and exposed both port `9000` (S3 API) and `9001` (MinIO Web Console).
   - **Lightweight Alternative (`adobe/s3mock`):** For pure automated testing with auto-created buckets (`-e initialBuckets=kdeploy-outputs`), `adobe/s3mock` works with zero config.

---

## 5. End-to-End Data Flow Walkthrough

To cement the architecture, here is what happens millisecond-by-millisecond when you deploy `https://github.com/patrickjmeurer/viterc.git` with slug `test-1`:

1. **API Request (`api-server`):**
   A client sends `POST http://localhost:9002/project` with JSON `{ "gitUrl": "https://github.com/patrickjmeurer/viterc.git", "slug": "test-1" }`.
   `api-server` immediately responds with:
   ```json
   {
     "status": "queued",
     "data": {
       "projectSlug": "test-1",
       "url": "http://test-1.localhost:8001"
     }
   }
   ```
   It does **not** wait for `npm install` or `vite build` to finish—building can take 30 seconds to 5 minutes, which would time out an HTTP request.

2. **Container Spawn (`dockerode`):**
   In the background, `api-server` calls `docker.createContainer` with `Image: 'build-server'`, injecting `GIT_REPO_URL` and `PROJECT_ID`, and `HostConfig: { AutoRemove: true }`.

3. **Clone & Build (`build-server/main.sh` + `script.js`):**
   Inside the container, `main.sh` runs `git clone "$GIT_REPO_URL" /home/app/output` and then `exec node script.js`.
   `script.js` connects to Redis (`redis://host.docker.internal:6379`) and runs `cd /home/app/output && npm install && npm run build`.
   Every chunk of `stdout` and `stderr` is published to Redis on channel `log:test-1`.

4. **Live Log Streaming (`Redis` + `Socket.IO`):**
   `api-server` has a dedicated Redis `subscriber` client running `pSubscribe('log:*', ...)`. Whenever a message arrives on `log:test-1`, `api-server` logs it and emits `io.to('log:test-1').emit('message', message)` to any browser watching that project's room.

5. **Artifact Upload (`S3Client` → `MinIO`):**
   When `npm run build` exits with code `0`, `script.js` recursively reads `/home/app/output/dist`, skips directories, detects each file's MIME type (`text/html`, `application/javascript`, `text/css`, `image/svg+xml`), and uploads each file to MinIO under `build-bucket/__outputs/test-1/<relative-path>`. Then it calls `await client.quit()` so the container exits and auto-removes itself.

6. **Serving the Live Site (`reverse-proxy`):**
   When you open `http://test-1.localhost:8001`, `reverse-proxy` reads `req.hostname` (`test-1.localhost`), splits on `.` to get `test-1`, and proxies the request to `http://minio:9000/build-bucket/__outputs/test-1/index.html` (rewriting `/` to `/index.html`). MinIO streams the static files back with their exact `Content-Type`, and your React/Vite app loads in the browser.

---

## 6. Key Takeaways & Resume Framing

If you present **Kdeploy** on your resume or in an interview, here is how to describe what you built accurately:
- **Multi-service deployment platform** inspired by Vercel, composed of an Express/Dockerode orchestration API, isolated Docker build runners, S3-compatible object storage (MinIO), and a subdomain-routing HTTP reverse proxy.
- **Asynchronous build pipeline** with real-time log streaming using **Redis Pub/Sub** and **Socket.IO** rooms (`pSubscribe('log:*')`), decoupling build execution from HTTP request lifecycles.
- **Containerized local cloud emulation** using **Docker Compose** service discovery, custom `Dockerfile` layer caching, and path-style S3 uploads with automatic MIME-type detection.

---

## 7. Extending Kdeploy for Production & Resume Polish

While our local setup proves the entire pipeline works end-to-end without a single credit card, interviewers will often ask: *"How would you take this from your laptop to real users?"* Having clear, concrete answers—and understanding the exact code changes needed—elevates this from a weekend clone to a systems-engineering project.

### A. Building a Minimal Frontend Client (HTML + Socket.IO)

Even a 40-line frontend page makes Kdeploy immediately interactive in demos. Here is how a browser client triggers a deployment on `api-server` (`POST /project`) and subscribes to live build logs over Socket.IO:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Kdeploy — Deploy Static Sites</title>
  <script src="https://cdn.socket.io/4.8.4/socket.io.min.js"></script>
</head>
<body>
  <h1>Kdeploy</h1>
  <input id="gitUrl" type="text" placeholder="https://github.com/user/repo.git" style="width: 360px;" />
  <input id="slug" type="text" placeholder="optional-slug" />
  <button onclick="deploy()">Deploy</button>

  <p id="preview"></p>
  <pre id="logs" style="background:#111; color:#0f0; padding:12px; min-height:240px;"></pre>

  <script>
    const socket = io('http://localhost:9002');
    const logsEl = document.getElementById('logs');
    const previewEl = document.getElementById('preview');

    socket.on('message', (msg) => {
      logsEl.textContent += msg + '\n';
    });

    async function deploy() {
      logsEl.textContent = 'Queuing build...\n';
      const gitUrl = document.getElementById('gitUrl').value;
      const slug = document.getElementById('slug').value;

      const res = await fetch('http://localhost:9002/project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gitUrl, slug: slug || undefined })
      });

      const json = await res.json();
      const { projectSlug, url } = json.data;

      socket.emit('subscribe', `log:${projectSlug}`);
      previewEl.innerHTML = `Preview URL (once build finishes): <a href="${url}" target="_blank">${url}</a>`;
    }
  </script>
</body>
</html>
```

Notice how cleanly the frontend ties everything together:
1. `fetch('http://localhost:9002/project', ...)` triggers `api-server`, which spawns `build-server` and returns `{ projectSlug, url }`.
2. `socket.emit('subscribe', 'log:' + projectSlug)` joins the exact Socket.IO room that `api-server` emits to when `subscriber.pSubscribe('log:*', ...)` receives messages from Redis.
3. Once `Upload complete` appears in the terminal, clicking the `http://<projectSlug>.localhost:8001` link routes through `reverse-proxy` to MinIO and renders the deployed site.

### B. Security & Isolation Considerations

Running arbitrary `npm install && npm run build` from user-submitted GitHub repositories carries real security risks in production:
- **Resource Limits (CPU & RAM):** Without limits, a malicious or buggy repo can exhaust host memory. With `dockerode`, you can cap resources inside `HostConfig`:
  ```js
  HostConfig: {
      AutoRemove: true,
      Memory: 512 * 1024 * 1024, // 512 MB RAM cap
      NanoCpus: 1000000000       // 1 CPU core cap
  }
  ```
- **Secrets Leakage:** Never `COPY .env .` into `build-server` in production. Only pass the minimum required credentials at runtime, or better yet, generate **short-lived presigned upload URLs** in `api-server` so the untrusted `build-server` container never holds MinIO/S3 admin keys at all.
- **Git Clone Safety:** Always validate `gitUrl` (e.g., allow only `https://github.com/...` URLs) so a user cannot pass `file:///etc/passwd` or arbitrary local paths to `git clone`.

### C. Interview Q&A Cheat Sheet

1. **"Why did you use Redis Pub/Sub instead of having `api-server` read `container.logs()` directly?"**
   *Answer:* Reading Docker logs via `dockerode` works on a single host, but decouples poorly if `build-server` moves to AWS ECS, Kubernetes, or a separate worker node. Redis Pub/Sub gives a unified message bus regardless of where the build container runs.
2. **"Why `reverse-proxy` instead of serving directly from MinIO?"**
   *Answer:* MinIO/S3 doesn't know how to map `test-1.localhost:8001/` to `/build-bucket/__outputs/test-1/index.html`. A reverse proxy handles wildcard subdomain parsing, default `index.html` rewriting, SPA fallback routing (e.g., returning `index.html` for React Router paths), and future features like custom domains or caching headers.
3. **"What happens if two users deploy the same `slug`?"**
   *Answer:* Currently, uploading to `__outputs/<slug>/` overwrites the previous deployment. In a full database-backed version (PostgreSQL + Prisma), each deployment gets a unique `deploymentId` (e.g., `dep_123`), and the reverse proxy looks up the active `deploymentId` for that subdomain—enabling instant rollbacks!
