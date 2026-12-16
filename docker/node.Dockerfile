# One image for api, worker and migrations; the compose service picks the command.
# The web app has its own image (docker/web.Dockerfile).
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.26.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile
COPY apps ./apps
COPY packages ./packages
RUN pnpm exec turbo run build --filter=!@lege/web

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /repo
RUN npm install -g pnpm@12.26.0 && apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /repo /repo
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]
