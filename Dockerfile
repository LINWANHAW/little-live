# 同一份設定可建置在 Oracle A1 (ARM64) 和一般的 x86-64 雲端主機。
FROM bluenviron/mediamtx:1.21.4 AS media
FROM node:24-bookworm-slim

# FFmpeg 用於「試播 60 秒」。OBS 實際開播也共用同一個 MediaMTX。
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY --from=media /mediamtx /usr/local/bin/mediamtx

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir data && chown node:node data
COPY server.js media.js db.js mediamtx.yml ./
COPY migrations ./migrations
COPY public ./public
USER node
CMD ["node", "server.js"]
