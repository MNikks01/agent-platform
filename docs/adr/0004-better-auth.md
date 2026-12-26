# 4. Better Auth, self-hosted

Status: accepted, 26 December 2026

**Decision.** Better Auth handles passwords, sessions, verification and recovery, storing them in our
Postgres. Workspaces, roles and invitations are ours.

**Alternatives.** A hosted service is less work to run but adds a vendor to every sign-in and a cost per
user. Writing it ourselves is ruled out by the brief. Better Auth has an organisation plugin, but tenancy
must be enforced by our policies and audited in our transactions.

**Consequences.** We must follow its security releases. Its endpoints keep their own response format.
Two defaults are overridden: its origin checks are forced on, because it disables them when `NODE_ENV` is
`test`, and its rate limiter is replaced by the shared one.
