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
| 16 documents | 7, plus ADRs. The runbook and disaster recovery are part of the deployment document | Someone in trouble should have to find one page | — |
| Terraform directory | A Compose file and one script for a single server | One server needs no state to keep | A cloud provider is chosen |
| All integrations designed up front | One real integration per agent first, then others | An adapter interface drawn from one real case plus one planned case is better than one drawn from ten imagined cases | Each agent's milestone |
| shadcn/ui | Native `<dialog>`, `<select>` and form controls, styled with Tailwind | The browser already handles focus, keyboard and phones for them, and they run under a strict content policy | A screen needs a control the browser lacks, such as a searchable list |

## Changed in the operational specification

| Specification | Instead | Why | Revisit when |
| --- | --- | --- | --- |
| One result format for all agents | Each agent keeps its own checked format. They share how evidence, gaps and next steps are written | A patch, a set of causes and a cited text have little in common. One format would be mostly empty fields, or free text that code can no longer check | Another system reads all results |
| A number for confidence | Named grades with a rule in code, such as “two independent sources” | A number from a model looks measured and is not. The specification itself warns of this | — |
| A step that classifies the intent | The person chooses the agent | A guess can only be wrong where a choice is already there | One text box starts all agents |
| “Assisted” prepares actions and executes them after approval | “Assisted” prepares, and a person carries it out. “Controlled” executes, and every change needs approval, whatever its risk | The owner's later request of 27 December 2026 describes the modes this way | A low-risk change is common enough that approving it each time is a burden |
| Choosing an agent's tools, approval rules and own instructions per workspace | On or off, mode, model, tokens, minutes and dollars | Every tool of the five agents is needed for its workflow and only reads, or stays in the sandbox. Own instructions would change prompts that the evaluations measured | An agent gets optional tools, or tools that change something |
| Four pairs of agents that work together | One: Incident Response asks DevOps. The way to ask is the same for all | The others need the GitHub App, or a source that names the repository. A pair without use would only look functional | The GitHub App exists |
| Seven verification documents | Two pages, one checked by a test, and one report at the end | The same facts in seven places drift apart | — |
| Connections to Grafana, Elasticsearch, Sentry and CloudWatch | One after the other, when someone uses them | None can be tested without a system to connect to | The owner names one |

## Left out of Incident Response for now

- **Detecting incidents.** Prometheus already evaluates alert rules and does it better than polling from here
  would. Its Alertmanager reports alerts, and each incident starts one investigation. Other senders, such as
  PagerDuty or Grafana's own alerting, come when someone uses them.
- **A status and severity to maintain.** Settings list the latest incidents from alerts, and Alertmanager
  says when one is over. The run is the record; assigning and closing incidents is what on-call tools do.
- **"Confirmed" causes.** The agent only reads, so it can measure that something changed, but not prove why.
  Measurements are shown as findings; causes are at most "well supported".
- **Carrying out a fix.** The brief wants recommendations only at first.

## Left out of the Security Analyst for now

- **CloudTrail**, although it was planned first. No AWS account is at hand, so it could not be validated.
  Sign-in logs in Loki could be, and the connection already existed.
- **Other containment than ending sessions.** It can end a member's sessions in the workspace that asks. Ending
  them everywhere, or locking an account, would let one workspace act on another, because an account belongs to
  the person. Blocking addresses or accounts in other systems needs a connection that nobody has asked for.
- **Geography and threat feeds.** Both need a data source with its own upkeep. A new address is noticed
  without them.

## Left out of DevOps for now

- **GitHub Actions**, although it was planned first. Reading logs needs the GitHub App, which the owner has
  to create. Kubernetes and Terraform could be tested for real without any account.
- **Helm charts.** Rendering one runs its templates, which belongs in the sandbox. What a chart installed is
  seen in the cluster.
- **Cloud costs.** See the proposal below.
- **Other changes than a restart.** A restart is the first: it needs little, does the least harm, and its
  success can be measured. Bringing out an image, going back and scaling stay plans for a person until
  somebody uses the restart and wants more. The agent does not propose a restart by itself; a person names
  the workload.

## Left out of the interface

- **Starting evaluations and comparing them by hand.** The screen shows the kept results. An evaluation
  runs from the command line, because it needs containers and the test sets, which are not in the images.
- **Knowledge.** No agent has a knowledge base. A screen for one would only look functional.
- **Health of connected systems.** The overview says what is connected, not whether it answers: nothing
  watches that all the time. Settings can check it on demand.
- **Motion library and toasts.** A few lines of CSS do what is needed, and messages appear where the
  action was.

## Decided by the owner

- **Managed sandbox for generated code** (26 December 2026), on a free plan while in development, with a
  way to upgrade. The choice is E2B: its free plan needs no card and stops when the credit is used,
  outbound network can be switched off per sandbox, and upgrading changes the plan, not the code. It sits
  behind an interface shared by the agents that work on repositories, so the provider can be replaced.
- **Vercel Sandbox next to E2B** (30 December 2026). E2B asks the owner's account for 5 dollars, and nothing may cost
  money until the product is ready. Vercel's free plan includes 5 processor hours a month and stops instead of
  charging. Each sandbox is a small virtual machine, and its network can be closed while it runs. The plan is for
  personal, non-commercial use, so a live product needs another plan or E2B. An installation sets up one of the two.

- **All five agents are built** (27 December 2026), in the order of the brief. The proposal to stop after
  two for now is settled by "let's continue with next".
- **Tests with real keys come last** (27 December 2026), for all agents together. Until then no agent has
  been proven with a real model, and the roadmap says so.

## Recommended, needs your view before it starts

These change what the product does, so they are proposals. None affects Phases 1 or 2.

1. **Merge Incident Response and DevOps at the tool level.** Both read Kubernetes, CI, deployments,
   Prometheus and CloudWatch. Keep two agents if you want two entry points, but one set of adapters.
2. **Drop cost intelligence from version 1.** It needs billing access and weeks of history, and
   shares nothing with the rest.

## Kept, although it is a lot for one person

- **Row-level security.** It turns a forgotten `WHERE` into an empty result instead of a breach.
- **Approval bound to exact parameters.** Without it, approval is decoration.
- **Real databases in tests.** Mocks cannot show that isolation works.
- **Append-only audit.** Cheap now, impossible to add to history later.
