# Runbook: Security Analyst

Looks for eight known patterns in sign-in and access logs and in the workspace's audit log, and joins them into
incidents. For defence only. After approval it can end the sessions of one member in this workspace, and nothing else. What is the same for all agents is in the
[overview](README.md).

## Operate

Choose how many hours to examine, and how important the systems are. At least a day before that serves as comparison.
There is no schedule, so somebody has to start it regularly.

Severity comes from points for patterns and not from the model. How good the evidence is stands apart from it.

**End sessions.** Give the email of a member. Nothing is examined then. An owner or admin approves, and every session
the member has now stops working for this workspace. The run then checks that none of them still gets in. They can sign
in again, and their account and other workspaces are not touched. If the account was taken over, they have to change
their password, which ends every session everywhere. To keep somebody out, remove them under Members. No model is used.

## Integrations

Loki for sign-in and access logs. The workspace's own audit log needs no connection. If Loki is missing, only the
audit log is examined, and the report says so.

## Permissions

`execution:run` and `audit:read`: owners, admins and security analysts. For everybody else its runs do not seem to
exist. It reads with `security.scan`, `reviews.recent` and `sessions.find`. Only `sessions.end` changes something. It
needs the mode Controlled and an approval each time, and only an owner may start it for an owner.

## Configuration

An owner or admin connects Loki under Settings, with an account that can only read. Lines of OpenSSH and sudo, and
JSON or `key=value` lines with common field names, are understood.

## Common failures

| Code                                                                                              | Meaning                                                  | Do                                                               |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| `NOTHING_READABLE`                                                                                | No source could be read. It says why                     | Look at the connection under Settings                            |
| `SIGN_IN_REJECTED`, `ADDRESS_REFUSED`, `CERTIFICATE_REJECTED`                                     | Loki cannot be used with these details                   | As for [Incident Response](incident-response.md#common-failures) |
| `SYSTEM_FAILED`, `SYSTEM_UNREACHABLE`, `SYSTEM_UNAVAILABLE`, `SYSTEM_REFUSED`, `ANSWER_TOO_LARGE` | Loki is down, or the time holds too much                 | Check Loki; examine fewer hours                                  |
| `MEMBER_NOT_FOUND`                                                                                | Nobody with this email is a member                       | Look at the address under Members                                |
| `OWNER_PROTECTED`                                                                                 | The sessions of an owner were asked for by somebody else | Have an owner start the run                                      |

## Troubleshooting

- **No finding:** look at how many lines were understood. If it is few, the log format is not known to the agent, and
  "nothing found" means little.
- **A known person appears as a finding:** travel and new networks look like a stolen account. Ask the person by a way
  that does not depend on the account.
- **An incident is linked to earlier ones:** they share a name or an address. That proves no connection.

## Recovery

Starting again is always safe: ending sessions waits for a new approval each time, and nobody loses more than a sign-in. If the workspace erases old runs, their reports go too.
Export what you need as evidence before that.

## Known limitations

It does not see attacks slower than its thresholds, ones that began before the time compared with, or one person under
two names. It knows no geography. CloudTrail and GitHub alerts are not connected. No report proves that nothing
happened.

## Monitoring

Settings show since when Loki answers. Under Runs, filter by this agent to see whether it is started as often as
intended.

## Escalation

High or critical: the person responsible for security at once, by your own process for security incidents. Contain by
hand, such as ending sessions and replacing keys, because the agent cannot. If the platform itself is affected, use
"Check the log" on the audit log page and the [verification from outside](../deployment.md#audit-log).
