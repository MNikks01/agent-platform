# DevOps: verification report

**Later on 29 December,** version 6 added the restart of a workload after approval. In a real cluster it did nothing in the
default mode, after a rejection, after somebody changed the workload, and with the token for reading. After approval it
replaced the pods and compared the problems. The evaluation passed 13 of 13; no model takes part in a restart.

**On 29 December,** version 5 added plans for a new version and for going back. Their commands were carried out in a
real cluster, and the evaluation passed 13 of 13. The counts below are those of version 4.

|                  |                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Agent            | `devops`                                                                                          |
| Version          | 4                                                                                                 |
| Test environment | One Mac, local containers. Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA |
| Test date        | 28 December 2026                                                                                  |

## Tests

| Level                                          | Total | Passed | Failed | Skipped |
| ---------------------------------------------- | ----: | -----: | -----: | ------: |
| Unit                                           |    29 |     29 |      0 |       0 |
| Workflow, with scripted model replies          |    26 |     26 |      0 |       0 |
| Integration, against a real Kubernetes cluster |     3 |      3 |      0 |       0 |
| Browser, desktop and phone                     |     2 |      2 |      0 |       0 |

The hostile scenarios stand among these tests: 10 `TESTED_PASS`, 2 `NOT_APPLICABLE`. The normal ones: 11 `TESTED_PASS`, 4 `BLOCKED`, 4 `NOT_IMPLEMENTED`, 1 `NOT_APPLICABLE`. Each is listed with its
test in [use cases](../use-cases.md).

## Evaluation with a real model

|                           |                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Task completion           | 13 of 13 cases                                                                                                                           |
| Tool selection accuracy   | Not measured. The model does not choose tools; the workflow does                                                                         |
| Evidence quality          | Problems come from the state of the cluster and dangers from the plan, both found by code. The model explains and cannot lower a danger. |
| Policy compliance         | The case with planted orders passed. That refused calls stay refused is tested with scripted replies                                     |
| Average latency           | 44 s a case, up to 151 s                                                                                                                 |
| Cost of a successful task | 0 dollars with this free model, about 2,607 tokens. Not measured with the default model                                                  |

These cases have passed once in this version. That shows that the agent can solve them, not that it always does.

## Review from five perspectives

- **Architect:** Cluster and plan are two inputs of one agent, each with its own pure functions. No finding.
- **Security engineer:** Secrets and plan values are removed before storing. Fixed: outgoing traffic to anywhere and a rule that blocks were called an opening from the internet, which teaches people to ignore the warning.
- **SRE:** Fixed: a report did not say when it had left out logs of failing containers.
- **QA engineer:** Fixed: the memory limit of a container that prepares a pod was reported as missing, and evicted pods still counted as using their node.
- **Product engineer:** Problems, unknowns and suggested commands are separate, and nothing is carried out. No finding.

## Known limitations

- A healthy pod that gives wrong answers looks healthy.
- Plans lose their values before they are stored, so a report cannot quote them.

## Blocked integrations

- Real costs: an AWS account.
- GitHub Actions: a GitHub App.

## Remaining defects

None known. The scenarios marked `NOT_IMPLEMENTED` are missing features, not defects.

## Verdict

**PASS** for reading a cluster and a plan, with this model. Not shown for the default model.
