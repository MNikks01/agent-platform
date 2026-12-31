# Database design

PostgreSQL 18 is the system of record. The schema is `packages/database/src/schema.ts`; migrations are
generated from it and reviewed as SQL.

## Built

```mermaid
erDiagram
  user ||--o{ session : has
  user ||--o{ account : "signs in with"
  user ||--o{ workspace_member : joins
  workspace ||--o{ workspace_member : has
  workspace ||--o{ workspace_invitation : issues
  user ||--o{ workspace_invitation : sends
  workspace ||--o{ audit_log : records
  user ||--o{ audit_log : acts
  workspace ||--o{ audit_seal : seals
  audit_seal ||--o{ audit_log : covers
  agent_execution ||--o{ feedback : "rated by"
  integration ||--o{ integration_state : "was in"
  workspace ||--o| alert_source : "hears from"
  workspace ||--o{ alert_incident : has
  alert_incident |o--o| agent_execution : starts
  workspace ||--o{ agent_execution : runs
  user ||--o{ agent_execution : starts
  agent_execution ||--o{ agent_execution : "asks for"
  agent_execution ||--o{ execution_event : emits
  agent_execution ||--o{ tool_execution : calls
  agent_execution ||--o{ usage_record : costs
  tool_execution ||--o| approval : needs

  user {
    uuid id PK
    text email UK
    boolean email_verified
  }
  session {
    uuid id PK
    uuid user_id FK
    text token UK
    timestamptz expires_at
  }
  account {
    uuid id PK
    uuid user_id FK
    text provider_id
    text password "hash"
  }
  workspace {
    uuid id PK
    text name
    boolean allow_self_approval
    int monthly_budget_usd
    int run_retention_days
  }
  workspace_member {
    uuid workspace_id PK
    uuid user_id PK
    enum role
    timestamptz sessions_valid_from
    text sessions_ended_by
  }
  workspace_invitation {
    uuid id PK
    uuid workspace_id FK
    text email
    enum role
    text token_hash UK
    timestamptz expires_at
  }
  audit_log {
    uuid id PK
    uuid workspace_id FK
    uuid actor_user_id FK
    text action
    jsonb metadata
    text request_id
    int seal FK
  }
  alert_source {
    uuid workspace_id PK
    text key_hash UK
    uuid created_by FK
  }
  alert_incident {
    uuid id PK
    uuid workspace_id FK
    text group_hash
    jsonb alerts
    int notifications
    uuid execution_id FK
    text problem
    timestamptz resolved_at
  }
  integration_state {
    uuid id PK
    uuid workspace_id FK
    enum kind FK
    bool ok
    text problem
    timestamptz since
    timestamptz checked_at
  }
  feedback {
    uuid execution_id PK
    uuid user_id PK
    uuid workspace_id FK
    text agent_id
    text agent_version
    bool helpful
    int accuracy
    int evidence
    enum problems "list"
    text comment
  }
  audit_seal {
    uuid workspace_id PK
    int number PK
    int entries
    text hash
    timestamptz sealed_at
    text signature
    timestamptz archived_at
  }
  agent_execution {
    uuid id PK
    uuid workspace_id FK
    uuid initiated_by FK
    text agent_id
    text agent_version
    enum status
    text current_step
    jsonb state
    int queue_generation
    uuid lease_owner
    timestamptz lease_expires_at
    text idempotency_key "unique per workspace and user"
    uuid parent_execution_id FK "the run that asked for this one"
    uuid handoff_call_id UK "the call that asked"
  }
  execution_event {
    uuid execution_id PK
    int sequence PK
    enum type
    jsonb payload
  }
  tool_execution {
    uuid id PK
    uuid execution_id FK
    text call_key "unique per execution"
    enum status
    text operation_hash
    jsonb input
    jsonb output
  }
  approval {
    uuid id PK
    uuid tool_execution_id FK
    jsonb parameters
    text operation_hash
    enum status
    uuid decided_by FK
    timestamptz expires_at
    timestamptz consumed_at
  }
  usage_record {
    uuid id PK
    uuid execution_id FK
    text model
    int input_tokens
    int output_tokens
    bigint cost_micro_usd "null when unknown"
    int duration_ms
    text error "null when answered"
  }
```

`email_outbox` holds mail waiting to be sent and relates to nothing. A trigger on `agent_execution`
rejects status changes the lifecycle forbids; a test checks that it agrees with the code for every pair. A
unique index allows each run one unfinished run that it asked for. `handoff_call_id` has no foreign key,
because runs and calls would then refer to each other in a circle.

`verification` holds Better Auth's short-lived tokens and relates to nothing.

`integration` holds a workspace's connection to one of its own systems: at most one of each kind, with its
address and encrypted sign-in details. The credential is a column, not a table of its own, because it
never exists without its connection.

`alert_source` holds the hash of the key with which a workspace's Alertmanager reports, and whose name its runs
start in. `alert_incident` is one group of alerts from the first message until it is resolved; a partial unique index
allows one open incident for each group. It goes with its run, or after 90 days if it started none. The key names no
workspace, so the function `find_alert_source` looks it up past row-level security and returns only the ids.

`integration_state` holds the periods in which a connection worked or failed. A check that finds what the last
one found moves `checked_at` of the newest row, so the table grows with changes and not with checks. When a new
period begins, those that ended more than 90 days ago go. An answer is dropped if the connection was saved
again during the check.

## Planned

```mermaid
erDiagram
  workspace ||--o{ knowledge_document : owns
  knowledge_document ||--o{ knowledge_chunk : contains
  workspace ||--o{ memory : keeps
```

Differences from the brief's list of models:

- **EvaluationRun and EvaluationResult are a file**, `packages/agents/src/evaluation-results.json`. They
  describe the code, not a workspace, and are the same in every installation. A server could not make them
  itself. The limit is a file that grows by a few kilobytes per evaluation.
- **Agent, Tool and EvaluationDataset are code, not tables.** They change with a deploy and need review
  like code. Rows store the id and version they used. A table would allow a tool to exist in the
  database but not in the program.
- **Role is an enum.** Custom roles are not required, and an enum cannot be edited into a privilege
  escalation.
- **Organization is left out**; see [scope](scope.md).

## Tenant isolation

The API logs in as `platform_app`, which owns nothing and cannot bypass row-level security.
`withContext` sets the user and workspace for one transaction, and policies compare every row to them.
With no context the comparison is with null, so nothing matches.

Two deliberate openings: users can see their own membership rows, and the workspaces those rows point
to, without a workspace context. That is how the workspace list and the access check work.

Recovery is the third opening: stuck runs must be found in every workspace. The function
`due_executions` runs with its owner's rights and returns three identifiers per run, nothing else. The
worker then handles each run inside that run's own context. `delete_workspace` and `seal_audit_log` also run with
their owner's rights. The second is the only way the application can write a seal; it returns the workspace,
number and hash of each new one.

`user`, `session`, `account`, `verification` and `two_factor` have no policies, because a person exists outside any
workspace. Only the auth module and the member list read them.

A test inspects the database catalogue and fails if any table with a `workspace_id` lacks a policy.

## Conventions

- **Keys:** UUIDv7 from Postgres, so ids sort by creation and serve as page cursors. Workspace ids are
  the exception: the API picks a random one first, because the insert policy needs it.
- **Indexes:** one per real query. Tenant tables lead with `workspace_id`.
- **JSONB:** only for payloads whose shape depends on another column.
- **Deletion:** no soft deletes. The application cannot change or remove audit rows or runs one by one.
  `delete_workspace` removes a whole workspace, checks by itself that an owner asks, and refuses while runs
  are active. Deleting an account empties its `user` row and keeps it, because runs refer to it.
- **Size:** each tool caps its output, and a run caps its state. Larger artefacts go to object storage
  once an agent needs them (Phase 3).

## Retention

| Data                                                               | Kept                                                                                           |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Audit log and its seals                                            | Indefinitely, until a customer requirement says otherwise                                      |
| Expired sessions and one-time tokens                               | Removed within the hour                                                                        |
| Expired invitations                                                | Kept, as the record of who was invited                                                         |
| Mail                                                               | Deleted once sent. Undeliverable mail loses its text at once and its row after 30 days         |
| Runs with their events, tool output, approvals, costs and feedback | Until the workspace's time is over, counted from the end of the run. Without one, indefinitely |

## Migrations

`pnpm db:migrate` runs as the owner, before the new version starts, and holds a lock so that parallel
deploys take turns. Because old and new versions overlap, changes go in two steps: add first, remove in
a later release once nothing reads the old shape. There are no automatic down-migrations; a rollback
redeploys the previous image, which the two-step rule keeps compatible.
