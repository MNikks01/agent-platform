# Architecture

Sections marked *built* describe code in this repository. The rest is the design for later phases.

## Repository assessment

The folder was empty on 26 December 2026: no code, dependencies, database, infrastructure, design
system, conventions or git history. Nothing constrained the choices below, and nothing was replaced.

## System

```mermaid
flowchart TB
  web["Web app (Next.js)"] -->|REST and SSE| api["API (Fastify)"]
  api --> pg[("PostgreSQL: system of record")]
  api --> redis[("Redis: rate limits, queue")]
  redis -->|execution id| worker["Worker"]
  worker --> pg
  worker --> gateway["Tool executor"]
  gateway --> policy["Policy: tool list, role, mode, risk, approval"]
  gateway --> ext["Web search and pages"]
  gateway --> sandbox["Sandbox for repository code"]
  worker --> llm["Model providers"]
  api & worker -->|OTLP| otel["Telemetry"]
  worker --> s3[("Object storage")]:::later
  classDef later stroke-dasharray: 5 5
```

Dashed parts are not built. It is one codebase with three processes. The API stays responsive because
agents run in the worker, and both keep all durable state in Postgres, so either can be restarted or
multiplied. The web app keeps no state: the browser calls the API directly. The worker scales with concurrent runs, the API with users.
Each agent has a queue of its own, and `WORKER_AGENTS` says whose runs a worker takes, so one agent can get
more workers than the others ([ADR 11](adr/0011-agents-as-modules.md)).

**Dependency rule:** `apps → agents → agent-runtime → contracts, database`. Each agent is a
module: `packages/agents/src/<agent>` (its public face is `index.ts`), `packages/agents/evals/<agent>`,
`packages/contracts/src/agents/<agent>.ts`, `apps/worker/src/agents/<agent>` for its adapters, and
`apps/web/src/agents/<agent>` for its report. Agents do not import each other; the linter refuses it. What
several need is in `shared`. Vendor SDKs appear only inside adapters: BullMQ in `packages/messaging`, model clients in
`apps/worker/src/model.ts`, web search in `apps/worker/src/agents/deep-research/search.ts`.

## Stack

Versions are those installed, checked against the registry on 26 December 2026.

| Choice | Why, and what it beat |
| --- | --- |
| TypeScript 6.0 | The 7.0 compiler is out, but `typescript-eslint` 8 supports only versions below 6.1 |
| Fastify 5 | Schemas validate, type and document a route in one place. NestJS adds decorators and a container this size does not need ([ADR 1](adr/0001-modular-monolith-on-fastify.md)) |
| PostgreSQL 18 with pgvector, Drizzle | Policies live in the schema file and queries stay close to SQL ([ADR 2](adr/0002-tenant-isolation-in-postgres.md)) |
| Node 26, no build step | Node runs the TypeScript directly ([ADR 3](adr/0003-run-typescript-directly.md)) |
| Better Auth | Sessions, hashing and recovery are not worth writing ([ADR 4](adr/0004-better-auth.md)) |
| BullMQ 6 | As the brief asks; it carries ids only, so losing Redis loses no work |
| Vercel AI SDK 7 | One interface over providers, with tool calls and structured output |
| Next.js 16, Tailwind 4, TanStack Query | As the brief asks, without shadcn/ui ([scope](scope.md)) |

## Request path (*built*)

1. Rate limit by client address, counted in Redis.
2. Resolve the session, then the caller's membership, then the permission the route declares.
3. Validate parameters and body against the shared schema.
4. Run the handler inside `withContext`, which tells Postgres who is asking and for which workspace.
5. Write the change and its audit entry in one transaction.
6. Validate the response against its schema, which also stops extra fields leaking.

A route that declares no access rule prevents startup. A stranger gets the same 404 for a real
workspace as for an invented one.

Sign-ins, failed sign-ins, changes of the second factor or the password, and deleted accounts and workspaces belong to no
workspace. They stand in the log of accounts, which is the audit log of a workspace without members (migration 0019). So
no request can open it, and it is sealed, signed and copied like the others. The operator reads it with
`select created_at, actor_user_id, action, target_id, metadata from audit_log where workspace_id = '00000000-0000-0000-0000-000000000000' order by id`.
Attempts for an address without an account are not written, because anyone could fill the log with them. The
network address of a sign-in stays after the account is deleted, next to a number and no name, so tell your users.

Every ten seconds a worker seals the new audit entries of each workspace: a hash over them and over the seal
before. The log can be checked at any time, and a fingerprint kept elsewhere shows even a log that was replaced
as a whole ([ADR 12](adr/0012-sealed-audit-log.md)). If a key and a bucket are set, the signer signs each seal and copies it with
its entries to storage that nobody can overwrite. A separate program verifies both, with a database role that can only read
audit logs ([ADR 13](adr/0013-signed-audit-seals.md)). The signer (`apps/worker/src/signer.ts`) is a process of its own:
the worker reads what strangers wrote, so it does not have the key ([ADR 16](adr/0016-separate-signer.md)).

An owner can export a workspace as one file, a JSON object for each line. It is streamed in small batches from one
transaction that sees a single moment, so no part contradicts another. The last line has the type `end`, the number of
objects and a SHA-256 of everything before it; without that line the file is not whole. An export may take five minutes,
and one runs at a time for each workspace, because it holds a database connection. The audit log says when it began, and
in a second entry, with the hash, when all of it was handed over. Credentials, invitation tokens and the inner state of
runs stay out. To check a file: `sed '$d' workspace.jsonl | shasum -a 256`.

If Redis fails, each API process counts requests itself, so limits hold for each process instead of for all together.
Whatever checks a password stops with `UNAVAILABLE`, because more guesses are worse than a sign-in outage. No call to
Redis is waited for longer than a second, and after three failures Redis is left alone for five seconds at a time.
`/health/ready` then says `degraded` with status 200, so that a load balancer keeps the instance, and a deployment does
not accept it. Calls that failed or were skipped are counted in `redis.calls.failed`.

## Agent runtime (*built*)

```mermaid
stateDiagram-v2
  [*] --> QUEUED
  QUEUED --> RUNNING
  RUNNING --> WAITING_FOR_APPROVAL
  RUNNING --> WAITING_FOR_AGENT
  WAITING_FOR_APPROVAL --> QUEUED: decided or expired
  WAITING_FOR_AGENT --> QUEUED: the other run ended
  RUNNING --> QUEUED: worker lost
  RUNNING --> COMPLETED
  RUNNING --> FAILED
  RUNNING --> TIMED_OUT
  QUEUED --> CANCELLED
  RUNNING --> CANCELLED
  WAITING_FOR_APPROVAL --> CANCELLED
  WAITING_FOR_AGENT --> CANCELLED
```

Validation happens before the row exists, so a bad request never becomes an execution. Planning,
executing and evaluating are values of `current_step`.

**Workflow.** An agent is a list of named steps written as ordinary functions. Each receives the saved
state and returns the new state plus what comes next. The model chooses *within* a step, such as which
allowed tool to call. It never chooses the workflow.

**Durability.** Postgres is the truth; Redis only wakes workers ([ADR 8](adr/0008-steps-repeat-calls-do-not.md)).

- A worker takes a run by writing a lease and renews it every two seconds. Every later write requires
  that lease, so a worker that stalls and wakes up late can change nothing.
- After each step one transaction saves the state, the counters and the events.
- Every worker looks regularly for runs whose lease ran out, whose job never reached Redis, or whose
  approval expired, and queues them again. After five interruptions in one step the run fails with
  `WORKER_LOST`.
- On shutdown a worker finishes its current step and hands the run back, also without Redis.
- While Redis is away, runs in progress go on, new ones are accepted and wait, and recovery works. One run that cannot
  be recovered does not keep others from it.

**Tool calls** pass through one executor. It checks, in this order: the tool is on the agent's list, the
input matches its schema, the run still belongs to this worker and is not cancelled, budget and rate
allow it, the person who started the run may do this *now*, the mode of the agent allows it, and a person
approved it if the mode or the risk asks for that. Then it runs with a timeout, and its output is validated
and measured.

A refused call leaves a `tool.denied` event in the run. If the agent reached for a tool it does not have, or
that the role or the mode forbids, the audit log gets a `tool.refused` entry too. Neither holds the
parameters. Every call that starts has a span `execute_tool <name>` and is counted in `agent.tool.duration`;
refusals are counted in `agent.tool.refused`. A model call is timed in `agent.model.duration` and kept with its
duration, and with the reason if no answer came. A call that a person or a shutdown stopped is not kept.

Each worker writes itself into a list in Redis every ten seconds, with its agents and places, and counts as gone
after thirty. The performance page reads the list. Nothing depends on it: a run is safe without it.

People can rate a finished report. A rating belongs to the run and to the version of the agent that wrote it, and goes
when the run goes. It is data for people: no agent reads it, and nothing changes because of it by itself.

**Modes.** Every tool declares its risk and its effect: it `reads`, it `prepares` something in a throw-away
copy such as a sandbox, or it `changes` something else. One function, `decide` in
`packages/contracts/src/policy.ts`, turns the mode of the agent, the effect and the risk into a verdict. The
executor enforces it and the web app shows it. No model takes part.

| Mode | Reads | Prepares | Changes |
| --- | --- | --- | --- |
| Restricted | low risk yes, medium with approval, otherwise no | no | no |
| Advisory | yes, with approval from high risk | no | no |
| Assisted (the default) | yes, with approval from high risk | yes, with approval from high risk | no: a person carries it out |
| Controlled | yes, with approval from high risk | yes, with approval from high risk | only with approval |

Owners and admins choose the mode per agent and workspace. A run is held to the stricter of the mode it
started with and the mode now, so tightening works at once and loosening only for new runs. Two of
the five have a tool that `changes` something: DevOps restarts a workload, and the Security Analyst ends the sessions
of a member. The diagnostic agent has one to prove the path.

`STARTED` is saved before the call. If a run resumes and finds a `STARTED` call that is not safe to
repeat, the call becomes `UNKNOWN` and the run fails with `TOOL_OUTCOME_UNKNOWN` for a person to check.
The same happens when such a call times out. It is never retried on a guess. A tool that changes something
must be repeatable or offer `findOutcome`, or the process does not start. That asks the outside system about the
idempotency key after an interruption and after every error, also one that the adapter calls a failure. If the
change is there, the run goes on with its result. If not, an unclear call stays unclear, because the change may
still arrive. This is not exactly-once
execution, which no database can provide for an outside system: it is at most once for unsafe tools and
at least once, with a stable idempotency key, for the rest.

**Approval.** A request stores a SHA-256 of the tool, its version and its exact parameters. Execution
recomputes the hash, re-checks that requester and approver still have their permissions, and consumes
the approval in the transaction that starts the call. One approval therefore permits one call. It
expires after 24 hours. Whether people may approve their own runs' requests is a workspace setting,
on by default because a workspace often has one member. Another setting, off by default, lets only people
whose account has a second factor approve. Both are checked when a person answers and again at execution,
and each approval is audited.

**Asking another agent** is a tool call, defined with `defineHandoff` and carried out by the runtime
(`packages/agent-runtime/src/handoff.ts`), so the tool list, the role, the mode, the budget and the record
apply. Agents still do not import each other: a handoff names the other agent, and its input schema checks
what it is given.

```mermaid
sequenceDiagram
  participant A as Incident Response
  participant R as Runtime
  participant B as DevOps
  A->>R: task, reason, evidence, input
  R->>R: list, role, mode, on or off, circle, depth, repetition, what is left
  R->>B: a run of its own, for the same person and workspace
  Note over A,R: WAITING_FOR_AGENT, no worker held
  B-->>R: finished, failed, cancelled or too late
  R-->>A: the report, as data
```

- The other run belongs to the same person and workspace, and shows in the list of runs like any other. It
  gets what is left of the asking run's tokens and dollars, and never a wider mode. What it uses is taken
  from the asking run's limits.
- At most 3 handoffs per run, one at a time, and 2 in a row. An agent that is already in the chain cannot be
  asked again, nor can the same question.
- A run that ends wakes the one that waits in the same transaction. A run nobody waits for any more is
  stopped within seconds, and so is one that passes its deadline.
- Nothing in the answer is carried out. The asking agent decides what it takes from it.
- At startup, a handoff is refused if it would show results to people who may not see the other agent's runs.

**Limits** per run, enforced in code rather than in the prompt: running time, steps, tool calls, tokens,
model retries, parallel tools and state size, plus output size and calls per minute for each tool.
Reaching one ends the run with that reason, even if the step catches the error. The token limit is
checked before each model call and caps that call's output, so a run can pass it only by the size of its
last prompt. Each workspace also has a monthly budget in US dollars, checked before each model call against
the recorded cost estimates. A model without a known price is not called, because nothing could limit it. The most a
call can cost is recorded before the call, and the real figure replaces it. So runs side by side see each other's calls,
and a call whose answer is lost still counts, as an estimate.

Owners and admins can set each agent for their workspace: on or off, one model for every run, and lower
limits for tokens, minutes and dollars, and its mode. Apart from the mode, settings never widen what an agent may do. Each change is a new row
in `agent_settings`, which the application can neither update nor delete, and an entry in the audit log. A
run stores the version it started with and keeps it. Its start event names the release that ran it. Owners
get one mail a month when 80% of the budget is used.

**Models.** The runtime knows one small interface. The adapter supports Anthropic and OpenAI; a provider
without a key is unavailable and says so. Usage is recorded per call. Cost is an estimate from the price
table in `apps/worker/src/prices.ts`; `MODEL_PRICES` adds more, and a model in neither is refused. **Real calls have only gone to a
free model through OpenRouter.** Anthropic and OpenAI have not been tried.

**Streaming** uses Server-Sent Events ([ADR 6](adr/0006-server-sent-events.md)). Events carry a
sequence number per execution; a client reconnects with `Last-Event-ID` and gets what it missed from
Postgres. Redis announces changes, and a read every five seconds covers for Redis being down. Each read
checks the reader's membership again.

**Email** is written to an outbox table in the transaction that causes it. The worker sends it and
retries for about two hours. A crash between sending and deleting can send one email twice.

**Adding an agent.** Give it a folder in `packages/agents/src`. Define its tools with `defineTool` and its
steps with `defineAgent`, then add it to the list in `packages/agents/src/index.ts`. If its result needs a view
of its own, add one in `apps/web/src/agents`. Change `version` whenever steps or state change: a run only
continues on the version it began with. A step may run again from its start, so it must make the same
calls in the same order, and it may not call a tool after a model. The runtime enforces both.

**Memory** is four separate things: run state, workspace notes, indexed documents and explicit user
preferences. All are tenant tables under the same policies. Retrieved text records its source and is
always passed to the model as data.

**The diagnostic agent** calls a harmless tool, asks for approval, fails or loops on demand. It proves the
runtime with no model involved. Its `model` scenario makes one small real call, to check a provider key.

## The five agents (Phase 3)

Every agent starts read-only. "First integration" is the one to build and validate for real.

| | Deep Research | Software Engineering | Incident Response | Security Analyst | DevOps |
| --- | --- | --- | --- | --- | --- |
| **Steps** | scope, plan, search, extract, verify, synthesize | understand, locate, reproduce, plan, edit, test, review | open window, gather signals, correlate, rank causes, report | normalise, correlate, score, build timeline, recommend | discover, collect, diff, diagnose, recommend |
| **Core record** | Claim, with passage, source and status | Change set, with test results | Finding, with evidence and confidence class | Finding, with severity and confidence kept apart | Finding, with affected resource |
| **First integration** | One web search API and a guarded fetcher | GitHub App | Prometheus and Loki | Sign-in logs in Loki and the platform's audit log; CloudTrail next | Kubernetes read-only and Terraform plans; GitHub Actions next |
| **Needs approval** | nothing | pushing a branch, opening a pull request | nothing; recommends only | nothing at first; containment later | nothing at first; restart and scale later |
| **Code, not model, decides** | a quoted passage must occur in the fetched text; a claim without one is unverified | tests pass or fail in the sandbox | time-window alignment; missing sources are shown as unavailable | the severity score | which Terraform plan actions are destructive |
| **Main danger** | instructions hidden in pages; internal addresses | running hostile repository code | confident but wrong cause | instructions planted in log lines | over-broad credentials |
| **Evaluation set** | questions with known answers, contradictions, dead links | repositories with seeded bugs and hidden tests | recorded incidents with known causes, and quiet periods | attack sequences and benign look-alikes | broken deployments and plans with known faults |

### Deep Research (*built; ran with a free real model*)

`scope` searches for the question itself, first, so a missing search service stops the run before it
costs anything. `plan` asks the model for queries. `search` and `read` pick and open pages. `extract`
asks for statements with a word-for-word quotation, one page at a time. `review` asks which statements are
unsupported, equal or in conflict, and what is still open; a thorough run then does one more round.
`write` sees only claims that passed.

Decided in code:

- A quotation must occur in the text that was fetched, apart from spacing, quotation marks and dashes.
- Cells of a table and items of a list stay apart when a page is read, so that two values never become one.
- An answer in the wrong form goes back to the model with what was wrong, at most twice. Incident Response does the
  same.
  Otherwise the claim is `unverified` and never reaches the report's text.
- `corroborated` needs two different sites with different words, so a copied article counts once.
- `limits` say why to be careful with a page: no date, only its beginning read, contradicted, confirmed by no other
  site, or quotations that were not in it. Who runs a site is not judged.
- Citations to claims that do not exist are removed, and a paragraph left without one says so.
- With no checked claim, the model is not asked to write at all.
- Only addresses from the search service are opened, never one found in a page, and the model gets no
  tools.

Whether a quotation *supports* its statement is the model's judgement. Scanned PDFs, pages that need
scripts, and pages behind a login are listed as unread.

**Dates of publication** come from what a page states about itself (`article:published_time`, `datePublished`,
`citation_date` and similar), read by code. With a period set, pages dated outside it are not used. Pages without
a date, or with several that differ, are used and named in the report. A page can lie about its date, and the date
of a PDF is not known.

**Parts that stay open.** The review names each part of the question that no claim answers, and the report lists
them. A model finds them, so one can be missed.

**A further question** can build on a finished run of the same workspace. Its checked claims and their pages are
taken over and not read again, which the report says. Only new pages are read.

**PDFs** are read by PDF.js in a process of its own (`apps/worker/src/agents/deep-research/read-pdf.ts`), up to 15 MB and
100 pages. Words divided at the end of a line are joined, so a quotation can lack a hyphen that the paper has.
Tables lose their columns.

The first adapter is Tavily, because one key covers it and it has a free allowance. Another service is
one function with the same shape as `apps/worker/src/agents/deep-research/search.ts`.

### Software Engineering (*built for public repositories; ran with a free real model, not yet in the real sandbox*)

`open` copies the repository into a sandbox. `prepare` installs dependencies, cuts the network and runs
the tests once unchanged. `think` and `act` alternate: the model asks for searches, reads, edits and test
runs, and code carries them out. `diff` collects the patch. `verify` checks it. `review` has the model
read the patch again without the conversation that produced it.

Decided in code:

- A review uses `isolate`, which only cuts the network, so it also works in the advisory mode.
- The model never writes a command. Install and test commands come from the person who starts the run or
  from the project's lock file.
- A finding of a review counts only if its quoted code stands in the file. The model hears which quotations are wrong
  and may correct them, at most twice. What still does not match is named as not confirmed.
- The tests run twice before any change and twice with the patch. If the same code passes once and fails once, the
  report says so and never claims that the fault was reproduced. A patch has to pass both times.
- A review of a whole repository lists the files that no test reaches, by following the imports of the tests. In doubt
  a file counts as reached. Coverage is not measured, because that would mean running the code.
- After the network is cut, code tries addresses out from inside. If one answers, the sandbox is removed and the
  run stops. Programs that the installation left running are ended.
- The patch holds only files the agent edited, so whatever the tests leave behind stays out.
- `verified` means that the patch applied to a **fresh copy in a second sandbox** and the tests exited
  with zero there. The model's own claim of success counts for nothing.
- `reproduced` means that the changed tests alone failed there first, and passed with the change to the code.
- If the check fails, the model gets one more try. Then the patch is handed over marked as not working.
- What looks like a secret is hidden from files, search results and test output before the model or the
  record of the call sees it. The model cannot write the placeholder back over the real value.
- `warnings` are read from the patch by code: removed or skipped tests, changed test settings, new packages
  and install scripts. npm packages and pinned Python packages are looked up at osv.dev, at the lowest
  version allowed. If that fails, the report says so.

A run that ends early leaves its sandbox to end by itself, within an hour. In tests and evaluations a
local container stands in for the service. It runs only the repositories in this codebase.

Private repositories are opened with the workspace's own GitHub App ([ADR 19](adr/0019-a-github-app-for-each-workspace.md)): a
key for one repository, only for reading, which ends before anything of the repository runs.

If a person asks for it at the start, a tested patch becomes a pull request ([ADR 20](adr/0020-pull-requests-after-approval.md)), after
approval of the exact patch, title and text. The key that may write never leaves the worker.

**Fix or change.** A `change` is a feature, a refactoring, tests, a move to TypeScript or documentation. Only the
order of work that the model is told differs; every check is the same. For a change the report says either that its
tests fail without it, or that the tests show only that nothing they cover broke.

**Review.** Asked for a review, the agent gets only search and read; edit, write and test are refused by code
even if the model asks for them, and nothing of the repository is run or installed. With a branch to compare
with, it judges what changed since the two split. A finding is kept only if the code it quotes stands in the
file, and code adds the line and whether the change touched it. The report says which files were opened. For a whole
repository, code looks up the packages in its top `package.json` at osv.dev, at the lowest version allowed. What is
really installed can be newer, and packages of packages are not looked up.

### Architecture Review (*built after the five; see [ADR 14](adr/0014-agents-beyond-the-five.md)*)

`open` copies the repository into a sandbox, with the same tools as Software Engineering. `measure` cuts the
network and counts the structure. `think` and `act` alternate: the model may only search, read and finish. `report`
looks up what it quoted.

Decided in code:

- The structure comes from the import lines and not from the model: components, how often each imports from others,
  circles, the files that most others need, and the diagram. Imports for types alone close no circle.
- A finding needs at least one passage that stands in the file it names. Its line is found by code.
- Decisions are proposals, and are left out when no finding was proved.
- The tools that install, run or change something do not exist for this agent.
- Shortly before the turn limit only `finish` is offered, so that a long reading still ends in a judgement.

Whether a finding matters is the model's judgement. The structure covers TypeScript, JavaScript and Python; other
languages are named as not counted.

### Supervisor (*built on handoffs; see [ADR 15](adr/0015-supervisor-on-handoffs.md)*)

`plan` asks the model for up to three parts, or for questions to the person. `next` takes the first part that is
ready. `refine` words its request with what is known by then. `delegate` hands it to its agent, as an ordinary run.
`combine` puts the reports together.

Decided in code:

- Whether a plan can be carried out. The model hears what is wrong and has three tries.
- Addresses outside the free text of a request must stand in the person's task, so neither the model nor a report can
  send an agent somewhere else. The free text itself can carry what a report says, as in every handoff.
- A part whose basis is missing is left out and named. Without any report the model is not asked for an answer.
- Code gives every text and number of a report a number, such as `cluster:12`. The model names the numbers a finding rests
  on, and code puts in the words, their place in the report and the link to its run. Conflicts are shown and not settled.
- A part without a report becomes a finding that is `missing`, written by code.
- Whoever asks a service outside works first. Once an agent that reads private data has run, the runtime refuses to ask one
  outside, for every agent and whatever a plan says (`agent-runtime/handoff.ts`).
- How certain a finding is: `verified`, `probable`, `unverified` or `conflicting`. Code reads it from the place of the
  passage in the report (`supervisor/grades.ts`), and the weakest passage counts. The model cannot raise it. Whether its
  sentence follows from the passage is not checked, and the page says so.
- What a report calls a weak guess, or disputed, is listed under the summary in any case.

### Incident Response (*built for Prometheus and Loki; ran with a free real model*)

`overview` lists the metrics and log labels that exist, for the time examined and the same length of time
before it. `plan` has the model choose what to look at. `gather` runs the queries. `dig` lets the model
ask for more, twice at most. `conclude` has it explain the evidence.

Decided in code:

- The model names a metric, labels and one of a few measures. Code checks that they exist and writes the
  query. The model never writes PromQL or LogQL.
- Alerts, restarts, new versions and dead targets are always looked at, whatever the model asks for.
- A series has changed when it leaves its earlier range by a clear margin for three points in a row. Code
  finds when that began, and groups log lines that differ only in numbers and ids.
- A cause is `strong` only with two kinds of changed evidence, none against it, and a beginning no later
  than the symptom's. Otherwise it is `weak`, and the report says why. Nothing is called confirmed.
- "No later" allows two points of the series, because sources are not read at the same instant. Rates and
  percentiles look back over four minutes, so they get four minutes more. A release or restart that came later
  weakens the cause, whatever else supports it. What began only after the symptom does not count against a cause.
- A version and a restart that began at one moment are one event. A restart alone is no strong cause if a new version
  explains it. A cause that rests on a new version has to name it.
- With no change at all, the model is not asked for an explanation.
- When what changed names a pod or comes from the cluster, and it was within the last half hour, it asks
  **DevOps** once. The answer stands apart in the report. It shows the cluster as it is now, so it makes no
  cause strong. If DevOps finds nothing broken, the report says that the two disagree.
- What could not be read is listed as unknown. So are traces and deployments, in every report.

Two kinds of evidence that began together can still share a cause nobody measured, so "strong" is a reason
to look there first, not a proof. A slow drift stays inside a noisy range, and trouble that began before
the period compared with looks normal. Long log queries are sampled; the report says when.

**Slow climbs and blind monitoring.** A series that rises through eight equal parts of the whole time, by more
than a fifth, is reported as climbing, because a leak hides inside the range it stretches. Traffic that grows
all morning looks the same. When every series ends early, the report says that monitoring stopped and does not
list them as missing.

**Earlier incidents.** Before the model explains, code compares the titles of what changed with the last fifty
finished investigations of the workspace. Two shared signs, and at least half of the shorter list, make an
incident similar. The model does not see them, so an old cause cannot steer it. Releases do not count as signs.

**Checking whether it is over.** `recheck` takes the changes of an earlier report, repeats their queries for
the last 15 minutes or more, and compares them with the time before the incident. No model takes part.
“Recovered” needs every change to be over and at least one fresh metric; missing or old measurements make it
“unclear”. It cannot tell whether the cause is gone. Traffic that differs by time of day can look like a
change. Reports from before version 2 of the agent cannot be checked.

### Security Analyst (*built for Loki and the workspace's audit log; an earlier version ran with a free real model*)

`scan` reads sign-in and access lines from Loki and the audit log of the workspace, for the time examined
and at least a day before it. `explain` has the model describe the result. For a review there is no other step, and
without a finding the model is not asked at all.

Decided in code:

- Lines from OpenSSH and sudo, and JSON or `key=value` lines with common field names, become events of one
  shape. Other lines are ignored, and the report says how many were understood.
- Ten patterns are found by counting: guessing, one address trying many accounts, a sign-in after
  failures, a sign-in from a new address, new rights, first administrator commands, repeated refusals,
  a safeguard removed, a token used again after it was used up or taken back, and many invalid tokens from one
  address. Trouble that was as frequent the day before does not count.
- Findings that share an identity or an address become one incident.
- The model never sees a log line, a name or an address. They are numbered before it is asked and put back
  afterwards. An attacker's text cannot reach it, and a name that is a sentence is not put back.

The score is the points of the worst pattern, 10 for each further kind (at most three), 10 if someone got
in from a public address, and minus 10 or plus 15 for the importance the person gave. From 35 it is medium,
from 60 high, from 85 critical.

| Pattern | Points |
| --- | --- |
| Sign-in after many failures | 65 |
| A token was used again | 45 |
| One address tried many accounts | 40 |
| A safeguard was removed | 35 |
| Rights were given, many failures for one identity, many refused requests, many invalid tokens | 30 |
| First administrator commands | 25 |
| Sign-in from a new address | 20 |

How good the evidence is stands apart: `strong` needs two kinds of finding. The points are a judgement, not
a measurement, and a harmless trip and a stolen key can score the same.

Only roles that may read the audit log can start this agent or see its runs and their approval requests. Anyone else gets the answer
for a run that does not exist. An agent names the permission it needs in `readPermission`.

**Ending sessions.** A person names a member of the workspace; no model takes part. After approval a time is stored with
the membership, and the API refuses sessions that began before it, for this workspace only. An open stream ends too. The
run then looks whether any older session would still be let in, by the same rule that the API uses. Only an owner can
start this for an owner. The account, other workspaces, runs that go on and keys for alerts are not touched, and the
report says so.

**Earlier reviews.** Code compares the identities and addresses of each incident with the last fifty finished
reviews of the workspace that ended before the examined time, and links up to three. The model is not told. A shared
name proves no connection.

It cannot see an attack slower than its thresholds, one that began before the earlier period, or the same
person under two names. It knows no geography.

### DevOps (*built for Kubernetes and Terraform plans; an earlier version ran with a free real model*)

`inspect` reads the cluster and `explain` has the model describe what was found. A Terraform plan is rated
before the first step. Without a problem or a planned change the model is not asked.

Decided in code:

- What is wrong in the cluster: 16 kinds of problem, from what Kubernetes itself reports about pods,
  workloads, services, autoscalers, volumes, nodes and events. One problem is named once, however many
  pods have it, and a service without pods is mentioned where its cause is.
- `broken` means that nothing of a workload serves, `degraded` that something still does.
- How dangerous a planned change is. Deleting, replacing, and changing permissions or network rules is
  critical, as the brief classifies them. Removing a safeguard is high.

The adapter for reading can send GET requests to eleven kinds of object and to pod logs, and to nothing else. It never
asks for secrets or config maps. Of each object only named fields are kept, so values of environment
variables are dropped. Log lines of failing containers go to the model after a filter for secrets.

Terraform writes secrets into a plan in plain text. A plan loses its values before it is stored: names of
what changes stay, and a few switches and network ranges that the rating needs.

**Checking after a fix.** With the id of an earlier run, the same namespace is read again and code compares the
problems by kind and resource: still there, new, or no longer found. If part of the cluster cannot be read, the
report says that something no longer found may only be hidden.

**Plans for a new version or for going back.** Asked for a deployment, code compares its present revision with the one
that Kubernetes kept before, or with a new image. It names what differs, checks what would interrupt the service or
stand in the way, and writes the steps with the way back. Of other settings only the names are reported, because
values can be secrets. If something blocks the plan, no steps are given. Nothing is carried out.

**Restarting a workload** ([ADR 17](adr/0017-restart-as-the-first-change.md)). A person names it, never a model. Code
checks what speaks against it and asks for approval of this workload as it is now: its uid and generation are part of the
approved values. Kubernetes gets one patch that sets two annotations, over a connection of its own. Then code follows
the new pods for up to 4 minutes, reads the namespace again and compares the problems. No model takes part.

It cannot see a fault that Kubernetes does not report, such as a wrong answer from a healthy pod. It knows
the resource types of a plan by name, so an unknown provider's database counts as an ordinary resource,
though deleting it is still critical.

## Integrations

- An adapter implements a small interface owned by the agent that uses it, such as `logLines`.
- A worker asks each connected system one small question every five minutes. The settings screen shows since
  when a connection works or fails, and anyone who manages it can check at once. The agent reports gaps in
  its answer. Nothing is simulated outside tests.
- Credentials are encrypted per workspace with a key from the environment
  ([ADR 9](adr/0009-connections-to-customer-systems.md)). They are decrypted for each call and never reach
  a prompt, a log or the browser.
- One shared HTTP client (*built*) handles timeouts, one retry of reads, circuit breaking and size limits.
  It follows no redirects.
- The fetcher for arbitrary URLs is separate (*built*). It resolves the name itself, refuses private
  and metadata addresses and unusual ports, connects to the address it checked, and repeats this for
  each redirect. Text is extracted in a thread with its own memory and time limits.

## Testing

| Layer | What runs | Status |
| --- | --- | --- |
| Unit | Permission matrix, configuration, redaction, prices, model adapter with a stand-in provider | built |
| Integration | The real API against real Postgres and Redis containers | built |
| Isolation | Every route tried by a stranger; policies tested with the API's checks bypassed; a catalogue check that fails for any unprotected new table | built |
| Runtime | Real Postgres, Redis and worker processes: limits, approvals, races, killed and stalled workers | built |
| Workflow | Each agent against scripted model replies; Software Engineering with real git and commands, Incident Response and Security Analyst with real Prometheus and Loki, DevOps with a real Kubernetes and Terraform, in containers | built for all five agents |
| Evaluation | Golden sets per agent, run when a prompt, model or tool changes. Code graders first, a model as judge only in addition | built for all five agents; results are kept in the repository and shown under "Test results" |
| End to end | Playwright and axe against the production images, desktop and phone | built |
| Load and failure | k6 against the brief's targets | Phase 5; no performance figure is claimed before then |

## Web app (*built*)

- The browser calls the API directly with its session cookie. The Next.js server only renders pages, holds
  no secrets, and learns the API's address when it starts, so one image fits every environment.
- Each page has a content policy with a fresh nonce: own scripts only, connections only to the API, no
  outside images.
- Live updates use `EventSource`, which continues after a lost connection by itself.
- Forms for starting a run are drawn from the agent's input schema, so a new agent needs no new form.

## Frontend direction

- **Evidence first.** The unit of the interface is a finding with its proof one click away, not a chat
  bubble. A run opens as a timeline on the left and the selected step's evidence on the right.
- **State is always visible:** running, waiting for you, or finished, in the same place everywhere.
  Amber is reserved for "a person has to act" and appears nowhere else.
- **An approval shows the exact parameters** that will run, not the model's summary of them. The
  summary is labelled as the agent's explanation.
- Dark by default with a full light theme, one accent, tabular numerals, dense tables.
- **One motif, the tape:** a solid line is an agent at work, amber dashes are an agent waiting for a person. It
  marks the open section, the timeline of a run, an approval and the scenes ([ADR 18](adr/0018-charts-scenes-and-motion.md)).
- Motion only shows change: a new event arriving, a panel opening. It respects reduced-motion settings.
- Every chart draws what the API returned, and the same numbers stand beside it as text or in a table.
- Keyboard reachable throughout, WCAG 2.2 AA contrast, and status never shown by colour alone.
- Every number links to the records behind it. No data means an empty state, not a zero.
