# Runbook: DevOps

Reads a Kubernetes cluster and rates a Terraform plan. It applies nothing. What is the same for all agents is in the
[overview](README.md).

## Operate

Give a namespace to look at, a Terraform plan as JSON, or both. The form shows
the command that prints the plan. With a deployment such as `shop/web` it also plans the way back to the revision
before, or the way to a new image. A person carries the commands out. After a fix, use
the button "Check which are gone" on the report: it compares the problems of the same namespace.

## Integrations

Kubernetes, optional if a plan is given. A plan needs no connection.

## Permissions

`execution:run` to start, `execution:read` to read reports. It only reads, with `cluster.connected`,
`cluster.inspect` and `reports.read`. In the cluster, use a service account with the role `view`, which cannot read
secrets. The agent never asks for secrets or config maps.

## Configuration

An owner or admin connects the cluster under Settings: its address, the token of the service account, and usually the
certificate of its authority. An internal address has to be listed in `INTEGRATION_NETWORKS` by whoever runs the
server.

## Common failures

| Code                                                                                              | Meaning                                                       | Do                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| `NOTHING_TO_REVIEW`                                                                               | No cluster is connected and no plan was given                 | Connect one, or give a plan                                      |
| `NOTHING_TO_COMPARE`, `NOT_REPEATABLE`                                                            | The earlier run did not look at a cluster                     | Start a new run                                                  |
| `DEPLOYMENT_NOT_FOUND`                                                                            | No such deployment, or it could not be read                   | Check the name, written as `namespace/name`                      |
| `NOT_PERMITTED`                                                                                   | The account may not read a kind of object                     | Give it the role `view`. The run goes on and names the gap       |
| `SIGN_IN_REJECTED`                                                                                | The token has expired or is wrong                             | Make a new token and replace the connection                      |
| `ADDRESS_REFUSED`, `CERTIFICATE_REJECTED`                                                         | The address or certificate is not accepted                    | As for [Incident Response](incident-response.md#common-failures) |
| `SYSTEM_FAILED`, `SYSTEM_UNREACHABLE`, `SYSTEM_UNAVAILABLE`, `SYSTEM_REFUSED`, `ANSWER_TOO_LARGE` | The API server is down or refuses, or the answer is too large | Check the cluster; look at one namespace                         |

## Troubleshooting

- **A problem is no longer found after a fix, but the report warns:** part of the cluster could not be read, so it may
  only be hidden. Correct the rights and check again.
- **A plan is not accepted:** it has to be the JSON form, not the text that `terraform plan` prints.
- **A change is rated lower than you expect:** resource types of unknown providers count as ordinary. Deleting is
  always critical.

## Recovery

It only reads, so starting again is always safe. Apply plans and fixes by your own process. The report is advice.

## Known limitations

It sees what Kubernetes reports. A healthy pod that gives wrong answers looks healthy. Real costs and GitHub Actions
are not connected. A plan loses its values before it is stored, so the report cannot quote them.

## Monitoring

Settings show since when the cluster answers. Tokens expire, and that shows there first.

## Escalation

`broken` workloads in production: whoever is on call for that service. A critical change in a plan: a second person
reads the plan itself before anyone applies it. Faults of the platform as in the
[overview](README.md#escalation).
