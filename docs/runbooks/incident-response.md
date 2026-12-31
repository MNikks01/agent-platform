# Runbook: Incident Response

Finds out what changed during an incident and what may have caused it, from metrics and logs. It recommends and
changes nothing. What is the same for all agents is in the [overview](README.md).

## Operate

Describe the symptom, when it began if you know, and how many minutes to look at. The same length of time before it
serves as comparison. After a fix, use the button for checking again on the report: it repeats the queries without a
model and says whether what changed is over.

**From alerts.** Under Settings, "Start from alerts" makes a key for your Prometheus Alertmanager and shows the
receiver to add there. Choose there which alerts it sends. One group of alerts is one incident: messages that repeat
join it, and it starts one run. The run looks at the hour that begins 30 minutes before the first alert. An incident
ends when Alertmanager says so, or after 24 hours without a word. Alerts start at most 10 runs an hour.

Read "strong" as "look here first", never as a proven cause.

## Integrations

Prometheus, Loki, or both. With only one, the report says what is missing. Kubernetes is optional: if what changed
belongs to the cluster, the agent asks DevOps once.

## Permissions

`execution:run` to start, `execution:read` to read reports. It only reads: `monitoring.overview`,
`monitoring.metric`, `monitoring.logs`, `monitoring.measure_again`, `monitoring.count_again`, `reports.read`,
`reports.recent`, `handoff.devops`. In Prometheus and Loki an account that can only read is enough.

## Configuration

An owner or admin connects both under Settings. If they are on an internal network, whoever runs the server lists it
in `INTEGRATION_NETWORKS`. Sign-in details need HTTPS, except on such a network.

## Common failures

| Code                                                                          | Meaning                                               | Do                                                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `NOTHING_READABLE`                                                            | Neither metrics nor logs could be read. It says why   | Look at the connections under Settings                                 |
| `NOT_CONNECTED`                                                               | The system was removed during the run                 | Connect it, start again                                                |
| `SIGN_IN_REJECTED`                                                            | The system refuses the account                        | Replace the connection with valid details                              |
| `ADDRESS_REFUSED`                                                             | An internal address, or sign-in details without HTTPS | Use HTTPS, or have the network allowed                                 |
| `CERTIFICATE_REJECTED`                                                        | The certificate is not trusted                        | Correct it, or give the certificate of your own authority with a token |
| `SYSTEM_FAILED`, `SYSTEM_UNREACHABLE`, `SYSTEM_UNAVAILABLE`, `SYSTEM_REFUSED` | The system is down, overloaded or refuses the query   | Check the system. During an incident it may be affected itself         |
| `ANSWER_TOO_LARGE`, `ANSWER_UNKNOWN`                                          | Too much data, or not the system expected             | Look at fewer minutes; check the address                               |
| `NOT_REPEATABLE`, `NOTHING_TO_REPEAT`                                         | The earlier report cannot be checked again            | Start a new investigation                                              |

## Troubleshooting

- **Nothing changed, says the report:** the incident may have begun before the time compared with. Give an earlier
  start, or a longer time.
- **An alert started no run:** Settings give the reason next to the incident. If the incident is not listed at all,
  look into the log of Alertmanager. 401 means that the key is not the present one, 413 that a message is larger than
  256 KB, so group alerts more finely.
- **"Monitoring stopped":** every series ends early. Repair monitoring first; the report cannot see the rest.
- **Checking again says "unclear":** measurements are missing or old. Wait some minutes and check again.

## Recovery

It only reads, so starting again is always safe. If the platform is down during an incident, use Prometheus and Loki
directly. Nothing in them depends on the platform.

## Known limitations

It sees only what is measured: no traces and no deployments yet, which every report says. A slow drift inside a noisy
range and trouble from before the time compared with look normal. Long log queries are sampled.

## Monitoring

Settings show since when Prometheus and Loki answer. Look there regularly, because a broken connection is otherwise
noticed only in the next incident.

## Escalation

The agent advises whoever handles the incident and replaces neither them nor your on-call process. If a report names
no cause within the first run, go on by hand. Faults of the platform as in the [overview](README.md#escalation).
