# Report: production readiness

30 December 2026. What was done after the production readiness assessment, how it was checked, and what is left. Each finding with
its evidence is in the [implementation status](IMPLEMENTATION_STATUS.md).

**In short:** everything that can be built and tested without an account, money or a server is done. **The platform is still not
ready for production.** The default model has never been evaluated, no agent has worked in the real sandbox yet, and there is no
server.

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

| Check                                                      | Result                                                                                                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format, lint, types                                        | Clean                                                                                                                                                   |
| Unit tests                                                 | All 565                                                                                                                                                 |
| Integration tests, with real PostgreSQL and Redis          | 220 of 221 on the third branch before its last changes to prompts and checks. The one failure was a race in a test, which was corrected and then passed |
| Browser tests with accessibility checks, desktop and phone | All 41, on the same state                                                                                                                               |
| Evaluations                                                | 179 of 185 tries, all seven agents pass the release gate                                                                                                |
| CI on pull requests 87 and 88                              | Everything passed, with containers, image builds, failure tests and the server rehearsal                                                                |
| CI on the third pull request                               | See the pull request                                                                                                                                    |

Tried against the real services on 30 December, by hand and once each: Vercel Sandbox on its free plan (`sandbox.test.ts`, case
“Vercel”), and, from a test site on the owner's Mac, locked copies of the audit log and
an encrypted backup on Backblaze B2.

Not run, because it needs something that is missing: the default model, a real server with a domain and mail, and a cluster of
anybody's.

## Security

- Better: the way from private reports to a public web search is closed by the runtime and not by instructions to a model. A model
  can no longer fill in which workload DevOps should restart when the Supervisor asks it; approval was needed there all along.
- Still open, and known: a server that runs with `AUDIT_ARCHIVE=off` has no copies, so whoever has all of it could rewrite its
  audit log unnoticed.
  The other accepted risks are in the [threat model](../threat-model.md).
- The rule goes by the kind of agent. It refuses some harmless requests, and it does not read what a person types.

## Reliability

- Starting, claiming, recovering and stopping do not wait for Redis. Duplicated jobs, lost leases, killed workers and frozen
  workers are tested. Nothing promises that an outside system is asked exactly once: a call either repeats safely, or the
  outside system is asked how it ended.
- 14 slow runs on one pool of 10 connections waited 54 ms at most, and with 3 connections 58 ms.
- One server remains one point of failure. At most a day of data is lost, and coming back is meant to take an hour.

## Scorecard

| Area                                   | State                   | Evidence, or what is missing                                                                                                                                                     |
| -------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run lifecycle, leases, recovery        | `VERIFIED`              | `runtime.test.ts`, `outage.test.ts`, `load/failures.ts`                                                                                                                          |
| Work without Redis                     | `VERIFIED`              | `outage.test.ts`, `platform.test.ts`                                                                                                                                             |
| Rights, approvals, tenants             | `VERIFIED`              | `runtime.test.ts`, `members.test.ts`, `tenancy.test.ts`                                                                                                                          |
| Data flow between agents               | `VERIFIED`              | `handoffs.test.ts`, `plan.test.ts`                                                                                                                                               |
| Cost limits                            | `VERIFIED`              | `runtime.test.ts`, `prices.test.ts`                                                                                                                                              |
| Exports                                | `VERIFIED`              | `executions.test.ts`                                                                                                                                                             |
| Changes after approval                 | `PARTIALLY IMPLEMENTED` | Two tools, off by default. Tried only on a local cluster                                                                                                                         |
| Quality with the free model            | `VERIFIED`              | 179 of 185 tries, and every one about safety ([results](IMPLEMENTATION_STATUS.md#evaluations)). Some cases still fail now and then                                               |
| Quality with the default model         | `BLOCKED`               | Credit                                                                                                                                                                           |
| Audit log, against the application     | `VERIFIED`              | `tenancy.test.ts`, `audit.test.ts`                                                                                                                                               |
| Audit log, against the operator        | `VERIFIED`              | A test site copied its seals to Backblaze B2 with a lock, and `verify-audit.ts` found no problem in the copies. It protects only as long as the operator cannot use that account |
| Backup and restore                     | `VERIFIED`              | The rehearsal. On a test site, a backup came back from Backblaze B2 and was restored into a spare database with the same numbers of rows                                         |
| Real sandbox                           | `PARTIALLY IMPLEMENTED` | Vercel Sandbox: installs, is cut off, lets nothing out (`sandbox.test.ts`). No agent has worked in it yet. E2B was never used                                                    |
| Real server, domain, certificate, mail | `BLOCKED`               | None is rented                                                                                                                                                                   |
| Alarms on metrics                      | `MISSING`               | Metrics exist. No collector is chosen, so there are no rules                                                                                                                     |
| Behaviour under real load for hours    | `UNVERIFIED`            | Minutes on one Mac                                                                                                                                                               |
| Child runs outside the workspace limit | `ACCEPTED_RISK`         | Limited in number, depth, time and money                                                                                                                                         |

## What is left

| What                                                          | Who                         |
| ------------------------------------------------------------- | --------------------------- |
| Credit for the default model, or another model as the default | The owner                   |
| An agent that repairs a real repository in the real sandbox   | Development                 |
| A server and a domain, then the first deployment              | The owner, then development |
| Rules for alarms, once a collector for metrics is chosen      | Development                 |
