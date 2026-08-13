# Kudora web — production image.
#
# The output is static files. There is no Node process at runtime: Vite builds a
# bundle, nginx serves it, and every dynamic thing the app does is an API call.
#
# ── VITE_API_MODE is a BUILD argument, not an environment variable ────────────
#
# Vite inlines `import.meta.env` at build time, so the mode is baked into the
# bundle and cannot be changed by a ConfigMap afterwards. An image built without
# `VITE_API_MODE=http` ships the in-memory mock — a demo that looks like a
# working product and stores nothing. The default here is `http` precisely so
# that forgetting the argument cannot produce that image.

FROM node:24.18.0-alpine AS build

RUN corepack enable && corepack prepare pnpm@11.20.0 --activate
WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @kudora/web... --filter @kudora/shared

COPY packages/shared packages/shared
COPY apps/web apps/web
COPY tsconfig.base.json ./

ARG VITE_API_MODE=http
ARG VITE_API_BASE=/api/v1
ENV VITE_API_MODE=$VITE_API_MODE
ENV VITE_API_BASE=$VITE_API_BASE

RUN pnpm --filter @kudora/shared build
RUN pnpm --filter @kudora/web build

# ─────────────────────────────────────────────────────────────────────────────
FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime

# The unprivileged image runs as uid 101 and listens on 8080, so no capability is
# needed to bind the port and the container can run with a read-only root
# filesystem under a restricted PodSecurity policy.
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
