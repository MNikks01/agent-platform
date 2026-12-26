# 8. Steps may repeat, calls do not

Status: accepted, 26 December 2026

**Decision.** Postgres holds the queue's truth, and BullMQ only delivers a wake-up with identifiers. A run
resumes by repeating its current step from the saved state. Tool calls made earlier in that step are
found by their position and return their recorded result.

**Alternatives.** BullMQ's own retries would keep a second record of the run's status, in a store that may
lose it. Saving a continuation in the middle of a function is not possible in JavaScript. Forcing one
call per step would avoid repetition but make every agent harder to read.

**Consequences.** A step must make the same calls in the same order each time. The runtime compares a hash
of each repeated call and stops the run on a difference. A model may answer differently the second time,
so a step may not call a tool after a model: the answer is saved first and used in the next step.
Repeating a step repeats its model calls, which costs tokens; those count against the run's limit.
