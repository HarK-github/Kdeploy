<div align="center">

<img src="docs/images/banner.png" alt="" width="100%">

<h1>Kdeploy</h1>

<p>
A self-hosted deployment platform. Paste a Git URL, watch the build live,<br>
and open the site on its own subdomain.
</p>

<p>
<img src="https://img.shields.io/badge/Next.js-16-173fc4?logo=nextdotjs&logoColor=white" alt="Next.js 16">
<img src="https://img.shields.io/badge/Express-5-173fc4?logo=express&logoColor=white" alt="Express 5">
<img src="https://img.shields.io/badge/Docker-Compose-173fc4?logo=docker&logoColor=white" alt="Docker Compose">
<img src="https://img.shields.io/badge/Postgres-15-173fc4?logo=postgresql&logoColor=white" alt="Postgres 15">
<img src="https://img.shields.io/badge/Redis-pub%2Fsub-173fc4?logo=redis&logoColor=white" alt="Redis pub/sub">
<img src="https://img.shields.io/badge/MinIO-S3-173fc4?logo=minio&logoColor=white" alt="MinIO S3">
</p>

<p>
<a href="#architecture">Architecture</a> ·
<a href="#run-it">Run it</a> ·
<a href="#api">API</a> ·
<a href="#limits">Limits</a> ·
<a href="#build-notes">Build notes</a>
</p>

<img src="docs/images/workspace.png" alt="The workspace: the files of a site, its versions and the build log" width="100%">

</div>

## What it does

- **Isolated builds:** every deploy runs in a new Docker container, which is removed when it ends.
- **Live logs:** build output reaches the browser as it is printed.
- **A subdomain per project:** each project gets a generated name, such as `my-slug.localhost:8001`.
- **Versions and rollback:** every deploy keeps its own files and preview link. Going back only moves a pointer, so nothing is rebuilt.
- **Build queue:** a separate worker takes jobs from a BullMQ queue, 2 at a time. Restarting the API doesn't stop a build, and a job that Redis loses is added again.
- **Job log:** every step of a deployment is saved in a table: queued, started, ready or failed, live, interrupted.
- **Node servers:** an Express app gets its own container, and replaces the old version only once it answers. WebSockets work too.
- **Deploy on push, build variables and GitHub sign-in:** see [Put it on a server](#put-it-on-a-server).
- **Workspace:** browse the published files, compare versions, go back to an older one, and follow a build in its log.

## Architecture

<div align="center">
<img src="docs/images/architecture.excalidraw.svg" alt="The frontend calls the API. The API saves to Postgres and adds a job to a queue in Redis. The worker takes the job and starts a build container, which clones the repository, publishes logs to Redis and uploads files to MinIO. The proxy serves those files to visitors." width="100%">
</div>

| Folder | Role | Port |
| --- | --- | --- |
| [`frontend/`](frontend) | Next.js app: projects, live logs and the workspace | 3000 |
| [`api/`](api) | Saves projects and deployments, adds build jobs to the queue, sends logs to the browser | 9002 |
| [`api/worker.js`](api/worker.js) | Takes jobs from the queue, runs the builds, saves their logs. Same image as the API | none |
| [`builder/`](builder) | The image each build runs in: clone, install, build, upload | none |
| [`proxy/`](proxy) | Finds the live version of a subdomain and serves its files | 8001 |

Docker Compose also runs Postgres (5432), Redis (6379) and MinIO (9000, with its console on 9001).

### One deployment, step by step

<div align="center">
<img src="docs/images/deployment.excalidraw.svg" alt="A deployment is saved in Postgres and queued in Redis. The worker starts a container, which clones, builds and uploads. Exit code 0 means READY, anything else means FAIL. Build output goes through Redis to the browser, and to the worker, which saves it." width="100%">
</div>

The container's exit code decides the result, so a failed clone, install, build or upload is saved as `FAIL`.

Postgres is the source of truth and the job in Redis only wakes the worker. The worker first claims the row (`QUEUED` to `INPROGRESS`), so a job that arrives twice is built once. Every minute it also adds waiting rows to the queue again, in case Redis lost their jobs.

### Versions and rollback

```mermaid
flowchart LR
    build["Builder"] -->|"uploads to its own folder"| files[("MinIO<br/>__outputs/deployment ID/")]
    build -->|"exit code 0"| worker["Worker"]
    worker -->|"live version"| postgres[("Postgres")]
    worker -->|"live:my-slug = deployment ID"| redis[("Redis")]
    visitor(["Visitor"]) -->|"my-slug.localhost"| proxy["Proxy"]
    proxy -->|"which version is live?"| redis
    proxy --> files
    proxy --> servers["Deployed Node servers"]
```

A failed build never moves the pointer, so the live site stays as it was. `<deployment ID>.localhost:8001` is a preview link for any stored version. The newest 5 versions are kept, plus the live one.

### Database

<div align="center">
<img src="docs/images/database.excalidraw.svg" alt="A project has many deployments. Each deployment has a status, many log lines and many events: QUEUED, STARTED, READY, FAIL, LIVE or INTERRUPTED." width="100%">
</div>

> To edit a diagram, open its `.excalidraw.svg` file from [`docs/images/`](docs/images) in [Excalidraw](https://excalidraw.com). When you export, choose SVG and turn on **Embed scene**.

## Run it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 20.9 or newer.

**1. Start the backend.** This builds `harshkkk/kdeploy-api`, `harshkkk/kdeploy-builder`, and `harshkkk/kdeploy-proxy`, and initializes the database tables and storage bucket:

```sh
docker compose up -d --build
```

*(Or pull the prebuilt images published under `harshkkk/` with `docker compose pull && docker compose up -d`.)*

**2. Start the frontend**

```sh
cd frontend
npm install
npm run dev
```

Open [localhost:3000](http://localhost:3000), choose **New project**, and paste the HTTPS URL of a public repository.

The repository needs a `package.json` at its root, and one of these:

- **A static site:** `npm run build` writes it to `dist/`. A standard Vite app works as it is.
- **A Node server:** `npm start` runs it, for example with `node server.js`, and it listens on `process.env.PORT`.

## Put it on a server

You need a Linux server with [Docker](https://docs.docker.com/engine/install/), and ports 3000, 8001 and 9002 open in its firewall.

> **Turn on sign-in first.** Without it, anyone who can reach port 3000 or 9002 can run code on your server. Port 8001 serves the deployed sites and can be open to everyone.

```sh
git clone https://github.com/HarK-github/Kdeploy.git
cd Kdeploy
cp .env.example .env   # then fill in your address and passwords
docker compose up -d --build
```

**Sign-in:** create a [GitHub OAuth app](https://github.com/settings/developers) with the callback URL `http://<SITE_DOMAIN>:9002/auth/callback`. Put its ID and secret in `.env`, and list who may use the server in `GITHUB_USERS`.

**Deploy on push:** in your repository on GitHub, add a webhook for `http://<SITE_DOMAIN>:9002/webhooks/github`. Choose the content type `application/json` and use `GITHUB_WEBHOOK_SECRET` as its secret. A push to the default branch then deploys every project that uses the repository.

Open `http://<SITE_DOMAIN>:3000`. Sites are served at `http://<slug>.<SITE_DOMAIN>:8001`. If you change `SITE_DOMAIN`, run the last command again.

## API

The API runs at `http://localhost:9002`.

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/project` | `{ "name", "gitURL" }` | The new project and its subdomain |
| `POST` | `/deploy` | `{ "projectId" }` | The deployment ID and site URL |
| `POST` | `/deployments/:id/live` | | Makes that version live |
| `GET` | `/projects/:id/env` | | The project's build variables |
| `POST` | `/projects/:id/env` | `{ "env": { "NAME": "value" } }` | Replaces all build variables |
| `POST` | `/webhooks/github` | A GitHub push event | The deployments it started |
| `GET` | `/projects` | | All projects with their deployments (newest first) |
| `GET` | `/deployments/:id` | | One deployment, its status, timestamps, `files`, saved `logs` and project |

Requests from a browser must come from the dashboard's address (`FRONTEND_URL`, `http://localhost:3000` by default).

To follow a build live, connect with Socket.IO and join the project's channel:

```js
socket.emit('subscribe', 'log:my-slug');
socket.on('message', (message) => console.log(message)); // '{"log":"...","stage":"build","deploymentId":"...","files":[...]}'
socket.on('status', (event) => console.log(event)); // { deploymentId, status, startedAt, finishedAt }
```

## Limits

**Only let people you trust sign in, and only deploy code you trust:**

- Everyone in `GITHUB_USERS` sees and controls every project.
- The API controls Docker through its socket, and builds run whatever code the repository contains. A hostile build could reach storage and Redis.
- Deployed Node servers have full network access. With Docker Desktop they can also reach Kdeploy's own API, storage and Redis.
- Project variables are stored as plain text.

It also has these limits for now:

- Only public repositories are supported, and the app must be in the top folder.
- A server's container is replaced on every deploy, so files it saved are lost. Use a hosted database.
- Traffic isn't encrypted (plain HTTP).

## Tests

Start the stack, then:

```sh
node --test test/              # the whole path, from Git to the finished site
cd api && npm test             # webhook signatures and sessions
cd frontend && npm test
```

The end-to-end tests need sign-in to be off. The webhook test also needs `GITHUB_WEBHOOK_SECRET` set to the API's value.

## Build notes

How each part was built, and why:

1. [Architecture and free stack](docs/01-architecture-and-free-stack.md)
2. [Docker and Compose](docs/02-devops-docker-and-compose.md)
3. [Build server and S3](docs/03-build-server-and-s3.md)
4. [API and reverse proxy](docs/04-backend-api-and-reverse-proxy.md)
5. [Database, Prisma and scaling](docs/05-database-prisma-and-scaling.md)
