# 5. An explicit state machine instead of LangGraph

Status: accepted, 26 December 2026

**Decision.** Agent runs are a state machine in Postgres with steps written as functions. No
orchestration framework.

**Alternatives.** LangGraph.js provides graphs, checkpoints and interrupts. Its checkpoints would sit
beside our execution, approval and audit tables, and the two could disagree after a crash. The hard parts
here, binding an approval to exact parameters and never repeating an unsafe call, must be atomic with our
own rows, so we would write them either way.

**Consequences.** We own the lease, resume and limit logic, a few hundred lines that need thorough tests.
The brief allows LangGraph "where its capabilities justify the dependency"; here they do not. Steps are
plain functions, so adopting a framework later would not mean rewriting the agents.
