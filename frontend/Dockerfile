FROM node:24-alpine
WORKDIR /home/app

COPY package*.json ./
RUN npm ci

COPY . .
ARG NEXT_PUBLIC_SITE_DOMAIN
RUN npm run build

CMD [ "npm", "start" ]
