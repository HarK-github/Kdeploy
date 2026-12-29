# Learning log: Kdeploy

One lesson per change: the idea, what to look at in the code, and a question an interviewer could ask.
The commit numbers are from the branch `versioned-deploys`, where this was built step by step.

### 1. `dacc24b` Keep-alive in the proxy
- **Idea:** opening a TCP connection takes a round trip before any data moves. An `http.Agent` with `keepAlive` keeps connections open and reuses them.
- **Measured:** the proxy before this branch against the finished one, alternating 3 times, 20 connections: **139 -> 1,285 requests/s**, and connection errors went to 0. (Docker Desktop on Windows, a 638-byte page. Other machines will differ. The finished proxy also stopped logging every request.)
- **Interview question:** why does `maxSockets` need a limit?

### 2. `a8bbd46` Page routes
- **Idea:** in a single-page app, `/about` exists only in JavaScript. The server must answer with `index.html` and let the app draw the page.
- **The catch:** doing that for *every* missing file would answer a missing `app.js` with HTML and a confusing "Unexpected token <". The `Accept: text/html` header tells a page visit from a script or image.

### 3. `96f0eba` A 400 instead of a 500
- **Idea:** 4xx means "your request is wrong", 5xx means "we broke". Check input at the edge, before it reaches the database.

### 4. `060a574` The build queue
- **Idea:** the queue is just `WHERE status = 'QUEUED' ORDER BY createdAt`. A Redis list would be a second copy that can disagree with Postgres.
- **Look at:** `building++` comes *before* the first `await`. JavaScript only switches to other work at an `await`, so two calls can't both take the last place.
- **Look at:** `updateMany({ where: { id, status: 'QUEUED' } })` is an atomic claim: only one caller gets `count === 1`.
- **Try:** start 4 deploys, then `docker compose restart api`. Two fail with a clear message, and the other two still build.

### 5. `47adf81` and `9ca398b` Versions and the live pointer
- **Idea:** never change files that visitors are using. Write a new folder, then move one pointer. The switch is *atomic*: a visitor gets the old version or the new one, never a mix.
- **One rule does three jobs:** `folder = live:<name> || <name>` covers live sites, preview links and sites from before versions.
- **Source of truth:** Postgres has the real pointer, Redis is a fast copy. Redis can lose everything, because the API writes all pointers again whenever it connects.
- **Race:** build A starts, build B starts, B finishes, then A finishes. Without the `newer` check, the old code would go live.
- **Interview question:** why the deployment ID and not the commit SHA as the folder name? (The same commit can build differently, for example with other build variables.)

### 6. `e448860` and `43525b2` Rollback and cleanup
- **Idea:** rollback is one update. The rollback and the next visit took 16 to 49 ms together in the tests, and a rebuild of mendx takes 36 to 56 s.
- **Order matters:** cleanup first sets `available = false`, then deletes. The other way round, a crash in between would offer a version with no files.

### 7. `b777210` The end-to-end test
- **Idea:** it uses the real stack, with nothing faked except GitHub: the test serves its own small Git repo.
- **Trick:** `git update-server-info` lets any plain file server act as a read-only Git server.

### 8. `fb53735` Build variables
- **Found on the way:** builds inherited the builder's whole environment, including the storage password. `PROJECT_ENV` now lists exactly what they get.
- **Remember:** `VITE_*` values are copied into the JavaScript that visitors download. They're settings, not secrets.
- **Real example:** mendx was a blank page until `VITE_CONVEX_URL` was set.

### 9. `6eaffd4` Deploy on push
- **Idea:** anyone can POST to a public address. GitHub signs the body with a shared secret (HMAC), so a correct signature proves who sent it.
- **Look at:** the route comes before `express.json()`, because the signature covers the exact bytes. `timingSafeEqual` takes equally long for every wrong answer.

### 10. `a2c8744` Sign-in
- **OAuth in 4 steps:** send the visitor to GitHub, get a one-time code back, swap it for a token on the server, ask GitHub whose token it is.
- **`state`:** a random value that must come back unchanged, so nobody can finish a sign-in they didn't start.
- **The interesting problem:** `evil.localhost:8001` and `localhost:9002` count as the *same site*, so `SameSite` cookies are sent from a deployed site. That's why the API checks `Origin` too, also for WebSockets, which CORS doesn't cover.

### 11. `f370419` and `88316b6` The dashboard
- **Bug found by looking at a screenshot:** the Preview button only appeared after a refresh, because the live status event didn't include `available`. API tests alone didn't show it.

### 12. The redesign (`git log --grep redesign`)
- **Idea:** show the thing, don't describe it. A card with the real site says more than a name, a URL and three buttons.
- **Look at:** `toDots` in `HeroMatrix.js`. Drawing at 76x40 pixels and reading the pixels back is much less code than placing 1,300 dots by hand.
- **Look at:** `ease = 1 - Math.exp(-seconds * speed)`. Movement depends on time, not on frames, so it looks the same at 60 and 144 Hz.
- **Bug 1:** `Math.floor((i / n) * n)` can give `i - 1`, because `i / n` is rounded. That left holes in the picture. Multiply first, then divide.
- **Bug 2:** the previews were blocked. Our pages are cross-origin isolated (WebContainers need that), and such pages refuse normal frames. `<iframe credentialless>` is allowed, because it loads the site without its cookies or storage.
- **Interview question:** the frame has `allow-scripts allow-same-origin`. When is that pair dangerous, and why is it fine here? (Only when the framed page has the same origin as ours. Deployed sites have their own.)

### 13. `6e8e5b7` and `11191b6` The dotted home page
- **Idea:** the headline, the four pictures and the site preview are the same dots. Each scene is only a list of target positions, and scrolling picks the list.
- **Look at:** `toDots` and `fitText` in `HeroMatrix.js`. The browser draws the words on a tiny hidden canvas, and every filled pixel becomes a dot. No letter shapes are stored anywhere.
- **Look at:** the end of `tick`. When nothing moves, it doesn't ask for another frame, so these dots cost nothing at rest. `wake` starts it again.
- **The canvas is only paint:** the real `<h1>` is still in the page, made transparent once the canvas is ready. Screen readers can read it, and without JavaScript it's simply visible.
- **Scroll without a library:** `.story` is 460vh tall and `.stage` is `position: sticky`. How far the track has moved decides the scene.
- **Bug found by looking:** the soft edge between dark ink and light blue was closest to *green*, so green dots appeared in the browser bar. See `nearest`.
- **Interview question:** why is the dot position kept in a plain array and not in React state? (It changes 60 times a second for thousands of dots. React only needs to know the scene and the address.)

### 14. `2141c60` and `86f38cd` The light workspace
- **Idea:** a game draws 60 pictures a second because everything moves. Our scene only changes when a build moves on, so `paint` runs from a React effect and not from an animation loop.
- **Measure it:** count the calls to `drawElements` for 5 idle seconds. It's 0 now. The old loop drew the whole scene for every frame, also when nothing had changed.
- **Look at:** `projectStats` in `lib/stats.js`. It takes plain data and returns plain data, so its test needs no browser and no API.
- **Bug found by the test:** Deploy could slide under the fixed header, where a click lands on the header instead. `position: sticky` keeps the bar in view.
- **Bug found by looking:** a red glow on a blue box looks purple. Change the color itself, not only the light it gives off.
- **Interview question:** the page is smooth at 60 fps. Why can it still be too heavy? (It keeps the graphics card busy, which costs battery and heat, and takes power from everything else.)

### 15. `a595362` to `96612c7` The workspace is an editor
- **Idea:** show the owner their own site: its files, versions and build log. The earlier page explained how Kdeploy works, which they didn't ask about.
- **Look at:** `/deployments/:id/file` in `api/index.js`. It looks the path up in the saved file list instead of cleaning it, so `../../secret` is simply not in the list and gets a 404.
- **Look at:** `dynamic(() => import(...))` in `SiteEditor.js`. The heavy 3D world is only downloaded when its tab is opened.
- **Look at:** the button inside each table row. A click on a `<tr>` can't be done from the keyboard, but a button can, and its click also reaches the row.
- **Bug found by looking:** the version details landed under the table instead of beside it. Two CSS rules were equally specific, so the later one won.
- **Interview question:** why does the API return at most 200 KB of a file? (A bundle can be many megabytes. Reading it all costs memory on the server and freezes the page that draws it.)

### 16. `dbe30dd` and `e37ee1f` Express apps
- **Idea:** a site is only files, but a server keeps connections and memory between requests, so it needs a container that keeps running.
- **Look at:** `create` in `api/servers.js`. The API copies the built app from the build container into a new one. The build container knows the storage password, so it's never reused.
- **Look at:** `WAIT`. It asks the container's own address and not `localhost`, because an app that listens only on 127.0.0.1 would answer there but not to the proxy.
- **Order matters:** start the new version, wait for an answer, move the pointer, stop the old one. Any other order shows visitors an error.
- **Bug found by the test:** the deploy said Ready about a second before visitors were moved to the new version.
- **Weak spot:** files a server saves are lost with every deploy, because a new version is a new container.
- **Interview question:** why does the restart policy come only after the first answer? (Otherwise Docker would start a broken app again and again.)

### 17. What a deployed app can reach
- **SSRF (server-side request forgery):** tricking a server into opening an address the attacker can't reach alone, such as a storage service on the private network.
- **Weak spot in Kdeploy, tested:** a deployed server has full network access. With Docker Desktop it reaches Kdeploy's API, storage and Redis through `host.docker.internal`. Without sign-in the API answers it, so only deploy servers you trust.
- **On a Linux server** the storage and Redis ports should be closed to it, because they only listen on 127.0.0.1 (not tested). The API port is open, so sign-in must be on.
- **Builds have the same problem:** they share a network with storage and Redis.
- **How to fix it:** a firewall rule, or an outgoing proxy that every container must use. It has to check the address it really connects to: checking only the name fails, because the name can point somewhere else a moment later (DNS rebinding).

### 18. The message broker, the worker and the job log
- **Idea:** the API answers quickly and builds are slow, so they are two processes. The API adds a job to a queue in Redis (BullMQ), and `api/worker.js` takes jobs, 2 at a time.
- **Why not only Redis:** our Redis saves nothing to disk. The `QUEUED` row is the promise, and the job is only a wake-up call. `requeueWaiting` adds lost jobs again. This replaces the queue of lesson 4, but its claim is still here.
- **Look at:** `claim` in `worker.js`. A broker can deliver a job twice, so the job itself must be safe to repeat (idempotent). The row can leave `QUEUED` only once.
- **Look at:** `makeLive` in `store.js`. `FOR UPDATE` locks the project, so READY, the live version and its event are saved together, and two builds that finish at once can't leave the older one live.
- **The job log:** `DeploymentEvent` only gets new rows. The status says where a deployment is now, the events say how it got there. Its ID counts up, because two events can have the same time.
- **Bug found by the test:** the deployment said READY a moment before the site was switched to it.
- **Weak spot:** one worker process. A second one would end the builds of the first when it starts, because `failInterruptedBuilds` can't tell whose they are.
- **Interview question:** the worker dies in the middle of a build. What happens? (It starts again, removes the old container, saves INTERRUPTED and FAIL, and the live site stays. It doesn't build again by itself, because the build may be what killed it.)
