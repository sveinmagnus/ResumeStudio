# Resume Studio — container image for hosts that run containers (Fly.io,
# Render, Railway, a VPS with Docker). Build: `docker build -t resume-studio .`
# See WEBHOSTING.md §5 for running it.
#
# Two stages: the first installs the full toolchain and runs the same
# `npm run build:webhost` that produces the upload-ready zip; the second holds
# only that output — one bundled app.js and the built client, no node_modules.

FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG RESUME_APP_VERSION=""
ARG RESUME_BUILD_CHANNEL="dev"
ARG RESUME_BUILD_COMMIT=""
RUN RESUME_APP_VERSION="$RESUME_APP_VERSION" RESUME_BUILD_CHANNEL="$RESUME_BUILD_CHANNEL" \
    RESUME_BUILD_COMMIT="$RESUME_BUILD_COMMIT" npm run build:webhost

FROM node:24-slim
# RESUME_IN_CONTAINER: an image is replaced, never patched, so the in-app
# updater only reports new versions here (server/webhost/webhostUpdate.ts).
ENV NODE_ENV=production \
    PORT=3001 \
    RESUME_DATA_DIR=/data \
    RESUME_IN_CONTAINER=1
WORKDIR /app
COPY --from=build /src/release-webhost/resume-studio/ ./
# The database and in-app settings. Mount a persistent volume here: without
# one, every redeploy starts from an empty instance.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "app.js"]
