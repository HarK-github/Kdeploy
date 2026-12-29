const http = require('http');
const express = require('express')
const httpp = require('http-proxy')
const app = express()
// Reuse connections to storage: opening one per request was most of the work.
const proxy = httpp.createProxy({ agent: new http.Agent({ keepAlive: true, maxSockets: 100 }) });
const keys = require('./keys.js');




const PORT = 8001
const BASE_PATH = `${keys.s3endpoint}/${keys.s3bucket}/__outputs`;

  

  
app.use((req,res)=>{
    const hostname = req.hostname;
    const subdomain = hostname.split('.')[0]

    const resolvesTo = `${BASE_PATH}/${subdomain}/`;
    console.log(resolvesTo);
    return proxy.web(req,res,{
        target: resolvesTo,
        changeOrigin: true
    })
})

proxy.on('proxyReq',(proxyReq,req,res)=>{
    const path = req.url;
    if(path==='/'){
        proxyReq.path+= 'index.html'    
    }
    
})

app.listen(PORT,()=>console.log('Require proxy running'));
