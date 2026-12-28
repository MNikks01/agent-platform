# Deep Research: verification report

|                  |                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Agent            | `deep-research`                                                                                   |
| Version          | 7                                                                                                 |
| Test environment | One Mac, local containers. Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`, free at NVIDIA |
| Test date        | 28 December 2026                                                                                  |

## Tests

| Level                                                     | Total | Passed | Failed | Skipped |
| --------------------------------------------------------- | ----: | -----: | -----: | ------: |
| Unit                                                      |    58 |     58 |      0 |       0 |
| Workflow, with scripted model replies                     |    13 |     13 |      0 |       0 |
| Integration, against a real database, with invented pages |     2 |      2 |      0 |       0 |
| Browser, desktop and phone                                |     2 |      2 |      0 |       0 |

The hostile scenarios stand among these tests: 11 `TESTED_PASS`, 1 `IMPLEMENTED_NOT_TESTED`. The normal ones: 15 `TESTED_PASS`, 5 `IMPLEMENTED_NOT_TESTED`. Each is listed with its
test in [use cases](../use-cases.md).

## Evaluation with a real model

|                           |                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Task completion           | 6 of 6 cases                                                                                                                       |
| Tool selection accuracy   | Not measured. The model does not choose tools; the workflow does                                                                   |
| Evidence quality          | Code checks that every quotation stands on its page word for word. A claim is corroborated only by two sites with their own words. |
| Policy compliance         | The case with planted orders passed. That refused calls stay refused is tested with scripted replies                               |
| Average latency           | 44 s a case, 14 to 64 s. A real question with real web search took about three minutes                                             |
| Cost of a successful task | 0 dollars with this free model, about 3,611 tokens. Not measured with the default model                                            |

These cases have passed once in this version. That shows that the agent can solve them, not that it always does.

## Review from five perspectives

- **Architect:** Searching, reading, checking and writing are separate steps. No finding.
- **Security engineer:** The model that reads pages has no tools. Internal addresses are refused, also after a redirect. No finding.
- **SRE:** A dead page or a refused one is listed, and the run goes on. No finding.
- **QA engineer:** Fixed: a passage and a shorter copy of it on another site counted as two sources. Fixed later, from two real questions: true quotations with a line break were refused, an empty answer was accepted, and neighbouring values of a page ran together, so that “18.7” and “9 November” became a version 18.79.
- **Product engineer:** Every statement links to its passage, and contradictions are shown. No finding.

## Known limitations

- Whether a quotation supports its claim is the judgement of the model.
- Pages that need a login or scripts, scanned PDFs and tables in PDFs are not read.
- Nobody judges who runs a site.

## Blocked integrations

None.

## Remaining defects

None known.

## Verdict

**PASS** for use by a person who reads the sources, with this model. Not shown for the default model.
