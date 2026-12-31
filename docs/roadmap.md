# Roadmap

The checklist for the whole build. A box is ticked only when the code exists and its check has run.

## Phase 0: Architecture

- [x] Assessment, architecture, stack, structure, data model, threat model, roadmap
- [x] Requirements challenged in [scope](scope.md)

## Phase 1: Foundation

- [x] Workspace, strict TypeScript, lint, formatting, supply-chain policy
- [x] Shared contracts, roles and permissions
- [x] Schema, migrations, restricted database role, row-level security
- [x] Sign-up, email verification, sign-in, sign-out, password reset
- [x] Workspaces, members, invitations, audit log
- [x] Access rules enforced at startup, one error format, rate limits, health checks, API reference
- [x] Structured logs, traces and metrics, with tokens redacted
- [x] Docker Compose, production image, graceful shutdown
- [x] CI workflow written, its steps run locally
- [x] CI workflow run on GitHub

**Accepted when** a stranger cannot read or change another workspace through any route, or through the
database when the API's own checks are bypassed; every role gets exactly its documented permissions;
losing Redis or Postgres gives a clean error; and a fresh clone starts from the README.

## Phase 2: Agent runtime

Each step is usable and tested before the next.

- [x] 2.1 Worker process, BullMQ, execution table, lease and sweeper. _Killing a worker mid-run loses nothing._
- [x] 2.2 State machine and step runner with the deterministic test agent. _Illegal transitions are impossible; a loop hits its limit._
- [x] 2.3 Event log and SSE with resume. _A client that drops mid-run ends with the same events as one that did not._
- [x] 2.4 Tool registry and executor. _Each refusal reason has a test; an interrupted unsafe call is never repeated._
- [x] 2.5 Approvals. _Changing one parameter after approval blocks the call; two workers cannot spend one approval._
- [x] 2.6 Model providers through the AI SDK, structured output, usage and cost records. _Tested with a stand-in provider._
- [ ] 2.8 One run of the diagnostic agent's `model` scenario with a real provider key.
- [x] 2.7 Email through the outbox; purge of expired rows; idempotency keys for starting runs.

## Phase 3: Agents, in order

- [x] 3.0 Web app: accounts, workspaces, members, settings, run timeline, approvals. _Driven in a browser against the production images._
- [x] 3.1a Deep Research: workflow, search adapter, guarded fetcher, report view, evaluation set, monthly budget. _Tested with scripted model replies._
- [x] 3.1b Deep Research with a real model and search key: `pnpm eval:research` passes, then real questions. _With a free model: 6 of 6 cases, then two real questions with real web search, one of them asked again after a fix. The default model is still open._
- [x] 3.2a Software Engineering for public repositories: workflow, sandbox adapter, tested patch, report view, evaluation set. _Tested with scripted model replies, real git and real commands in containers._
- [x] 3.2b The same with a real model and a real sandbox. _On 30 December 2026, with a free model in Vercel Sandbox: a real bug in `jshttp/cookie` was repaired, and the test that the project itself wrote for it later fails without the patch and passes with it. In `unjs/ufo` the agent used up its turns and said so. Tests of projects with pnpm hung without a network, which is corrected. E2B was never used._
- [x] 3.2c Private repositories through a workspace's own GitHub App ([ADR 19](adr/0019-a-github-app-for-each-workspace.md)). _Tested with a stand-in for GitHub that checks the signature, and in a container that was searched for the key afterwards. Not yet with the real GitHub: the owner has to create the App._
- [x] 3.2d Pull requests after approval of the exact patch ([ADR 20](adr/0020-pull-requests-after-approval.md)). _Tested with a stand-in for GitHub and the real runtime. Not yet with the real GitHub._
- [x] 3.3a Incident Response from metrics and logs: encrypted connections, Prometheus and Loki adapters, workflow, report view, evaluation set. _Tested with scripted model replies and real Prometheus and Loki in containers._
- [ ] 3.3b The same with a real model: `pnpm eval:incident` passes, then a real incident.
- [ ] 3.3c Deployments from GitHub, traces
- [x] 3.3d Incidents that start from an alert: a key for Alertmanager, one run for each incident however often it is reported, limits, settings page. _Tested with a real Alertmanager in a container. What the agent finds out was not judged again, because it gets the same input as from a person._
- [x] 3.4a Security Analyst from sign-in logs in Loki and the workspace's audit log: event reader, detections, scoring, report view, evaluation set, restricted visibility. _Tested with scripted model replies, a real Loki and a real audit log._
- [x] 3.4b The same with a real model: `pnpm eval:security` passes. _With a free model, one full run._
- [ ] 3.4c CloudTrail and GitHub security alerts. Needs an AWS account to be validated.
- [x] 3.4d Containment after approval: the Security Analyst ends the sessions of a member that a person named, in this workspace only, and checks that none still gets in. _Tested with a real database and over HTTP, including an open stream._
- [x] 3.5a DevOps for Kubernetes and Terraform plans: read-only adapter, diagnosis, plan review, report view, evaluation set. _Tested with scripted model replies, a real cluster (k3s) and the real Terraform in containers._
- [x] 3.5b The same with a real model: `pnpm eval:devops` passes. _With a free model, one full run._
- [ ] 3.5c GitHub Actions: failed workflows and deployments. Shares the GitHub App of 3.2c.
- [x] 3.5d The first change after approval: DevOps restarts a workload that a person named, with a connection of its own, and checks before and after. _Tested in a real cluster (k3s) with an account that may only get and patch workloads._

The owner decided on 27 December 2026 to test all agents with real keys together, after everything is
built, and on 28 December to use free models for it.

Full runs on 28 December with `nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA:

| Agent                | Cases passed                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Security Analyst     | 8 of 8, then 9 of 9                                                                                              |
| DevOps               | 13 of 13                                                                                                         |
| Deep Research        | 6 of 6                                                                                                           |
| Software Engineering | 4 of 4 repairs; with five reviews added 7, 8, 8 and, after a fix, 9 of 9. In local containers instead of E2B     |
| Architecture Review  | 4 of 4, in local containers instead of E2B                                                                       |
| Supervisor           | 5 of 5, version 2 5 of 6, and version 3 on 29 December 6 of 7, with written reports in place of the other agents |
| Incident Response    | 3 of 6 at first; after corrections 6, 4, 6, 3, 5 and 6 of 6, then 6 and 7 of 7                                   |

Incident Response solves every case, but not every time. Since its second try is told what was wrong, it passed 6 of 6 once. Its failures ended in "no clear cause", never in a
wrong cause that looked certain. The model collected too little evidence, or answered with empty or meaningless
text. Whether a stronger model is steadier is not known: Gemini's free allowance was enough for one case, which
passed. None of this says anything about the default model.

Each needs its workflow, tools, one real integration, evaluation set, interface and stated limits.
The web shell moves here from Phase 4, because the brief wants each agent finished with its interface.

## Phase 4: Product interface

- [x] 4a Overview, a page for each agent, runs with filters, usage and costs, audit log, navigation. _Every number comes from recorded runs. Driven in a browser, desktop and phone, with accessibility checks and by keyboard._
- [x] 4b Evaluations screen ("Test results"): the kept results of each agent, per case, model and date, and what changed since the last test with the same model.

## Phase 5: Hardening

- [x] 5a Load tests against the brief's targets, failure tests, security review, a sign-in limit per account. _Measured on one Mac: [results](load-tests.md)._
- [x] 5b Account security: a second factor at sign-in, recovery codes, signed-in devices. _Driven in a browser with real codes, desktop and phone._
- [x] 5c Deleting an account or a workspace. _A test looks in every tenant table and finds nothing left; driven in a browser._

## Phase 6: Deployment

- [x] 6a Setup for one server: HTTPS, deploy with return to the old version, encrypted backups, alerts, runbook. _Rehearsed on a Mac and in CI, including a lost database. [How](deployment.md)_
- [ ] 6b The owner chooses where it runs. Then: rent, deploy, copy backups elsewhere, measure again
- [ ] 6c Before going live: a Caddy image without known holes, a bucket for the copies of the audit log, a decision on a key service

## Phase 7: The operational specification

The owner's second document, of 27 December 2026: [specification](agent-specification.md). What it asks for
and what exists is compared in [general requirements](verification/requirements.md) and
[use cases](verification/use-cases.md). Safety comes first, then what needs no new account.

- [x] 7a Every agent declares what it is for and what it is not for, shown from the code.
- [x] 7b Settings for each agent and workspace: on or off, model, tokens, minutes, dollars for one run. Versioned and audited. A mail at 80% of the monthly budget. Each run records its settings and the release it ran on, which fixes its prompts, tools and workflow.
- [x] 7c Close the gaps in Software Engineering: secrets in files, removed tests, new packages pointed out (SE-A02, SE-A13).
- [x] 7d Scenarios that need no new connection: slow climbs, stale data, earlier incidents, checking that a fix worked, publication dates, PDFs, export of a report, reviewing a repository or a change. Done so far: new packages are looked up in a list of known vulnerabilities (SE-A14); Incident Response checks whether an incident is over (IR-16); Deep Research reads PDFs (DR-11, DR-A11); slow climbs (IR-06); old answers from monitoring and Kubernetes are pointed out (IR-A04, DO-A08); publication dates and a chosen period (DR-06, DR-15, DR-A06); Deep Research report as Markdown (DR-18); earlier incidents with the same signs (IR-17); review of a repository or a change (SE-01, SE-06, SE-07, SE-08, SE-14), not yet tried with a real model.
- [x] 7j Four modes for each agent and workspace, decided in one place; a record of refused tool calls; spans and metrics for tool calls.
- [x] 7e One agent asks another for help, with its own permission check, depth, time and cost limits. _Incident Response asks DevOps when what changed belongs to Kubernetes. Tested with scripted replies, not with a real model._
- [x] 7k More scenarios without a new connection: features, refactorings and tests (SE-04, SE-05, SE-09), packages of a repository (SE-12), problems gone after a fix (DO-20), who stood out before (SA-17), further questions (DR-17), limits of sources (DR-16), and tests for what had none. _What is new was tested with scripted replies only. The evaluations of Incident Response and Software Engineering with a free real model cover what they did before._
- [x] 7l Each agent is a module of its own in the backend and the frontend, with its own queue. `WORKER_AGENTS` gives an agent workers of its own ([ADR 11](adr/0011-agents-as-modules.md)). _Tested: a worker takes only the runs of its agents, one agent asks another that a second worker runs, and the linter refuses imports between agents._
- [x] 7m Audit entries are sealed in a chain, so a change in the database is noticed ([ADR 12](adr/0012-sealed-audit-log.md)). _Tested by changing, adding and deleting entries as the owner of the database._
- [x] 7n A page with run times, reasons for failures, tools and approvals.
- [x] 7o An owner exports a workspace as one file, without credentials.
- [x] 7f Feedback on reports, and results of evaluations over time. See 8f.
- [x] 7g A retention time for runs. See 8c.
- [x] 7h A [runbook](runbooks/README.md) for each agent. _A test compares their tools and error codes with the code._
- [x] 7h2 A review from five perspectives and a [report](verification/reports/README.md) for each agent, then the acceptance report. _The review found ten faults and real questions four more; all are fixed with a test. The platform is not accepted for production._
- [ ] 7i Waiting for the owner: a GitHub App (SE-13, SE-18, DO-11), an AWS account (SA-06, SA-14, DO-01, DO-02, DO-14), E2B (SE-A06).

## Phase 8: Next evolution

The owner's third document, of 28 December 2026: [next evolution](next-evolution.md). Where it stands is in the
[gap analysis](verification/gap-analysis.md). Security and correct agents come before features.

- [x] 8a Gap analysis from the source. The sandbox proves that it is cut off, approvals follow the present rules, the linter keeps effects inside tools, and a hostile repository attacks from within. _Tested in local containers; the same attacks wait for an E2B key._
- [x] 8b Audit log: signed seals, a copy in storage that cannot be overwritten, a verifier with rights of its own ([ADR 13](adr/0013-signed-audit-seals.md)). _Tested by forging a log as the owner of the database, against a local S3 server with object lock. A real bucket waits for an account, step 6c._
- [x] 8c One command moves all credentials to a new key. A workspace can have finished runs erased after a number of days; without one they stay. _Tested against a real database, the command also in the server rehearsal._
- [x] 8d Evaluations record the versions of prompt and cases. Then all five agents again with a real model, and what fails is fixed. _Done with one free model. The default model is still open._
- [x] 8e Performance page: workers and what waits, runs that lost their worker, speed and errors of each model, refused tool calls, cost of a finished run, filters by agent and model provider. _Tested with scripted models, a real queue and in the browser._
- [x] 8e2 A worker checks each connection every five minutes. Settings shows since when it works or fails, and earlier periods of up to 90 days. _Tested against a real database, with a system that answers, refuses and is replaced during a check._
- [x] 8f People rate finished reports: helpful or not, accuracy, evidence, what was wrong, a comment. A page counts them by agent and version, with the most frequent problem. No model gets them. The test results page compares evaluations over time. _Tested against a real database and in the browser._
- [ ] 8g Integrations: GitHub Actions and deployments, then CloudTrail and AWS costs. Waits for the owner's accounts.
- [x] 8h Architecture review as an agent ([ADR 14](adr/0014-agents-beyond-the-five.md)): code counts how files depend on each other, the model judges, and every finding quotes a file. _Tested in local containers and in the browser. 4 of 4 cases with a free real model; the real sandbox service is still open._
- [x] 8h2 More test engineering in Software Engineering: a review names files that no test reaches, and tests that pass only sometimes are noticed. _Tested in local containers. 4 of 4 cases with a free real model._
- [x] 8h4 Scenarios that needed no new account: plans for a new version and for going back (DO-16, DO-17), misused tokens (SA-05), which database query is slow (IR-04), and reviews by a real model, also of how a database is used (SE-01, SE-06, SE-07, SE-08, SE-16). _The plans were carried out in a real cluster._
- [ ] 8h3 Costs in DevOps. Waits for an AWS account.
- [x] 8i Vercel Sandbox as a second sandbox service. _Run against the real service on 30 December 2026: after the installation nothing could be reached, also as root, and the ended sandbox stayed ended. An agent worked in it (3.2b)._
- [x] 8i A supervisor on top of handoffs ([ADR 15](adr/0015-supervisor-on-handoffs.md)): up to three agents, one after the other, then one report that quotes theirs and shows where they disagree. _Tested on the real runtime and in the browser. 5 of 5 cases with a free real model, which had written reports in place of the other agents._

## Phase 9: Closing gaps

From a review of the architecture on 29 December 2026.

- [x] 9a `main` and `development` are protected on GitHub. The supervisor never hands a report to an agent that asks a service outside. Models without a known price are refused. CI refuses an agent that was not evaluated in its current version.
- [x] 9b The platform keeps working while Redis is away: starting, claiming, recovering and stopping never wait for it, and limits are counted in each process. _Tested against a Redis that is cut off, and in CI with a restarted API._
- [x] 9c What a server hides is noticed: `platform.sh check` reports stuck runs, unsent mail and an audit log that is not sealed, signed or copied. Backups go to a bucket, and a server does not start without copies of the audit log unless that is written down. A release says which runs it ends. _Rehearsed with a local store that speaks S3. A real bucket waits for the owner._
- [x] 9d Evaluations can run a case several times. An export is one consistent picture with a fingerprint. What happens to accounts is logged. The budget counts a model call before it is made, and joint reports keep how sure a finding is. _Tested against real databases, the last one with a free real model._
- [x] 9e A workspace can require a second factor for approvals. _Tested against a real database: refused without one, and again when it was turned off between the approval and the operation._
- [x] 9f The key that signs the audit log is in a container of its own ([ADR 16](adr/0016-separate-signer.md)). _Tested in the server rehearsal: the worker does not have it, and the signed log verifies._
- [x] 9g Before the first tool that changes something: after a crash or an error the outside system is asked whether the change was made. _Tested with an adapter that acts and then times out. No agent has such a tool yet, so no real system was asked._
- [x] 9h A test site on a computer at home, behind Tailscale ([how](deployment.md#a-free-test-site-at-home)), and a model that each installation suggests. _On the owner's Mac, for own devices only: HTTPS, sign-up by mail, a backup restored from Backblaze B2, valid copies of the audit log there, and a faked client address that was ignored. It was not opened to the internet._
- [ ] 9i The same site away from home and free of charge: one container at Render, the database at Neon and the web app at Vercel ([how](deployment.md#free-hosting-without-a-server)), or a server at Oracle Cloud. _Online at Render, Neon and Vercel since 31 December 2026: pages, the way to the API, security headers, refused sign-ins and waking up were checked there. Not yet: the sign-up mail and a run with live updates._

## Risks

| Risk                                                       | Response                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| The scope is large for one person                          | Every phase leaves something usable; see the proposals in [scope](scope.md) |
| Agents look right but are wrong                            | Evaluation sets before interface polish; code checks what code can check    |
| Sandbox escape                                             | Managed microVMs (E2B), chosen for 3.2                                      |
| Integrations cannot be validated without real systems      | Each agent's milestone starts with access to one                            |
| Model behaviour shifts                                     | Versions are recorded per run; evaluations run on every change              |
| Experimental OpenTelemetry packages (0.x) break on upgrade | Confined to one file; telemetry is optional at runtime                      |

## Needed from the owner

Nothing here blocks the steps above that are open to work on. The order is by how much each one unlocks.

| What                                              | What it unlocks                                                                        | Steps                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------- |
| Credit for a strong model                         | Knowing how good the agents are, above all Incident Response. Free models are unsteady | 2.8, 3.1b, 3.2b, 3.3b, 8d |
| A GitHub App                                      | Private repositories, pull requests after approval, build logs, deployments            | 3.2c, 3.3c, 3.5c, 8g      |
| An AWS account, with an access that can only read | CloudTrail, real costs                                                                 | 3.4c, 8g                  |
| A storage bucket with object lock                 | Copies of the audit log that nobody can delete                                         | 6c                        |
| A server and a domain                             | Going live                                                                             | 6b, 6c                    |
