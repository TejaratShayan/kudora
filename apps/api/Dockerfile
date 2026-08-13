# Kudora API — production image.
#
# Multi-stage, and the stages exist for three separate reasons:
#
#   deps    installs the whole workspace once, cached on the lockfile alone, so a
#           source-only change does not re-resolve the dependency graph.
#   build   compiles TypeScript and generates the Prisma client. Both need dev
#           dependencies; neither belongs in the image that runs.
#   runtime carries production dependencies, the compiled output and nothing else
#           — no compiler, no test runner, no source.
#
# The migration CLI is deliberately NOT in the runtime image. Migrations run as a
# Kubernetes Job from the `migrate` stage below, so a running pod cannot alter the
# schema and a crash-looping pod cannot run a migration twenty times.

# ─────────────────────────────────────────────────────────────────────────────
FROM node:24.18.0-alpine AS base

# Prisma's query engine needs OpenSSL; Alpine does not ship it by default and the
# failure is an unhelpful "Unable to require libquery_engine" at first query.
RUN apk add --no-cache openssl
RUN corepack enable && corepack prepare pnpm@11.20.0 --activate
WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

# ─────────────────────────────────────────────────────────────────────────────
FROM base AS deps

# Manifests only, so this layer is invalidated by a dependency change and not by
# a source change. `--frozen-lockfile` makes a lockfile that disagrees with the
# manifests a build failure rather than a silent resolution.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @kudora/api... --filter @kudora/shared

# ─────────────────────────────────────────────────────────────────────────────
FROM deps AS build

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY tsconfig.base.json ./
COPY scripts scripts

# The client is generated into src/, which is why it is gitignored and why it has
# to happen before `tsc` rather than being copied in.
RUN pnpm --filter @kudora/api exec prisma generate --schema=prisma/schema.prisma

# The shared package MUST be compiled before the API is built, and the failure
# must not be swallowed: Node resolves `@kudora/shared` to its dist output at
# runtime, so an unbuilt package is an image that starts and immediately dies.
RUN pnpm --filter @kudora/shared build
RUN pnpm --filter @kudora/api build

# Proves the compiled server can resolve its own dependencies the way Node will,
# inside the image, before the image is ever deployed.
RUN node scripts/check-runtime.mjs

# Drop dev dependencies in place rather than reinstalling in the runtime stage:
# one resolution, and the tree that ships is provably the tree that was built.
RUN pnpm prune --prod

# ─────────────────────────────────────────────────────────────────────────────
# Migration image. Same build, but keeps the Prisma CLI and the migration SQL.
FROM build AS migrate

WORKDIR /app/apps/api
ENV NODE_ENV=production
# `migrate deploy` applies pending migrations and never generates or resets. It is
# the only Prisma command that belongs anywhere near production.
CMD ["pnpm", "exec", "prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"]

# ─────────────────────────────────────────────────────────────────────────────
FROM base AS runtime

ENV NODE_ENV=production
# Node's default heap is a fraction of the container limit and it does not read
# cgroup limits reliably; setting it explicitly stops the OOM killer arriving
# before V8 has considered collecting.
ENV NODE_OPTIONS=--max-old-space-size=384

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
COPY --from=build --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/
COPY --from=build --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./

# Never root. The image has nothing to install at runtime and nothing to write to
# disk — avatars go to Postgres, logs go to stdout.
USER node
WORKDIR /app/apps/api

EXPOSE 3000

# No HEALTHCHECK instruction: Kubernetes owns liveness and readiness, and two
# systems probing the same endpoint on different schedules is one more thing to
# reason about during an incident. See k8s/api-deployment.yaml.
CMD ["node", "--enable-source-maps", "dist/src/main.js"]
