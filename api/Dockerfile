FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /home/app/


COPY ./package* .


RUN npm install 

COPY prisma ./prisma
RUN npx prisma generate
COPY ./index.js ./worker.js ./store.js ./github.js ./servers.js ./

CMD [ "sh", "-c", "npx prisma migrate deploy && node index.js" ]