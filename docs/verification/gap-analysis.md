# Gap analysis

State of 28 December 2026, compared with the owner's third document, [next evolution](../next-evolution.md). It
was made by reading the source and running the tests, not from the other documents. Where they said more than the
code or its tests support, they were corrected.

**In short:** the shared runtime, tenant isolation, approvals and the tool executor do what the documents say,
and nothing found justifies another architecture. The weakest points are the agents' quality, known only with one free model,
the sandbox service that has never been used, and a server whose operator could still forge the audit log until
copies go to a real bucket.
**The platform is not ready for production.**

## What the reading found

| Finding                                                                                                       | State                                                                                           |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Nothing checked that the sandbox had really lost its network. The code trusted the provider's answer          | Fixed: addresses are tried out, and a sandbox that still reaches one is removed                 |
| The test for this (SE-A04) ran in a container that never had a network, so it proved nothing about cutting it | Fixed: a hostile repository now runs on a network that is taken away                            |
| A program left behind by an installation script kept running beside the tests                                 | Fixed: it is ended                                                                              |
| A workspace that began to require a second person still carried out what people had approved for themselves   | Fixed: checked again at execution                                                               |
| Only convention kept agents from causing effects outside the tool executor                                    | Fixed: a lint rule refuses network, files, processes and direct execution in agents and runtime |
| Seals of the audit log had no signature, and nothing copied them to storage that cannot be overwritten        | Fixed: the worker signs and copies them. A real bucket is still missing                         |
| No separate role or program verified the audit log                                                            | Fixed: a role that can only read it, and a program that needs only the public key               |
| After a new encryption key, each connection had to be saved again by hand before the old key could go         | Fixed: one command does it and says when the old key can go                                     |
| Runs were kept for ever                                                                                       | Fixed: a workspace can set a time. Without one they stay                                        |
| Evaluation results recorded no version of the prompts or the cases                                            | Fixed for new results. The five kept ones say that it was not recorded                          |
| When a step repeats after an approval, refusals in it are recorded a second time                              | Accepted: the agent did try twice                                                               |

## Priority 0: security

| Area                        | Implemented and verified                                                                                                                                                             | Tested too little                                                         | Not implemented | Blocked                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------- |
| Audit log                   | Append-only for the application, sealed in a chain, signed, copied, checked by a separate program: `tenancy.test.ts`, `audit.test.ts`                                                |                                                                           |                 | Storage that cannot be overwritten, in a real cloud account                 |
| Hostile content             | An agent that obeys a hostile tool result completely gains nothing: `runtime.test.ts`. Four of five agents give the model no tools at all. Each agent has a case with planted orders | Those cases with a good real model                                        |                 | Credit for one                                                              |
| Sandbox                     | Workflow, limits of output, a hostile repository in a local container: `engineering.test.ts`, `sandbox.test.ts`                                                                      |                                                                           |                 | The real service: 5 dollars to E2B. The same attacks are ready to run there |
| Authorization and approvals | Role, mode, tool version, parameters, expiry, second person, races and repeated answers: `runtime.test.ts`, `members.test.ts`                                                        |                                                                           |                 |                                                                             |
| Secrets and data            | Credentials encrypted and bound to their row, moved to a new key by command, redaction, isolation, deletion, export, a retention time for runs                                       | Encryption between services: they share one private network on one server |                 | An encrypted disk is a choice of server                                     |

## Priority 1: the five agents

Tests with scripted models, tests against real systems (Prometheus, Loki, Kubernetes, a sandbox container) and
evaluations with a real model are separate, and only the last say something about quality.

| Agent                | Real model, free | Version tested | Version now | Verdict                        |
| -------------------- | ---------------- | -------------- | ----------- | ------------------------------ |
| Deep Research        | 6 of 6           | 7              | 7           | Passed                         |
| Software Engineering | 9 of 9           | 9              | 9           | Passed, in local containers    |
| Incident Response    | 7 of 7           | 12             | 12          | Did not pass every time before |
| Security Analyst     | 9 of 9           | 4              | 4           | Passed                         |
| DevOps               | 13 of 13         | 5              | 5           | Passed                         |

Details and limits: [reports](reports/README.md). Blocked: a stronger model and the default model need credit.

## Priorities 2 to 6

| Area          | Exists                                                                                                                                                                                                                                                                                                                                                                                                    | Missing                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Observability | Runs, failures, average, p50, p95, p99, time to start, tools with refusals, approvals, tokens, cost, budget, workers and their places, runs that lost their worker, speed and errors of each model, cost of a finished run, filters by agent and model provider: `executions.test.ts`. Since when each connection works or fails: `maintenance.test.ts`. Queue depth, tool time and model time as metrics | A filter by status: the page already counts by status, and the list of runs has that filter                       |
| Feedback      | Ratings of finished reports with fixed kinds of problems and a comment, counted by agent and version: `executions.test.ts`. The test results page shows what got better or worse between evaluations                                                                                                                                                                                                      | Grouping by the kind of task within an agent                                                                      |
| Integrations  | Prometheus, Loki, Kubernetes, public GitHub, web search, vulnerabilities (OSV)                                                                                                                                                                                                                                                                                                                            | GitHub Actions and deployment history: a GitHub App. CloudTrail and costs: an AWS account                         |
| New agents    | Architecture Review: [runbook](../runbooks/architecture-review.md)                                                                                                                                                                                                                                                                                                                                        | Costs, which belong to DevOps: an AWS account                                                                     |
| Supervisor    | Plans up to three parts, hands them over in the order they need each other, joins the reports with quotations, shows disagreements, and asks when something is missing: `supervisor.test.ts`. Depth, number, circles, time, tokens and cost are limited by handoffs: `handoffs.test.ts`                                                                                                                   | Parts at the same time. The Security Analyst, which needs more rights than whoever starts the supervisor may have |

**New agents.** The owner's rule was no new agent before the five are fully evaluated, which has happened with a
free model.
Test engineering is already what Software Engineering does when asked for tests; coverage and flaky tests
extend it. Costs belong to DevOps, which already reads the cluster and plans, and need an AWS account.
Architecture review has inputs, evidence and a report of its own, so it is the one that deserves a new agent.

## Architecture

| Concern                                                             | Judgement                                                                              |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `incident.ts` (991 lines), `runner.ts` (761), `research.ts` (729)   | Each holds one subject. Split when the next feature touches it                         |
| All agents share one database and one release                       | Right for one team. Workers can already be split by agent                              |
| Workers and API hold the same encryption key                        | Accepted until there is a key service, step 6c                                         |
| A hostile package could fake the check that runs inside its sandbox | The wall is the provider's, outside. The check finds mistakes, not a sandbox that lies |
