FROM ubuntu:focal

RUN apt-get update
RUN apt-get install -y curl
RUN  curl -sL https://deb.nodesource.com/setup_20.x | bash -
RUN apt-get upgrade -y
RUN apt-get install -y nodejs
RUN apt-get install git -y

WORKDIR /home/app

COPY package*.json .

RUN npm install 
 
COPY script.js script.js
COPY keys.js keys.js
RUN chmod 777 script.js
ENTRYPOINT [ "node","script.js" ]