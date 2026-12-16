# Next.js web app. API_URL is read when the app is built (rewrites) and at runtime.
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.26.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @lege/web
COPY apps/web ./apps/web
ARG API_URL=http://api:4000
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ENV API_URL=$API_URL NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @lege/web build

FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
RUN npm install -g pnpm@12.26.0
COPY --from=build --chown=node:node /repo /repo
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@lege/web", "start"]
