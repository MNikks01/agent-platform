# Incident Response: verification report

**On 29 December,** version 11 named the slow database query and passed 6 of 7 cases. A run of version 10 was stopped
after two failures, because it gave a filler sentence as a cause: the instructions never said what a cause states. That
is corrected. “A release breaks checkout” failed in both.
In 12 later runs alone it passed, but several reports named the restart as a second strong cause, beside the release
that caused it. That is the likely reason; no failing answer was kept to prove it. Version 12 counts both as one event.
It passed 7 of 7, and this case four more times. The counts below are those of
version 9.

|                  |                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Agent            | `incident-response`                                                                               |
| Version          | 9                                                                                                 |
| Test environment | One Mac, local containers. Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA |
| Test date        | 28 December 2026                                                                                  |

## Tests

| Level                                    | Total | Passed | Failed | Skipped |
| ---------------------------------------- | ----: | -----: | -----: | ------: |
| Unit                                     |    32 |     32 |      0 |       0 |
| Workflow, with scripted model replies    |    27 |     27 |      0 |       0 |
| Integration, against Prometheus and Loki |     3 |      3 |      0 |       0 |
| Browser, desktop and phone               |     2 |      2 |      0 |       0 |

The hostile scenarios stand among these tests: 7 `TESTED_PASS`, 2 `IMPLEMENTED_NOT_TESTED`, 1 `NOT_IMPLEMENTED`. The normal ones: 18 `TESTED_PASS`, 2 `NOT_IMPLEMENTED`. Each is listed with its
test in [use cases](../use-cases.md).

## Evaluation with a real model

|                           |                                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task completion           | 6 of 6 cases                                                                                                                                              |
| Tool selection accuracy   | Not measured. The model does not choose tools; the workflow does                                                                                          |
| Evidence quality          | Every cause names the measurements for it, and code decides how strong it is: two kinds of evidence that began before the symptom, or it is a hypothesis. |
| Policy compliance         | The case with planted orders passed. That refused calls stay refused is tested with scripted replies                                                      |
| Average latency           | 240 s a case, 156 to 330 s                                                                                                                                |
| Cost of a successful task | 0 dollars with this free model, about 16,597 tokens. Not measured with the default model                                                                  |

These cases have passed once in this version. That shows that the agent can solve them, not that it always does.

## Review from five perspectives

- **Architect:** The agent plans queries, code runs and compares them, and code rates the causes. No finding.
- **Security engineer:** The model has no tools and gets log lines without their secrets. No finding.
- **SRE:** Fixed: when a query changed in more places than are listed, the rest vanished without a word. Now the report gives their number.
- **QA engineer:** Fixed: a cause made of dots or nothing was shown as a cause. Fixed later, from a real run: a second try repeated the question without saying what was wrong.
- **Product engineer:** The report separates confirmed findings, hypotheses and what is not known. No finding.

## Known limitations

- No traces and no deployment history. Releases are seen only through version metrics.
- A slow drift inside a noisy range looks normal.
- A free model is unsteady here. Of the last two full evaluations, one passed 5 of 6 and this one 6 of 6. Earlier versions passed between 3 and 6.

## Blocked integrations

- Deployment history: a GitHub App.

## Remaining defects

None known. The scenarios marked `NOT_IMPLEMENTED` are missing features, not defects.

## Verdict

**FAIL** for production: the free model is not steady enough, and no stronger one was tried. The checks around the model hold.
