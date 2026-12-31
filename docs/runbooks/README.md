# Runbooks

One for each agent: [Deep Research](deep-research.md), [Software Engineering](software-engineering.md),
[Incident Response](incident-response.md), [Security Analyst](security-analyst.md), [DevOps](devops.md),
[Architecture Review](architecture-review.md) and [Supervisor](supervisor.md).
This page holds what is the same for all of them. The server itself is covered in
[deployment](../deployment.md). A test keeps the tools and error codes here in step with the code.

## Operate

- **Start:** Agents, choose one, fill in the form, start. The run page shows each step while it happens.
- **Stop:** the button on the run page. A run stops within seconds.
- **Turn off:** Agents, the agent, its settings. Owners and admins can also choose the mode, the model, and lower
  limits for tokens, minutes and dollars. A stricter mode applies to running work at once.

| Mode in the settings | What the agent may do                                                  |
| -------------------- | ---------------------------------------------------------------------- |
| `RESTRICTED`         | Read only, and only what carries little risk                           |
| `ADVISORY`           | Read and recommend                                                     |
| `ASSISTED`           | Also work in a throw-away copy, such as a sandbox. The default         |
| `CONTROLLED`         | Also change things outside, each time only after a person has approved |

Two agents have a tool that changes something: DevOps can restart a workload, and the Security Analyst can end the
sessions of a member. For the others `CONTROLLED` adds nothing yet.

## Permissions

Owners, admins, engineers and security analysts can start runs. Viewers can only read. Only owners and admins
can connect systems, change settings of agents and decide approvals. The server checks this for every call.

## Failures that every agent can have

The run page shows the code and a sentence.

| Code                                          | Meaning                                                                                                                     | Do                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `MODEL_UNAVAILABLE`                           | No key for the provider of this model                                                                                       | Choose another model, or set the key and deploy the same version                           |
| `MODEL_PRICE_UNKNOWN`                         | No budget could limit this model                                                                                            | Choose another model, or add its price to `MODEL_PRICES` and deploy the same version       |
| `MODEL_KEY_REJECTED`                          | The provider refuses the key                                                                                                | Replace the key                                                                            |
| `MODEL_NO_ANSWER`                             | The provider fell silent, or its answer could not be read. It may have charged for the call, so the costs count an estimate | Look at the provider's status page, then start the run again                               |
| `MODEL_NO_CREDIT`                             | The account at the provider is empty                                                                                        | Add credit, or choose another model                                                        |
| `MODEL_FAILED`                                | The provider did not answer after several tries                                                                             | Look at the speed and errors of models under Performance. Start again later                |
| `MODEL_OUTPUT_INVALID`                        | The model did not keep to the form asked for                                                                                | Start again. If it repeats, choose a stronger model                                        |
| `BUDGET_REACHED`                              | The workspace's budget for the month is used up                                                                             | Raise it under Settings, or wait for the first of the month, UTC                           |
| `COST_LIMIT`, `TOKEN_LIMIT`                   | The limit of one run is reached                                                                                             | Ask for less in one run, or raise the limit in the agent's settings, up to the agent's own |
| `STEP_LIMIT`, `TOOL_CALL_LIMIT`, `TIME_LIMIT` | The run took too many steps, calls or minutes                                                                               | Ask for less in one run                                                                    |
| `STATE_LIMIT`                                 | The run collected more than it can keep                                                                                     | Ask for less in one run                                                                    |
| `AGENT_VERSION_CHANGED`                       | A new version was deployed during the run                                                                                   | Start again                                                                                |
| `TOOL_OUTCOME_UNKNOWN`                        | A worker died during a call that must not run twice                                                                         | Check outside what happened, then decide whether to start again                            |
| `WORKER_LOST`                                 | One step was interrupted five times                                                                                         | Read the worker's log. For example, it may have run out of memory                          |
| `STEP_NOT_REPEATABLE`, `INTERNAL`             | A fault in the platform                                                                                                     | Escalate with the id of the run                                                            |
| `MODE_FORBIDS`, `PERMISSION_DENIED`           | The mode or the person's role does not allow a tool                                                                         | Change the mode, or have somebody with the right start the run                             |

## Recovery

- A worker that dies loses nothing: another takes its runs after about 30 seconds and goes on from the last
  finished step.
- A run that failed stays as it is, for the record. Start a new one with the same input.
- To go back to the version from before an update, see [update and go back](../deployment.md#update-and-go-back).

## Monitoring

- **Performance:** failures by reason, times, waiting runs, workers, tools, models, cost. It has a filter by agent.
- **Settings:** since when each connected system works or fails.
- **Feedback:** what people say about reports, by version.
- **Test results:** how the agent did on invented cases, by version of its prompts.
- **Audit log:** who started, stopped, approved or changed what.
- **The server:** `platform.sh check` runs every five minutes, and reports trouble to `ALERT_URL` if that is set.

## Escalation

1. The person who started the run reads the code and the sentence on the run page.
2. An owner or admin of the workspace: connections, settings, budget, approvals.
3. Whoever runs the server: keys, workers, logs, updates.
4. A fault in the platform: an issue in the repository with the id of the run, the agent's version and the code. No
   report, log line or secret belongs in a public issue. A security problem goes the way that
   [SECURITY.md](../../SECURITY.md) describes, never into an issue.
