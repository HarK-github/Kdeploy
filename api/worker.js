// Takes build jobs from the queue and runs them, 2 at a time. The API only adds jobs, so it can restart
// without stopping a build.
const os = require('os');
const Docker = require('dockerode');
const { Worker } = require('bullmq');
const { ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const servers = require('./servers.js');
const { prisma, s3, S3_BUCKET, client, recordEvent, publishStatus, queueConnection, addJob, makeLive } = require('./store.js');

const docker = new Docker();
const BUILDER_IMAGE = process.env.BUILDER_IMAGE || 'harshkkk/kdeploy-builder:latest';

const KEEP_VERSIONS = 5;
const MAX_BUILDS = 2;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const REQUEUE_MS = 60 * 1000;

let saving = Promise.resolve();

async function saveLog(message) {
    const { deploymentId, log, stage, files, commit } = JSON.parse(message);
    await prisma.deployment.update({
        where: { id: deploymentId },
        data: { files, commitSha: commit, logs: { create: { log, stage } } },
    });
}

const containerName = (deploymentId) => `kdeploy-build-${deploymentId}`;

// Goes the same way as build output: to the browser and to the saved logs.
const publishLog = (deployment, log, stage) =>
    client.publish(`log:${deployment.project.subDomain}`, JSON.stringify({ log, stage, deploymentId: deployment.id }));

async function deleteFiles(deploymentId) {
    await servers.remove(deploymentId);
    const Prefix = `__outputs/${deploymentId}/`;
    for (;;) {
        // Lists and deletes up to 1000 files at a time, until none are left.
        const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix }));
        if (Contents.length === 0) return;
        const { Errors = [] } = await s3.send(new DeleteObjectsCommand({
            Bucket: S3_BUCKET,
            Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
        }));
        if (Errors.length > 0) throw new Error(`${Errors[0].Key}: ${Errors[0].Message}`);
    }
}

// Keeps the newest versions, plus the live one however old it is.
async function deleteOldVersions(projectId) {
    const { liveDeploymentId } = await prisma.project.findUnique({ where: { id: projectId } });
    const versions = await prisma.deployment.findMany({
        where: { projectId, available: true },
        orderBy: { createdAt: 'desc' },
    });
    for (const { id } of versions.slice(KEEP_VERSIONS)) {
        if (id === liveDeploymentId) continue;
        // First stop offering it for rollback, then delete.
        await prisma.deployment.update({ where: { id }, data: { available: false } });
        await deleteFiles(id);
    }
}

async function finishDeployment(deployment, status) {
    await saving; // the commit and the file list come with the logs
    const finishedAt = new Date();
    const detail = `after ${Math.round((finishedAt - deployment.startedAt) / 1000)} s`;
    const result = { status, finishedAt, available: status === 'READY', events: { create: { event: status, detail } } };
    const { available, commitSha } = status === 'READY'
        ? await makeLive(deployment.project, deployment, result)
        : await prisma.deployment.update({ where: { id: deployment.id }, data: result });
    const { liveDeploymentId } = await prisma.project.findUnique({ where: { id: deployment.projectId } });
    await publishStatus(deployment.project, {
        deploymentId: deployment.id,
        status,
        startedAt: deployment.startedAt,
        finishedAt,
        available,
        commitSha,
        isServer: deployment.isServer,
        liveDeploymentId,
    });
}

// Null when there's nothing to do: Redis can deliver a job twice, and the row decides who builds it.
async function claim(deploymentId) {
    const startedAt = new Date();
    const { count } = await prisma.deployment.updateMany({
        where: { id: deploymentId, status: 'QUEUED' },
        data: { status: 'INPROGRESS', startedAt },
    });
    if (count === 0) return null;
    const deployment = await prisma.deployment.findUnique({
        where: { id: deploymentId },
        include: { project: { omit: { env: false } } },
    });
    const waited = Math.round((startedAt - deployment.createdAt) / 1000);
    await recordEvent(deploymentId, 'STARTED', `by ${os.hostname()}, waited ${waited} s`);
    await publishStatus(deployment.project, { deploymentId, status: 'INPROGRESS', startedAt });
    return deployment;
}

// The first start is part of the build: a server that doesn't answer never replaces the live one.
async function startServer(deployment) {
    deployment.isServer = true;
    await prisma.deployment.update({ where: { id: deployment.id }, data: { isServer: true } });
    await publishLog(deployment, 'Starting the server...', 'upload');
    try {
        await servers.start(deployment.id);
        await publishLog(deployment, 'The server answers.', 'ready');
        return true;
    } catch (err) {
        console.error(`Start ${deployment.id} error:`, err.message);
        await publishLog(deployment, await servers.readLog(deployment.id, 50), 'upload');
        await publishLog(deployment, "Err: The server didn't answer within 60 seconds. It must listen on process.env.PORT, on all addresses.", 'fail');
        return false;
    }
}

async function runBuild(deployment) {
    const { project } = deployment;
    let ok = false;
    let container;
    try {
        container = await docker.createContainer({
            name: containerName(deployment.id),
            Image: BUILDER_IMAGE,
            Env: [
                `GIT_REPO_URL=${project.gitURL}`,
                `PROJECT_ID=${project.subDomain}`,
                `DEPLOYMENT_ID=${deployment.id}`,
                `BUILD_ENV=${JSON.stringify(project.env)}`,
                `S3_BUCKET=${S3_BUCKET}`,
                `S3_ENDPOINT=${process.env.BUILD_S3_ENDPOINT || 'http://host.docker.internal:9000'}`,
                `S3_ACCESS_KEY=${process.env.S3_ACCESS_KEY || 'minioadmin'}`,
                `S3_SECRET_KEY=${process.env.S3_SECRET_KEY || 'minioadmin'}`,
                `REDIS_CLIENT=${process.env.BUILD_REDIS_URL || 'redis://host.docker.internal:6379'}`,
            ],
            HostConfig: { NetworkMode: process.env.BUILD_NETWORK },
        });
        const exit = container.wait({ condition: 'next-exit' });
        exit.catch(() => {}); // when start() fails, nobody awaits it
        await container.start();
        // Without a limit, one stuck build would block its place in the queue forever.
        const timer = setTimeout(() => {
            publishLog(deployment, `Err: Stopped after ${BUILD_TIMEOUT_MS / 60000} minutes.`).catch(() => {});
            container.kill().catch(() => {});
        }, BUILD_TIMEOUT_MS);
        const result = await exit.finally(() => clearTimeout(timer));
        ok = result.StatusCode === 0;
        if (ok && (await servers.create(deployment, container, BUILDER_IMAGE))) ok = await startServer(deployment);
    } catch (err) {
        console.error(`Build ${deployment.id} error:`, err);
        ok = false;
        await publishLog(deployment, "Err: Couldn't run the build container. Check the worker logs.").catch(() => {});
    } finally {
        await container?.remove({ force: true }).catch(() => {});
    }
    await finishDeployment(deployment, ok ? 'READY' : 'FAIL');
    if (ok) await deleteOldVersions(deployment.projectId);
    else await deleteFiles(deployment.id); // whatever was uploaded before it failed
}

// After a restart nobody is waiting for the old build containers, so end them and say so.
// shortcut: this ends every running build, so run one worker process. Record who runs a build before adding a second.
async function failInterruptedBuilds() {
    const interrupted = await prisma.deployment.findMany({
        where: { status: 'INPROGRESS' },
        include: { project: true },
    });
    for (const deployment of interrupted) {
        await docker.getContainer(containerName(deployment.id)).remove({ force: true }).catch(() => {});
        await publishLog(deployment, 'Err: The worker restarted during this build. Deploy again.');
        await recordEvent(deployment.id, 'INTERRUPTED', 'the worker restarted');
        await finishDeployment(deployment, 'FAIL');
        await deleteFiles(deployment.id);
    }
}

// Redis keeps nothing on disk, so its jobs can disappear. The waiting rows are still in Postgres.
async function requeueWaiting() {
    const waiting = await prisma.deployment.findMany({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' } });
    for (const { id } of waiting) await addJob(id);
}

async function start() {
    await client.connect();
    const subscriber = client.duplicate();
    subscriber.on('error', (err) => console.error('Subscriber Error:', err));
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message) => {
        // One at a time, so logs are saved in the order they were printed.
        saving = saving.then(() => saveLog(message)).catch((err) => console.error('Save log error:', err));
    });

    await failInterruptedBuilds();
    await requeueWaiting();
    setInterval(() => requeueWaiting().catch((err) => console.error('Requeue error:', err.message)), REQUEUE_MS);

    const worker = new Worker('builds', async ({ data }) => {
        const deployment = await claim(data.deploymentId);
        if (deployment) await runBuild(deployment);
    }, { connection: queueConnection(), concurrency: MAX_BUILDS });
    worker.on('failed', (job, err) => console.error(`Job ${job?.id} error:`, err));
    worker.on('error', (err) => console.error('Worker error:', err.message));
    console.log(`Worker running, ${MAX_BUILDS} builds at a time`);
}

// Ends the process, so Docker starts it again. On the first start the API may still be making the tables.
start().catch((err) => {
    console.error('Worker start error:', err.message);
    process.exit(1);
});
