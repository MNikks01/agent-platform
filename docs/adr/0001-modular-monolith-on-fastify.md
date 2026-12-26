# 1. Modular monolith on Fastify

Status: accepted, 26 December 2026

**Decision.** One codebase, one API process and later one worker, built on Fastify with a plain function
per module. `buildApp` receives its dependencies as arguments.

**Alternatives.** NestJS offers structure and dependency injection, but through decorators, reflection
and a container. With under ten modules, function arguments do the same and stay visible to the
compiler. Separate services would add network failure and deployment order for no present gain.

**Consequences.** Conventions are ours to keep, so the important one, declaring access on each route, is
enforced at startup. Modules can move to their own process later because they share only the database
package and the contracts.
