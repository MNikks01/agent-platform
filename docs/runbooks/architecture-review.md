# Runbook: Architecture Review

Shows how a repository is built, what in its design will cause trouble, and which decisions are open. It only reads.
What is the same for all agents is in the [overview](README.md).

## Operate

Give the address of a repository, and a branch or commit if it is not the default one. Say what matters to you,
such as the load you expect. Without that the agent judges the system for the size it seems to have.

Read the report in two parts. The structure was counted by code. The findings are the judgement of a model: every
passage quoted was found in its file, but whether it matters is for you to decide.

## Integrations

- **A sandbox service:** E2B, the same as for Software Engineering. Required.
- **Git repositories on github.com.** Public ones need nothing. For private ones
  [connect a GitHub App](software-engineering.md#private-repositories).

## Permissions

`execution:run` to start, `execution:read` to read reports. All tools only read a copy in the sandbox:
`repository.open`, `repository.isolate`, `repository.structure`, `repository.search`, `repository.read`,
`repository.locate`, `repository.close`. Nothing of the repository is installed or run, so it also works in the
strictest mode.

## Configuration

`E2B_API_KEY`, or `VERCEL_SANDBOX_TOKEN` with `VERCEL_SANDBOX_TEAM_ID` and `VERCEL_SANDBOX_PROJECT_ID`, in the worker's `.env`. Model and limits: the agent's settings. A run can take up to 30 minutes and a
million tokens, so set a limit in dollars first.

## Common failures

| Code                                    | Meaning                                                    | Do                                                                  |
| --------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `NOT_CONFIGURED`                        | No key for the sandbox service                             | Set up a sandbox service, deploy the same version                   |
| `SANDBOX_KEY_REJECTED`, `SANDBOX_LIMIT` | The service refuses the key, or the plan has no room       | Replace the key; wait for other runs, or change the plan            |
| `SANDBOX_GONE`                          | The sandbox ended before the run did                       | Start again                                                         |
| `NETWORK_STILL_OPEN`                    | The sandbox could still reach the internet. It was removed | **Turn the agent off** and escalate. Do not start again             |
| `REPOSITORY_FAILED`                     | The repository, branch or commit cannot be read            | Check the address. A private one must be selected in the GitHub App |
| `STRUCTURE_FAILED`                      | The imports could not be listed                            | Start again. If it repeats, report it with the address              |
| `SEARCH_FAILED`                         | A search of the model did not fit. The run goes on         | Nothing                                                             |

## Troubleshooting

- **Few or no components:** the repository is written in a language that is not measured. The report names it.
- **A circle that seems wrong:** an import counts unless its line says that it is for types only.
- **The run ends without a judgement:** the model used up its turns. Say in "What matters to you" where to look.

## Recovery

It changes nothing, so starting again is always safe. A run that ends early leaves its sandbox to end by itself within
an hour.

## Known limitations

It has not yet run in the real sandbox service, only in local containers. Imports are read line by line, only in
TypeScript, JavaScript and Python, and paths renamed in a compiler setting are not followed, except `@/` and `~/`.
It measures no speed and sees no traffic, so what it says about load is a conclusion from the code.

## Monitoring

Under Performance: the share of runs that reach their limits, and the cost for a finished run.

## Escalation

`NETWORK_STILL_OPEN`: treat it as a security incident, turn the agent off, and tell whoever runs the server at once.
Everything else as in the [overview](README.md#escalation).
