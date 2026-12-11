# DevOps, Dockerfiles, and Docker Compose Deep Dive

The DevOps layer of **Kdeploy** is where most of our "aha!" moments—and some of our trickiest bugs—happened. Running one Node script on Windows is straightforward; orchestrating four interacting containers (`api-server`, `reverse-proxy`, `redis-server`, `minio`) plus dynamically spawned `build-server` containers requires understanding **image layers, build contexts, environment injection, port mapping, and container DNS networking**.

---

## 1. The `build-server` Dockerfile: Ubuntu vs. Alpine & Layer Caching

Our initial `build-server/Dockerfile` used `ubuntu:focal` and installed Node.js 20 and Git manually:

```dockerfile
FROM ubuntu:focal

RUN apt-get update
RUN apt-get install -y curl
RUN curl -sL https://deb.nodesource.com/setup_20.x | bash -
RUN apt-get upgrade -y
RUN apt-get install -y nodejs
RUN apt-get install git -y

WORKDIR /home/app

COPY package*.json .
RUN npm install

COPY main.sh main.sh
COPY script.js script.js
COPY keys.js keys.js

RUN chmod 777 main.sh
RUN chmod 777 script.js
ENTRYPOINT [ "/home/app/main.sh" ]
```

### Confusion #1: `apt-get updgrade -y` Typo
During an early build, Docker failed at step 5 with:
```text
E: Invalid operation updgrade
ERROR: failed to build: process "/bin/sh -c apt-get updgrade -y" did not complete successfully: exit code: 100
```
A simple typo (`updgrade` instead of `upgrade`) broke the layer.

### Confusion #2: Switching to `node:22-alpine`
We asked: *"Can I use Alpine?"*
Yes! `node:22-alpine` is dramatically smaller (~130 MB vs ~400+ MB for Ubuntu + Node) and already has Node.js 22 pre-installed. However, when we switched `FROM ubuntu:focal` to `FROM node:22-alpine` without updating the `RUN` commands, Docker failed immediately:
```text
/bin/sh: line 0: apt-get: not found
ERROR: failed to build: process "/bin/sh -c apt-get update" did not complete successfully: exit code: 127
```
**Why:**
- Alpine Linux does **not** use `apt-get` (Debian/Ubuntu's package manager); it uses **`apk`**.
- `node:22-alpine` already includes `node` and `npm`, so running `curl | bash` for `nodesource` is unnecessary and broken on Alpine.
- The Alpine equivalent of installing Git and Bash (needed by `main.sh`) is a single line:
  ```dockerfile
  FROM node:22-alpine
  RUN apk add --no-cache git bash
  ```
- **Caveat for Alpine:** Some npm packages with native C++ bindings (e.g., `sharp` or certain `esbuild` binaries) compile against `glibc` rather than Alpine's `musl` libc. If a user repository fails to build on Alpine, adding `libc6-compat` or staying on `node:20-slim` (Debian) solves it.

### Win #1: Moving `npm install` Up (Layer Caching)
Initially, `COPY main.sh`, `COPY script.js`, and `COPY package*.json` were all above `RUN npm install`. Every time we edited a single line in `script.js`, Docker invalidated the cache and re-ran `npm install` from scratch.

By moving `COPY package*.json .` and `RUN npm install` **before** copying `script.js` and `main.sh`:
```dockerfile
WORKDIR /home/app

COPY package*.json .
RUN npm install

COPY main.sh main.sh
COPY script.js script.js
COPY keys.js keys.js
```
Docker caches the `node_modules` layer! Rebuilding after editing `script.js` dropped from ~15 seconds to **1.9 seconds** (`=> CACHED [10/15] RUN npm install`).

---

## 2. Environment Variables & `.env` Inside Docker

One of the biggest sources of confusion in our journey was **why `.env` worked on Windows (or seemed to) but failed inside Docker**.

### Confusion #3: "Isn't it defined in `.env` and `keys.js`?"
In `build-server/keys.js`, we wrote:
```js
module.exports = {
    s3bucket: process.env.S3_BUCKET,
    s3endpoint: process.env.S3_ENDPOINT,
    s3accesskey: process.env.S3_ACCESS_KEY,
    s3secretkey: process.env.S3_SECRET_KEY,
}
```
When we ran `docker run` without `--env-file .env`, `script.js` crashed with:
```text
Error: Resolved credential object is not valid
```
**Why:**
1. Docker does **not** automatically copy or read `.env` files into a container image.
2. Node.js does **not** automatically load a `.env` file unless you either install `dotenv` (`require('dotenv').config()`) or start Node with the built-in `--env-file=.env` flag (Node 20.6+).
3. On Windows, if variables are already set in your PowerShell session (`$env:S3_ACCESS_KEY=...`), `process.env` sees them—but an isolated Docker container starts with a clean environment.

### Confusion #4: `node: .env: not found`
When we updated `main.sh` to `exec node --env-file=.env script.js` without copying `.env` into the image, `docker run` immediately exited with:
```text
Cloning into '/home/app/output'...
node: .env: not found
```
**The two clean patterns:**
- **Production / Best Practice:** Keep `exec node script.js` in `main.sh` (no `--env-file=.env`), never `COPY .env .` into the image (baking secrets into Docker images is a security risk), and inject variables at runtime using:
  ```powershell
  docker run --rm --env-file .env -e GIT_REPO_URL="..." -e PROJECT_ID="test-1" build-server
  ```
- **Local Testing Shortcut:** If you *do* `COPY .env .` for local testing, you must remember to run `docker build -t build-server .` after every `.env` edit, and either use `node --env-file=.env script.js` or `dotenv`.

### Confusion #5: Trailing Spaces in `.env`
In `build-server/.env` and `reverse-proxy/.env`, line 2 had a trailing space:
```env
S3_ENDPOINT=http://host.docker.internal:9000 
```
In `.env` files, trailing whitespace can become part of the URL string or cause subtle parsing issues depending on the loader. Always keep `.env` values free of trailing spaces.

---

## 3. `docker-compose.yml`: Orchestrating the Full Stack

Once all four services were working individually, we created a root [docker-compose.yml](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/docker-compose.yml) to bring up the entire Kdeploy stack with one command. Here is every issue we caught and fixed while building it:

### Issue 1: Typo in Build Context (`./build-serve`)
Line 10 originally said `context: ./build-serve` instead of `./build-server`. Docker Compose fails immediately if the context directory does not exist.

### Issue 2: Invalid Image Name (`image: ./build-server`)
Line 13 had `image: ./build-server` without a `build:` block.
- Docker image tags **cannot** start with `./`—that's a filesystem path, not an image name.
- Without `build: context: ./build-server`, Compose tries to pull `./build-server` from Docker Hub instead of building your local `Dockerfile`.
- **Fix:**
  ```yaml
  build-server:
    image: build-server
    build:
      context: ./build-server
    profiles:
      - worker
  ```
  Setting `image: build-server` alongside `build:` tells Compose: *"Build `./build-server/Dockerfile` and tag the resulting image as `build-server:latest`"*—which matches `Image: 'build-server'` in `api-server/index.js`!

### Issue 3: Why `profiles: ["worker"]` Exists
`build-server` is **not** a long-running web server like `api-server` or `reverse-proxy`. It is a one-shot task container that expects `GIT_REPO_URL` and `PROJECT_ID` to be passed at runtime.
If you leave `build-server` in `docker-compose.yml` without a `profiles:` key and run `docker compose up`, Compose will try to start `build-server` immediately with an empty `GIT_REPO_URL`, causing `fatal: repository '' does not exist` and crashing.

Adding `profiles: ["worker"]` (the name `"worker"` or `"build-only"` can be any label you want) tells Docker Compose:
- **Skip** starting `build-server` during normal `docker compose up`.
- **Still build** the `build-server` image when you run `docker compose --profile worker build`.

### Issue 4: Mounting the Docker Socket for `api-server`
When `api-server` ran directly on Windows, `new Docker()` talked to Docker Desktop's Windows named pipe (`//./pipe/docker_engine`).
Once `api-server` itself runs **inside a Linux container** via Docker Compose, it has no access to Docker Desktop unless you mount the host's Docker socket into it:
```yaml
  api-server:
    build:
      context: ./api-server
    ports:
      - "9002:9002"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      - REDIS_CLIENT=redis://redis-server:6379
```
Now `dockerode` inside `api-server` talks to `/var/run/docker.sock` and can spawn sibling `build-server` containers on the host Docker engine.

---

## 4. Networking & Port Mapping: The "Separate Computers" Mental Model

Two questions came up repeatedly while configuring `docker-compose.yml`:
1. *"Shouldn't `REDIS_CLIENT` be `localhost:6379` since we mapped the port?"*
2. *"Isn't the left port inside the image and the right port Windows?"*

Let's lock in both rules permanently:

### Rule 1: `ports: "HOST:CONTAINER"` (Left = Windows, Right = Container)
In Docker and Docker Compose, port mapping is always **`WINDOWS_PORT:CONTAINER_PORT`**:
```yaml
  minio:
    image: 'pgsty/minio'
    ports:
      - "9000:9000"   # Windows localhost:9000 -> MinIO S3 API (container 9000)
      - "9001:9001"   # Windows localhost:9001 -> MinIO Web UI  (container 9001)
```
When we temporarily removed `"9000:9000"` and only kept `"9001:9001"`, Windows (and `host.docker.internal:9000`) could no longer reach MinIO's S3 API—only the web console on `9001` was reachable. Keeping **both** `"9000:9000"` and `"9001:9001"` exposes both the S3 API and the web dashboard.

### Rule 2: Every Container Has Its Own `localhost`
Think of each service in `docker-compose.yml` as a **separate physical laptop** plugged into the same Wi-Fi router:
- Inside `api-server`, `localhost:6379` means *"port 6379 on `api-server`'s own laptop"*—where Redis is **not** running.
- Inside `reverse-proxy`, `localhost:9000` means *"port 9000 on `reverse-proxy`'s own laptop"*—where MinIO is **not** running.
- Docker Compose runs an internal DNS server on that private network where each service is reachable by its **service name**:
  - `api-server` reaches Redis at **`redis://redis-server:6379`**.
  - `reverse-proxy` reaches MinIO at **`http://minio:9000`**.
- **What about `build-server`?** Because `api-server` spawns `build-server` dynamically via `dockerode` (without passing `NetworkMode: '<compose>_default'`), `build-server` lands on Docker's default `bridge` network rather than the Compose network. From the default bridge network, `build-server` reaches MinIO and Redis on your host via **`http://host.docker.internal:9000`** and **`redis://host.docker.internal:6379`**—which works *because* we mapped `"9000:9000"` and `"6379:6379"` to the host!

---

## 5. Handy Docker Commands Cheat Sheet (Used in This Project)

```powershell
# Build all images including the 'worker' profile (build-server)
docker compose --profile worker build

# Start api-server, reverse-proxy, redis-server, and minio
docker compose up

# Check running containers and their port mappings
docker ps

# Inspect logs of a crashed/exited container
docker logs <container_name_or_id>

# Open an interactive shell inside a running container (use ps aux to see all processes)
docker exec -it <container_id> sh

# Run a one-off build-server test manually
docker run --rm --env-file .env -e S3_BUCKET=build-bucket -e GIT_REPO_URL="https://github.com/patrickjmeurer/viterc.git" -e PROJECT_ID="test-1" build-server
```

---

## 6. Writing `Dockerfile`s for `api-server` and `reverse-proxy`

In our `docker-compose.yml`, both `api-server` and `reverse-proxy` use `build: context: ...`:
```yaml
  api-server:
    build:
      context: ./api-server
```
For `docker compose build` to succeed, **every service with a `build:` block must have a `Dockerfile` inside its context folder**. Unlike `build-server` (which needs `git` and `bash` to clone and build arbitrary repos), `api-server` and `reverse-proxy` are standard Node.js servers—so `node:20-alpine` is ideal for both:

### `api-server/Dockerfile`
```dockerfile
FROM node:20-alpine

WORKDIR /home/app

COPY package*.json .
RUN npm install

COPY . .

EXPOSE 9002
CMD [ "node", "index.js" ]
```

### `reverse-proxy/Dockerfile`
```dockerfile
FROM node:20-alpine

WORKDIR /home/app

COPY package*.json .
RUN npm install

COPY . .

EXPOSE 8001
CMD [ "node", "index.js" ]
```

### Why `COPY . .` Works Without `.env` Risks (Using `.dockerignore`)
Notice `CMD [ "node", "index.js" ]` does **not** pass `--env-file=.env`. Why? Because in Docker Compose, environment variables are injected directly by the `environment:` section of `docker-compose.yml`!
To keep local `.env` files and `node_modules` out of the Docker build context (which speeds up builds and prevents accidentally baking secrets into images), create a `.dockerignore` file in each service directory:
```text
node_modules
.env
npm-debug.log
```

---

## 7. Deep Dive: How `build-server` Connects When Spawned by `api-server`

One subtle edge case in Docker Compose happens when **Container A (`api-server`) spawns Container B (`build-server`)** via `/var/run/docker.sock`:

1. `docker compose up` creates a custom bridge network (e.g., `kdeploy_default`) and attaches `api-server`, `reverse-proxy`, `redis-server`, and `minio` to it.
2. When `api-server` calls `docker.createContainer({ Image: 'build-server', ... })`, `dockerode` talks to the **host Docker daemon**, which creates `build-server` on the **default `bridge` network**, **not** `kdeploy_default`.
3. Because `build-server` is on the default `bridge` network:
   - It **cannot** resolve `redis-server` or `minio` by service name.
   - Instead, it **must** reach them through the host machine using `host.docker.internal` (`redis://host.docker.internal:6379` and `http://host.docker.internal:9000`)—which only works if `redis-server` exposes `6379:6379` and `minio` exposes `9000:9000`.
4. **Alternative (Explicit Network):** You can pass `NetworkMode: 'kdeploy_default'` inside `HostConfig` in `api-server/index.js` if you want spawned `build-server` containers to join the exact same Compose network and use `redis://redis-server:6379` and `http://minio:9000`. However, using `host.docker.internal` with published ports works both when running `api-server` on Windows directly *and* when running `api-server` inside Docker Compose!

---

## 8. Common Docker Errors & How We Diagnosed Them

| Error Message | Where We Saw It | Root Cause | Exact Fix |
| :--- | :--- | :--- | :--- |
| `/bin/sh: line 0: apt-get: not found` | `build-server` with `node:22-alpine` | Alpine uses `apk`, not `apt-get` | Replace `apt-get` commands with `RUN apk add --no-cache git bash` |
| `E: Invalid operation updgrade` | `build-server` with `ubuntu:focal` | Typo in `Dockerfile` | Fix `updgrade` → `upgrade` |
| `pull access denied for minio/minio` | Docker Hub pull | MinIO removed public Docker Hub images | Use `pgsty/minio` or `minio.exe` binary directly |
| `401 Unauthorized` on `quay.io/minio/minio` | Quay.io pull | Quay registry restricted anonymous pulls | Use `pgsty/minio` or `adobe/s3mock` |
| `Localstack returning with exit code 55` | `localstack/localstack` | Newer LocalStack requires `LOCALSTACK_AUTH_TOKEN` | Remove LocalStack (`docker rm -f localstack`) and use `pgsty/minio` |
| `node: .env: not found` | `main.sh` with `--env-file=.env` | `.env` wasn't copied into image | Remove `--env-file=.env` from `main.sh` and pass `--env-file .env` to `docker run` |
| `Container ... is not running` | `docker exec localstack ...` | Container crashed on startup before `exec` | Check `docker logs <container>` to see the startup crash reason |

---

## 9. Later Updates: Volumes, `minio-init`, `depends_on`, and `Dockerfile` Fixes

After getting the initial Compose stack running, we upgraded `docker-compose.yml` and the service `Dockerfile`s to eliminate manual setup steps and subtle container-startup bugs:

### 1. Persistent MinIO Storage (`minio_data` Volume)
Without a named volume, restarting or recreating the `minio` container wiped out all buckets and deployed websites. We added a named Docker volume to `minio`:
```yaml
  minio:
    image: 'pgsty/minio'
    command: server /data --console-address ":9001"
    ports:
      - "9001:9001"
      - "9000:9000"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    volumes:
      - minio_data:/data

volumes:
  minio_data:
```
Remember two key rules for Docker Compose named volumes:
- Every named volume referenced under a service (`minio_data:/data`) **must** also be declared in the top-level `volumes:` block at the bottom of `docker-compose.yml`.
- Unlike `/var/run/docker.sock:/var/run/docker.sock` (a **bind mount** linking a host path to a container path), `minio_data:/data` is a **Docker-managed named volume** that survives `docker compose down` and `docker compose up --build`.

### 2. Automatic Bucket Provisioning (`minio-init`)
Instead of manually opening `http://localhost:9001` every time to create `build-bucket` and toggle its Access Policy to `public`, we added an ephemeral init container using `pgsty/mc:latest`:
```yaml
  minio-init:
    image: pgsty/mc:latest
    depends_on:
      - minio
    entrypoint: >
      /bin/sh -c "
      mc alias set local http://minio:9000 minioadmin minioadmin;
      mc mb --ignore-existing local/build-bucket;
      mc anonymous set download local/build-bucket;
      exit 0;
      "
```
- **Bug we caught:** Initially `minio-init` created `local/deployments` while our code uploaded to `build-bucket`, causing `<Code>AccessDenied</Code>` in `reverse-proxy`. Updating it to `local/build-bucket` aligned the bucket name across all services.
- **`pgsty/minio` `command:` fix:** Earlier, `minio` exited immediately and printed `--help` because `command: server /data --console-address ":9001"` was missing in `docker-compose.yml`.

### 3. `depends_on: [redis-server]` for Startup Ordering
Because `api-server` and `redis-server` booted simultaneously, `api-server` initially logged `Error: connect ECONNREFUSED 172.21.0.4:6379` before Redis finished starting (and then auto-retried). Adding `depends_on: - redis-server` under `api-server` ensures Docker Compose starts `redis-server` first.

### 4. `api-server/Dockerfile` & `reverse-proxy/Dockerfile` Bugs We Fixed
- **`api-server/Dockerfile`:**
  - `COPY ./package* ..` copied files to `/home/` (parent directory) instead of `/home/app/` (`WORKDIR`). Fixed to `COPY ./package* .`.
  - `COPY ./index.js. ./index.js` had a stray dot after `index.js`. Fixed to `COPY ./index.js ./index.js`.
  - `MODULE_NOT_FOUND: random-word-slugs`: `api-server/index.js` imported `random-word-slugs` before it was added to `api-server/package.json`. Installing it (`npm install random-word-slugs`) and rebuilding fixed the crash.
- **`reverse-proxy/Dockerfile`:**
  - Line 11 had `COPY ./keys.js ./index.js`, which **overwrote `index.js` with `keys.js`**, causing the container to immediately exit with status `Exited (0)`! Changing it to `COPY ./keys.js ./keys.js` brought `reverse-proxy` online cleanly.
