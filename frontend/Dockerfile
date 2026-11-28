# syntax=docker/dockerfile:1.7
# Tredeva Puja web (Next.js standalone). Build context: this directory.
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at BUILD time, so
# they must be passed as build args, e.g.:
#   docker build \
#     --build-arg NEXT_PUBLIC_APP_URL=https://staging.example.com \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.staging.example.com \
#     --build-arg NEXT_PUBLIC_FIREBASE_API_KEY=... (and the other FIREBASE args) \
#     -t tredeva-web .

ARG NODE_VERSION=22

# ---- deps: install with the lockfile only (cache-friendly) ----
FROM node:${NODE_VERSION}-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- build ----
FROM node:${NODE_VERSION}-alpine AS build
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_MEDIA_URL
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ARG NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ARG NEXT_PUBLIC_FIREBASE_VAPID_KEY
ARG NEXT_PUBLIC_LIVEKIT_URL
ARG NEXT_PUBLIC_AUTH_APPLE
ARG NEXT_PUBLIC_AWS_MAPS_API_KEY
ARG NEXT_PUBLIC_AWS_MAPS_REGION
ARG NEXT_PUBLIC_AWS_MAPS_STYLE
ARG CSP_REPORT_URI
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_MEDIA_URL=$NEXT_PUBLIC_MEDIA_URL \
    NEXT_PUBLIC_FIREBASE_API_KEY=$NEXT_PUBLIC_FIREBASE_API_KEY \
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN \
    NEXT_PUBLIC_FIREBASE_PROJECT_ID=$NEXT_PUBLIC_FIREBASE_PROJECT_ID \
    NEXT_PUBLIC_FIREBASE_APP_ID=$NEXT_PUBLIC_FIREBASE_APP_ID \
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=$NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID \
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=$NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET \
    NEXT_PUBLIC_FIREBASE_VAPID_KEY=$NEXT_PUBLIC_FIREBASE_VAPID_KEY \
    NEXT_PUBLIC_LIVEKIT_URL=$NEXT_PUBLIC_LIVEKIT_URL \
    NEXT_PUBLIC_AUTH_APPLE=$NEXT_PUBLIC_AUTH_APPLE \
    NEXT_PUBLIC_AWS_MAPS_API_KEY=$NEXT_PUBLIC_AWS_MAPS_API_KEY \
    NEXT_PUBLIC_AWS_MAPS_REGION=$NEXT_PUBLIC_AWS_MAPS_REGION \
    NEXT_PUBLIC_AWS_MAPS_STYLE=$NEXT_PUBLIC_AWS_MAPS_STYLE \
    CSP_REPORT_URI=$CSP_REPORT_URI

COPY --from=deps /app/node_modules ./node_modules
COPY . .
# next/font downloads Google fonts here, so the build needs outbound internet.
RUN npm run build

# ---- runtime ----
FROM node:${NODE_VERSION}-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=build --chown=nextjs:nodejs /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
