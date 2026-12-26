# Scope decisions

The brief asks for unnecessary requirements to be challenged. These are the changes made to it, and
why each gives equal safety for less work. Any of them can be reversed; the last column says when.

## Changed

| Brief | Instead | Why | Revisit when |
| --- | --- | --- | --- |
| Organization above Workspace | Workspace is the only tenant | Two levels double every permission question, and nothing in the brief uses the upper one | One customer needs shared billing or SSO across workspaces |
| 11 packages from the start | A package appears when a second app needs it | Empty boundaries guess wrong. The brief itself forbids empty packages | — |
| Turborepo | pnpm workspaces | The full check takes seconds and nothing is compiled, so there is nothing to cache | Checks take minutes |
| LangGraph.js | An explicit state machine in Postgres | Approval, audit and tenant rules must live in our transactions. A framework's checkpoint store would be a second source of truth ([ADR 5](adr/0005-own-the-workflow.md)) | A workflow needs dynamic branching the state machine cannot express clearly |
| 12 lifecycle states | 7 statuses plus a step name | PLANNING, EXECUTING and EVALUATING describe where a run is, not what may happen to it. Mixing the two multiplies transitions | — |
| Prometheus, Grafana and Langfuse as separate services | One OTLP export; one all-in-one Grafana container in development | Same signals, one integration. AI spans follow the OpenTelemetry GenAI conventions, which Langfuse also accepts | Prompt-level review becomes a daily activity |
| `.env.development` and `.env.test` files | One `.env.example`, one `.env.production.example`; tests build their own config | Committed environment files drift and attract secrets | — |
| 16 documents | 5, plus ADRs. Runbooks, disaster recovery and cost documents come with the thing they describe | A runbook for a system that is not deployed is fiction | Phase 6 |
| Terraform directory | None yet | No cloud account or target exists to describe | Phase 6 |
| All integrations designed up front | One real integration per agent first, then others | An adapter interface drawn from one real case plus one planned case is better than one drawn from ten imagined cases | Each agent's milestone |
| shadcn/ui | Native `<dialog>`, `<select>` and form controls, styled with Tailwind | The browser already handles focus, keyboard and phones for them, and they run under a strict content policy | A screen needs a control the browser lacks, such as a searchable list |

## Decided by the owner

- **Managed sandbox for generated code** (26 December 2026), on a free plan while in development, with a
  way to upgrade. The choice is E2B: its free plan needs no card and stops when the credit is used,
  outbound network can be switched off per sandbox, and upgrading changes the plan, not the code. It sits
  behind an interface owned by the Software Engineering agent, so the provider can be replaced.

## Recommended, needs your view before it starts

These change what the product does, so they are proposals. None affects Phases 1 or 2.

1. **Ship two agents before building five.** Deep Research and Software Engineering exercise every
   part of the runtime: untrusted input, long runs, sandboxing and approvals. The other three mostly
   add integrations, and each needs a real environment (a monitored service, a SIEM, a cluster) to be
   validated honestly. The brief forbids simulating those.
2. **Merge Incident Response and DevOps at the tool level.** Both read Kubernetes, CI, deployments,
   Prometheus and CloudWatch. Keep two agents if you want two entry points, but one set of adapters.
3. **Drop cost intelligence from version 1.** It needs billing access and weeks of history, and
   shares nothing with the rest.

## Kept, although it is a lot for one person

- **Row-level security.** It turns a forgotten `WHERE` into an empty result instead of a breach.
- **Approval bound to exact parameters.** Without it, approval is decoration.
- **Real databases in tests.** Mocks cannot show that isolation works.
- **Append-only audit.** Cheap now, impossible to add to history later.
