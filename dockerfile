FROM node:20-alpine
WORKDIR /src/app

COPY package*.json ./
RUN npm i

COPY . .

EXPOSE 3000

CMD [ "node", "server.js" ] 
