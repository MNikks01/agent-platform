# Agent Platform

A platform for running AI agents on engineering work, with tenant isolation, audit and human
approval underneath. **Today it contains the foundation (accounts, workspaces, roles, audit), the
runtime that executes agents safely, a web app, six agents, and a supervisor that
lets several of them work on one task. The agents are Deep Research, Software Engineering, Incident Response, Security
Analyst, DevOps and Architecture Review. It is not ready for production.** The agents
have been evaluated with one free model, and not with a strong one. [docs/verification](docs/verification) lists what is proven and what is missing.
[docs/roadmap.md](docs/roadmap.md) tracks what exists and what is next.

## Run it

Needs Node 26 (24.12 or later also works), pnpm 12 and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

| Address                    | What                                             |
| -------------------------- | ------------------------------------------------ |
| http://localhost:3100      | The web app                                      |
| http://localhost:4000/docs | API reference, generated from the route schemas  |
| http://localhost:8025      | Mailpit: verification, reset and invitation mail |
| http://localhost:3200      | Grafana, after the step below                    |

For traces and metrics, uncomment `OTEL_EXPORTER_OTLP_ENDPOINT` in `.env` and run
`docker compose --profile observability up -d`. To run everything from the production images instead of
`pnpm dev`, use `docker compose --profile app up -d --build`.

## Run an agent

A model key is `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY` or
`GEMINI_API_KEY` in `.env`.
Anthropic's models are the default. Three services have free ones. Enter the name as the model of a run, or pass
it to an evaluation with `--model`:

- [OpenRouter](https://openrouter.ai), such as `openrouter/z-ai/glm-5.3:free`. Few requests a day.
- [NVIDIA](https://build.nvidia.com), such as `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`. For trying out,
  not for a live product.
- [Google Gemini](https://aistudio.google.com), such as `gemini/gemini-4-hydrogen`. Few requests a day. The platform
  does not know its prices, so it shows the cost of these runs as unknown.
  Software Engineering does not work with it: Google wants data back after each tool call that the adapter does not
  keep.

They may keep what is sent, so use them only for tests without private data.

Open http://localhost:3100, sign up, follow the link in Mailpit, create a workspace and start a run.

- **Diagnostic** checks the installation and changes nothing. It needs no key, except for its model
  check.
- **Deep Research** answers a question from public web pages. It needs a model key, and `TAVILY_API_KEY` for web search, in `.env`. The question is sent to both
  services. Without a key a run stops and says which service is missing.

- **Software Engineering** fixes a bug in a public GitHub repository and returns a tested patch. It
  pushes nothing. The report points out removed tests, new packages and tests
  that pass only sometimes. A review also names the files that no test reaches. It needs a model key and a sandbox service, see `.env.example`: [E2B](https://e2b.dev) has a free plan,
  but asks some accounts for 5 dollars once; [Vercel Sandbox](https://vercel.com/docs/sandbox) is free for personal use. The task and parts of the code are sent to the model provider, without what looks like a secret, and the code runs at the sandbox service. Names and versions of packages that a patch adds are sent to osv.dev.

- **Architecture Review** shows how a public GitHub repository is built, what in its design will cause trouble,
  and which decisions are open. It only reads a copy in the same sandbox, and runs nothing of it. It needs the same
  two services. Parts of the code are sent to the model provider, without what looks like a secret.

- **Supervisor** splits a larger task over up to three of the other agents, one after another, and puts their reports
  together, with links to each run. It asks back when something important is missing. It has no rights of its own. The
  limits you set for it cover all parts together.

- **Incident Response** investigates what went wrong from your Prometheus metrics and Loki logs. It only
  reads. It needs a model key, and an owner or admin connects the two systems under Settings. Your
  description, metric names, measurements and log lines, with secrets removed, are sent to the model
  provider. If what changed belongs to Kubernetes, it asks DevOps to look at the cluster, in a run of its own.

- **Security Analyst** looks for signs of an attack in sign-in logs from the same Loki and in this
  workspace's audit log. Only owners, admins and security analysts can use it. Your request and the
  patterns found are sent to the model provider, without names, addresses or log lines.

- **DevOps** finds out why workloads in your Kubernetes cluster fail, and points out what is dangerous in a
  Terraform plan. It also plans the way to a new version and back. It only reads. Your request, the problems found and the last log lines of failing
  containers are sent to the model provider; what looks like a secret is removed first.

  Create an account for it that can read, but not see secrets, then connect the cluster in Settings:

  ```bash
  kubectl create serviceaccount agent-reader -n default
  kubectl create clusterrolebinding agent-reader --clusterrole=view --serviceaccount=default:agent-reader
  kubectl create token agent-reader -n default --duration=720h
  ```

  `view` does not include nodes. Without them the report says so. The address and the CA certificate are in
  `kubectl config view --raw --minify` (the certificate is base64 there).

Each workspace has a monthly model budget, $50 unless changed in its settings.

## Check it

```bash
pnpm check
```

That runs formatting, lint, types and all tests. Integration tests start their own Postgres and
Redis containers, so Docker must be running; they never touch the development database.

```bash
docker compose --profile app up -d --build --wait
pnpm --filter @platform/web test:e2e
# Load and failure tests: docs/load-tests.md
```

That drives the web app in a browser, on desktop and phone sizes, with accessibility checks in both
themes. Screenshots land in `apps/web/test-results/screens`. The first time, run
`pnpm --filter @platform/web exec playwright install chromium`.

How to branch, commit, release and fix released code: [CONTRIBUTING.md](CONTRIBUTING.md).

```bash
pnpm eval:research
pnpm eval:engineering
pnpm eval:incident
pnpm eval:security
pnpm eval:devops
pnpm eval:architecture
pnpm eval:supervisor
```

These give a real model the questions, broken repositories and incidents in `packages/agents/evals` and grade the
results in code. They need a model key and cost money, except with a free model. `--model provider/name`
chooses the model and `--case text` runs only matching cases. A complete evaluation is added to
`packages/agents/src/evaluation-results.json`; once committed, it appears under "Test results".

## Find your way

```text
apps/api            HTTP API
  src/common        access control, errors
  src/modules       one file per feature: auth, workspaces, members, executions, approvals...
apps/web            web app (Next.js); talks to the API from the browser
  src/agents        one folder per agent: how it shows what it found
apps/worker         runs agents, recovers lost runs, sends mail; model providers
  src/agents        what single agents need: web search and pages, the sandbox service
packages/agent-runtime  lifecycle, step runner, tool executor, approvals
packages/agents     the agents themselves
  src               one folder per agent, and what they share
  evals             the evaluation set of each
packages/contracts  request and response schemas, roles, permissions
packages/database   schema, migrations, tenant context
packages/messaging  the queue and change notifications
packages/observability  logging and telemetry
docs                design, threat model, roadmap, decisions
```

- **Add a route:** declare `config.access` as `public`, `session` or a permission. The API refuses to
  start without it.
- **Touch tenant data:** go through `withContext`. Without it, tenant tables look empty.
- **Change the schema:** edit `packages/database/src/schema.ts`, then run
  `pnpm db:generate --name <change>`. A new table also needs a policy and an explicit grant.

Design documents: [architecture](docs/architecture.md), [database](docs/database-design.md),
[threat model](docs/threat-model.md), [deployment and runbook](docs/deployment.md), [a runbook for each agent](docs/runbooks/README.md), [what is verified](docs/verification/requirements.md), [architecture audit](docs/verification/architecture-audit.md), [scope decisions](docs/scope.md), [ADRs](docs/adr).
