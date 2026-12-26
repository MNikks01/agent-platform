# Agent Platform

A platform for running AI agents on engineering work, with tenant isolation, audit and human
approval underneath. **Today it contains the foundation only: accounts, workspaces, roles,
invitations, audit log and telemetry. There are no agents and no web interface yet.**
[docs/roadmap.md](docs/roadmap.md) tracks what exists and what is next.

## Run it

Needs Node 24.12+, pnpm 12 and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

| Address                    | What                                             |
| -------------------------- | ------------------------------------------------ |
| http://localhost:4000/docs | API reference, generated from the route schemas  |
| http://localhost:8025      | Mailpit: verification, reset and invitation mail |
| http://localhost:3200      | Grafana, after the step below                    |

For traces and metrics, uncomment `OTEL_EXPORTER_OTLP_ENDPOINT` in `.env` and run
`docker compose --profile observability up -d`. To run the API from its production image instead of
`pnpm dev`, use `docker compose --profile app up -d --build`.

## Check it

```bash
pnpm check
```

That runs formatting, lint, types and all tests. Integration tests start their own Postgres and
Redis containers, so Docker must be running; they never touch the development database.

## Find your way

```text
apps/api            HTTP API
  src/common        access control, errors, redaction
  src/modules       one file per feature: auth, workspaces, members, invitations, audit, health
  tests             integration tests
packages/contracts  request and response schemas, roles, permissions
packages/database   schema, migrations, tenant context
docs                design, threat model, roadmap, decisions
```

- **Add a route:** declare `config.access` as `public`, `session` or a permission. The API refuses to
  start without it.
- **Touch tenant data:** go through `withContext`. Without it, tenant tables look empty.
- **Change the schema:** edit `packages/database/src/schema.ts`, then run
  `pnpm db:generate --name <change>`. A new table also needs a policy and an explicit grant.

Design documents: [architecture](docs/architecture.md), [database](docs/database-design.md),
[threat model](docs/threat-model.md), [scope decisions](docs/scope.md), [ADRs](docs/adr).
