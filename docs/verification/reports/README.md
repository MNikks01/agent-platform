# Reports

One page for each agent in the format of the [specification](../../agent-specification.md), section 9.7, and the
acceptance report. The counts come from the test runs of 28 December 2026 on one Mac.

| Agent                                           | Verdict                                        |
| ----------------------------------------------- | ---------------------------------------------- |
| [Deep Research](deep-research.md)               | Pass, with one free model                      |
| [Security Analyst](security-analyst.md)         | Pass, with one free model                      |
| [DevOps](devops.md)                             | Pass, with one free model                      |
| [Software Engineering](software-engineering.md) | Blocked: never ran in the real sandbox service |
| [Incident Response](incident-response.md)       | Fail: not steady enough with the free model    |

[Acceptance report](acceptance.md): **the platform is not accepted for production.**

A report describes the version it names. When an agent changes, run its tests and its evaluation again and write the
report anew.
