FROM node:22.22-alpine
# lame makes the call recordings small MP3s (about 120 KB a minute).
RUN apk add --no-cache lame
WORKDIR /app
COPY package.json ./
COPY src ./src
USER node
CMD ["node", "src/main.ts"]
