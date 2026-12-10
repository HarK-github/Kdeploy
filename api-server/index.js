const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Docker = require('dockerode');
const {generateSlug} = require('random-word-slugs');
const redis = require("redis")
const app = express()
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } }); 
const client = redis.createClient({
    url:process.env.REDIS_CLIENT || 'redis://localhost:6379'
});
client.on('error', (err) => console.error('Redis Client Error:', err));
const subscriber = client.duplicate();
subscriber.on('error', (err) => console.error('Subscriber Error:', err));

const PORT = 9002

async function initRedis() {
    await client.connect();
    await subscriber.connect();
    await subscriber.pSubscribe('log:*', (message, channel) => {
        console.log(`[${channel}]`, message);
        io.to(channel).emit('message', message);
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

app.post('/project',(req,res)=>{
    const {gitUrl,slug} = req.body;
    const projectSl = slug || generateSlug();
    const docker = new Docker();
    docker.createContainer({
        Image: 'build-server',
        Env: [
    `GIT_REPO_URL=${gitUrl}`,
    `PROJECT_ID=${projectSl}`,
    `S3_BUCKET=${process.env.S3_BUCKET || 'build-bucket'}`,
    `S3_ENDPOINT=${process.env.BUILD_S3_ENDPOINT || 'http://host.docker.internal:9000'}`,
    `S3_ACCESS_KEY=${process.env.S3_ACCESS_KEY || 'minioadmin'}`,
    `S3_SECRET_KEY=${process.env.S3_SECRET_KEY || 'minioadmin'}`,
    `REDIS_CLIENT=${process.env.BUILD_REDIS_URL || 'redis://host.docker.internal:6379'}`
],
        HostConfig: { AutoRemove: true }
    }).then(function (container){
        console.log('Spawned container:', container.id);
        return container.start();
    }).catch(function(err) {
        console.log(err);
    });
    
    return res.json({ status: 'queued', data: { projectSlug: projectSl, url: `http://${projectSl}.localhost:8001` } });
})




server.listen(PORT, () => console.log(`API Server Running..${PORT}`))