const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Docker = require('dockerode');
const {generateSlug} = require('random-word-slugs');
const redis = require("redis")
const app = express()
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } }); 
const cors = require('cors')
const {z} = require('zod');
const {PrismaClient} = require('@prisma/client');
const { error } = require('console');

const prisma = new PrismaClient({});



const client = redis.createClient({
    url:process.env.REDIS_CLIENT || 'redis://localhost:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));
const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

const PORT = 9002
const BUILDER_IMAGE = process.env.BUILDER_IMAGE || 'harshkkk/kdeploy-builder:latest';

let saving = Promise.resolve();

async function saveLog(message) {
    const { deploymentId, log, stage, files } = JSON.parse(message);
    await prisma.deployment.update({
        where: { id: deploymentId },
        data: { files, logs: { create: { log, stage } } },
    });
}

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
        // One at a time, so logs are saved in the order they were printed.
        saving = saving.then(() => saveLog(message)).catch((err) => console.error('Save log error:', err));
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
app.use(cors())

app.post('/project',async (req,res)=>{
    const schema = z.object({
        name: z.string(),
        gitURL: z.string()
    });
    const safeParseResult = schema.safeParse(req.body);

    if(!safeParseResult.success){
        return res.status(400).json({error:safeParseResult.error});
    }
    const {name,gitURL} = safeParseResult.data;
    const project = await prisma.project.create({
        data: {
            name,
            gitURL,
            subDomain: generateSlug()
        }
    });

    return res.json({ status: 'success', data: { project } });
})

app.post('/deploy', async (req,res)=>{
    const { projectId } = req.body || {};
    if (typeof projectId !== 'string') {
        return res.status(400).json({ error: 'projectId is required' });
    }

    const project = await prisma.project.findUnique({
        where: {id:projectId}
    })
    if(!project){
        return res.status(404).json({error:'Project not found'});
    }
     const deployment = await prisma.deployment.create({
        data: {
            project: { connect: { id: projectId } },
            status: 'QUEUED'
        }
    }); 
    io.to(`log:${project.subDomain}`).emit('status', {
        deploymentId: deployment.id,
        status: 'QUEUED',
    });
    async function updateStatus(status) {
        const data = { status };
        if (status === 'INPROGRESS') data.startedAt = new Date();
        if (status === 'READY' || status === 'FAIL') data.finishedAt = new Date();

        const updated = await prisma.deployment.update({
            where: { id: deployment.id },
            data,
        });
        io.to(`log:${project.subDomain}`).emit('status', {
            deploymentId: deployment.id,
            status,
            startedAt: updated.startedAt,
            finishedAt: updated.finishedAt,
        });
    }
    const docker = new Docker();
    docker.createContainer({
        Image: BUILDER_IMAGE,
        Env: [
    `GIT_REPO_URL=${project.gitURL}`,
    `PROJECT_ID=${project.subDomain}`,
    `DEPLOYMENT_ID=${deployment.id}`,
    `S3_BUCKET=${process.env.S3_BUCKET || 'build-bucket'}`,
    `S3_ENDPOINT=${process.env.BUILD_S3_ENDPOINT || 'http://host.docker.internal:9000'}`,
    `S3_ACCESS_KEY=${process.env.S3_ACCESS_KEY || 'minioadmin'}`,
    `S3_SECRET_KEY=${process.env.S3_SECRET_KEY || 'minioadmin'}`,
    `REDIS_CLIENT=${process.env.BUILD_REDIS_URL || 'redis://host.docker.internal:6379'}`
],
        HostConfig: { AutoRemove: true, NetworkMode: process.env.BUILD_NETWORK }
    }).then(async function (container){
        const waitPromise = container.wait({ condition: 'next-exit' });
        await container.start();
        await updateStatus('INPROGRESS');
        const result = await waitPromise;
        await updateStatus(result.StatusCode === 0 ? 'READY' : 'FAIL');

    }).catch(async function(err) {
        console.log(err);
        await updateStatus('FAIL').catch(() => {});
    });
    
    return res.json({ status: 'queued', data: { deploymentid: deployment.id,projectSlug: project.subDomain, url: `http://${project.subDomain}.${process.env.SITE_DOMAIN || 'localhost'}:8001` } });
})

app.get('/projects', async (req, res) => {
    const projects = await prisma.project.findMany({
        include: {
            Deployment: {
                orderBy: { createdAt: 'desc' },
            },
        },
    });
    return res.json({ status: 'success', data: { projects } });
});

app.get('/deployments/:id', async (req, res) => {
    const deployment = await prisma.deployment.findUnique({
        where: { id: req.params.id },
        include: {
            project: true,
            logs: { orderBy: { createdAt: 'asc' } },
        },
    });
    if (!deployment) {
        return res.status(404).json({ error: 'Deployment not found' });
    }
    return res.json({ status: 'success', data: { deployment } });
});




server.listen(PORT, () => console.log(`API Server Running..${PORT}`))