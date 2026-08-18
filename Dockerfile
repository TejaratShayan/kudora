FROM node:24.18.0-alpine AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN pnpm install --frozen-lockfile

# ─────────────────────────────────────────────
# Build
# ─────────────────────────────────────────────

FROM base AS build

COPY . .

RUN pnpm --filter @kudora/api exec prisma generate --schema=prisma/schema.prisma
RUN pnpm build

# ─────────────────────────────────────────────
# Migrate
# ─────────────────────────────────────────────

FROM build AS migrate

RUN pnpm --filter @kudora/api exec prisma --version

CMD ["pnpm", "--filter", "@kudora/api", "exec", "prisma", "migrate", "deploy"]

# ─────────────────────────────────────────────
# Runtime
# ─────────────────────────────────────────────

FROM node:24.18.0-alpine AS runtime

ENV NODE_ENV=production

WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist

USER node

CMD ["node", "apps/api/dist/main.js"]