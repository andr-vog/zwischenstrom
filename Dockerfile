# Stage 1: Build Frontend + Node Server
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps

COPY . .
RUN npm run build

# Stage 2: Minimal Runtime Image for Synology / Portainer
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --legacy-peer-deps

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Run unprivileged. A new named volume takes over the owner of /data.
RUN mkdir -p /data && chown node:node /data

# Commit of this build: the app shows it, deploy/zwischenstrom-update pins it.
ARG GIT_SHA=""
ENV APP_VERSION=$GIT_SHA
LABEL org.opencontainers.image.revision=$GIT_SHA

EXPOSE 8787
USER node
CMD ["node", "dist-server/server/node-entry.js"]
