# ---- Stage 1: Install all workspace deps ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS deps
WORKDIR /workspace
COPY package.json package-lock.json turbo.json ./
COPY packages/types/package.json packages/types/
COPY packages/i18n/package.json packages/i18n/
COPY apps/frontend/web/package.json apps/frontend/web/
RUN npm ci

# ---- Stage 2: Build packages + Next.js app ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS builder
WORKDIR /workspace
COPY --from=deps /workspace/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.base.json turbo.json ./
COPY packages/types/ packages/types/
COPY packages/i18n/ packages/i18n/
COPY apps/frontend/web/ apps/frontend/web/
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx turbo build --filter=@pwt-ms/web...

# ---- Stage 3: Minimal production runtime ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS runner
RUN apk add --no-cache tini wget
RUN addgroup -S pwt-migration && adduser -S pwt-migration -G pwt-migration
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Next.js standalone output bundles everything needed
COPY --from=builder /workspace/apps/frontend/web/.next/standalone ./
COPY --from=builder /workspace/apps/frontend/web/.next/static ./.next/static
COPY --from=builder /workspace/apps/frontend/web/public ./public

RUN chown -R pwt-migration:pwt-migration /app
USER pwt-migration

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget -qO /dev/null http://localhost:3000/ || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
