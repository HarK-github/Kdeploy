# Not Node 22: it crashes (segfault) when a function hits its memory limit, which takes every other function down too.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY script.js safeFetch.js keys.js ./
EXPOSE 8002
USER node
CMD ["node", "script.js"]
