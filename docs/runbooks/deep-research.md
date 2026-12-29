# Runbook: Deep Research

Answers a question from public web pages and PDFs, with a quotation for every claim. What is the same for all
agents is in the [overview](README.md).

## Operate

Ask one question. A period leaves out pages dated outside it. "Thorough" adds a second round and reads up to 12 pages instead of 4. A finished report can be built on with a further question, which reads only new pages.

## Integrations

- **A search service:** Tavily. Required.
- **The public web:** the worker needs outgoing HTTP and HTTPS. It refuses internal addresses.

## Permissions

`execution:run` to start, `execution:read` to read reports. The agent only reads: `web.search`, `web.read`,
`reports.read`. The model has no tools. It cannot choose an address that the search did not return.

## Configuration

`TAVILY_API_KEY` in the worker's `.env`. Model and limits: the agent's settings.

## Common failures

| Code                                            | Meaning                                                | Do                                            |
| ----------------------------------------------- | ------------------------------------------------------ | --------------------------------------------- |
| `NOT_CONFIGURED`                                | No key for the search service                          | Set `TAVILY_API_KEY`, deploy the same version |
| `SEARCH_FAILED`, `SEARCH_UNREACHABLE`           | The search service refuses, or does not answer         | Check the key, its allowance and the service  |
| `PAGE_FAILED`, `PAGE_EMPTY`, `PAGE_UNSUPPORTED` | One page could not be read. The run goes on without it | Nothing. The report lists it as unread        |
| `ADDRESS_REFUSED`                               | A page leads to an internal address. The run goes on   | Nothing                                       |
| `NOT_REPEATABLE`                                | The earlier run has no report to build on              | Start a new question                          |

## Troubleshooting

- **No claims in the report:** open the unread pages in the list of sources. Many sites refuse programs, or need a
  login or scripts.
- **Many claims are `unverified`:** their quotation was not in the page word for word. A stronger model may quote better.
- **A report is one-sided:** look at `limits` of each source. Ask the question in other words, or thoroughly.

## Recovery

Nothing outside the platform changes, so starting again is always safe. It costs the searches and the model again.

## Known limitations

Whether a quotation supports its claim is the model's judgement. It was tried with a few real questions only. Scanned PDFs, tables in PDFs, pages behind a login
and pages that need scripts are not read. A page can lie about its date. Nobody judges who runs a site.

## Monitoring

Under Performance: failures of `web.search` show trouble with the service, failures of `web.read` are normal up to a
point. Cost for a finished run shows when questions get too broad.

## Escalation

Search service down or its allowance used up: whoever holds the Tavily account. Everything else as in the
[overview](README.md#escalation).
