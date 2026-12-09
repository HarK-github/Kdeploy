FROM node:alpine
WORKDIR /home/app/


COPY ./package* .


RUN npm install 

COPY ./index.js ./index.js 
COPY ./keys.js ./keys.js

CMD [ "node" , "index.js" ]