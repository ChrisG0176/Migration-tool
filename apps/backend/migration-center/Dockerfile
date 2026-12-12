# ---- Stage 1: Full install (includes devDeps for build tools) ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS deps
WORKDIR /workspace
COPY package.json package-lock.json turbo.json ./
COPY packages/types/package.json packages/types/
COPY packages/ai-adapters/package.json packages/ai-adapters/
COPY packages/discovery-adapters/package.json packages/discovery-adapters/
COPY packages/export-engine/package.json packages/export-engine/
COPY packages/i18n/package.json packages/i18n/
COPY packages/auth-guard/package.json packages/auth-guard/
COPY packages/health/package.json packages/health/
COPY packages/logger/package.json packages/logger/
COPY packages/metrics/package.json packages/metrics/
COPY packages/throttler/package.json packages/throttler/
COPY packages/internal-auth/package.json packages/internal-auth/
COPY packages/tracing/package.json packages/tracing/
COPY apps/backend/migration-center/package.json apps/backend/migration-center/
RUN npm ci --fetch-retries=5 --fetch-retry-factor=2 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=120000

# ---- Stage 2: Build packages + service ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS builder
WORKDIR /workspace
COPY --from=deps /workspace/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.base.json turbo.json ./
COPY packages/ packages/
COPY apps/backend/migration-center/ apps/backend/migration-center/
RUN npx turbo build --filter=@pwt-ms/migration-center...

# ---- Stage 3: Production deps only (no devDeps) ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS prod-deps
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY packages/types/package.json packages/types/
COPY packages/ai-adapters/package.json packages/ai-adapters/
COPY packages/discovery-adapters/package.json packages/discovery-adapters/
COPY packages/export-engine/package.json packages/export-engine/
COPY packages/i18n/package.json packages/i18n/
COPY packages/auth-guard/package.json packages/auth-guard/
COPY packages/health/package.json packages/health/
COPY packages/logger/package.json packages/logger/
COPY packages/metrics/package.json packages/metrics/
COPY packages/throttler/package.json packages/throttler/
COPY packages/internal-auth/package.json packages/internal-auth/
COPY packages/tracing/package.json packages/tracing/
COPY apps/backend/migration-center/package.json apps/backend/migration-center/
RUN npm ci --omit=dev --fetch-retries=5 --fetch-retry-factor=2 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=120000

# ---- Stage 4: Minimal runtime image ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS runner
RUN apk add --no-cache tini wget
RUN addgroup -S pwt-migration && adduser -S pwt-migration -G pwt-migration
WORKDIR /app
ENV NODE_ENV=production

# Copy production node_modules (npm workspace symlinks are followed by COPY)
COPY --from=prod-deps /workspace/node_modules ./node_modules

# Overlay compiled local package dists (workspace symlinks point to src; replace with built dists)
COPY --from=builder /workspace/packages/types/dist ./node_modules/@pwt-ms/types/dist
COPY --from=builder /workspace/packages/types/package.json ./node_modules/@pwt-ms/types/package.json
COPY --from=builder /workspace/packages/ai-adapters/dist ./node_modules/@pwt-ms/ai-adapters/dist
COPY --from=builder /workspace/packages/ai-adapters/package.json ./node_modules/@pwt-ms/ai-adapters/package.json
COPY --from=builder /workspace/packages/discovery-adapters/dist ./node_modules/@pwt-ms/discovery-adapters/dist
COPY --from=builder /workspace/packages/discovery-adapters/package.json ./node_modules/@pwt-ms/discovery-adapters/package.json
COPY --from=builder /workspace/packages/auth-guard/dist ./node_modules/@pwt-ms/auth-guard/dist
COPY --from=builder /workspace/packages/auth-guard/package.json ./node_modules/@pwt-ms/auth-guard/package.json
COPY --from=builder /workspace/packages/health/dist ./node_modules/@pwt-ms/health/dist
COPY --from=builder /workspace/packages/health/package.json ./node_modules/@pwt-ms/health/package.json
COPY --from=builder /workspace/packages/logger/dist ./node_modules/@pwt-ms/logger/dist
COPY --from=builder /workspace/packages/logger/package.json ./node_modules/@pwt-ms/logger/package.json
COPY --from=builder /workspace/packages/metrics/dist ./node_modules/@pwt-ms/metrics/dist
COPY --from=builder /workspace/packages/metrics/package.json ./node_modules/@pwt-ms/metrics/package.json
COPY --from=builder /workspace/packages/throttler/dist ./node_modules/@pwt-ms/throttler/dist
COPY --from=builder /workspace/packages/throttler/package.json ./node_modules/@pwt-ms/throttler/package.json
COPY --from=builder /workspace/packages/internal-auth/dist ./node_modules/@pwt-ms/internal-auth/dist
COPY --from=builder /workspace/packages/internal-auth/package.json ./node_modules/@pwt-ms/internal-auth/package.json
COPY --from=builder /workspace/packages/tracing/dist ./node_modules/@pwt-ms/tracing/dist
COPY --from=builder /workspace/packages/tracing/package.json ./node_modules/@pwt-ms/tracing/package.json

# Copy service dist
COPY --from=builder /workspace/apps/backend/migration-center/dist ./dist

USER pwt-migration

EXPOSE 3119
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3   CMD wget -qO /dev/null http://localhost:3119/health || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
