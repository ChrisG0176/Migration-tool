# ---- Stage 1: Install all workspace deps ----
FROM node:22-alpine@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS deps
WORKDIR /workspace
COPY package.json package-lock.json turbo.json ./
COPY packages/types/package.json packages/types/
COPY packages/i18n/package.json packages/i18n/
COPY apps/frontend/web/package.json apps/frontend/web/
RUN npm ci --fetch-retries=5 --fetch-retry-factor=2 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=120000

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
# Docker always sets HOSTNAME to the container ID, and Next.js's standalone
# server.js binds to $HOSTNAME instead of 0.0.0.0 when it's set - so without
# this override the server only accepts connections on the container's own
# network-interface IP, never on loopback. That silently breaks this same
# Dockerfile's own HEALTHCHECK (which connects via localhost from inside the
# container) even though real traffic from other containers or the published
# port still reaches it fine - confirmed by running the built image: the app
# served real 200s over the network the whole time it was reporting
# "unhealthy".
ENV HOSTNAME=0.0.0.0

# Next.js standalone output bundles everything needed. In a monorepo, the
# trace preserves the workspace-relative path (it resolves the tracing root
# up to the nearest lockfile, i.e. this repo's root) - server.js therefore
# lands at ./apps/frontend/web/server.js, not ./server.js. static/public
# must be copied into that same nested path, since server.js resolves them
# relative to its own location. Confirmed by actually running the built
# image: with a flat ./server.js + ./.next/static layout, the container
# crash-looped with "Cannot find module '/app/server.js'".
COPY --from=builder /workspace/apps/frontend/web/.next/standalone ./
COPY --from=builder /workspace/apps/frontend/web/.next/static ./apps/frontend/web/.next/static
COPY --from=builder /workspace/apps/frontend/web/public ./apps/frontend/web/public

USER pwt-migration

EXPOSE 3000
# `/` requires auth and 307-redirects to Keycloak's login when unauthenticated
# (correct app behavior) - plain `wget -qO` follows that redirect and then
# fails to reach a Keycloak URL that isn't even routable from this
# container, reporting a genuinely healthy app as unhealthy. Accept either a
# direct 200 or the expected auth redirect instead of chasing it.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget -S --max-redirect=0 -O /dev/null http://localhost:3000/ 2>&1 | grep -qE "HTTP/[0-9.]+ (200|307)" || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/frontend/web/server.js"]
