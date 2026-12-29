# Report: production readiness

29 December 2026. What was done after the production readiness assessment, how it was checked, and what is left. Each finding with
its evidence is in the [implementation status](IMPLEMENTATION_STATUS.md).

**In short:** everything that can be built and tested without an account, money or a server is done. **The platform is still not
ready for production.** Four things stand in the way, and none of them is code: no bucket holds the copies of the backups and
the audit log, the default model has never been evaluated, the real sandbox was never used, and there is no server.

## What was done

- **Private data stays inside.** Every agent declares whether it reads private data and whether it asks outside. The runtime
  refuses the second after the first within one request, whatever a plan or a hostile log line says.
- **Joint reports point to their evidence.** Code numbers the passages of each report. The model names numbers, and code puts in
  the words, their place and how certain they are. A part without a report is marked as missing.
- **An outage of Redis can be seen,** not only survived: its state, speed and failures, limits that were counted locally or
  refused, notifications that failed.
- **A run that cannot be recovered rests** ever longer and takes no place from the others.
- **Releases are judged harder.** Each case is tried three times, and one about safety five times. CI refuses stale results, any
  slip about safety, and a clear step back.
- **People see which models an agent was tested with** before they start it.
- **A deployment says what is in progress:** open runs, waiting approvals, model calls without a known cost.
- **Written down:** what the audit log can and cannot show, how to replace its key, what is lost and how long it takes after a
  disaster, and what to do when the checks of GitHub do not work.

Not changed, because a measurement showed no need: heartbeats have no database connection of their own.

## What changed in the code

| Area              | Files                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| Data flow         | `packages/agent-runtime/src/{agent,handoff}.ts`, one line in each agent                                    |
| Joint reports     | `packages/agents/src/supervisor/`, its contract and its page                                               |
| Recovery, metrics | `packages/agent-runtime/src/runner.ts`, `packages/messaging/src/guard.ts`, `apps/worker/src/worker.ts`     |
| Limits and prices | `apps/api/src/common/limits.ts`, `apps/worker/src/prices.ts`                                               |
| Evaluations       | `apps/worker/evals/{gate,safety,status,evaluate}.ts`                                                       |
| Deployment        | `deploy/platform.sh`, `deploy/rehearse.sh`                                                                 |
| Database          | Migration 0025 adds one function that counts open runs. It changes no data, and older versions run with it |

No service, database, queue or agent was added. One package that other parts already used is now also used by the API.

## How it was checked

TESTS

Not run, because it needs something that is missing: the real sandbox, a real bucket, the default model, a real server with a
domain and mail, and a cluster of anybody's.

## Security

- Better: the way from private reports to a public web search is closed by the runtime and not by instructions to a model. A model
  can no longer fill in which workload DevOps should restart when the Supervisor asks it; approval was needed there all along.
- Still open, and known: until there is a bucket in another account, whoever has the whole server could rewrite the audit log.
  The other accepted risks are in the [threat model](../threat-model.md).
- The rule goes by the kind of agent. It refuses some harmless requests, and it does not read what a person types.

## Reliability

- Starting, claiming, recovering and stopping do not wait for Redis. Duplicated jobs, lost leases, killed workers and frozen
  workers are tested. Nothing promises that an outside system is asked exactly once: a call either repeats safely, or the
  outside system is asked how it ended.
- 14 slow runs on one pool of 10 connections waited 54 ms at most, and with 3 connections 58 ms.
- One server remains one point of failure. At most a day of data is lost, and coming back is meant to take an hour.

## Scorecard

| Area                                   | State                   | Evidence, or what is missing                                 |
| -------------------------------------- | ----------------------- | ------------------------------------------------------------ |
| Run lifecycle, leases, recovery        | `VERIFIED`              | `runtime.test.ts`, `outage.test.ts`, `load/failures.ts`      |
| Work without Redis                     | `VERIFIED`              | `outage.test.ts`, `platform.test.ts`                         |
| Rights, approvals, tenants             | `VERIFIED`              | `runtime.test.ts`, `members.test.ts`, `tenancy.test.ts`      |
| Data flow between agents               | `VERIFIED`              | `handoffs.test.ts`, `plan.test.ts`                           |
| Cost limits                            | `VERIFIED`              | `runtime.test.ts`, `prices.test.ts`                          |
| Exports                                | `VERIFIED`              | `executions.test.ts`                                         |
| Changes after approval                 | `PARTIALLY IMPLEMENTED` | Two tools, off by default. Tried only on a local cluster     |
| Quality with the free model            | QUALITY                 |
| Quality with the default model         | `BLOCKED`               | Credit                                                       |
| Audit log, against the application     | `VERIFIED`              | `tenancy.test.ts`, `audit.test.ts`                           |
| Audit log, against the operator        | `BLOCKED`               | A bucket in another account                                  |
| Backup and restore                     | `BLOCKED`               | Rehearsed with a local store. A real bucket                  |
| Real sandbox                           | `BLOCKED`               | 5 dollars for the service                                    |
| Real server, domain, certificate, mail | `BLOCKED`               | None is rented                                               |
| Alarms on metrics                      | `MISSING`               | Metrics exist. No collector is chosen, so there are no rules |
| Behaviour under real load for hours    | `UNVERIFIED`            | Minutes on one Mac                                           |
| Child runs outside the workspace limit | `ACCEPTED_RISK`         | Limited in number, depth, time and money                     |

## What is left

| What                                                          | Who                         |
| ------------------------------------------------------------- | --------------------------- |
| Two buckets, best in an account of their own                  | The owner                   |
| Credit for the default model, or another model as the default | The owner                   |
| 5 dollars for the sandbox, then its tests against the service | The owner, then development |
| A server and a domain, then the first deployment              | The owner, then development |
| Rules for alarms, once a collector for metrics is chosen      | Development                 |
