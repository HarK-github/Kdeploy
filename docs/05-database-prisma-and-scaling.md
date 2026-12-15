# Database (PostgreSQL + Prisma 6), Deployment Lifecycle & Scaling to Kafka

Once **Kdeploy** could clone repositories, stream live Redis logs, upload `dist/` artifacts to MinIO, and serve websites via `reverse-proxy`, one critical piece was missing: **persistence**. Without a database, `api-server` forgot every project and deployment the moment a build finished—you couldn't list past deployments, reuse a project's `subDomain`, or check whether a build succeeded or failed.

In this phase, we added **PostgreSQL 15** and **Prisma 6**, refactored `api-server` into clean `/project`, `/deploy`, `GET /projects`, and `GET /deployments/:id` routes, wired up automatic deployment status tracking (`QUEUED` → `INPROGRESS` → `READY` / `FAIL`), and explored when and why production platforms migrate from Redis Pub/Sub to **Kafka + ClickHouse**.

---

## 1. The Prisma Version Detour: Prisma 8 RC vs. Prisma 7 vs. Prisma 6

When we first ran `npm install prisma` inside `api-server/`, `npm` installed an unexpected prerelease:
```json
"dependencies": {
  "@prisma/orm-family-sql": "^8.0.0-rc.28",
  "@prisma/orm-framework": "^8.0.0-rc.28",
  "@prisma/orm-postgres": "^8.0.0-rc.28"
},
"devDependencies": {
  "prisma": "^8.0.0-rc.43"
}
```
Instead of the classic `prisma/schema.prisma` file shown in tutorials, `prisma init` created `src/prisma/contract.prisma`, `src/prisma/db.ts`, `prisma.config.ts`, `tsconfig.json`, and `prisma contract emit` scripts.

### Why Newer Prisma Versions Changed So Much
- **Prisma 6 (`6.19.3`, Stable):** Everything lives in `prisma/schema.prisma`. `new PrismaClient()` uses Prisma's built-in query engine and reads `url = env("DATABASE_URL")` directly. Zero extra driver boilerplate.
- **Prisma 7:** Moved connection URLs out of `schema.prisma` into `prisma.config.ts`, and moved away from the classic Rust binary engine toward explicit driver adapters (`@prisma/adapter-pg` + `pg`).
- **Prisma 8 RC (`-rc` Release Candidate):** An unstable prerelease testing a brand-new `@prisma/orm-*` + `contract.prisma` architecture.

### Switching Cleanly to Stable Prisma 6
We uninstalled the Prisma 8 RC packages, deleted `src/`, `prisma.config.ts`, `tsconfig.json`, and `prisma-8.md`, and installed stable Prisma 6:
```powershell
cd api-server
npm uninstall prisma @prisma/orm-family-sql @prisma/orm-framework @prisma/orm-postgres @prisma/orm-target-postgres @prisma/orm-toolchain temporal-polyfill @types/pg pg @types/node
npm install @prisma/client@6
npm install -D prisma@6
npx prisma init
```

### Confusion We Hit: `datasource property url is no longer supported`
Even after installing `prisma@6.19.3`, we saw two confusing things:
1. The VS Code Prisma extension (or `prisma.config.ts` generated during `init`) flagged:
   ```text
   Error: The datasource property `url` is no longer supported in schema files. Move connection URLs for Migrate to `prisma.config.ts`...
   ```
2. `npx prisma validate` printed:
   ```text
   Loaded Prisma config from prisma.config.ts.
   Prisma config detected, skipping environment variable loading.
   ```
**Fix:** Deleting `api-server/prisma.config.ts` solved both! Without `prisma.config.ts`, Prisma `6.19.3` automatically loads `.env` and validates `url = env("DATABASE_URL")` inside `prisma/schema.prisma` cleanly.

---

## 2. Understanding `prisma/schema.prisma` Part by Part

Our final [api-server/prisma/schema.prisma](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/api-server/prisma/schema.prisma) has three layers:

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Project {
  id           String       @id @default(uuid())
  name         String
  gitURL       String       @map("git_url")
  subDomain    String       @map("subdomain")
  customDomain String?      @map("custom_domain")
  Deployment   Deployment[]
}

enum DeploymentStatus {
  QUEUED
  INPROGRESS
  READY
  FAIL
  NOT_STARTED
}

model Deployment {
  id        String           @id @default(uuid())
  project   Project          @relation(fields: [projectId], references: [id])
  projectId String           @map("project_id")
  status    DeploymentStatus @default(NOT_STARTED)
}
```

### Key Prisma Concepts & Syntax Bugs We Fixed
1. **`generator client` (`provider = "prisma-client-js"`):**
   - Initially `npx prisma init` wrote `provider = "prisma-client"` with `output = "../generated/prisma"`. Switching to `provider = "prisma-client-js"` (no `output`) puts the generated client directly in `node_modules/@prisma/client` so `const { PrismaClient } = require('@prisma/client')` works everywhere.
   - Other useful `generator` options include `binaryTargets` (for targeting Alpine Linux from Windows) and `previewFeatures`.
   - Other useful `datasource` options include `directUrl` (for bypassing PgBouncer/Supabase poolers during migrations) and `shadowDatabaseUrl`.
2. **Only 6 Top-Level Blocks Exist in Prisma:**
   `datasource`, `generator`, `model`, `enum`, `type` (MongoDB embedded docs), and `view` (SQL views).
3. **`@map("snake_case")` Is Optional:**
   - JavaScript prefers `camelCase` (`project.gitURL`), while SQL conventions prefer `snake_case` (`git_url`). `@map("git_url")` translates between the two—if omitted, Postgres simply uses the exact Prisma field name.
   - Double `@@map("projects")` at the bottom of a model renames the SQL table itself.
4. **Capital `Project` vs. Lowercase `prisma.project`:**
   - Models in `schema.prisma` use PascalCase (`model Project`, `model Deployment`), while `PrismaClient` exposes lowercase properties (`prisma.project`, `prisma.deployment`).
5. **Schema Typos We Caught with `npx prisma validate`:**
   - `@default((uuid())` and `@default(uid())` → fixed to **`@default(uuid())`**.
   - `fields: [projectID]` vs `projectId` → Prisma is case-sensitive, fixed to **`fields: [projectId]`**.
   - `@map('project_id')` → Prisma only allows **double quotes**: **`@map("project_id")`**.

---

## 3. `prisma generate` vs. `migrate dev` vs. `migrate deploy`

One of the most common DevOps confusions with Prisma is: *"Why do we run `npx prisma migrate dev` separately when `Dockerfile` already runs `npx prisma generate`?"*

| Command | Where It Runs | What It Actually Does | Touches Postgres? |
| :--- | :--- | :--- | :--- |
| **`npx prisma generate`** | Inside `api-server/Dockerfile` (`RUN`) | Reads `schema.prisma` and generates **JavaScript code** inside `node_modules/@prisma/client`. | **No** (Postgres isn't even running during `docker build`!). |
| **`npx prisma migrate dev --name init`** | Manually by you in dev when `schema.prisma` changes | Diffs `schema.prisma` against Postgres, writes a **SQL migration file** (`prisma/migrations/<timestamp>_init/migration.sql`), and executes it on your dev DB. | **Yes** (creates/alters tables + saves `.sql` history). |
| **`npx prisma migrate deploy`** | Inside `api-server/Dockerfile` (`CMD`) at container startup | Reads existing `prisma/migrations/*.sql` files and applies any pending migrations to Postgres. | **Yes** (safely creates tables on any fresh Postgres volume). |

Because we added `CMD [ "sh", "-c", "npx prisma migrate deploy && node index.js" ]` in [api-server/Dockerfile](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/api-server/Dockerfile), any fresh clone of this repo with an empty `postgres-data` volume will automatically create the `Project` and `Deployment` tables on startup!

---

## 4. Dockerizing Postgres: Healthchecks, Volumes, and Alpine `openssl`

Adding PostgreSQL to [docker-compose.yml](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/docker-compose.yml) and [api-server/Dockerfile](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/api-server/Dockerfile) surfaced four classic container pitfalls:

1. **Image Tag Typo:** `postgres/15-alpine` → **`postgres:15-alpine`** (`:` separates image and tag, `/` separates registry namespace and repo).
2. **Correct Data Directory for Postgres Volumes:**
   - MinIO stores data in `/data`, so `minio_data:/data` was right for MinIO.
   - Official Postgres stores its database cluster in **`/var/lib/postgresql/data`**, so the volume mount must be `postgres-data:/var/lib/postgresql/data`.
3. **Mandatory `POSTGRES_PASSWORD` & Host Port `5432`:**
   ```yaml
     postgres:
       image: 'postgres:15-alpine'
       ports:
         - "5432:5432"
       environment:
         - POSTGRES_USER=postgres
         - POSTGRES_PASSWORD=postgres
         - POSTGRES_DB=kdeploy
       volumes:
         - postgres-data:/var/lib/postgresql/data
       healthcheck:
         test: ["CMD-SHELL", "pg_isready -U postgres -d kdeploy"]
         interval: 3s
         timeout: 3s
         retries: 10
   ```
   - Mapping `"5432:5432"` lets `npx prisma migrate dev` connect from Windows (`api-server/.env`: `DATABASE_URL="postgresql://postgres:postgres@localhost:5432/kdeploy"`), while `api-server` inside Docker Compose connects via service DNS (`DATABASE_URL=postgresql://postgres:postgres@postgres:5432/kdeploy`).
   - Using `healthcheck` + `condition: service_healthy` under `api-server.depends_on` ensures `npx prisma migrate deploy` never runs before Postgres is actually ready to accept TCP connections.
4. **OpenSSL on `node:alpine`:**
   Prisma's query engine on Alpine Linux requires `openssl` (`libssl`). Adding `RUN apk add --no-cache openssl` **before** `RUN npx prisma generate` in [api-server/Dockerfile](file:///c:/Users/Ayushi%20Kandpal/Documents/gitfiles/Kdeploy/api-server/Dockerfile) prevents engine startup failures.

---

## 5. Splitting `/project` & `/deploy` with `zod`, `cors`, and `PrismaClient`

Instead of one monolithic endpoint, `api-server` now mirrors real Vercel's data model:

### `POST /project` — Register a Project
- **`cors()`** lets a browser frontend on another port (e.g. `localhost:3000` or `5173`) call `http://localhost:9002`.
- **`zod` (`z.object({ name: z.string(), gitURL: z.string() })`)** acts as a bouncer on `req.body`. Using `.safeParse(req.body)` instead of `.parse()` returns `{ success, data, error }` without throwing an unhandled exception.
- **`async` & `await`:** `await prisma.project.create(...)` pauses **only that single request handler** for the ~5ms Postgres round-trip—the Node.js event loop keeps handling other requests and Socket.IO log streams concurrently.

```js
app.post('/project', async (req, res) => {
    const schema = z.object({
        name: z.string(),
        gitURL: z.string()
    });
    const safeParseResult = schema.safeParse(req.body);

    if (!safeParseResult.success) {
        return res.status(400).json({ error: safeParseResult.error });
    }

    const { name, gitURL } = safeParseResult.data;
    const project = await prisma.project.create({
        data: {
            name,
            gitURL,
            subDomain: generateSlug()
        }
    });

    return res.json({ status: 'success', data: { project } });
});
```

### `POST /deploy` — Trigger a Build & Track Lifecycle (`QUEUED` → `INPROGRESS` → `READY` / `FAIL`)
When `POST /deploy` receives `{ projectId }`:
1. Verifies the project exists (`prisma.project.findUnique`).
2. Creates a `Deployment` row linked to that project (`project: { connect: { id: projectId } }`, `status: 'QUEUED'`).
3. Spawns `build-server` with `PROJECT_ID=${project.subDomain}` and `DEPLOYMENT_ID=${deployment.id}`, immediately returning `{ status: 'queued', data: { deploymentid, projectSlug, url } }`.

#### The `container.wait()` Race Bug We Caught Live!
During testing, we initially wrote:
```js
const waitPromise = container.wait(); // BUG: default condition is 'not-running'!
await container.start();
```
When `container.wait()` was called **before** `container.start()`, Docker saw the container was in `created` state (= *not running*!) and resolved `waitPromise` **immediately** with `StatusCode: 0`, falsely marking the deployment `READY` in 3 seconds while `npm install` was still running!

**Fix:** Pass `{ condition: 'next-exit' }`:
```js
    }).then(async function (container) {
        const waitPromise = container.wait({ condition: 'next-exit' });
        await container.start();
        await prisma.deployment.update({
            where: { id: deployment.id },
            data: { status: 'INPROGRESS' }
        });
        const result = await waitPromise;
        await prisma.deployment.update({
            where: { id: deployment.id },
            data: { status: result.StatusCode === 0 ? 'READY' : 'FAIL' }
        });
    }).catch(async function (err) {
        console.log(err);
        await prisma.deployment.update({
            where: { id: deployment.id },
            data: { status: 'FAIL' }
        }).catch(() => {});
    });
```

#### Matching `build-server/script.js` Exit Codes
For `result.StatusCode` to accurately distinguish `READY` vs `FAIL`, `build-server/script.js` must:
1. Wrap `p.on('close', ...)` in `try / catch / finally` so `await client.quit()` **always** closes the Redis socket (otherwise a failed build skips `client.quit()` and hangs in `INPROGRESS` forever!).
2. Set `process.exitCode = 1` whenever `code !== 0` or an S3 upload error occurs (otherwise Node defaults to exit code `0`, falsely marking broken builds as `READY`).

#### Dashboard Read Endpoints (`GET /projects` & `GET /deployments/:id`)
```js
app.get('/projects', async (req, res) => {
    const projects = await prisma.project.findMany({
        include: { Deployment: true }
    });
    return res.json({ status: 'success', data: { projects } });
});

app.get('/deployments/:id', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({
        where: { id: req.params.id },
        include: { project: true }
    });
    if (!deployment) {
        return res.status(404).json({ error: 'Deployment not found' });
    }
    return res.json({ status: 'success', data: { deployment } });
});
```

---

## 6. Remaining DB Features & Why Production Stacks Switch to Kafka

### What Else We Can Wire Into Postgres / Redis Later
1. ~~**Persisting Build Logs (`DeploymentLog` model):**~~ **Implemented** (see Section 8 below).
2. **Custom Domain Routing (`Project.customDomain`):** `api` can cache `domain:<customDomain> -> subDomain` in Redis, and `proxy` can check Redis for `req.hostname` before falling back to `req.hostname.split('.')[0]`.

### Architecture Decision: Why Some Tutorials Switch from Redis to Kafka (+ ClickHouse)
A key architectural question we explored is: *"Why do large-scale Vercel clones switch from Redis Pub/Sub to Kafka?"*

1. **Redis Pub/Sub Is Fire-and-Forget (Zero Durability):**
   If `api-server` restarts for 2 seconds, or no browser/consumer is listening when `build-server` publishes a log line, **that message is lost forever**. **Kafka** persists every event to an append-only commit log on disk with consumer offsets—if a consumer crashes, it resumes from the exact offset it left off.
2. **Batching High-Volume Logs into Analytics Storage (ClickHouse):**
   Hundreds of concurrent `npm install` builds generate thousands of log lines per second. Running `INSERT INTO "BuildLog"` on Postgres for every single line will saturate Postgres connections and disk I/O. With **Kafka**, a consumer reads logs in **batches** (e.g. 500–1,000 events per flush) and bulk-inserts them into **ClickHouse** (a columnar database built for time-series/log ingestion).
3. **Backpressure & Multiple Consumer Groups:**
   Kafka lets independent consumer groups read the same log topic at their own pace (one group writes batches to ClickHouse, another updates deployment metrics, another forwards to WebSockets) without slowing down `build-server` or dropping messages.
4. **Why Redis Is Still Great for Kdeploy (and When to Use Redis Streams):**
   Kafka + ClickHouse requires gigabytes of RAM and heavy operational setup. For Kdeploy's single-node / free stack, Redis Pub/Sub uses ~30MB RAM with sub-millisecond latency—and if you ever want Kafka-style persistence and consumer groups *without* deploying Kafka, **Redis Streams** (`XADD` / `XREADGROUP`) gives you durable logs inside the exact same Redis container.

---

## 7. Verified End-to-End Run with Postgres + Prisma

After all fixes above, running the full stack verified:
1. `kdeploy-postgres-1` booted healthy on `5432` and `api-server` ran `npx prisma migrate deploy` (`1 migration found in prisma/migrations`).
2. `POST /project` inserted `viterc-demo` into `Project` (`subDomain: spicy-gentle-student`).
3. `POST /deploy` inserted a `QUEUED` row into `Deployment`, flipped to `INPROGRESS` while `gallant_swanson` (`build-server`) ran `npm install && vite build`, and automatically flipped to **`READY`** when `build-server` exited `0`.

---

## 8. Persisted Logs (`DeploymentLog`), Timestamps & File Manifest (`api/prisma/schema.prisma`)

To keep logs, build durations, and published file lists available after a build finishes (even across page refreshes), we extended `Deployment` and added `DeploymentLog`:

```prisma
model Deployment {
  id         String           @id @default(uuid())
  project    Project          @relation(fields: [projectId], references: [id])
  projectId  String           @map("project_id")
  status     DeploymentStatus @default(NOT_STARTED)
  files      Json?
  createdAt  DateTime         @default(now()) @map("created_at")
  startedAt  DateTime?        @map("started_at")
  finishedAt DateTime?        @map("finished_at")
  logs       DeploymentLog[]
}

model DeploymentLog {
  id           String     @id @default(uuid())
  deployment   Deployment @relation(fields: [deploymentId], references: [id], onDelete: Cascade)
  deploymentId String     @map("deployment_id")
  log          String
  stage        String?
  createdAt    DateTime   @default(now()) @map("created_at")
}
```

### Key Implementation Details & Gotchas
1. **Why `npx prisma` Prompted for `prisma@8.0.0-rc.43` Locally:**
   - When `api/node_modules` wasn't installed on the host machine yet, running `npx prisma migrate dev` tried to download the latest Prisma (`8.0.0-rc.43`).
   - Running `npm install` inside `api/` first installs the pinned Prisma 6 (`^6.19.3`) from `api/package.json`, allowing `npx prisma migrate dev --name add_logs_timestamps_files` to run cleanly against Postgres `5432`.
2. **Sequential Log Saving (`saving = saving.then(...)`):**
   - Redis Pub/Sub delivers log lines rapidly. In `api/index.js`, `saveLog(message)` chains onto a `saving` Promise (`saving = saving.then(() => saveLog(message)).catch(...)`) so `DeploymentLog` rows are inserted in the exact order they were printed.
3. **3-Level Log & Data Separation:**
   - **Across projects:** Separate Redis channels `log:<subDomain>` matched by `pSubscribe('log:*', (message, channel) => ...)`.
   - **Across deploys of the same project:** `deploymentId` inside every JSON payload separates builds in Postgres (`where: { id: deploymentId }`) and lets `parseLog` on the frontend drop stray logs from older deploys.
   - **Inside each message:** JSON keys (`log`, `stage`, `files`) keep text logs (`DeploymentLog`) separate from the uploaded file manifest (`Deployment.files`) without needing to filter log text.
4. **Updated Read Queries:**
   - `GET /projects` orders `Deployment` by `createdAt: 'desc'` so `deployments[0]` is always the newest deployment.
   - `GET /deployments/:id` includes `logs: { orderBy: { createdAt: 'asc' } }` alongside `project` and `files`.
