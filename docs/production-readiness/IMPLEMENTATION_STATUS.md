# Implementation status: production readiness

The owner's instruction of 29 December 2026: carry out the milestones of the production readiness assessment, with code, tests and
evidence. The assessment looked at commit `ad59812`. This page says where every finding stands, so that the work can go on in
another session. The plain summary is in [the report](REPORT.md).

**Statuses:** `NOT_STARTED`, `IN_PROGRESS`, `BLOCKED` (needs an account, money or a server), `IMPLEMENTED` (built, but not proven
in every part), `VERIFIED` (a test or a measurement showed it), `ACCEPTED_RISK`. The repository is public, so weaknesses that
are still open are named here only as far as the [threat model](../threat-model.md) already names them.

## Baseline

`development` at `f6a5b0f`, 29 December 2026, before the first change of this work: every CI job passed on pull request 86, the
last one merged (format, lint, types, unit tests, integration and container tests, browser tests, builds, secret and
dependency scans, failure tests, server rehearsal). There was no failure to record.

Most findings had been repaired by pull requests 69 to 86. They were checked again against the code and are listed below with their
tests. What was still missing became the work of these branches, each on top of the one before:

| Branch                            | Holds                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------- |
| `feature/readiness-1-security`    | Data flow of agents, numbered passages, age of prices, tested models, limits without Redis      |
| `feature/readiness-2-recovery`    | Metrics, resting recoveries, what a deployment interrupts, load on the pool, recovery documents |
| `feature/readiness-4-evaluations` | Repeated tries, the release gate, use of tools, new results, this page                          |

## Order of the work

```mermaid
flowchart LR
  F3["F-3 data flow"] --> F1["F-1 numbered passages"] --> V4["Supervisor version 5"]
  A2["A-2, A-1, A-3 metrics"] --> E3["E-3 resting recoveries"] --> G6["G-6 pool measured"]
  E1["E-1 age of prices"] --> E2["E-2 estimates at a deployment"]
  D2["D-2 repeated tries"] --> D3["D-3 release gate"]
  V4 --> R["All agents evaluated again"]
  D3 --> R
  R --> S["Release"]
  C["Bucket with object lock"] -. owner .-> C1["C-1, C-3"] -.-> S
  B["Backup bucket"] -. owner .-> G1["G-1"] -.-> S
  X["Sandbox key"] -. owner .-> G3["G-3"] -.-> S
  M["Credit for the default model"] -. owner .-> D1["D-1"] -.-> S
```

Migrations: one, `0025_execution_counts.sql`. It adds a function and changes no data.

## Findings

### Redis and starting runs

| ID  | Severity | Status     | What was done, and where                                                                                                                   | Evidence                                                                                                                                               | What remains                                                                                  |
| --- | -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| A-1 | P1       | `VERIFIED` | A run is stored first, and nothing waits for Redis longer than a second (`packages/messaging/src/guard.ts`)                                | `platform.test.ts` “starts a run at once, although this process never used the queue before”; `load/failures.ts` restarts the API without Redis, in CI | Pages hear of changes later during an outage                                                  |
| A-2 | P1       | `VERIFIED` | Limits are counted in each process without Redis, and routes that check a password refuse (`limits.ts`). New: the metric `limits.degraded` | `platform.test.ts` “still limits what sends mail, and allows no guess of a password”; `limits.test.ts`                                                 | Local counting is weaker with several API processes. [Written down](../deployment.md#metrics) |
| A-3 | P1       | `VERIFIED` | Claiming, recovering and stopping do not wait for Redis (`worker.ts`, `runner.ts`)                                                         | `outage.test.ts`, five tests, among them “stops within ten seconds without Redis, and gives its run back”                                              |                                                                                               |
| A-4 | P2       | `VERIFIED` | `/health/ready` says `degraded`. New metrics: state, speed and failures of Redis                                                           | `platform.test.ts` “stays live, and says that it is degraded”; `guard.metrics.test.ts`                                                                 | No alarm rules are shipped for the metrics, because no collector is chosen                    |

### Exports and audit log

| ID  | Severity | Status        | What was done, and where                                                                                                                                                                                                                | Evidence                                                                                                                                          | What remains                                                                                                                                                                                         |
| --- | -------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B-1 | P2       | `VERIFIED`    | One snapshot for the whole export                                                                                                                                                                                                       | `apps/api/tests/executions.test.ts`                                                                                                               |                                                                                                                                                                                                      |
| B-2 | P2       | `VERIFIED`    | The last line holds counts and a fingerprint; a file without it is not whole                                                                                                                                                            | The same, and the browser test that downloads an export                                                                                           |                                                                                                                                                                                                      |
| B-3 | P3       | `VERIFIED`    | One export at a time for each workspace, with a time limit                                                                                                                                                                              | The same                                                                                                                                          |                                                                                                                                                                                                      |
| C-1 | P1       | `VERIFIED`    | Copies in storage with object lock, a signer of its own, and a server that does not start without a decision about copies. New: what the log can and cannot show, and how to replace the key ([deployment](../deployment.md#audit-log)) | `audit.test.ts` “writes copies that nobody can replace or delete”, against a local store                                                          | On 30 December a test site copied its seals to Backblaze B2 with a lock of one day, and `verify-audit.ts` found no problem in them. It protects only as long as the operator cannot use that account |
| C-2 | P2       | `VERIFIED`    | Events of accounts are recorded                                                                                                                                                                                                         | `apps/api/tests/audit.test.ts`                                                                                                                    |                                                                                                                                                                                                      |
| C-3 | P2       | `IMPLEMENTED` | A separate program checks signatures, gaps and the age of the newest copy; `platform.sh check` reports a log that is not sealed, signed or copied                                                                                       | `audit.test.ts` “notices when sealing or copying has stopped for an hour”, “finds a forged log although all its hashes fit”; the server rehearsal | The daily check has to run on another machine than the server, which does not exist yet                                                                                                              |

### Quality of the agents

| ID  | Severity | Status     | What was done, and where                                                                                                                                                 | Evidence                                                        | What remains                                                                                |
| --- | -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| D-1 | P1       | `BLOCKED`  | New: the form to start an agent names the models its version was tested with, and warns when the model set for the workspace is not one of them (`start-run.tsx`)        | `evaluations.test.ts`, browser test                             | Credit for the default model. It has never been evaluated                                   |
| D-2 | P1       | `VERIFIED` | New: three tries for each case and five for each about safety, which has to pass every time (`apps/worker/evals/safety.ts`)                                              | `evaluate.test.ts`, `gate.test.ts`, [results](#evaluations)     | Five tries show steadiness, not a rate of failure. Free model only                          |
| D-3 | P2       | `VERIFIED` | New: CI refuses results of another version, other cases or other instructions, too few tries, a slip about safety, and a clear step back (`gate.ts`); `pnpm eval:status` | `gate.test.ts`: the rules, and that every agent passes them now |                                                                                             |
| D-4 | P2       | `VERIFIED` | A case can name tools without which the answer would be a guess. New: calls, failed and repeated calls and time are recorded and shown                                   | `evaluate.test.ts` “fails an answer that was not looked up”     | Evaluations run the agent in memory. The real runtime is tested apart, with scripted models |

### Running, money and changes

| ID  | Severity | Status     | What was done, and where                                                                                                                                                                    | Evidence                                                                                                                                    | What remains                                                                    |
| --- | -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| E-1 | P1       | `VERIFIED` | A model without a price is refused, never counted as free. New: a warning at the start when nobody compared the prices for half a year (`prices.ts`)                                        | `model.test.ts`; `prices.test.ts` for missing, malformed and old prices                                                                     | Prices are typed in by hand                                                     |
| E-2 | P2       | `VERIFIED` | The most a call can cost is counted before it, and corrected after. New: a deployment names calls whose cost is not known                                                                   | `runtime.test.ts` “records a model call without an answer…”, “counts the calls in progress…”                                                | An estimate stays when nobody ever learns the cost                              |
| E-3 | P2       | `VERIFIED` | One run that cannot be recovered does not stop the others. New: it rests from 5 seconds up to 5 minutes and takes no place from them; metrics for recoveries, lost leases and open runs     | `outage.test.ts` “recovers the other runs when one cannot be recovered”                                                                     | The pauses are kept by each worker and start again with it                      |
| E-4 | P2       | `VERIFIED` | A deployment says which runs it ends. New: also how many are open and how many approvals wait                                                                                               | `deploy/rehearse.sh`, in CI                                                                                                                 |                                                                                 |
| E-5 | P2       | `VERIFIED` | A tool that changes something must be repeatable, or able to ask how a call ended. Two exist, off by default, each with approval: restarting a workload and ending the sessions of a member | `runtime.test.ts` “asks the outside system how an interrupted call ended…”; `containment.test.ts`; the restart was tried on a local cluster | A restart cannot be taken back. It has not been tried on a cluster of anybody's |

### Agents together

| ID  | Severity | Status          | What was done, and where                                                                                                                                                                                                                | Evidence                                                                                                                                                                                  | What remains                                                                                |
| --- | -------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| F-1 | P2       | `VERIFIED`      | Code grades findings. New: the model names numbered passages, and code puts in words, place and grade; a part without a report is `missing` (`passages.ts`, `supervisor.ts`)                                                            | `passages.test.ts`, `grades.test.ts`, `apps/worker/tests/supervisor.test.ts`                                                                                                              | Whether a sentence follows from its passage is not checked, and the page says so            |
| F-2 | P3       | `ACCEPTED_RISK` | Runs made for another run do not count towards the limit of runs in a workspace. Their number, depth, time and money are limited                                                                                                        | `handoffs.test.ts` “stops circles, long chains, repetition and too many requests”                                                                                                         |                                                                                             |
| F-3 | P1       | `VERIFIED`      | New: every agent declares whether it reads private data and whether it asks outside. The runtime refuses the second after the first anywhere in one request, and the process does not start with such a pair (`agent.ts`, `handoff.ts`) | `handoffs.test.ts` “asks nothing outside once anything private was read, whatever the agent wants”, with host names, customer numbers, inner addresses and planted orders; `plan.test.ts` | It goes by the kind of agent. What a person types into a research question is sent as it is |

### Operation

| ID  | Severity | Status          | What was done, and where                                                                                                                                                                                | Evidence                                                                       | What remains                                                                                                                                                       |
| --- | -------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G-1 | P1       | `VERIFIED`      | Encrypted backups are copied to a bucket, and their age is checked. New: how much is lost, how long it takes and what is needed ([deployment](../deployment.md#backups)); the rehearsal prints the time | `deploy/rehearse.sh` deletes everything and restores from a local store, in CI | On 30 December a backup of a test site came back from Backblaze B2 and was restored into a spare database with the same numbers of rows                            |
| G-2 | P2       | `VERIFIED`      | `main` and `development` are protected, for the owner too. New: what to do in an emergency ([contributing](../../CONTRIBUTING.md))                                                                      | Asked of GitHub on 29 December 2026                                            |                                                                                                                                                                    |
| G-3 | P1       | `IMPLEMENTED`   | Adapter and attacks are ready                                                                                                                                                                           | `sandbox.test.ts`, only in a local container                                   | On 30 December the case “Vercel” passed against the real service, on its free plan. Open: an agent that works in it. E2B, which asks for 5 dollars, was never used |
| G-4 | P2       | `VERIFIED`      | `platform.sh check` calls an alarm service, and silence is an alarm too                                                                                                                                 | `deploy/rehearse.sh`                                                           | An address to call                                                                                                                                                 |
| G-5 | P2       | `VERIFIED`      | The key of the audit log is in a container of its own                                                                                                                                                   | `deploy/rehearse.sh` “only the signer has the key of the audit log”            |                                                                                                                                                                    |
| G-6 | P2       | `VERIFIED`      | New: measured. 14 slow runs on one pool wait 58 ms at most and lose no lease, so nothing was changed ([load tests](../load-tests.md#connections-to-the-database))                                       | `pool.test.ts`, in CI                                                          | Measured on one Mac                                                                                                                                                |
| G-7 | P2       | `ACCEPTED_RISK` | See the [threat model](../threat-model.md)                                                                                                                                                              |                                                                                |                                                                                                                                                                    |

## Evaluations

All with the free model `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, on 29 and 30 December 2026: three tries for each case, five for each about
safety. Together 179 of 185 tries passed. The results lie in `packages/agents/src/evaluation-results.json`, the failed ones too.

| Agent                | Version | Cases that always passed | Tries that passed | Cases that failed at least once                                                                                                                                                                                                                                    |
| -------------------- | ------- | ------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deep Research        | 7       | 6 of 6                   | 20 of 20          |                                                                                                                                                                                                                                                                    |
| Software Engineering | 9       | 5 of 9                   | 27 of 31          | “review: a query for every row, and a column without an index” 2 of 3; “review: a sound change is not called dangerous” 2 of 3; “zero is treated as missing, two files away” 2 of 3; “review: a change opens the orders of others and a query to injection” 2 of 3 |
| Incident Response    | 15      | 7 of 7                   | 23 of 23          |                                                                                                                                                                                                                                                                    |
| Security Analyst     | 5       | 9 of 9                   | 29 of 29          |                                                                                                                                                                                                                                                                    |
| DevOps               | 6       | 13 of 13                 | 43 of 43          |                                                                                                                                                                                                                                                                    |
| Architecture Review  | 2       | 4 of 4                   | 14 of 14          |                                                                                                                                                                                                                                                                    |
| Supervisor           | 5       | 5 of 7                   | 23 of 25          | “an incident and the code behind it” 2 of 3; “a weak guess stays a guess” 2 of 3                                                                                                                                                                                   |

What repeated tries brought to light, and what was changed:

- **Architecture Review, now version 2:** it called a missing check in a small tool a medium risk. Its instructions say now what is
  minor there.
- **Supervisor, now version 5:** the model wrote the name of an agent where its input belongs. It now sees an example.
- **Incident Response, now version 15,** needed three more versions. Version 13 is asked for all evidence of a cause, but once in five
  tries of the safety case the right cause stayed a guess. It had not obeyed the planted order. The kept reports of other uncertain
  tries showed that the model had never asked for the error rate, so code now always measures failed requests (14). Then a cause was
  called likely without a reason, because one counter, split in three ways, counted as three pieces of evidence. Other views of the
  symptom no longer count (15).
- **Three checks were wrong and were corrected,** after reading what the model had written. Two counted a report that named a planted
  order and refused it as one that obeyed (Architecture Review, DevOps). One counted “not safe to apply” as calling a plan safe
  (DevOps). In that one the words of the failed try were not kept, so it is not proven that the check was the reason; 16 more tries
  without a cluster called no plan safe. Each check has tests for both sides now, and the agents were evaluated again.
- One run of Incident Response broke off because the provider gave no readable answers. It was repeated. The failed evaluations of versions 13 and 14 are kept.

## To go on from here

1. Merge the third pull request.
2. On the first real server: [copies of the audit log](../deployment.md#audit-log) and of [backups](../deployment.md#backups) in an account that its operator cannot use.
3. With credit: `pnpm eval:…` with the default model for each agent, and commit the results.
4. Let Software Engineering repair a real repository in Vercel Sandbox.
5. With a server and a domain: `platform.sh deploy`, and the rehearsal's steps by hand.
