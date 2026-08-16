# Kudora API — production image.
#
# Multi-stage, and every stage earns its place:
#
#   deps    installs the whole workspace once, cached on the lockfile alone, so a
#           source-only change does not re-resolve the dependency graph.
#   build   compiles TypeScript and generates the Prisma client. Both need dev
#           dependencies; neither belongs in the image that runs.
#   migrate branches from `build` WITH its dev dependencies, because the Prisma
#           CLI is one of them.
#   prod-deps installs the production tree ALONE, from the same lockfile and
#           offline. It replaced a `pnpm prune --prod` that quietly wiped every
#           workspace member's node_modules — see the note on that stage.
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
# KNOWN INEFFICIENCY, deliberately not worked around here. `--filter` selects
# which workspace members to install, but pnpm always installs the workspace
# ROOT too — and the root's devDependencies are the lint and format toolchain
# (eslint, typescript-eslint, prettier, eslint-plugin-react-hooks), which drag in
# react, react-is and electron-to-chromium. The API image downloads all of it and
# uses none of it: roughly half this layer, on every cold build.
#
# The obvious fixes all cost more than they save. Stripping devDependencies from
# the copied root manifest breaks `--frozen-lockfile`, which is the guarantee
# that the tree installed here is the tree the lockfile pins. Moving the tooling
# out of the root would spread four config files across three packages. Left as
# it is, and written down, because the next person to watch this layer take four
# minutes deserves to know it is understood rather than unnoticed.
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

# ─────────────────────────────────────────────────────────────────────────────
# Migration image. Branches from `build`, which still has its dev dependencies —
# `prisma` is one of them, because it is a CLI and not something the server
# imports.
#
# This stage used to sit after a `pnpm prune --prod` while its comment claimed to
# "keep the Prisma CLI". No build ever checked that claim: the image would build
# clean and fail at `pnpm exec prisma` the first time a release ran the Job.
FROM build AS migrate

WORKDIR /app/apps/api
ENV NODE_ENV=production

# Proves the CLI survived into this image at BUILD time rather than at release
# time. One line, and it is the line that would have caught the bug above.
RUN pnpm exec prisma --version

# `migrate deploy` applies pending migrations and never generates or resets. It is
# the only Prisma command that belongs anywhere near production.
CMD ["pnpm", "exec", "prisma", "migrate", "deploy", "--schema=prisma/schema.prisma"]

# ─────────────────────────────────────────────────────────────────────────────
FROM deps AS prod-deps

# ── Why this is a second install and not `pnpm prune --prod` ─────────────────
#
# It was a prune, and the prune silently destroyed the tree. `pnpm prune --prod`
# at a workspace root understands only the ROOT package: it removed the root's
# devDependencies (eslint, prettier, typescript) and, having no filter, wiped
# every workspace member's node_modules as collateral. The image still built —
# there is nothing left to fail — and then died on its first line with
# "Cannot find package 'reflect-metadata'".
#
# `--frozen-lockfile` keeps the guarantee the prune was there to provide: the
# versions installed here are the lockfile's, so they are the versions the build
# above compiled against. `--offline` proves it, by making a second resolution
# impossible — the store is already warm from `deps`, and if this stage ever
# needed to reach the registry it would fail here rather than quietly resolve
# something new.
#
# A clean directory rather than in place, because in-place is what prune was.
WORKDIR /prod
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod --offline \
      --filter @kudora/api... --filter @kudora/shared

# The exact failure that shipped, asserted at build time. `node -e` resolving
# from apps/api is what the entrypoint does on its first line.
RUN cd /prod/apps/api && node -e "require.resolve('reflect-metadata')" \
      && echo "✓ prod tree resolves reflect-metadata from apps/api"

# ─────────────────────────────────────────────────────────────────────────────
FROM base AS runtime

ENV NODE_ENV=production
# Node's default heap is a fraction of the container limit and it does not read
# cgroup limits reliably; setting it explicitly stops the OOM killer arriving
# before V8 has considered collecting.
ENV NODE_OPTIONS=--max-old-space-size=384

# node_modules from the production tree; everything else from the build, which
# is the only stage that has compiled output. `packages/shared` MUST come from
# `build`: the prod install links @kudora/shared as a symlink to this directory,
# and Node resolves the package to its dist — which only exists here.
COPY --from=prod-deps --chown=node:node /prod/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /prod/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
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
