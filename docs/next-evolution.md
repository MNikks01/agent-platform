Agent Platform — Principal Engineer Review & Next Evolution
You are continuing development of my existing Agent Platform repository.
Repository: https://github.com/MNikks01/agent-platform
You must work with the existing implementation. Do not rebuild the application or replace its architecture without a concrete reason.
I have reviewed the current architecture and want to evolve it into a reliable, production-grade AI Engineering Platform.
Act as a Staff/Principal Engineer, AI Systems Architect, Security Engineer and SRE.
1. First: inspect before changing
Read the current:

* README.md
* CLAUDE.md
* docs/architecture.md
* docs/verification/
* docs/roadmap.md
* docs/threat-model.md
* docs/scope.md
* Relevant ADRs
* Existing runtime, agents, integrations, database and tests.

Verify the current state from the actual source code.
Do not assume the documentation is correct or that a checked roadmap item is fully working.
Create an updated gap analysis separating:

* Implemented and verified.
* Implemented but insufficiently tested.
* Not implemented.
* Blocked by credentials or external infrastructure.
* Architectural or security concerns.

Preserve the existing modular monolith, shared agent runtime, deterministic workflow execution, PostgreSQL persistence, tenant isolation and centralized permission model unless evidence justifies a change.
2. Priority 0 — Security and production readiness
Investigate and address:

1. Tamper-resistant audit architecture.
   * Append-only records.
   * Hash chaining.
   * Signed checkpoints.
   * External immutable storage.
   * Tampering detection and verification tests.
   * Separate application and audit verification privileges.
2. Prompt injection and untrusted data.
   * Logs, repository files, web pages, command output, Terraform plans and external documents are untrusted.
   * Clearly separate system instructions, user instructions and retrieved evidence.
   * A tool's output must never grant permission or change an agent's instructions.
   * Tool execution must be governed by deterministic policies, never model assertions.
   * Add adversarial evaluation cases.
3. Software Engineering sandbox.
   * Verify real sandbox-provider isolation.
   * Validate networking, filesystem, credentials, resource limits, timeouts and cleanup.
   * Verify that network access cannot be restored through subprocesses or package scripts after installation.
   * Add malicious repository and dependency scenarios.
4. Authorization and approvals.
   * Revalidate user permissions at execution time.
   * Check approval expiration, exact parameters, target and tool version.
   * Test duplicate, concurrent and stale requests.
   * Ensure no direct path can bypass the shared tool executor.
5. Secrets and data protection.
   * Encryption at rest and in transit.
   * Key rotation.
   * Safe logging and redaction.
   * Workspace isolation.
   * Data retention and deletion.

Do not merely document security issues. Fix the verifiable problems and clearly document anything that requires an external service or operational decision.
3. Priority 1 — Validate all existing agents
There are currently five agents:

* Deep Research.
* Software Engineering.
* Incident Response.
* Security Analyst.
* DevOps & Infrastructure Operations.

Do not add new agents until the existing agents have complete evaluation coverage.
For each:

* Run its full existing evaluation suite.
* Use real model providers where credentials are available.
* Record model version, agent version, prompt version, test dataset version and cost.
* Identify failures and regressions.
* Check evidence quality and output correctness.
* Add missing adversarial and failure scenarios.
* Fix problems and rerun the full affected evaluation suite.

Never modify an evaluation expectation merely to make a failing agent pass. Any change to a test must have an independently justified ground truth.
Separate scripted tests, live integration tests and real-model quality evaluations.
Where credentials are unavailable, report a blocked validation. Do not fabricate results.
4. Priority 2 — Build operational observability
Extend the current observability system and web dashboard.
Include:

* Runs started, completed, failed and cancelled.
* Success and failure rates per agent.
* Execution latency: P50, P95, P99.
* Queue depth and queue wait duration.
* Worker availability and concurrency.
* Stale execution leases.
* Tool-level failures, retries and denials.
* Approval waiting time.
* Model provider latency and error rates.
* Token usage and estimated cost.
* Cost per successful task.
* Monthly workspace budget utilization.
* Integration health.

Add filtering by workspace, agent, execution status, provider and time window.
Use existing telemetry and execution records as the source of truth. Do not invent metrics in the UI.
5. Priority 3 — Feedback and continuous evaluation
Add user feedback to agent reports:

* Helpful / not helpful.
* Accuracy rating.
* Evidence quality.
* Optional comments.
* Incorrect or missing findings.

Persist feedback with the execution and agent version.
Create a feedback and evaluation view to:

* Identify recurring failure patterns.
* Group feedback by agent and workflow.
* Compare performance between versions.
* Track evaluation improvements and regressions.

Do not automatically train or modify agent prompts from arbitrary user feedback. Use feedback as evaluation data that requires review.
6. Priority 4 — Integrations
Continue the existing integrations strategy.
Prioritize:

1. GitHub Actions for CI/CD and deployment troubleshooting.
2. AWS CloudTrail for security investigations.
3. AWS cost and resource APIs for infrastructure analysis.
4. Deployment history and change correlation for Incident Response.

Each integration must have:

* Least-privilege credentials.
* Input and output validation.
* Timeouts and rate limits.
* Secret handling.
* Audit records.
* Failure handling.
* Integration tests.
* Clear permission boundaries.

Never require unrestricted cloud administrator credentials.
7. Priority 5 — New agents
Evaluate whether these capabilities should be separate agents or extensions of existing agents.
Architecture & System Design Agent
Responsibilities:

* Analyze repository architecture.
* Identify coupling and dependency problems.
* Detect reliability and scalability bottlenecks.
* Evaluate service boundaries.
* Review database and API design.
* Propose architecture decisions with trade-offs.
* Generate architecture diagrams.
* Produce prioritized technical debt reports.

QA & Test Engineering Agent
Responsibilities:

* Identify untested critical paths.
* Generate test plans.
* Generate unit, integration and E2E tests.
* Detect flaky tests.
* Review test quality and coverage.
* Build regression test suites.
* Assess release readiness.

FinOps Agent
Responsibilities:

* Analyze cloud costs and resource utilization.
* Identify idle and underutilized resources.
* Identify infrastructure cost anomalies.
* Propose cost optimization strategies.
* Estimate savings.
* Explain reliability and performance trade-offs.

All three must reuse the existing runtime, contracts, security policies, observability, approval model and evaluation infrastructure.
Do not create agents just to increase the agent count. Implement only capabilities with clearly distinct responsibilities and useful workflows.
8. Priority 6 — Platform-level Agent Supervisor
Design and implement a supervisor as a shared orchestration capability, not an unrestricted autonomous agent.
It must:

* Accept a high-level engineering task.
* Decompose it into bounded subtasks.
* Select suitable registered agents.
* Establish a dependency graph.
* Delegate through the existing handoff mechanism.
* Track execution progress.
* Aggregate evidence and results.
* Identify conflicting findings.
* Ask for clarification when a material ambiguity cannot be resolved safely.
* Produce a consolidated report with references to underlying executions.

Requirements:

* Maximum delegation depth.
* Maximum number of child executions.
* Shared execution deadline.
* Shared token and cost budget.
* Cycle detection.
* Idempotency.
* Cancellation propagation.
* Permission inheritance.
* No privilege escalation.
* No automatic production changes.

Start with sequential or limited-concurrency orchestration. Only introduce parallel delegation when there is a measurable benefit and independent resource budgets are enforced correctly.
The supervisor must not override tool policies or approvals of the underlying agents.
9. Engineering constraints

* SOLID, KISS and DRY.
* Strong TypeScript typing.
* Explicit contracts and validation.
* Deterministic business and security policies.
* Provider abstraction.
* Modular monolith first.
* Avoid premature microservices.
* No unnecessary infrastructure.
* Secure defaults.
* Structured logging and traces.
* Failure isolation and recovery.
* Database migration safety.
* Good developer experience.

Do not make giant files or put unrelated responsibilities into the agent runner. Refactor incrementally when justified by cohesion and testability.
10. Verification and acceptance criteria
Every feature must have:

* Requirement.
* Design decision.
* Implementation.
* Unit tests.
* Integration tests.
* Relevant security tests.
* End-to-end tests where appropriate.
* Documentation.
* Measurable acceptance criteria.

Run all appropriate checks and report actual results.
Update:

* docs/architecture.md
* docs/roadmap.md
* docs/threat-model.md
* docs/verification/
* ADRs where architectural decisions change.

Produce a final report with:

1. Findings.
2. Changes implemented.
3. Tests executed and their results.
4. Remaining risks.
5. External dependencies or credentials needed.
6. Next recommended milestones.

Working approach
Work incrementally. Prioritize security and agent correctness over additional features.
Do not implement all phases in one enormous change. Work in reviewable phases, preserve existing functionality, and make each phase independently testable.
Do not claim production readiness without production-like validation.
Your goal is to make this an engineering platform that delivers trustworthy results, not simply a platform that can run multiple LLM agents.