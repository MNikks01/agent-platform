# Serves the API, the worker and the migration job; the command decides which. Node runs the TypeScript directly (docs/adr/0003),
# so there is no compile step and stack traces point at real source lines.
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app

FROM base AS dependencies
RUN npm install --global pnpm@12.26.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/agent-runtime/package.json packages/agent-runtime/
COPY packages/agents/package.json packages/agents/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/messaging/package.json packages/messaging/
COPY packages/observability/package.json packages/observability/
RUN pnpm install --prod --frozen-lockfile

FROM base
ENV NODE_ENV=production
# Nothing here installs packages, and npm's own dependencies are a steady source of advisories.
RUN npm uninstall --global npm corepack
COPY --from=dependencies /app ./
COPY packages/agent-runtime/src packages/agent-runtime/src
COPY packages/agents/src packages/agents/src
COPY packages/contracts/src packages/contracts/src
COPY packages/database/src packages/database/src
COPY packages/messaging/src packages/messaging/src
COPY packages/observability/src packages/observability/src
COPY packages/database/migrations packages/database/migrations
COPY apps/api/src apps/api/src
COPY apps/worker/src apps/worker/src
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT ?? 4000) + '/health/live').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--import", "./packages/observability/src/telemetry.ts", "apps/api/src/main.ts"]
