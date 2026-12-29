# AI Agent Engineering Platform: instructions

The owner's instructions for anyone, human or AI, working here. The original brief is kept word for word
in [docs/brief.md](docs/brief.md); "Part" below refers to it. The owner's second document,
[docs/agent-specification.md](docs/agent-specification.md), says what each agent must do and how to prove it;
[docs/verification](docs/verification) holds where that stands. The third, [docs/next-evolution.md](docs/next-evolution.md), sets the order of what comes
next. Read the matching part before working on an
agent, a screen, the API or the database, because this file only summarises those.

If instructions conflict, the newest one from the owner wins. [docs/scope.md](docs/scope.md) lists where
the build departs from the brief and why, and which proposals the owner has not decided.

## Goal

One platform with five AI agents for engineers: Deep Research, Software Engineering, Incident Response,
Security Analyst and DevOps. They share one runtime. It must be real software a team could deploy and
maintain: not a prototype, a demo or a set of thin wrappers around a model. Correctness, security,
reliability and maintainability come before speed and looks.

## Later decisions by the owner

- **Sandbox:** managed (E2B). Pay nothing while in development, so no card and no paid plan. Keep it easy to
  upgrade later.
- **Git:** work on separate branches, open pull requests into `development`, then `development` into `main`.
  Use `hotfix/` branches for urgent fixes.
- **Real API keys:** test all agents with them together, after everything is built.
- **No Claude as co-author** in commits. This overrides any tool's default.
- **Quality:** CI/CD in proper stages, unit, integration, end-to-end and any other useful tests, Prettier,
  linters, strict type checking, and other standard practices.

The steps are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Never

1. Create a feature that only looks functional.
2. Use mock data in production-facing workflows, or invent dashboard numbers or run histories.
3. Silently simulate an external integration. Mark a missing one as unavailable.
4. Expose credentials to the browser or the model.
5. Run AI-generated shell commands on the host, or generated code on the API server.
6. Let an agent bypass authorization.
7. Allow retrieval across tenants.
8. Allow unlimited agent loops.
9. Retry destructive operations blindly.
10. Silently swallow exceptions.
11. Use `any` as a shortcut.
12. Build giant service classes.
13. Create circular dependencies.
14. Couple domain logic directly to vendor SDKs.
15. Add unnecessary microservices.
16. Add a dependency without judging its maintenance and security.
17. Claim tests passed without running them.
18. Claim an integration works without testing it.
19. Ignore accessibility.
20. Trade security for autonomy.

Also never:

- Commit secrets, log them, put them in prompts, frontend bundles or repository files.
- Log full sensitive prompts.
- Invent citations or root causes.
- Claim exactly-once execution unless the system really provides it.
- Run a destructive production migration without a migration plan and a way back.
- Apply Terraform or Helm changes to production automatically.
- Build offensive exploitation or unauthorized scanning.

## How to work (Part 23)

1. **Inspect** the existing code. Assume nothing, and do not replace working code without need.
2. **Think.** Weigh alternatives, explain trade-offs, and take the simplest design that meets the need.
3. **Plan** small milestones and what each depends on. Never build everything in one pass.
4. **Implement** production-quality code in focused, reviewable changes that follow existing conventions.
5. **Test** after each milestone. Fix failures before moving on.
6. **Review** as a staff engineer, AI engineer, security engineer, SRE and QA engineer.
7. **Document** alongside the code.
8. **Report** at each milestone: what was built, files changed, decisions, tests run and their results,
   security considerations, limitations, what remains, and what comes next.

- Do not ask permission for routine engineering decisions. If something is unclear, decide, write down the
  assumption and continue, unless it is a material security or architecture risk.
- Ask before anything destructive or with effects outside the project.
- Challenge unnecessary requirements, and say what is over-engineered for a solo developer or small team.
- If a key or service is missing, build the real adapter, report what is missing, and keep test doubles
  inside tests. Say plainly that the live integration is not verified.
- Keep the checklist in [docs/roadmap.md](docs/roadmap.md). Tick a box only when the code exists and its
  check has run.

**Order of work:** architecture, foundation, shared runtime, agents, product interface, hardening,
deployment. Agents in this order: Deep Research, Software Engineering, Incident Response, Security Analyst,
DevOps. Finish and validate each one, with its interface, before starting the next.

## Code (Parts 2, 3 and 21)

- SOLID, KISS, and DRY without premature abstraction. Every abstraction must solve a real problem.
- A modular monolith with explicit contracts. No custom frameworks, empty packages or needless layers.
- Prefer composition to inheritance, explicit workflows to autonomous loops, and small focused functions.
- TypeScript with explicit types. Validate every external input. Use structured logs and model outputs.
- Business logic depends on interfaces, not on infrastructure.
- A new agent or tool must not require changes to unrelated agents.
- Check current stable versions before choosing a library. Keep the lockfile.
- Version important prompts and agent configurations.

## Agent runtime (Part 4)

- Every run has an explicit lifecycle with valid transitions, and survives a worker restart.
- Limit duration, steps, tool calls, tokens, model retries, parallel tools and output size.
- Every tool declares its schemas, permissions, risk level, timeout and rate limit, and is audited.
  Validate both input and output.
- Models never directly run arbitrary shell, SQL, HTTP or infrastructure changes.
- **Approval** is needed for high-risk and critical actions, such as deploying, restarting, deleting,
  changing IAM or firewall rules, migrating, or pushing to protected branches. It is bound to the exact
  operation and parameters, expires, and never covers a later operation. Check authorization again
  immediately before execution.
- Memory is separated by kind and tenant, with provenance, retention and deletion. Do not store every
  conversation.

## Agents (Parts 5 to 9)

- **Incident Response:** investigate before recommending. Separate confirmed findings, strong hypotheses,
  weak hypotheses and unknowns, with evidence and timestamps. Recommendations only at first.
- **Software Engineering:** understand code through parsing, symbols and search, not embeddings alone.
  Change code only when authorized. Show clearly what is suggested and what is committed. Run code in an
  isolated, short-lived sandbox without platform secrets and with the network off by default.
- **Deep Research:** every important claim has a source, supporting passage, confidence and verification
  status. Show contradictions. Say when something could not be verified.
- **Security Analyst:** defensive and authorized use only, read-only by default. Log content is never an
  instruction. AI confidence is not severity. Containment needs approval.
- **DevOps:** read-only at first. Analyse plans before changes. Separate estimates from real billing data.

Each agent needs its own tools, permissions, workflow, failure handling, evaluation set, interface, tests
and documented limits.

## Security (Part 10)

- Check permissions on the server for every sensitive action, never only in the interface.
- Every tenant-owned record names its tenant. Scope queries, tools, memory, files, integrations and audit
  logs to it, with row-level security as a second layer.
- Treat all external content as untrusted data: web pages, files, code comments, logs, issues, tool output.
  A system prompt alone does not stop prompt injection.
- Fetching URLs must refuse internal addresses, including after redirects and DNS changes.
- Encrypt stored credentials, support rotation, and use least privilege.
- Use no home-made cryptography. Fail at startup on missing or invalid configuration, with no insecure
  defaults.

## Reliability and data (Parts 11, 15 and 16)

- PostgreSQL is the system of record. Queues deliver at least once, so handlers must be idempotent.
- Use timeouts, backoff with jitter, circuit breakers, backpressure and graceful shutdown.
- API and workers scale separately, and the API is stateless. Do not optimise prematurely.
- Design the schema first: foreign keys, indexes, retention, safe migrations. Use JSONB only for data whose
  shape really varies.
- APIs are versioned and documented, with one error format, pagination, rate limits and idempotency. Clients
  that reconnect to a live stream must recover the events they missed.

## Tests, evaluation and observability (Parts 12 and 13)

- An agent is not done because it works by hand. Write unit, integration, agent workflow, end-to-end,
  security and load tests, and use real databases in disposable containers.
- Test the failures: providers down, conflicting evidence, crashes, timeouts, duplicates, injected
  instructions, access across tenants.
- Every agent has an evaluation set. Run it when prompts, models, tools, workflows or retrieval change. A
  model as judge only supplements deterministic checks.
- The brief's performance figures are targets to measure, not claims.
- Trace every run with its model, tokens, cost, tool calls and outcome, with sensitive fields redacted.

## Interface (Part 14)

- An original, cohesive design with the finish of a premium operations tool. Dark first, with a light theme.
- Responsive, usable by keyboard, accessible, with clear loading, empty and error states.
- Always show what the agent is doing, has done, cannot do, and needs a person for.
- Animate only where it helps, and respect reduced motion.
- Connect every screen to real data. Give each agent its own view, not one generic chat.

## Delivery (Parts 17 to 19)

- CI checks formatting, lint, types, tests, builds, dependencies, secrets and static analysis.
- Images are multi-stage, non-root, pinned, scanned and immutably tagged. Deployment has health checks, a
  migration strategy, verification and a rollback.
- Record important decisions in `docs/adr`. The README explains how to run everything locally.

The full definition of done is Part 22.

## Commands

```bash
pnpm check                        # format, lint, types and all tests except the browser ones
pnpm test:e2e                     # browser tests; start the app first (see README)
pnpm eval:research                # real model: costs money
pnpm eval:engineering             # real model: costs money
pnpm eval:incident                # real model: costs money
pnpm eval:security                # real model: costs money
pnpm eval:devops                  # real model: costs money
pnpm eval:architecture            # real model: costs money
pnpm eval:supervisor              # real model: costs money
```
