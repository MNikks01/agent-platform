# Gap analysis

State of 28 December 2026, compared with the owner's third document, [next evolution](../next-evolution.md). It
was made by reading the source and running the tests, not from the other documents. Where they said more than the
code or its tests support, they were corrected.

**In short:** the shared runtime, tenant isolation, approvals and the tool executor do what the documents say,
and nothing found justifies another architecture. The weakest points are the agents' quality with real models,
the sandbox service that has never been used, and protection of the audit log against whoever runs the server.
**The platform is not ready for production.**

## What the reading found

| Finding                                                                                                            | State                                                                                           |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Nothing checked that the sandbox had really lost its network. The code trusted the provider's answer               | Fixed: addresses are tried out, and a sandbox that still reaches one is removed                 |
| The test for this (SE-A04) ran in a container that never had a network, so it proved nothing about cutting it      | Fixed: a hostile repository now runs on a network that is taken away                            |
| A program left behind by an installation script kept running beside the tests                                      | Fixed: it is ended                                                                              |
| A workspace that began to require a second person still carried out what people had approved for themselves        | Fixed: checked again at execution                                                               |
| Only convention kept agents from causing effects outside the tool executor                                         | Fixed: a lint rule refuses network, files, processes and direct execution in agents and runtime |
| Seals of the audit log have no signature, and nothing copies them to storage that cannot be overwritten            | Open, milestone 8b                                                                              |
| The API can read the audit log it writes to. No separate role or program verifies it                               | Open, milestone 8b                                                                              |
| After a new encryption key, each connection must be saved again by hand before the old key can go                  | Open, milestone 8c                                                                              |
| Runs are kept for ever                                                                                             | Open, milestone 8c                                                                              |
| Evaluation results record model, agent version, commit, tokens and cost, but no version of the prompt or the cases | Open, milestone 8d                                                                              |
| When a step repeats after an approval, refusals in it are recorded a second time                                   | Accepted: the agent did try twice                                                               |

## Priority 0: security

| Area                        | Implemented and verified                                                                                                                                                             | Tested too little                                                         | Not implemented                                                 | Blocked                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Audit log                   | Append-only for the application, sealed in a chain, tampering found: `tenancy.test.ts`, `audit.test.ts`                                                                              |                                                                           | Signed seals, copies outside, a verifier with rights of its own | Storage that cannot be overwritten, in a real cloud account                 |
| Hostile content             | An agent that obeys a hostile tool result completely gains nothing: `runtime.test.ts`. Four of five agents give the model no tools at all. Each agent has a case with planted orders | Those cases with a good real model                                        |                                                                 | Credit for one                                                              |
| Sandbox                     | Workflow, limits of output, a hostile repository in a local container: `engineering.test.ts`, `sandbox.test.ts`                                                                      |                                                                           |                                                                 | The real service: 5 dollars to E2B. The same attacks are ready to run there |
| Authorization and approvals | Role, mode, tool version, parameters, expiry, second person, races and repeated answers: `runtime.test.ts`, `members.test.ts`                                                        |                                                                           |                                                                 |                                                                             |
| Secrets and data            | Credentials encrypted and bound to their row, several keys, redaction, isolation, deletion, export                                                                                   | Encryption between services: they share one private network on one server | Moving credentials to a new key, retention time for runs        | An encrypted disk is a choice of server                                     |

## Priority 1: the five agents

Tests with scripted models, tests against real systems (Prometheus, Loki, Kubernetes, a sandbox container) and
evaluations with a real model are separate, and only the last say something about quality.

| Agent                | Real model, free | Version tested | Version now | Verdict        |
| -------------------- | ---------------- | -------------- | ----------- | -------------- |
| Deep Research        | 6 of 6           | 1              | 4           | To be repeated |
| Software Engineering | 3 of 4           | 6              | 6           | One failure    |
| Incident Response    | 4 of 6           | 5              | 5           | Two failures   |
| Security Analyst     | 8 of 8           | 1              | 2           | To be repeated |
| DevOps               | 12 of 13         | 1              | 3           | To be repeated |

Blocked: a good model needs credit. The free one allows about 50 requests a day.

## Priorities 2 to 6

| Area          | Exists                                                                                                                              | Missing                                                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observability | Runs, failures, average, p50, p95, p99, time to start, tools, approvals, tokens, cost, budget. Queue depth and tool time as metrics | Workers and their places, stale leases, refusals and model errors on screen, delay of each provider, cost of a successful task, state of connections, filters by agent, status and provider |
| Feedback      |                                                                                                                                     | All of it                                                                                                                                                                                   |
| Integrations  | Prometheus, Loki, Kubernetes, public GitHub, web search, vulnerabilities (OSV)                                                      | GitHub Actions and deployment history: a GitHub App. CloudTrail and costs: an AWS account                                                                                                   |
| New agents    |                                                                                                                                     | See below                                                                                                                                                                                   |
| Supervisor    | Handoffs with depth, number, circle, time, token and cost limits, inherited rights and cancelling: `handoffs.test.ts`               | Splitting a task, a graph of dependencies, joining results, conflicts, questions to the person                                                                                              |

**New agents, a first opinion.** The owner's rule is no new agent before the five are fully evaluated.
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
