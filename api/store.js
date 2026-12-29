// What the API and the worker share: the database, Redis, file storage and the build queue.
const redis = require('redis');
const { Queue } = require('bullmq');
const { S3Client } = require('@aws-sdk/client-s3');
const { PrismaClient } = require('@prisma/client');
const servers = require('./servers.js');

// env is left out of every answer unless a query asks for it, so it can't leak through /projects.
const prisma = new PrismaClient({ omit: { project: { env: true } } });

const S3_BUCKET = process.env.S3_BUCKET || 'build-bucket';
const s3 = new S3Client({
    region: 'us-east-1', // MinIO ignores it, but the client needs one
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    forcePathStyle: true,
    credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY || 'minioadmin',
    },
});

const client = redis.createClient({ url: process.env.REDIS_CLIENT || 'redis://localhost:6379' });
client.on('error', (err) => console.error('Redis Client Error:', err));

// BullMQ opens the connection it gets, so it can't share ours.
function queueConnection() {
    const connection = client.duplicate();
    connection.on('error', (err) => console.error('Queue connection error:', err.message));
    return connection;
}

const queue = new Queue('builds', { connection: queueConnection() });
queue.on('error', (err) => console.error('Queue error:', err.message));

// The job log. One row for everything that happens to a deployment, so it can be explained later.
// It must never stop a deploy, so a failed write is only printed.
const recordEvent = (deploymentId, event, detail) =>
    prisma.deploymentEvent.create({ data: { deploymentId, event, detail } })
        .catch((err) => console.error(`Event ${event} ${deploymentId} error:`, err.message));

// The API passes it on to the browser.
const publishStatus = (project, status) => client.publish(`status:${project.subDomain}`, JSON.stringify(status));

// The job only holds the ID. Its own ID is the same, so adding it twice changes nothing.
const addJob = (deploymentId) =>
    queue.add('build', { deploymentId }, { jobId: deploymentId, removeOnComplete: true, removeOnFail: true });

// The row in Postgres is the promise, the job in Redis only wakes the worker.
// When Redis loses a job, the worker finds the row and adds it again.
async function queueDeployment(project) {
    const deployment = await prisma.deployment.create({
        data: { projectId: project.id, status: 'QUEUED', events: { create: { event: 'QUEUED' } } },
    });
    publishStatus(project, { deploymentId: deployment.id, status: 'QUEUED' }).catch(() => {});
    addJob(deployment.id).catch((err) => console.error(`Queue ${deployment.id} error:`, err.message));
    return deployment;
}

// What the proxy reads: a folder in storage, or a server's container.
const livePointer = ({ id, isServer }) => (isServer ? `app:${id}` : id);

// Postgres is the source of truth, Redis is the fast copy the proxy reads on every visit.
// A finished build also passes its result, so READY and the live version are saved together.
async function makeLive(project, deployment, result) {
    const { old, newer, saved } = await prisma.$transaction(async (tx) => {
        // Locks the project, so two builds that finish together are handled one after the other.
        await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${project.id} FOR UPDATE`;
        const { liveDeploymentId: old } = await tx.project.findUnique({ where: { id: project.id } });
        let saved;
        if (result) {
            saved = await tx.deployment.update({ where: { id: deployment.id }, data: result });
            // Two builds can overlap. A slow old one must not replace a newer version.
            const newer = await tx.deployment.findFirst({
                where: { projectId: project.id, status: 'READY', createdAt: { gt: deployment.createdAt } },
            });
            if (newer) return { newer, saved };
        }
        await tx.project.update({ where: { id: project.id }, data: { liveDeploymentId: deployment.id } });
        const detail = old && old !== deployment.id ? `instead of ${old}` : undefined;
        await tx.deploymentEvent.create({ data: { deploymentId: deployment.id, event: 'LIVE', detail } });
        return { old, saved };
    });
    if (newer) {
        if (deployment.isServer) await servers.stop(deployment.id);
        return saved;
    }
    await client.set(`live:${project.subDomain}`, livePointer(deployment));
    // Not awaited: the old server gets 10 seconds to finish its last answers.
    if (old && old !== deployment.id) servers.stop(old).catch((err) => console.error(`Stop ${old} error:`, err));
    return saved;
}

module.exports = { prisma, s3, S3_BUCKET, client, recordEvent, publishStatus, queueConnection, addJob, queueDeployment, livePointer, makeLive };
