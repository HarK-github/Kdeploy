FROM node:alpine
WORKDIR /home/app/


COPY ./package* .


RUN npm install 

COPY ./index.js ./index.js 

CMD [ "node" , "index.js" ]