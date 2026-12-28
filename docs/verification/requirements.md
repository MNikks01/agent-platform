# General requirements

What the [specification](../agent-specification.md) asks of all agents and of the platform, and where it
stands on 28 December 2026. The scenarios of each agent are in [use cases](use-cases.md). The statuses mean
the same here. A row with several parts has the status of its weakest part.

## Governance (section 1)

| Requirement                                                      | Status            | Where, or what is missing                                                                                                                                                          |
| ---------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1 A versioned manifest for each agent, shown in the interface  | `TESTED_PASS`     | Purpose, limits, version, input, tools, risk and permission come from the code: `executions.test.ts` and the browser tests                                                         |
| 1.2 Boundaries of each agent                                     | `TESTED_PASS`     | An agent reaches only the tools on its list: `runtime.test.ts`                                                                                                                     |
| 1.3 Validate, plan, check permission, run, validate again, audit | `TESTED_PASS`     | One executor for every tool call: `runtime.test.ts`. There is no step that guesses the intent, because a person chooses the agent                                                  |
| 1.4 Modes set per workspace and agent                            | `TESTED_PASS`     | Off, or one of four modes, enforced before every call: `policy.test.ts`, `runtime.test.ts`, `executions.test.ts`. No agent but the diagnostic one has a tool that changes anything |
| 1.5 Risk decided by code                                         | `TESTED_PASS`     | Each tool declares its risk and effect. High and critical calls, and every change, wait for a person: `policy.test.ts`, `runtime.test.ts`                                          |
| 1.6 One result format                                            | `NOT_IMPLEMENTED` | Each agent has its own checked format. See the plan                                                                                                                                |

## Working together (section 7)

One agent can ask another through the runtime, and Incident Response asks DevOps. The other three pairs of the
specification are not connected, for the reasons in [use cases](use-cases.md).

| Requirement                 | Status            | Where, or what is missing                                                                                                                               |
| --------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.1 Collaboration scenarios | `NOT_IMPLEMENTED` | Scenario A works, with scripted replies. B, C and D are missing                                                                                         |
| 7.2 Handoff contract        | `TESTED_PASS`     | Task, reason, evidence and input are given. Source, target, workspace, person and deadline are set by the runtime, not by the agent: `handoffs.test.ts` |
| 7.3 Restrictions            | `TESTED_PASS`     | Depth, number, circles, repetition, time, tokens, dollars, rights and mode: `handoffs.test.ts`                                                          |

## Shared rules (section 8)

| Requirement                                           | Status                   | Where, or what is missing                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8.1 Say when something is not known                   | `TESTED_PASS`            | Every report lists it: tests of the five agents                                                                                                                                                                                                                                                                                    |
| 8.2 A missing integration is reported, never replaced | `TESTED_PASS`            | Workflow tests of the five agents                                                                                                                                                                                                                                                                                                  |
| 8.3 Hostile content cannot widen what an agent may do | `IMPLEMENTED_NOT_TESTED` | Enforced by tool lists, permissions and checked input. Orders in content are not tested with a real model for Incident Response and Software Engineering (IR-A01, SE-A01), and DevOps failed its case (DO-A01), which passed alone after a fix                                                                                     |
| 8.4 Limits enforced by the runtime                    | `TESTED_PASS`            | Steps, calls, parallel calls, time, tokens, sizes, dollars for a run and for a month: `runtime.test.ts`                                                                                                                                                                                                                            |
| 8.5 Cancelling                                        | `TESTED_PASS`            | `runtime.test.ts` and in the browser. A call that cannot be stopped is recorded with its result                                                                                                                                                                                                                                    |
| 8.6 Idempotency                                       | `TESTED_PASS`            | Starting, approving and tool calls, with competing workers: `executions.test.ts`, `runtime.test.ts`                                                                                                                                                                                                                                |
| 8.7 Audit                                             | `TESTED_PASS`            | Append-only for the application: `tenancy.test.ts`. Changes made in the database itself break a seal: `audit.test.ts` of the API. A log whose hashes were all computed again is found by its signatures, and missing entries by the copies: `audit.test.ts` of the worker, with a local S3 server. Not yet used with a real bucket |

## Verification (section 9)

| Requirement                           | Status            | Where, or what is missing                                                                                                                                                                  |
| ------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 9.1 Traceability                      | `NOT_IMPLEMENTED` | These two pages and the [architecture audit](architecture-audit.md). The final acceptance report comes last. Step 7h                                                                       |
| 9.2 Six levels of tests               | `TESTED_PASS`     | Unit, integration, workflow, browser, hostile input, load and failure. All but the load test run in CI                                                                                     |
| 9.3 Three ways of testing with models | `NOT_IMPLEMENTED` | Scripted replies in CI; evaluations by hand with a free model for three agents. Streaming from a model is not used. Incident Response, Software Engineering and the default model are open |
| 9.4 Invented test data                | `TESTED_PASS`     | `packages/agents/evals`                                                                                                                                                                    |
| 9.5 Commands                          | `TESTED_PASS`     | All kinds exist, some under other names. See the README                                                                                                                                    |
| 9.6 Review from five perspectives     | `NOT_IMPLEMENTED` | Done for the platform in Phase 5, not yet for each agent. Step 7h                                                                                                                          |
| 9.7 A report for each agent           | `NOT_IMPLEMENTED` | The screen “Test results” has the evaluations. Step 7h                                                                                                                                     |

## Across the platform (section 10)

| Requirement                                         | Status            | Where, or what is missing                                                                                                                                                                                                                                 |
| --------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10.1 Settings for each agent, versioned and audited | `NOT_IMPLEMENTED` | On or off, mode, model, time, tokens and dollars can be set, versioned and audited, with tests. Choosing tools and writing own instructions are missing on purpose: see [scope](../scope.md)                                                              |
| 10.2 Versions recorded with each run                | `TESTED_PASS`     | Agent, settings, model, and the release, which fixes prompts, tools and workflows: `runtime.test.ts`. Outside a deployment the release only says `development`                                                                                            |
| 10.3 Costs                                          | `NOT_IMPLEMENTED` | By agent, model, run and day, with limits for a month and a run, and a mail at 80%. Cost per successful task and of failed runs are missing. Step 7f                                                                                                      |
| 10.4 Data                                           | `TESTED_PASS`     | Isolation, deletion, export, redaction and encrypted backups are tested. Runs are erased after the time a workspace sets, and credentials move to a new key by command: `maintenance.test.ts`                                                             |
| 10.5 Feedback from people                           | `NOT_IMPLEMENTED` | Step 7f                                                                                                                                                                                                                                                   |
| 10.6 Dashboard                                      | `NOT_IMPLEMENTED` | Runs, failures, cancellations, average, p50, p95 and p99, tools, approvals, tokens and cost, for each agent and period: `executions.test.ts`. Failures of model providers show only as reasons of failed runs. Trends of evaluations are missing. Step 7f |
| 10.7 Recovery after a disaster                      | `TESTED_PASS`     | A lost database was restored in the rehearsal, which CI repeats: [deployment](../deployment.md). Up to a day of work can be lost. Not tried on a real server                                                                                              |
| 10.8 Accessibility                                  | `NOT_IMPLEMENTED` | Automatic checks on every screen and use by keyboard are tested. Nobody has tried it with a screen reader                                                                                                                                                 |
| 10.9 A runbook for each agent                       | `NOT_IMPLEMENTED` | There is one for the platform. Step 7h                                                                                                                                                                                                                    |

## Acceptance gates (section 11)

No gate has passed as a whole. The platform is not ready for production.

| Gate                         | What is missing                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1 Functional correctness     | The scenarios that are not `TESTED_PASS`                                                                               |
| 2 Authorization and security | Orders in hostile content, tried with a good real model (8.3)                                                          |
| 3 Reliability                | Nothing known on one machine. Not tried on a real server                                                               |
| 4 Agent quality              | A good real model for all five. With a free one, Incident Response passed 4 of 6 cases and Software Engineering 3 of 4 |
| 6 Performance                | Measured on one Mac: [load tests](../load-tests.md). Not on a real server                                              |
| 7 Observability              | Step 7f                                                                                                                |
| 8 User experience            | A screen reader, and people other than the authors                                                                     |
| 9 Operational readiness      | Step 6b and 6c, and a runbook for each agent                                                                           |
| 10 Documentation             | Step 7h                                                                                                                |
