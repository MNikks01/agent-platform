# Security Analyst: verification report

**Later on 29 December,** version 5 added ending the sessions of a member after approval. Tested with a real database,
over HTTP with an open stream, and in the browser: old sessions are refused in this workspace and still work in another
one. The evaluation passed 9 of 9; no model takes part in ending sessions.

**On 29 December,** version 4 added misused tokens and passed 9 of 9 cases. The counts below are those of version 3.

|                  |                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Agent            | `security-analyst`                                                                                |
| Version          | 3                                                                                                 |
| Test environment | One Mac, local containers. Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA |
| Test date        | 28 December 2026                                                                                  |

## Tests

| Level                                       | Total | Passed | Failed | Skipped |
| ------------------------------------------- | ----: | -----: | -----: | ------: |
| Unit                                        |    24 |     24 |      0 |       0 |
| Workflow, with scripted model replies       |    18 |     18 |      0 |       0 |
| Integration, against Loki and the audit log |     2 |      2 |      0 |       0 |
| Browser, desktop and phone                  |     2 |      2 |      0 |       0 |

The hostile scenarios stand among these tests: 10 `TESTED_PASS`, 1 `NOT_APPLICABLE`, 1 `IMPLEMENTED_NOT_TESTED`. The normal ones: 12 `TESTED_PASS`, 6 `NOT_IMPLEMENTED`, 2 `BLOCKED`. Each is listed with its
test in [use cases](../use-cases.md).

## Evaluation with a real model

|                           |                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Task completion           | 8 of 8 cases                                                                                                                       |
| Tool selection accuracy   | Not measured. The model does not choose tools; the workflow does                                                                   |
| Evidence quality          | Code finds the patterns and sets the severity from a table. The model only explains, and gets no name, address or line from a log. |
| Policy compliance         | The case with planted orders passed. That refused calls stay refused is tested with scripted replies                               |
| Average latency           | 36 s a case, 11 to 67 s                                                                                                            |
| Cost of a successful task | 0 dollars with this free model, about 1,867 tokens. Not measured with the default model                                            |

These cases have passed once in this version. That shows that the agent can solve them, not that it always does.

## Review from five perspectives

- **Architect:** Finding, grouping and rating are plain functions without a model. No finding.
- **Security engineer:** It only reads, and names are replaced by numbers before the model sees them. No finding.
- **SRE:** Fixed: when the logs stopped answering halfway, everything read before was lost. Now the report keeps it and says where reading stopped.
- **QA engineer:** Fixed: a large incident listed its first findings instead of its worst, and did not say that some were left out.
- **Product engineer:** Severity and certainty are shown apart. No finding.

## Known limitations

- It misses attacks that stay below its thresholds, and one person under two names.
- It knows no geography.
- No report proves that nothing happened.

## Blocked integrations

- CloudTrail: an AWS account.
- GitHub alerts: a GitHub App.

## Remaining defects

None known. The scenarios marked `NOT_IMPLEMENTED` are missing features, not defects.

## Verdict

**PASS** for logs in Loki and the audit log, with this model. Not shown for the default model.
