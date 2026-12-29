module.exports = {
    s3bucket:process.env.S3_BUCKET,
    s3endpoint:process.env.S3_ENDPOINT,
    s3accesskey:process.env.S3_ACCESS_KEY,
    s3secretkey:process.env.S3_SECRET_KEY,
    functionsurl:process.env.FUNCTIONS_URL || 'http://localhost:8002',
    redisClient:process.env.REDIS_CLIENT || 'redis://localhost:6379',
}