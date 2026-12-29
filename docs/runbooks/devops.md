# Runbook: DevOps

Reads a Kubernetes cluster and rates a Terraform plan. After approval it can restart one workload, and nothing else. What is the same for all agents is in the
[overview](README.md).

## Operate

Give a namespace to look at, a Terraform plan as JSON, or both. The form shows
the command that prints the plan. With a deployment such as `shop/web` it also plans the way back to the revision
before, or the way to a new image. A person carries the commands out. After a fix, use
the button "Check which are gone" on the report: it compares the problems of the same namespace.

**Restart.** Name the workload, such as `deployment/shop/web`, and nothing else. The run checks it and waits for an
owner or admin to approve. Then it restarts the workload, follows the new pods for up to 4 minutes and says which
problems are gone. The approval is void if somebody changes the workload in between. No model is used.

## Integrations

Kubernetes, optional if a plan is given. A plan needs no connection. A restart needs both connections, "Kubernetes" and
"Kubernetes restarts", with the same address.

## Permissions

`execution:run` to start, `execution:read` to read reports. It reads with `cluster.connected`,
`cluster.inspect`, `cluster.check_restart`, `cluster.follow_restart` and `reports.read`. Only `cluster.restart` changes
something. It needs the mode Controlled and an approval each time. In the cluster, use a service account with the role `view`, which cannot read
secrets. The agent never asks for secrets or config maps.

## Configuration

An owner or admin connects the cluster under Settings: its address, the token of the service account, and usually the
certificate of its authority. An internal address has to be listed in `INTEGRATION_NETWORKS` by whoever runs the
server.

**For restarts,** make an account of its own and paste its token under "Kubernetes restarts":

```bash
kubectl create serviceaccount agent-restarts -n default
kubectl create clusterrole agent-restarts --verb=get,patch --resource=deployments.apps,statefulsets.apps,daemonsets.apps
kubectl create clusterrolebinding agent-restarts --clusterrole=agent-restarts --serviceaccount=default:agent-restarts
kubectl create token agent-restarts -n default --duration=720h
```

With a role and a role binding in single namespaces it can restart only what is there. Then set the mode of DevOps to
Controlled on its page. Consider requiring a second person for approvals under Settings.

## Common failures

| Code                                                                                              | Meaning                                                         | Do                                                               |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| `NOTHING_TO_REVIEW`                                                                               | No cluster is connected and no plan was given                   | Connect one, or give a plan                                      |
| `NOTHING_TO_COMPARE`, `NOT_REPEATABLE`                                                            | The earlier run did not look at a cluster                       | Start a new run                                                  |
| `DEPLOYMENT_NOT_FOUND`                                                                            | No such deployment, or it could not be read                     | Check the name, written as `namespace/name`                      |
| `NOT_CONNECTED`                                                                                   | No connection for restarts                                      | Add "Kubernetes restarts" under Settings                         |
| `OTHER_CLUSTER`, `SAME_CREDENTIAL`                                                                | The two connections have different addresses, or the same token | Give both the same address, and restarts an account of its own   |
| `WORKLOAD_NOT_FOUND`                                                                              | No such workload                                                | Write `deployment/namespace/name`                                |
| `WORKLOAD_CHANGED`, `CONFLICT`                                                                    | Somebody changed the workload after it was checked              | Nothing was done. Ask again                                      |
| `ANSWER_UNKNOWN`                                                                                  | The answer is not one of Kubernetes                             | Check the address                                                |
| `NOT_PERMITTED`                                                                                   | The account may not read a kind of object                       | Give it the role `view`. The run goes on and names the gap       |
| `SIGN_IN_REJECTED`                                                                                | The token has expired or is wrong                               | Make a new token and replace the connection                      |
| `ADDRESS_REFUSED`, `CERTIFICATE_REJECTED`                                                         | The address or certificate is not accepted                      | As for [Incident Response](incident-response.md#common-failures) |
| `SYSTEM_FAILED`, `SYSTEM_UNREACHABLE`, `SYSTEM_UNAVAILABLE`, `SYSTEM_REFUSED`, `ANSWER_TOO_LARGE` | The API server is down or refuses, or the answer is too large   | Check the cluster; look at one namespace                         |

## Troubleshooting

- **`TOOL_OUTCOME_UNKNOWN` for a restart:** the connection broke, and the cluster did not show the restart. Look at the
  workload with `kubectl rollout status` before you start another run.
- **A problem is no longer found after a fix, but the report warns:** part of the cluster could not be read, so it may
  only be hidden. Correct the rights and check again.
- **A plan is not accepted:** it has to be the JSON form, not the text that `terraform plan` prints.
- **A change is rated lower than you expect:** resource types of unknown providers count as ordinary. Deleting is
  always critical.

## Recovery

Starting again is always safe: a restart waits for a new approval each time. A restart cannot be undone. Apply plans and fixes by your own process. The report is advice.

## Known limitations

It sees what Kubernetes reports. A healthy pod that gives wrong answers looks healthy. Real costs and GitHub Actions
are not connected. A plan loses its values before it is stored, so the report cannot quote them.

## Monitoring

Settings show since when the cluster answers. Tokens expire, and that shows there first.

## Escalation

`broken` workloads in production: whoever is on call for that service. A critical change in a plan: a second person
reads the plan itself before anyone applies it. Faults of the platform as in the
[overview](README.md#escalation).
