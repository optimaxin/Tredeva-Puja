# syntax=docker/dockerfile:1
# The ffmpeg worker for the recorded library (docs/PHASE8_CONTRACT.md, decision 8). Runs on a VM or a dev machine, NOT on the
# free Render web service (RAM, CPU, sleeping). Build context is backend/:
#   docker build -f src/transcoder/Dockerfile -t tredeva-transcoder .
#   docker run --env-file .env.transcoder -v /var/tmp/transcode:/tmp/tredeva-transcode tredeva-transcoder
# Needs: DATABASE_URL, REDIS_URL, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, LIBRARY_BUCKET (see backend/README.md).
# Disk: the source (up to LIBRARY_MAX_SOURCE_MB) plus its renditions live in TRANSCODER_TMP_DIR while a job runs.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM node:${NODE_VERSION}-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:${NODE_VERSION}-alpine AS runtime
# ffmpeg from Alpine includes libx264 and the native AAC encoder; ffprobe comes with it.
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production \
    TRANSCODER_TMP_DIR=/tmp/tredeva-transcode
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
RUN mkdir -p /tmp/tredeva-transcode && chown node:node /tmp/tredeva-transcode
USER node
CMD ["node", "dist/transcoder/main.js"]
