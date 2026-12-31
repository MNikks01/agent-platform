# The `app` stage, built by default, serves the API, the worker and the migration job; the command decides
# which. The `web` stage serves the web app, and `free` runs everything else in one container. Node runs the TypeScript directly (docs/adr/0003),
# so there is no compile step and stack traces point at real source lines.
# Render cannot choose a stage, but passes the settings of a service as build arguments.
ARG VARIANT=app
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS base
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
COPY packages/integrations/package.json packages/integrations/
COPY packages/messaging/package.json packages/messaging/
COPY packages/observability/package.json packages/observability/
RUN --mount=type=cache,target=/root/.cache/pnpm --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --prod --frozen-lockfile

FROM base AS web-build
RUN npm install --global pnpm@12.26.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN --mount=type=cache,target=/root/.cache/pnpm --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter @platform/web...
COPY packages/contracts/src packages/contracts/src
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
# API_ORIGIN is read when requests arrive, never at build time.
RUN pnpm --filter @platform/web build

FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3100 NEXT_TELEMETRY_DISABLED=1
RUN npm uninstall --global npm corepack
COPY --from=web-build /app/apps/web/.next/standalone ./
COPY --from=web-build /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3100
CMD ["node", "apps/web/server.js"]

FROM base AS app
ENV NODE_ENV=production
# Nothing here installs packages, and npm's own dependencies are a steady source of advisories.
RUN npm uninstall --global npm corepack
COPY --from=dependencies /app ./
COPY packages/agent-runtime/src packages/agent-runtime/src
COPY packages/agents/src packages/agents/src
COPY packages/contracts/src packages/contracts/src
COPY packages/database/src packages/database/src
COPY packages/integrations/src packages/integrations/src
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

# For a free host (docs/deployment.md). Only the start script is root. It gives each program a user of its own,
# without rights, so that the worker cannot read the signing key. deploy/free/rehearse.sh checks that.
FROM app AS free
# nosemgrep: dockerfile.security.last-user-is-root.last-user-is-root
USER root
RUN apt-get update && apt-get install --yes --no-install-recommends redis-server \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --user-group worker && useradd --system --user-group signer \
  && install -d -m 1777 /var/cache/node
# Compiled code from here makes the start several times faster. Node keeps it apart for each user. Without
# settings each program stops right after loading its code, which is all that is needed.
RUN for pair in node:api/src/main.ts worker:worker/src/main.ts signer:worker/src/signer.ts; do \
    setpriv --reuid="${pair%%:*}" --regid="${pair%%:*}" --clear-groups \
      env NODE_COMPILE_CACHE=/var/cache/node node "apps/${pair#*:}" 2>&1 \
      | grep --quiet 'Invalid configuration' || exit 1; \
  done && chmod 0755 /var/cache/node
ENV HOST=0.0.0.0 PORT=10000 NODE_COMPILE_CACHE=/var/cache/node
# The host asks the API itself. Starting Node every ten seconds would use up the little processor time.
HEALTHCHECK NONE
COPY deploy/free/start.sh deploy/free/
CMD ["deploy/free/start.sh"]

FROM ${VARIANT}
