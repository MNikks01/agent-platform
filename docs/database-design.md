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
  }
  workspace_member {
    uuid workspace_id PK
    uuid user_id PK
    enum role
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
  }
```

`verification` holds Better Auth's short-lived tokens and relates to nothing.

## Planned

```mermaid
erDiagram
  workspace ||--o{ agent_execution : runs
  agent_execution ||--o{ execution_event : emits
  agent_execution ||--o{ tool_execution : calls
  agent_execution ||--o{ usage_record : costs
  tool_execution ||--o| approval : needs
  workspace ||--o{ integration : connects
  integration ||--|| encrypted_credential : uses
  workspace ||--o{ knowledge_document : owns
  knowledge_document ||--o{ knowledge_chunk : contains
  workspace ||--o{ memory : keeps
  evaluation_run ||--o{ evaluation_result : produces

  agent_execution {
    uuid id PK
    uuid workspace_id FK
    uuid initiated_by FK
    text agent_id
    text agent_version
    enum status
    text current_step
    jsonb state
    timestamptz lease_expires_at
  }
  execution_event {
    uuid execution_id PK
    int sequence PK
    text type
    jsonb payload
  }
  tool_execution {
    uuid id PK
    text tool
    enum status
    text idempotency_key UK
    jsonb input "redacted"
  }
  approval {
    uuid id PK
    text operation_hash
    enum status
    uuid decided_by FK
    timestamptz expires_at
    timestamptz consumed_at
  }
```

Differences from the brief's list of models:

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

`user`, `session`, `account` and `verification` have no policies, because a person exists outside any
workspace. Only the auth module and the member list read them.

A test inspects the database catalogue and fails if any table with a `workspace_id` lacks a policy.

## Conventions

- **Keys:** UUIDv7 from Postgres, so ids sort by creation and serve as page cursors. Workspace ids are
  the exception: the API picks a random one first, because the insert policy needs it.
- **Indexes:** one per real query. Tenant tables lead with `workspace_id`.
- **JSONB:** only for payloads whose shape depends on another column.
- **Deletion:** no soft deletes. Audit rows cannot be changed or removed by the application.
- **Size:** tool output and logs over a few kilobytes go to object storage, with a reference in the row.

## Retention

| Data                                     | Kept                                                        |
| ---------------------------------------- | ----------------------------------------------------------- |
| Audit log                                | Indefinitely, until a customer requirement says otherwise   |
| Expired sessions, tokens and invitations | To be purged after 30 days; the job arrives with the worker |
| Execution events                         | 90 days, then archived to object storage (Phase 2)          |

## Migrations

`pnpm db:migrate` runs as the owner, before the new version starts, and holds a lock so that parallel
deploys take turns. Because old and new versions overlap, changes go in two steps: add first, remove in
a later release once nothing reads the old shape. There are no automatic down-migrations; a rollback
redeploys the previous image, which the two-step rule keeps compatible.
