module.exports = {
    s3bucket: process.env.S3_BUCKET || 'build-bucket',
    s3endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
}
