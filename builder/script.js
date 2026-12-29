const keys = require('./keys.js')
const {spawn, execFileSync} = require('child_process');
const fs = require('fs');
const {S3Client,PutObjectCommand} = require('@aws-sdk/client-s3');
const path= require('path');
const mime = require('mime-types')
const redis = require("redis");

const client = redis.createClient({ url:keys.redisClient});
client.on('error', (err) => console.error('Redis Client Error:', err));

const s3Client = new S3Client({
    region: 'lmao',
    endpoint: keys.s3endpoint,
    forcePathStyle: true,
    credentials: {
        accessKeyId: keys.s3accesskey,
        secretAccessKey: keys.s3secretkey
    }
})

const PROJECT_ID = process.env.PROJECT_ID;
const DEPLOYMENT_ID = process.env.DEPLOYMENT_ID;
const GIT_REPO_URL = process.env.GIT_REPO_URL;

// The project's own scripts get only these variables, not the storage and Redis settings above.
const PROJECT_ENV = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    ...JSON.parse(process.env.BUILD_ENV || '{}'),
};

// Commands that keep a server running. Others, such as "vite", only start a development server.
const SERVER_START = /(^|\s)(node|nodemon|tsx|ts-node|next|nest)\s/;

async function publishLog(log,stage,extra={}){
    await client.publish(`log:${PROJECT_ID}`,JSON.stringify({log,stage,deploymentId:DEPLOYMENT_ID,...extra}));
}


function run(cmd,args,options,stage){
    return new Promise((resolve,reject)=>{
        const p = spawn(cmd,args,options);
        
        p.stderr.on('data',function(error){
            publishLog(`Err: ${error.toString()}`,stage);
        })

        p.stdout.on('data',function(data){
            publishLog(data.toString(),stage);
        })

        p.on('error', reject);
        p.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`${cmd} ${args[0]} exited with code ${code}`));
        });
    })
}
async function init() {
    await client.connect(); 

    const outDirPath = path.join(__dirname,'output')
 
    
     
        try {
            await publishLog(`Cloning ${GIT_REPO_URL}`, 'clone');
            await run('git', ['clone', GIT_REPO_URL, outDirPath], {}, 'clone');
            const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: outDirPath }).toString().trim();
            await publishLog(`Commit ${commit.slice(0, 7)}`, 'clone', { commit });

            await publishLog('Installing dependencies...', 'install');
            await run('npm', ['install'], { cwd: outDirPath, env: PROJECT_ENV }, 'install');

            const { scripts = {} } = JSON.parse(fs.readFileSync(path.join(outDirPath, 'package.json'), 'utf8'));
            const isServer = SERVER_START.test(scripts.start);

            await publishLog('Building project...', 'build');
            await run('npm', ['run', 'build', ...(isServer ? ['--if-present'] : [])], { cwd: outDirPath, env: PROJECT_ENV }, 'build');

            if (isServer) {
                // The API copies this folder into the container that runs the app.
                await publishLog(`Found a server: npm start runs "${scripts.start}"`, 'upload');
                fs.rmSync(path.join(outDirPath, '.git'), { recursive: true });
                fs.renameSync(outDirPath, path.join(__dirname, 'server'));
                return;
            }

            await publishLog('Uploading build files...', 'upload');
            const distFolderPath = path.join(outDirPath, 'dist');
            const distFolderContents = fs.readdirSync(distFolderPath, { recursive: true });
            const files = [];

            for(const filePath of distFolderContents){
                const fullPath = path.join(distFolderPath, filePath);
                const stat = fs.lstatSync(fullPath);
                if (stat.isDirectory()) continue;

                const fileStream = fs.createReadStream(fullPath);
                const s3Key = `__outputs/${DEPLOYMENT_ID}/${filePath}`;
                const command = new PutObjectCommand({
                    Bucket: 'build-bucket',
                    Key: s3Key,
                    Body: fileStream,
                    ContentType: mime.lookup(fullPath) || 'application/octet-stream',
                    
                })

                await s3Client.send(command);
                files.push({ path: filePath.replace(/\\/g, '/'), size: stat.size });
                
            }
            await publishLog(`Upload Complete`,'ready',{ files });
        } catch (err) {
            console.error('Upload error:', err);
            await publishLog(`Err: ${err.message}`,'fail');
            process.exitCode = 1;
        } finally {
            await client.quit();
        }
 
}

init();