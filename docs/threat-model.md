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

| Threat                                            | Defence                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Reading another tenant's data by id               | Membership check, then row-level security. Each is tested with the other out of the way                      |
| Learning that a workspace exists                  | Identical 404 for real and invented ids                                                                      |
| A new route without checks                        | Startup fails                                                                                                |
| Admin promoting itself to owner                   | Only owners manage owners, checked under a lock inside the transaction                                       |
| Two owners removing each other at once            | Changes are serialised per workspace; tested with concurrent requests                                        |
| Acting on a role that was just revoked            | The role is read again in the transaction that makes the change                                              |
| Stolen or replayed invitation                     | Hashed at rest, single use, 7 days, bound to a verified email, void if the sender loses the right to send it |
| Password guessing                                 | Per-address limit that fails closed; scrypt hashing                                                          |
| Mailing strangers through invitations             | The sending route has the tighter auth limit                                                                 |
| Dodging the limit with a forged `X-Forwarded-For` | Believed only from configured proxies                                                                        |
| Finding registered emails                         | Same answer for new and existing addresses; mail is not awaited                                              |
| Cross-site requests                               | SameSite cookies, JSON bodies only, one allowed origin, origin checks on auth routes                         |
| Redirecting reset links elsewhere                 | Only the configured web origin is accepted                                                                   |
| Session surviving a password reset                | All sessions are revoked                                                                                     |
| Tokens leaking through logs or traces             | URLs are cut before logging and before export                                                                |
| Rewriting history                                 | The application role has no right to update or delete audit rows                                             |
| Hostile dependencies                              | Lockfile, install scripts off, three-day release delay, pinned images and actions, weekly scans              |
| Deploying with example secrets                    | The API refuses placeholders and plain http in production                                                    |

## Known gaps

| Gap                                                   | Consequence                                                          | Plan                                                              |
| ----------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| No per-account lockout                                | A guess spread over many addresses is only slowed by password length | Add a per-account limit before public launch                      |
| Better Auth stores session tokens unhashed            | Read access to the database allows session theft until expiry        | Encrypted storage and backups; reconsider with the Phase 5 review |
| A database superuser can edit audit rows              | Tampering by an operator is not detectable                           | Ship entries to write-once storage in Phase 6                     |
| Sign-ins appear in request logs, not in the audit log | A workspace owner cannot review them                                 | With the audit screen                                             |
| No multi-factor sign-in                               | A stolen password is enough                                          | Better Auth plugin, before any agent may act on production        |
| No account or workspace deletion                      | Erasure requests need an operator                                    | With the settings screens                                         |

## Agent threats (design for Phases 2 and 3)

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

**Generated and repository code.** Tests in a hostile repository are hostile code. The minimum is:
non-root, no privileges, read-only base, temporary workspace, no network, limits on CPU, memory,
processes and time, no Docker socket, and no platform secrets. A container shares the host's kernel, so
one kernel flaw defeats all of that. Options, strongest last:

| Option                                    | Boundary                            | Cost                                           |
| ----------------------------------------- | ----------------------------------- | ---------------------------------------------- |
| Hardened container                        | Shared kernel                       | Lowest. Only for your own trusted repositories |
| gVisor                                    | Kernel calls filtered in user space | Some tools break or slow down                  |
| MicroVM, self-run Firecracker             | Hardware                            | High operating effort                          |
| **Managed microVM sandbox (recommended)** | Hardware, run by a specialist       | Usage fee, and code leaves your network        |

**Server-side request forgery** arrives with the first URL tool; the fetcher design is in
[architecture](architecture.md#integrations).

**Runaway cost.** Limits per run are enforced in code, with a monthly budget per workspace.
