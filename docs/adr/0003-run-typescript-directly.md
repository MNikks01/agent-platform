# 3. Run TypeScript directly on Node

Status: accepted, 26 December 2026

**Decision.** Node 24 runs the `.ts` files in development, tests and production. `tsc` only checks types.

**Alternatives.** Compiling each package, or bundling, adds a build graph, source maps and a second
module layout that can differ from development.

**Consequences.** Only erasable syntax is allowed, so no enums or parameter properties; the compiler
enforces this. Imports name the `.ts` file. Node refuses to do this inside `node_modules`, so the image
keeps the workspace layout. If a package is ever published, that package gets a build.
