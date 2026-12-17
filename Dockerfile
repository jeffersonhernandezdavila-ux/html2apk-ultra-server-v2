FROM node:20-alpine

WORKDIR /app

RUN npm install -g @neutralinojs/neu

COPY package*.json ./
RUN npm install

COPY . .

EXPOSE 3000
CMD ["npm", "start"]
