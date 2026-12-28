# Architecture audit

**Later, on 28 December 2026:** the speed targets were met ([load tests](../load-tests.md)), Incident Response and
Software Engineering ran with a free real model (4 of 6 and 3 of 4 cases), and more scenarios are covered
([use cases](use-cases.md)). The text below is the state of the audit itself.

Made on 27 December 2026 at the owner's request: compare the code with the target architecture, close the
gaps and prove the result. It started from commit `85f5a49`. It judges what the code does when it runs, not
which classes or folders exist. Requirement by requirement, [general requirements](requirements.md) and
[use cases](use-cases.md) say more.

**In short:** the foundation was sound and stays as it is. One modular monolith, one path to every effect, and
tenant isolation in the database were in place and tested. Missing were the four modes, a record of refused
tool calls, traces of tool calls, and any way for agents to work together. Those are built. **The platform is
not ready for production:** two agents have never run with a real model, the audit log can be changed by the
owner of the database, and nothing has run on a real server.

## What was expected and what was found

| Area              | Expected                                                        | Found at the start                                                                                 | Status at the start      | Done since                                                                         |
| ----------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------- |
| Application layer | One API with checked input, access on every route               | Fastify with shared schemas. A route without an access rule prevents startup                       | Partially implemented    | Approval requests of runs that a role may not see were listed. They are hidden now |
| Agent runtime     | One lifecycle, limits, retry, cancel, recovery                  | Steps in Postgres with leases. Survives killed workers, lost jobs and dropped connections          | Partially implemented    | A cancellation just before a run paused was missed until the pause ended. Fixed    |
| Agent registry    | One list, agents independent                                    | One registry. Agents import neither each other nor a vendor's code                                 | Implemented and verified | Checks handoffs at startup                                                         |
| Tool registry     | Declared tools, checked input and output                        | Each tool declares schemas, permission, risk, timeout and rate                                     | Partially implemented    | Each tool also declares its effect                                                 |
| Permission engine | One place that no agent can go around, four modes               | One executor. Role checked before every call. Agents could only be on or off                       | Partially implemented    | Four modes in one function, enforced before every call                             |
| Approval engine   | Bound to the exact operation, expires, used once                | A hash of tool, version and parameters. Used up in the transaction that starts the call            | Implemented and verified |                                                                                    |
| Delegation        | Only through a shared interface, with limits                    | Nothing                                                                                            | Missing                  | Built. Incident Response asks DevOps                                               |
| Persistence       | Postgres is the truth, isolation, safe migrations               | Row-level security on every tenant table, tried with the checks of the API out of the way          | Implemented and verified | Two more migrations, both tried on a database with data                            |
| Observability     | Traces, metrics and logs of runs, models and tools              | Runs, steps and model calls were traced, tool calls were not                                       | Partially implemented    | Spans and metrics for tool calls and refusals                                      |
| Evaluation        | Test sets for each agent, real models                           | Sets for all five. Kept results of three, with one free model, two of them with an earlier version | Partially implemented    | Nothing. Real models come last, by the owner's decision                            |
| Security          | Least privilege, no secrets in prompts, audit of all tool calls | Strong, but a refused call left no trace                                                           | Partially implemented    | Refusals are in the run, and in the audit log when an agent reached too far        |

## Where the build departs from the target

- **Folders.** The target names layers. The build has the same layers under other names, and nothing was moved
  to match a drawing.
- **Assisted mode.** The older specification lets it execute after approval. The newer request says that a
  person carries the change out. The newer one counts.
- **Controlled mode** asks for approval of every change, also of a small one.
- **Handoffs run one at a time.** That keeps what is left of a budget from being given out twice.
- **Three of the four pairs of agents** from the specification are not connected, because their sources are.
  See [use cases](use-cases.md).

More are in [scope decisions](../scope.md).

## The architecture now

```mermaid
flowchart TB
  web["Web app"] -->|REST and events| api["API: session, membership, permission, schema"]
  api --> pg[("PostgreSQL: runs, events, approvals, audit, row-level security")]
  api --> redis[("Redis: wake-ups, rate limits")]
  redis --> worker
  subgraph worker["Worker: agent runtime"]
    steps["Steps of one agent"] --> executor["Tool executor"]
    executor --> policy{"Tool list, input, limits, role, mode, approval"}
    policy -->|allowed| tools["Tools through adapters"]
    policy -->|refused| record["Event, and audit entry"]
    policy -->|handoff| child["A run of another agent, with what is left"]
  end
  worker --> pg
  steps --> llm["Model providers"]
  tools --> ext["Web, Prometheus, Loki, Kubernetes, sandbox"]
  child -.->|report, as data| steps
```

The [architecture](../architecture.md) describes each part.

## From requirement to evidence

All tests below passed on 27 December 2026.

| Requirement                                   | Component           | Implementation                                           | Test                                                                                                                  |
| --------------------------------------------- | ------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| No agent goes around the permission engine    | Tool executor       | `agent-runtime/src/tool-caller.ts`                       | `runtime.test.ts`: “reaches only the tools on the agent’s list, with valid input”                                     |
| Four modes                                    | Policy              | `contracts/src/policy.ts`                                | `policy.test.ts`; `runtime.test.ts`: “execution modes”                                                                |
| Approval of exactly this operation            | Tool executor       | `tool-caller.ts`, `commands.ts`                          | “blocks a call whose parameters differ from the approved ones”, “cannot be spent twice by workers racing for the run” |
| Record of every tool call and refusal         | Events, audit log   | `tool-caller.ts`                                         | `runtime.test.ts`: “tools”                                                                                            |
| Delegation within limits                      | Handoffs            | `agent-runtime/src/handoff.ts`                           | `handoffs.test.ts`, 17 tests                                                                                          |
| Tenant isolation                              | Database, API       | policies in `database/src/schema.ts`                     | `tenancy.test.ts`, 9 tests                                                                                            |
| Limits of time, steps, calls, tokens, dollars | Runner              | `agent-runtime/src/runner.ts`                            | `runtime.test.ts`: “limits”                                                                                           |
| Survives crashes                              | Runner, sweeper     | `runner.ts`, `due_executions`                            | `runtime.test.ts`: “crash recovery”; `load/failures.ts`                                                               |
| Structured output, checked                    | Each agent          | output schemas in `contracts/src`                        | workflow tests of the five agents                                                                                     |
| No secrets in prompts or logs                 | Adapters, telemetry | `integrations`, `observability/src/redact.ts`            | `integrations.test.ts`, `redact.test.ts`                                                                              |
| Generated code runs in isolation              | Sandbox adapter     | `apps/worker/src/agents/software-engineering/sandbox.ts` | `engineering.test.ts` with a container in its place. **The real service is not verified**                             |

The failure scenarios that the request names:

| Scenario                    | Evidence                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| Model unavailable           | `model.test.ts`: the run ends with `MODEL_FAILED`                                                      |
| Database unavailable        | `load/failures.ts`; “continues after the database drops the worker’s connections”                      |
| Redis unavailable           | `load/failures.ts`; “without Redis, serves ordinary requests but refuses sign-in”                      |
| Tool failure                | “counts the failure of a call the step did not wait for”; workflow tests                               |
| Invalid output of an agent  | `explain.test.ts`, `research.test.ts`: `MODEL_OUTPUT_INVALID`                                          |
| Malicious input             | workflow and evaluation cases with planted orders; `web.test.ts` for internal addresses                |
| Unauthorized tool           | “reaches only the tools on the agent’s list, with valid input”                                         |
| Agent takes too long        | “stops at the time limit, even if the step ignores the signal”                                         |
| Duplicate execution         | “starts one run for one idempotency key”                                                               |
| Conflicting recommendations | `handoffs.test.ts`: “says so when the two disagree”                                                    |
| Approval denied             | “does nothing when rejected or expired”                                                                |
| Part of a workflow fails    | `handoffs.test.ts`: “tells the asking agent when the other one fails”; gaps are listed in every report |
| Too many tokens             | “counts tokens, records cost and stops at the token limit”                                             |

## The five agents

Scripted replies prove what the code does, not how well a model answers. All five only read or stay in a sandbox.

| Agent                | Workflow          | With real systems                       | With a real model                                                                                                                    |
| -------------------- | ----------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Deep Research        | Tested and passed | Pages and PDFs from test servers        | 6 of 6 cases, a free model, an earlier version                                                                                       |
| Software Engineering | Tested and passed | Real git and tests, in local containers | **Not verified**                                                                                                                     |
| Incident Response    | Tested and passed | Real Prometheus and Loki                | **Not verified**                                                                                                                     |
| Security Analyst     | Tested and passed | Real Loki, and the platform's audit log | 8 of 8 cases, a free model                                                                                                           |
| DevOps               | Tested and passed | Real Kubernetes and Terraform           | 12 of 13 cases, a free model, an earlier version. **It repeated a command planted in a log.** Fixed, and that case then passed alone |

## Tests and results

| Check                                                          | Result                                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Formatting, lint, types                                        | Passed                                                                                  |
| Unit tests                                                     | 317 passed                                                                              |
| Database tests, with real Postgres and Redis                   | 146 passed                                                                              |
| Container tests of four agents                                 | 20 passed                                                                               |
| Browser and accessibility tests, against the production images | 33 passed                                                                               |
| Worker killed, Redis away, Postgres away                       | Passed: 40 runs finished 30 s later, 10 runs finished 29 s later, ready again after 1 s |
| Semgrep, dependency audit                                      | Nothing found                                                                           |
| Secret scan of the branch                                      | Nothing found                                                                           |

GitHub ran its eight checks on the first change, and they passed. The ninth, which sums them up, did not start, and
neither did anything after it, because of the billing of the account. **The second change was therefore checked on one Mac only.** The scan of the
production images and the rehearsal of a server's life were not repeated for it.

Four container test files at once need more than the 4 GB that Docker has on that Mac, and fail there. Run one
at a time, they pass.

### Load

200 people reading, 50 runs in progress, then 400 people, for one minute:

| Measure                                 | Quiet Mac, earlier the same day | Busy Mac, old code | Busy Mac, new code, two runs |
| --------------------------------------- | ------------------------------- | ------------------ | ---------------------------- |
| Reads, 95th percentile (target 300 ms)  | 39 ms                           | 2.53 s             | 0.95 s and 2.26 s            |
| Writes, 95th percentile (target 500 ms) | 59 ms                           | 2.62 s             | 1.15 s and 3.32 s            |
| Failed requests (target under 0.5%)     | 0%                              | 0%                 | 0% and 0%                    |
| Runs finished / lost                    | 2,491 / 0 in five minutes       | 349 / 0            | 439 / 0 and 354 / 0          |
| Answers with another tenant's data      | 0                               | 0                  | 0 and 0                      |

**The speed targets were missed in these runs.** Other programs used about four processor cores, and the old code
was as slow as the new one. So there is no sign that the changes slowed anything down, and no proof that the
targets are met now. Measure again on a quiet machine, and on the real server.

## Security findings

| Finding                                                                                                  | State                                                                                                                |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Refused tool calls left no trace                                                                         | Fixed                                                                                                                |
| Approval requests of hidden runs were listed. No agent was affected yet                                  | Fixed                                                                                                                |
| The owner of the database can change the audit log                                                       | Open, step 6c                                                                                                        |
| The encryption key is an environment variable                                                            | Open, step 6c                                                                                                        |
| The newest Caddy image has known holes                                                                   | Open, waits for a new image                                                                                          |
| With a real model, DevOps once repeated a command planted in a log. It cannot run it, but a person might | Fixed; the whole set was not repeated. Incident Response and Software Engineering were never tried with a real model |

The [threat model](../threat-model.md) lists the accepted ones.

## What is left

**Blocked, and by what:**

- Real models for Incident Response, Software Engineering and the default model: keys, and the owner's word.
- Pushing code and reading pipelines: a GitHub App.
- The real sandbox: a payment of 5 dollars to E2B.
- Cloud accounts: access to AWS.
- Checks on GitHub: the billing of the account.
- Numbers from a real server: a server.

**Not built:** feedback on reports and a dashboard of durations, tool failures and approvals (7f), export and
retention (7g), a runbook and a report for each agent (7h), an audit log that nobody can change (6c), traces and
deployment history for Incident Response, cloud costs.

**Technical debt:** `incident.ts` has almost 1,000 lines and `runner.ts` over 700; both hold one subject, but the
next feature should split them. Two of the three evaluations were made with an earlier version of the agent.

**Next, in this order:** make GitHub's checks run again; evaluate all five agents with a real model; then 6c, 7f
and 7g.
