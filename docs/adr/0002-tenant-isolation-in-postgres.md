# 2. Tenant isolation in Postgres, with Drizzle

Status: accepted, 26 December 2026

**Decision.** Shared tables with a `workspace_id`, row-level security on every one, and an application
role that cannot bypass it. Drizzle is the query layer.

**Alternatives.** Application filters alone fail silently the first time one is forgotten. A schema or
database per tenant isolates better but makes migrations and pooling grow with customers. Prisma has a
smoother schema language, but policies would live outside it in hand-written SQL.

**Consequences.** Tenant queries need a transaction, which costs two extra round trips. A query without
context returns nothing, which can look like missing data while developing. The app checks permissions
too: policies know the workspace, not what a role may do.
