# Deployed servers run in this image too, so packages compiled during a build fit where they run.
FROM node:24-trixie

WORKDIR /home/app

COPY package*.json .

RUN npm install

COPY script.js script.js
COPY keys.js keys.js
ENTRYPOINT [ "node","script.js" ]
