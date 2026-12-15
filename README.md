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

<img src="docs/images/workspace.png" alt="The 3D workspace, showing a project's repository, build, files, domain and live site" width="100%">

</div>

## What it does

- **Isolated builds:** every deploy runs in a new Docker container, which is removed when it ends.
- **Live logs:** build output reaches the browser as it is printed.
- **A subdomain per project:** each project gets a generated name, such as `my-slug.localhost:8001`.
- **3D workspace:** see a project's repository, build, files, domain and site, and follow a build through them.

## Architecture

<div align="center">
<img src="docs/images/architecture.excalidraw.svg" alt="The frontend calls the API. The API saves to Postgres and starts a build container, which clones the repository, publishes logs to Redis and uploads files to MinIO. The proxy serves those files to visitors." width="100%">
</div>

| Folder | Role | Port |
| --- | --- | --- |
| [`frontend/`](frontend) | Next.js app: projects, live logs and the 3D workspace | 3000 |
| [`api/`](api) | Saves projects and deployments, starts builds, sends logs to the browser | 9002 |
| [`builder/`](builder) | The image each build runs in: clone, install, build, upload | none |
| [`proxy/`](proxy) | Turns a subdomain into a folder in storage and serves its files | 8001 |

Docker Compose also runs Postgres (5432), Redis (6379) and MinIO (9000, with its console on 9001).

### One deployment, step by step

<div align="center">
<img src="docs/images/deployment.excalidraw.svg" alt="A deployment is queued, then a container starts, clones, builds and uploads. Exit code 0 means READY, anything else means FAIL. Build output goes through Redis and the API to the browser." width="100%">
</div>

The container's exit code decides the result, so a failed clone, install, build or upload is saved as `FAIL`.

### Database

<div align="center">
<img src="docs/images/database.excalidraw.svg" alt="A project has many deployments. Each deployment has a status: NOT_STARTED, QUEUED, INPROGRESS, READY or FAIL." width="100%">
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

The repository needs a `package.json` at its root, and `npm run build` must write a static site to `dist/`. A standard Vite app works as it is.

## Put it on a server

You need a Linux server with [Docker](https://docs.docker.com/engine/install/), and ports 3000, 8001 and 9002 open in its firewall.

> **There's no login yet.** Anyone who can reach port 3000 or 9002 can run code on your server. Allow those two ports only from your own IP address. Port 8001 serves the deployed sites and can be open to everyone.

```sh
git clone https://github.com/HarK-github/Kdeploy.git
cd Kdeploy
cp .env.example .env   # then fill in your address and passwords
docker compose up -d --build
```

Open `http://<SITE_DOMAIN>:3000`. Sites are served at `http://<slug>.<SITE_DOMAIN>:8001`. If you change `SITE_DOMAIN`, run the last command again.

## API

The API runs at `http://localhost:9002`.

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/project` | `{ "name", "gitURL" }` | The new project and its subdomain |
| `POST` | `/deploy` | `{ "projectId" }` | The deployment ID and site URL |
| `GET` | `/projects` | | All projects with their deployments (newest first) |
| `GET` | `/deployments/:id` | | One deployment, its status, timestamps, `files`, saved `logs` and project |

To follow a build live, connect with Socket.IO and join the project's channel:

```js
socket.emit('subscribe', 'log:my-slug');
socket.on('message', (message) => console.log(message)); // '{"log":"...","stage":"build","deploymentId":"...","files":[...]}'
socket.on('status', (event) => console.log(event)); // { deploymentId, status, startedAt, finishedAt }
```

## Limits

**Don't open the dashboard or API to the whole internet:**

- There are no user accounts.
- The API controls Docker through its socket, and builds run whatever code the repository contains.

It also has these limits for now:

- Only public repositories that build to static files are supported.
- Client-side routes such as `/about` return an error when opened directly.
- Traffic isn't encrypted (plain HTTP).

## Build notes

How each part was built, and why:

1. [Architecture and free stack](docs/01-architecture-and-free-stack.md)
2. [Docker and Compose](docs/02-devops-docker-and-compose.md)
3. [Build server and S3](docs/03-build-server-and-s3.md)
4. [API and reverse proxy](docs/04-backend-api-and-reverse-proxy.md)
5. [Database, Prisma and scaling](docs/05-database-prisma-and-scaling.md)
