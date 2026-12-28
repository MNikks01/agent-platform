# Acceptance report

Of 28 December 2026, against the ten gates of the [specification](../../agent-specification.md), section 11.
**The platform is not accepted for production.** Three gates are met, seven are open.

| Gate                              | Result | Evidence, or what is missing                                                                                                                                                                   |
| --------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Functional correctness          | Open   | 121 of 172 scenarios have a test that passes. None fails. The others are listed with their reason in [use cases](../use-cases.md)                                                              |
| 2 Authorization and security      | Open   | Rights, tenants, approvals, limits and hostile content are tested by trying to break them: [general requirements](../requirements.md). The attacks on the sandbox ran only in local containers |
| 3 Reliability                     | Open   | Killed workers, lost jobs, providers that are down, repeated and cancelled runs are tested. Nothing has run on a real server                                                                   |
| 4 Agent quality                   | Open   | All five agents passed their last full evaluation with one free model. Incident Response does not pass every time. The default model has never been tried                                      |
| 5 Cross-agent safety              | Met    | Handoffs keep rights, depth, number, time and budget, and circles are refused: `handoffs.test.ts`                                                                                              |
| 6 Performance                     | Open   | The targets were met on one Mac: [load tests](../../load-tests.md). A real server may differ                                                                                                   |
| 7 Observability                   | Met    | Every run keeps its steps, tool calls, refusals, model, tokens and cost, with traces and metrics: `executions.test.ts`                                                                         |
| 8 User experience                 | Open   | Every screen works by keyboard, on a phone and with automatic accessibility checks. Nobody has tried a screen reader, and nobody but the authors has used it                                   |
| 9 Operational readiness           | Open   | Deployment, return to the old version, backup and recovery are rehearsed in CI. There is no server, no copy of backups elsewhere and no bucket for the audit log                               |
| 10 Documentation and traceability | Met    | Every requirement and scenario names its test, and a test checks those names. Each agent has a runbook                                                                                         |

## What would change the result

1. Credit for a stronger model: gate 4, and the open part of gate 1 for reviews of code.
2. A key and 5 dollars for the sandbox service: gate 2.
3. A server, a domain and a storage bucket: gates 3, 6 and 9.
4. One hour with a screen reader, and two or three people who try it: gate 8.
5. A GitHub App and an AWS account: the scenarios of gate 1 that are blocked.
