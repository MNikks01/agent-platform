# Runbook: Supervisor

Splits a larger task over up to three other agents, one after another, and puts their reports together.
What is the same for all agents is in the [overview](README.md).

## Operate

Describe the task with every address it is about, such as the repository. If something important is missing, the run
ends with questions and has started nothing. Start again with the answers in the task.

The report links every run behind it. Read those before you act, because the joint report leaves things out. "Where
the reports differ" is not settled by the agent.

## Integrations

None of its own. Each agent it asks needs what its own runbook says. An agent without its connection fails its part,
and the report says so.

## Permissions

`execution:run` to start, `execution:read` to read reports. Its only tools ask other agents:
`handoff.deep-research`, `handoff.software-engineering`, `handoff.incident-response`, `handoff.devops`,
`handoff.architecture-review`. Each part is an ordinary run in the name of the person who started the first one, with
that person's rights, and in no freer mode than the supervisor's own.

Security Analyst is not among them. Its results are only for some roles, and everyone who can read runs could read
them in the joint report.

Deep Research sends what it is asked to a web search. So its part never gets the report of another part: a plan that
wants this is refused. It also works before the parts that read private data,
and the runtime refuses it afterwards (`PRIVATE_DATA`). To look up what an incident found, start Deep Research yourself and
choose the words.

## Configuration

Model and limits: the agent's settings. The model of the supervisor is also used for every part. The limits in tokens
and dollars cover all parts together, so set one in dollars first. At most three parts, one at a time.

## Common failures

| Code                                                                                          | Meaning                                                                          | Do                                                               |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `PLAN_INVALID`                                                                                | Three plans in a row could not be carried out. The message names the first fault | Say more precisely what you want, or start the agents one by one |
| `AGENT_OFF`, `PERMISSION_DENIED`                                                              | An agent is turned off, or the person may not use it. The run goes on without it | Turn it on, or ask someone who may                               |
| `HANDOFF_LIMIT`                                                                               | Nothing is left of the limit in tokens or dollars. The run goes on               | Raise the limit, or split the task                               |
| `AGENT_UNKNOWN`, `CIRCULAR_HANDOFF`, `HANDOFF_TOO_DEEP`, `DUPLICATE_HANDOFF`, `INVALID_INPUT` | The runtime refused a part. The run goes on without it                           | Nothing. If it repeats, start that agent yourself                |

## Troubleshooting

- **A part was left out:** it needed the report of another part, which failed. Open that run first.
- **It asks instead of working:** an address or a time is missing in the task.
- **It takes long:** open the run that is working now. Waiting for a worker counts towards the time of a part.

## Recovery

It changes nothing itself, and a crash repeats no part that has ended. Cancelling it cancels the part that is running.
Reports that are finished stay.

## Known limitations

It works one step at a time and cannot change its plan when a report brings a surprise. Code puts in the
passages of each finding, but does not check whether they support it. A weaker model can fail three times to write a plan in the form asked for; the run then ends with `PLAN_INVALID` before
anything was started. It has been tried with scripted replies on the real runtime,
and with a real model only on six written cases, with written reports in place of the other agents.

## Monitoring

Under Performance: its cost for a finished run holds only its own calls. The parts are counted with their agents.

## Escalation

Whoever is responsible for the agent whose part failed. Everything else as in the [overview](README.md#escalation).
