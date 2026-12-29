FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY script.js keys.js ./
EXPOSE 8002
USER node
CMD ["node", "script.js"]
