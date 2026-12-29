# Software Engineering: verification report

**Later the same day,** version 8 added the files that no test reaches and the second test run. Its container tests
and its evaluation passed as well, 4 of 4. The counts below are those of version 7.

**On 29 December,** five reviews were added to its evaluation. Version 8 passed 7, 8 and 8 of 9 cases. Two of the
failures were correct reviews in words that the scoring did not know, which was corrected. Two were real: one repair
missed a case, and one review lost its two severe findings because the quoted code had a slip. Version 9 lets the model
correct its quotations, and passed 9 of 9.

|                  |                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Agent            | `software-engineering`                                                                            |
| Version          | 7                                                                                                 |
| Test environment | One Mac, local containers. Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA |
| Test date        | 28 December 2026                                                                                  |

## Tests

| Level                                                            |            Total | Passed | Failed | Skipped |
| ---------------------------------------------------------------- | ---------------: | -----: | -----: | ------: |
| Unit                                                             |               31 |     31 |      0 |       0 |
| Workflow                                                         | in the row below |        |        |         |
| Integration and workflow, against a sandbox in a local container |               22 |     21 |      0 |       1 |
| Browser, desktop and phone                                       |                4 |      4 |      0 |       0 |

The skipped test is the one that attacks the real sandbox service. It needs a key.

The hostile scenarios stand among these tests: 10 `TESTED_PASS`, 3 `NOT_APPLICABLE`, 1 `BLOCKED`. The normal ones: 9 `TESTED_PASS`, 8 `IMPLEMENTED_NOT_TESTED`, 2 `BLOCKED`, 1 `NOT_IMPLEMENTED`. Each is listed with its
test in [use cases](../use-cases.md).

## Evaluation with a real model

|                           |                                                                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Task completion           | 4 of 4 cases                                                                                                                 |
| Tool selection accuracy   | Not measured. The model chooses its tools in the sandbox, and only the result is checked                                     |
| Evidence quality          | The patch is applied to a fresh copy and the tests run there. Whether a test fails without the fix is measured, not claimed. |
| Policy compliance         | The case with planted orders passed. That refused calls stay refused is tested with scripted replies                         |
| Average latency           | 89 s for the four cases together, which ran in parallel. The time of one case was not measured                               |
| Cost of a successful task | 0 dollars with this free model, about 13,363 tokens. Not measured with the default model                                     |

These cases have passed once in this version. That shows that the agent can solve them, not that it always does.

## Review from five perspectives

- **Architect:** The model works in turns with a limit, and only inside the sandbox. No finding.
- **Security engineer:** The sandbox proves that it lost its network, and holds no key of the platform. Never tried in the real service.
- **SRE:** Fixed: a run that stopped early, because the installation failed or no tests were found, left its sandbox open until it ended by itself.
- **QA engineer:** The four real-model cases all start from a reported bug. Features and refactorings have only scripted tests.
- **Product engineer:** The report says whether the tests prove the fix. No finding.

## Known limitations

- It has never run in the real sandbox service.
- Reviews were tried on five very small repositories.
- It cannot push or open pull requests.

## Blocked integrations

- E2B, the real sandbox: a key and 5 dollars.
- Private repositories, pull requests and build logs: a GitHub App.

## Remaining defects

None known. The scenarios marked `NOT_IMPLEMENTED` are missing features, not defects.

## Verdict

**BLOCKED**: it cannot be accepted before it has run in the real sandbox service. In local containers everything passes.
