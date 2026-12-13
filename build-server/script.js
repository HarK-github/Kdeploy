const keys = require('./keys.js')
const {exec} = require('child_process');
const fs = require('fs');
const {S3Client,PutObjectCommand} = require('@aws-sdk/client-s3');
const path= require('path');
const mime = require('mime-types')
const redis = require("redis")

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

const PROJECT_ID = process.env.PROJECT_ID

async function publishLog(log){
    await client.publish(`log:${PROJECT_ID}`,JSON.stringify({log}));
}


async function init() {
    await client.connect(); 

    publishLog("Executing script.js");

    const outDirPath = path.join(__dirname,'output')

    const p = exec(`cd ${outDirPath} && npm install && npm run build`);

    p.stdout.on('data',function(data){
        publishLog(data.toString());
    })

    p.stderr.on('data',function(error){
        publishLog(`Err: ${error.toString()}`);
    })

    p.on('close',async function(code){
        try {
            if (code !== 0) {
                console.error(`Build failed with exit code ${code}`);
                await publishLog(`Err: Build failed with exit code ${code}`);
                process.exitCode = 1;
                return;
            }
            await publishLog("Build compelte");
            const distFolderPath = path.join(__dirname,'output','dist');
        
            const distFolderContents = fs.readdirSync(distFolderPath,{
               recursive:true
            });

            for(const filePath of distFolderContents){
                const fullPath = path.join(distFolderPath, filePath);
                if (fs.lstatSync(fullPath).isDirectory()) continue;

                const fileStream = fs.createReadStream(fullPath);
                const s3Key = `__outputs/${PROJECT_ID}/${filePath}`;
                const command = new PutObjectCommand({
                    Bucket: 'build-bucket',
                    Key: s3Key,
                    Body: fileStream,
                    ContentType: mime.lookup(fullPath) || 'application/octet-stream',
                    
                })

                await s3Client.send(command);
                
            }
        } catch (err) {
            console.error('Upload error:', err);
            await publishLog(`Err: ${err.message}`);
            process.exitCode = 1;
        } finally {
            await client.quit();
        }

    })
}

init();