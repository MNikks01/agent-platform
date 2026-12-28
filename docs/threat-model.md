# Threat model

**Protected:** tenant data, integration credentials, the systems agents can act on, the audit history.
**Adversaries:** an outsider, a member of another workspace, a low-privilege member, and _the author of
any content an agent reads_. The last is what makes this platform different.
**Trusted:** the operators, the hosting provider, Postgres. The model is not trusted: its output is
treated as input from an unknown person.

## Boundaries

1. Browser to API: session cookie, access rule, schema.
2. API to Postgres: restricted role and row-level security.
3. Agent to tool: the tool executor. **The model has no other way to cause an effect.**
4. Generated code to anything: the sandbox.
5. Platform to third parties: adapters with scoped credentials.

## Built and tested

| Threat                                                   | Defence                                                                                                                                                                                |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reading another tenant's data by id                      | Membership check, then row-level security. Each is tested with the other out of the way                                                                                                |
| Learning that a workspace exists                         | Identical 404 for real and invented ids                                                                                                                                                |
| A new route without checks                               | Startup fails                                                                                                                                                                          |
| Admin promoting itself to owner                          | Only owners manage owners, checked under a lock inside the transaction                                                                                                                 |
| Two owners removing each other at once                   | Changes are serialised per workspace; tested with concurrent requests                                                                                                                  |
| Acting on a role that was just revoked                   | The role is read again in the transaction that makes the change                                                                                                                        |
| Stolen or replayed invitation                            | Hashed at rest, single use, 7 days, bound to a verified email, void if the sender loses the right to send it                                                                           |
| Password guessing                                        | Per-address limit that fails closed; scrypt hashing                                                                                                                                    |
| Mailing strangers through invitations                    | The sending route has the tighter auth limit                                                                                                                                           |
| Dodging the limit with a forged `X-Forwarded-For`        | Believed only from configured proxies                                                                                                                                                  |
| Finding registered emails                                | Same answer for new and existing addresses; mail is not awaited                                                                                                                        |
| Cross-site requests                                      | SameSite cookies, JSON bodies only, one allowed origin, origin checks on auth routes                                                                                                   |
| Redirecting reset links elsewhere                        | Only the configured web origin is accepted                                                                                                                                             |
| Deleting by mistake or by a stolen session               | Accounts need the password, workspaces an owner who types the name; the database checks the owner itself                                                                               |
| Stolen password                                          | Optional second factor (authenticator app); wrong codes lock it for 15 minutes across sign-ins; secret and recovery codes are encrypted                                                |
| Session tokens reaching page scripts                     | The endpoints of the auth library that return them are closed; devices are listed without them                                                                                         |
| Password guesses spread over many addresses              | Ten attempts per account in 15 minutes, counted before the password is checked                                                                                                         |
| Session surviving a password reset                       | All sessions are revoked                                                                                                                                                               |
| Tokens leaking through logs or traces                    | URLs are cut before logging and before export                                                                                                                                          |
| Rewriting history                                        | The application role has no right to update or delete audit rows. Seals show changes that were made in the database itself                                                             |
| Hostile dependencies                                     | Lockfile, install scripts off, three-day release delay, pinned images and actions, weekly scans                                                                                        |
| An agent using a tool it was not given                   | Only the agent's own list can be reached                                                                                                                                               |
| An agent doing more than its workspace wants             | One policy function decides from mode, effect and risk before every call; a stricter mode also stops runs in progress                                                                  |
| One agent gaining rights through another                 | The person's current role, the other agent's switch and the narrower mode are checked by the runtime; the other run belongs to the same person and workspace                           |
| Agents keeping each other busy without end               | At most 3 handoffs per run and 2 in a row, no circles, no repetition, a deadline, and one shared budget                                                                                |
| Attempts that were refused going unnoticed               | A `tool.denied` event in the run, and an audit entry when the tool list, the role or the mode refused                                                                                  |
| Acting through an agent after losing a role              | The starter's current role is checked before every tool call                                                                                                                           |
| Changing an operation after approval                     | The approval is bound to a hash of the tool, version and exact parameters                                                                                                              |
| Spending one approval twice                              | Consumed in the transaction that starts the call; tested with six racing workers                                                                                                       |
| An approver who was demoted meanwhile                    | The approver's role is checked again at execution                                                                                                                                      |
| A stalled worker acting after losing its run             | Every write and every tool start requires the current lease                                                                                                                            |
| Repeating a dangerous call after a crash                 | Marked `UNKNOWN` and stopped for a person                                                                                                                                              |
| Endless or expensive runs                                | Limits in code; a cap on active runs per workspace                                                                                                                                     |
| Watching a run after losing access                       | Membership is checked on every read of the stream                                                                                                                                      |
| Prompts, parameters or mail text in logs                 | Library errors are reduced to type, message, code and stack frames; query errors lose their message                                                                                    |
| A page address that leads inside the network             | The checked address is the one connected to, again for each redirect; only public addresses, ports 80 and 443                                                                          |
| A page built to stall or crash the worker                | Size and time limits; parsing in a separate thread with its own memory limit                                                                                                           |
| A PDF that takes over the program reading it             | PDF.js runs in its own process with no environment, no writes, no child processes, and read access to its own files only; no network either on Node 25 and later, which the image uses |
| Instructions hidden in a page                            | The model has no tools; pages never choose addresses; statements need a quotation that code finds in the page                                                                          |
| Overspending through many runs                           | Monthly budget per workspace, on top of the limits per run                                                                                                                             |
| Script injection in the web app                          | React escaping, a content policy with a nonce, no outside images, and only http links from reports                                                                                     |
| A sign-in link that redirects elsewhere                  | Only paths within the app are followed                                                                                                                                                 |
| Repository code that attacks its surroundings            | It runs only in a sandbox with its own kernel, without secrets, and without a network once tests run                                                                                   |
| A model that writes a harmful command                    | It cannot write commands, only edit files inside the repository copy                                                                                                                   |
| A secret in a repository reaching the model              | What looks like one is hidden from files, search results and test output, and cannot be written over                                                                                   |
| A patch that weakens tests or installs something new     | Code reads the patch and lists it in the report; the model cannot leave it out                                                                                                         |
| Claiming success that is not there                       | Exit codes from a fresh copy decide                                                                                                                                                    |
| Reading stored credentials from the database or a backup | Encrypted, and bound to workspace, kind and address; tested by moving one to another workspace                                                                                         |
| Reading a credential through the API, audit log or a run | Never returned; tested against every place it could appear                                                                                                                             |
| Sending a stored credential elsewhere                    | A new address needs the secret again; redirects are not followed; https is required outside internal networks                                                                          |
| A connected address that leads inside the network        | Same check as for pages; internal networks only if the operator named them, link-local never                                                                                           |
| A model that writes a harmful query                      | It fills in checked parts; code writes the query and quotes every value                                                                                                                |
| Instructions planted in log lines                        | The model has no tools; queries are checked; code rates causes. The text itself can still be misled                                                                                    |
| Credentials and email addresses in log lines             | Removed by name and shape before anything is stored or sent                                                                                                                            |
| Log lines built to stall the worker                      | Cut to a fixed length before they are searched                                                                                                                                         |
| Learning from an agent what the audit log would refuse   | Runs of the Security Analyst are hidden from roles without `audit:read`, in lists, details, events, streams and approval requests; the tool checks the role again                      |
| Attack text that reaches the model or our own words      | The Security Analyst's model gets numbers instead of names and no log lines; odd names are not put back                                                                                |
| Talking down the severity of an attack                   | Counting and a fixed table decide it; no model takes part                                                                                                                              |
| Secrets in a Terraform plan                              | Its values are removed when it arrives, before it is stored; a text that is not a plan is refused without being quoted                                                                 |
| Reading more of a cluster than needed                    | Fixed GET paths without secrets and config maps; the settings screen asks for the role `view`; environment values are dropped                                                          |
| Someone posing as the cluster                            | Its certificate is checked, if given against its own authority only; there is no switch to turn that off                                                                               |
| Reaching the database or Redis from outside              | Only Caddy publishes ports; both have generated passwords and a network without a way out. The rehearsal checks this                                                                   |
| A stolen backup                                          | Encrypted for a key whose private half is not on the server                                                                                                                            |
| Deploying with example secrets                           | The API refuses placeholders and plain http in production                                                                                                                              |

## Known gaps

| Gap                                                                                              | Consequence                                                                                                                     | Plan                                                                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Anyone can use up the sign-in attempts of an address they know                                   | Its owner cannot sign in for up to 15 minutes; existing sessions go on                                                          | Accepted: the limit stops guesses spread over many addresses. Multi-factor sign-in allows a softer limit |
| Reset and verification mails are limited per client address only                                 | Many clients together could flood one mailbox                                                                                   | A limit per recipient before public launch                                                               |
| Better Auth stores session tokens unhashed                                                       | Read access to the database allows session theft until expiry                                                                   | Reviewed in Phase 5: accepted for now. Backups are encrypted; choose a server with an encrypted disk     |
| A database superuser can edit audit rows and compute all seals again                             | Only a fingerprint kept elsewhere shows it: noted by a person, or in the worker's log. Entries of the last seconds have no seal | Accepted for now. Storage that nobody can overwrite needs an account: step 6c                            |
| Sign-ins appear in request logs, not in the audit log                                            | A workspace owner cannot review them                                                                                            | People see their own devices and can sign them out. A view for owners: undecided                         |
| Unsent mail holds one-time links in the database                                                 | Read access to the database allows account takeover while a link is valid                                                       | Rows are deleted on sending; same storage controls as sessions                                           |
| Redaction of log lines goes by names and shapes                                                  | A secret without a telling name or shape is stored, shown to members and sent to the model provider                             | Connect accounts that see only what engineers may see; filter secrets where logs are written             |
| Someone may type a password as their user name                                                   | It would appear in a security report as an identity                                                                             | Only roles with `audit:read` see it; those logs already hold it                                          |
| A program may write a secret to its log in an unusual form                                       | It would reach the model and the DevOps report                                                                                  | Known names and shapes are removed; the form says that log lines are sent                                |
| Secrets in source code are found by names and shapes                                             | An unusual one, or a password without a digit or symbol, would reach the model provider                                         | Only public repositories are read, so it is public already; review this before private ones              |
| Metric names and labels are not redacted                                                         | A secret used as a label value would be shown                                                                                   | Labels should never hold secrets                                                                         |
| The encryption key is an environment variable                                                    | Whoever reads the environment of the API or the worker can decrypt every credential                                             | A file only root can read on one server; a key service is step 6c                                        |
| The newest Caddy image (2.11.9) is built with a Go version that has known holes of high severity | Mostly ways to slow the proxy down                                                                                              | No fixed image exists yet; Dependabot proposes it when it does. Step 6c                                  |
| Backups stay on the server until someone copies them                                             | A lost disk loses them too                                                                                                      | Copy them elsewhere: [deployment](deployment.md)                                                         |
| The budget uses estimated prices                                                                 | Runs in progress can pass it by their current calls; a model without a known price is not counted                               | Compare with the provider's invoice; set a limit at the provider too                                     |
| Research follows what pages say                                                                  | A false statement on two sites looks corroborated                                                                               | Reports show every quotation and its page; a person judges the source                                    |
| Follow-up searches are written after reading pages                                               | A hostile page could influence what is sent to the search service, which sees only text derived from the question and pages     | The research agent holds no private data; keep it so                                                     |
| The page fetcher does not read robots.txt                                                        | Some site owners may object                                                                                                     | Decide before public launch                                                                              |
| The second factor is optional                                                                    | A stolen password is enough for accounts without it                                                                             | Let a workspace require it before any agent may act on production                                        |
| Whoever loses both phone and recovery codes is locked out                                        | Only an operator can turn the second factor off                                                                                 | Accepted: a reset by mail would undo the protection                                                      |
| Deleting an account keeps traces                                                                 | An address someone was invited under stays in that workspace's invitations and audit log until the workspace is deleted         | Accepted: the audit log must not be rewritten                                                            |
| A deleted workspace takes its audit log with it                                                  | Log lines say who deleted it and hold its fingerprints, not its entries                                                         | Export it before. Write-once storage, step 6c                                                            |
| The export of a workspace holds everything its runs read                                         | Whoever gets the file can read it                                                                                               | Owners only, recorded in the audit log, without credentials                                              |

## Agent threats

**Prompt injection cannot be prevented, so it is contained.** Assume the model will sometimes obey a
web page, a log line or a code comment. What limits the damage is not the prompt:

- The tool list is fixed per agent, before any content is read.
- Tools run with the initiating user's permissions, never more.
- Risky calls stop for a person, who sees the real parameters.
- **A run that has read untrusted content does not also hold a way to send data out.** Private data,
  untrusted content and an outbound channel together allow theft; each agent may have at most two
  without approval. For example, the research agent can fetch pages but cannot read private
  repositories, and its fetches carry no workspace data beyond the query.
- Links and images in reports are not loaded automatically, since a URL can carry data out.

**Generated and repository code.** Tests in a hostile repository are hostile code. They run in a managed
microVM with its own kernel ([scope](scope.md)), never on our machines. The sandbox gets no secrets. While
dependencies install it can reach only GitHub and the package registries; after that, nothing. What
remains:

- The network limits are the provider's. They are configured but not yet tried on the real service.
- Code from the repository can tamper with its own sandbox, and so with the test result it reports. The
  result is evidence for a person who reads the patch, not permission to merge.
- An install script can send the public copy to a package registry. Before private repositories are
  supported, installing needs a second look.

**Runaway cost.** Limits per run and a monthly budget per workspace are enforced in code.
