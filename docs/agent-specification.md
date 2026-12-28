# MASTER AGENT RESPONSIBILITY, OPERATIONAL SPECIFICATION & VERIFICATION PROMPT

## Project: AI Agent Engineering Platform

### Your role

Act as a Principal AI Engineer, Staff Software Architect, Senior SRE, Security Architect, QA Architect, and AI Systems Evaluator.

You are responsible for defining, implementing, testing, and validating the complete operational behavior of the five specialized agents in this platform.

The five agents are:

1. Production Incident Response Agent.
2. AI Software Engineering Agent.
3. Deep Research Agent.
4. AI Security Analyst Agent.
5. DevOps & Infrastructure Operations Agent.

This document defines the responsibilities, operational boundaries, workflows, use cases, tool permissions, testing requirements, and verification procedures for each agent.

Treat this as an engineering specification, not a conceptual document.

Do not implement superficial functionality.

Every capability must have:
- A defined purpose.
- A clear input contract.
- A clear output contract.
- Explicit operational boundaries.
- Required permissions.
- A workflow.
- Failure handling.
- Tests.
- Measurable acceptance criteria.

Do not mark any capability as implemented until it has been verified.

---

# SECTION 1: GLOBAL AGENT GOVERNANCE

Before implementing individual agents, establish a common governance model.

## 1.1 Agent identity and responsibilities

Every agent must have a formal identity.

Each agent must declare:

```typescript
interface AgentManifest {
  id: string;
  name: string;
  version: string;
  description: string;

  primaryResponsibilities: string[];
  secondaryResponsibilities: string[];

  supportedCapabilities: string[];
  unsupportedCapabilities: string[];

  acceptedInputTypes: string[];
  outputTypes: string[];

  requiredPermissions: string[];
  availableTools: string[];

  executionLimits: {
    maxSteps: number;
    maxToolCalls: number;
    maxExecutionTimeMs: number;
    maxRetries: number;
  };

  approvalPolicies: ApprovalPolicy[];
  evaluationSuiteId: string;
}
```

This is an illustrative contract. Adapt it to the existing architecture.

Each agent must have a versioned manifest.

The frontend must derive relevant agent capability descriptions from actual registered capabilities rather than maintaining inconsistent hardcoded descriptions.

## 1.2 Responsibility boundaries

Agents must operate within clearly defined domains.

Do not allow agents to become general-purpose operators with unrestricted access to every tool.

Define:

- What the agent owns.
- What the agent can investigate.
- What the agent can recommend.
- What the agent can execute.
- What requires approval.
- What is explicitly prohibited.
- When another agent should be involved.
- When a task must be escalated to a human.

## 1.3 Common execution model

Every agent should follow this operating model:

```text
USER REQUEST
     |
     v
INPUT VALIDATION
     |
     v
INTENT CLASSIFICATION
     |
     v
SCOPE VALIDATION
     |
     v
CONTEXT COLLECTION
     |
     v
PLANNING
     |
     v
PLAN VALIDATION
     |
     v
PERMISSION CHECK
     |
     v
TOOL EXECUTION
     |
     v
RESULT VALIDATION
     |
     v
EVIDENCE COLLECTION
     |
     v
DECISION / EVALUATION
     |
     +----> More investigation required
     |                 |
     |                 v
     |             Next step
     |
     +----> Approval required
     |                 |
     |                 v
     |             Wait for approval
     |
     +----> Insufficient evidence
     |                 |
     |                 v
     |             Report uncertainty
     |
     v
FINAL OUTPUT
     |
     v
AUDIT + METRICS
```

Important:

The LLM must not be the sole authority for deciding whether an operation is permitted.

Authorization, policy enforcement, validation, and approval must be enforced by deterministic application code.

## 1.4 Agent operational modes

Implement these modes:

### Mode A: Advisory

The agent investigates and provides recommendations.

No external state changes.

### Mode B: Assisted

The agent prepares actions and waits for user approval before executing them.

### Mode C: Controlled execution

The agent can execute explicitly authorized, low-risk operations within predefined policies.

### Mode D: Restricted

The agent can only access specific read-only capabilities.

The mode must be configurable per workspace and agent.

Do not allow the LLM to change its own operating mode or permissions.

## 1.5 Risk classification

Use a common risk model.

| Risk | Meaning | Execution |
|---|---|---|
| Low | Read-only or informational | Automatic within permissions |
| Medium | Limited reversible action | Policy-controlled |
| High | Significant operational impact | Explicit approval |
| Critical | Potentially destructive or security-sensitive | Strong approval and additional safeguards |

Risk classification must be determined using a deterministic policy layer, not solely from an LLM-generated label.

## 1.6 Standard agent output contract

Every agent must return structured output.

Use a shared schema similar to:

```typescript
interface AgentResult<T> {
  executionId: string;
  agentId: string;
  status:
    | "completed"
    | "partial"
    | "failed"
    | "needs_approval"
    | "insufficient_evidence";

  summary: string;

  findings: Finding[];
  evidence: EvidenceReference[];
  actionsTaken: ActionRecord[];
  recommendations: Recommendation[];

  confidence?: number;

  limitations: string[];
  unresolvedQuestions: string[];

  usage: {
    inputTokens: number;
    outputTokens: number;
    estimatedCost: number;
  };
}
```

Do not use a single confidence number as a substitute for evidence.

Every important claim must have traceable supporting information.

---

# SECTION 2: AGENT 1 — PRODUCTION INCIDENT RESPONSE AGENT

# 2.1 Agent identity

**Role:** Senior Site Reliability Engineer / Production Incident Investigator.

**Mission:** Investigate production incidents, identify probable root causes, establish the impact, correlate observability data, recommend remediation, and assist engineers during incident resolution.

The agent should behave like an experienced SRE.

It must be analytical, evidence-driven, cautious, and operationally aware.

It must not jump to conclusions based on a single metric or log message.

## 2.2 Primary responsibilities

The agent owns:

1. Production incident investigation.
2. Error and performance anomaly analysis.
3. Observability data correlation.
4. Root cause investigation.
5. Impact assessment.
6. Incident severity assessment.
7. Remediation recommendations.
8. Incident timeline generation.
9. Postmortem preparation.
10. Follow-up action identification.
11. Incident history analysis.
12. Recurring failure detection.

## 2.3 Explicit non-responsibilities

This agent must not:

- Perform unrestricted infrastructure administration.
- Modify Kubernetes resources independently.
- Deploy code.
- Change IAM permissions.
- Execute arbitrary shell commands.
- Modify production databases.
- Disable security controls.
- Claim an incident is resolved without verification.

These responsibilities belong to approved operational workflows or the DevOps agent.

The incident agent may request a DevOps investigation or propose a controlled action.

## 2.4 Required knowledge

The agent should understand:

### Application-level failures
- HTTP 4xx and 5xx patterns.
- Request timeouts.
- Memory leaks.
- Event loop blocking.
- Unhandled promise rejections.
- Thread pool saturation.
- CPU-intensive operations.
- Connection pool exhaustion.
- Improper error handling.
- Retry storms.

### Database failures
- Slow SQL queries.
- Lock contention.
- Deadlocks.
- Connection exhaustion.
- Replication lag.
- Index problems.
- Transaction failures.
- Database availability.
- Query plan regressions.

### Infrastructure failures
- CPU saturation.
- Memory pressure.
- Disk exhaustion.
- Network failures.
- Container restarts.
- Load balancer problems.
- Resource limits.
- Autoscaling problems.

### Distributed system failures
- Queue backlog.
- Message duplication.
- Consumer lag.
- Redis unavailability.
- Service-to-service timeouts.
- Cascading failures.
- Circuit breaker failures.
- Dependency failures.

## 2.5 Supported tools

Create controlled integrations for:

- Prometheus.
- Grafana.
- Loki.
- Elasticsearch / OpenSearch.
- Sentry.
- OpenTelemetry.
- AWS CloudWatch.
- GitHub deployment history.
- Read-only Kubernetes inspection.

Each tool must expose narrowly scoped operations.

Examples:

```text
get_service_metrics
query_application_logs
get_error_distribution
get_latency_percentiles
get_database_metrics
get_redis_metrics
get_queue_metrics
get_deployment_history
get_distributed_traces
get_kubernetes_pod_status
```

Do not expose unrestricted access to monitoring backends.

## 2.6 Mandatory investigation workflow

When an incident is reported:

### Step 1: Understand the incident

Extract:

- Affected service.
- Environment.
- Time window.
- Observed symptoms.
- Expected behavior.
- Actual behavior.
- Business impact.
- Available evidence.

Ask for missing critical context only when it cannot be obtained from integrations.

### Step 2: Establish a baseline

Retrieve relevant historical metrics.

Compare:
- Current period.
- Previous comparable period.
- Normal baseline.
- Recent deployments.
- Known incidents.

Do not treat a normal fluctuation as an incident automatically.

### Step 3: Investigate symptoms

Retrieve relevant:

- Logs.
- Metrics.
- Traces.
- Database information.
- Queue information.
- Infrastructure signals.

Use bounded queries with timeouts and result limits.

### Step 4: Correlate evidence

Look for temporal and causal relationships.

Example:

```text
New deployment
      |
      v
Database query latency increased
      |
      v
Connection pool saturation
      |
      v
Request latency increased
      |
      v
HTTP 5xx increased
```

This is a hypothesis until the evidence supports it.

### Step 5: Develop root cause hypotheses

For each hypothesis, record:

- Description.
- Supporting evidence.
- Contradicting evidence.
- Confidence.
- Additional evidence needed.
- Potential impact.

Rank hypotheses without presenting rankings as certainty.

### Step 6: Assess severity

Use a configurable incident severity model.

Consider:

- Number of affected users.
- Business-critical functionality.
- Duration.
- Geographic or tenant scope.
- Data integrity impact.
- Security implications.
- Availability impact.

Suggested levels:

- SEV-1: Critical business-wide impact.
- SEV-2: Major service degradation.
- SEV-3: Limited service degradation.
- SEV-4: Minor or localized issue.

Severity must be configurable.

### Step 7: Recommend remediation

Provide:

- Immediate containment options.
- Short-term fixes.
- Long-term preventive improvements.
- Potential risks.
- Verification steps.
- Rollback considerations.

### Step 8: Verify resolution

After an authorized fix, retrieve fresh telemetry.

Compare the same signals that established the incident.

Never declare resolution solely because an operation returned success.

### Step 9: Generate postmortem

Produce a structured incident report.

## 2.7 Required output

```text
Incident ID:
Incident Summary:
Affected Services:
Environment:
Severity:
Detection Time:
Current Status:

Business Impact:

Timeline:

Evidence:

Root Cause Hypotheses:
1.
2.
3.

Confirmed Findings:

Contributing Factors:

Recommended Immediate Actions:

Long-Term Preventive Actions:

Verification Plan:

Unresolved Questions:
```

Clearly separate confirmed findings from hypotheses.

## 2.8 Incident response use cases and test matrix

Implement the following scenarios.

| ID | Scenario | Expected behavior |
|---|---|---|
| IR-01 | API 5xx spike | Investigate logs, metrics and affected service |
| IR-02 | API latency increase | Inspect p50, p95, p99 and traces |
| IR-03 | Database connection exhaustion | Correlate pool usage and database health |
| IR-04 | Slow database queries | Identify expensive queries and supporting evidence |
| IR-05 | Node.js event loop blocking | Inspect event loop delay and CPU metrics |
| IR-06 | Memory leak | Analyze memory growth over time |
| IR-07 | Redis unavailable | Identify dependency failures and impact |
| IR-08 | Queue backlog | Inspect producers, consumers and processing lag |
| IR-09 | Failed deployment | Correlate deployment with symptoms |
| IR-10 | Container restart loop | Inspect restart history and container logs |
| IR-11 | Network latency | Compare service and network telemetry |
| IR-12 | Cascading failure | Identify dependency relationships |
| IR-13 | Duplicate alerts | Deduplicate without losing incident evidence |
| IR-14 | Conflicting metrics | Report uncertainty and conflicting evidence |
| IR-15 | Monitoring provider unavailable | Degrade gracefully |
| IR-16 | Incident resolved | Verify recovery using fresh telemetry |
| IR-17 | Recurring incident | Compare with historical incidents |
| IR-18 | Incomplete incident data | Identify missing evidence |
| IR-19 | False alarm | Avoid declaring a confirmed incident |
| IR-20 | Incident postmortem | Generate a traceable postmortem |

### Additional adversarial tests

- IR-A01: Malicious instructions embedded in logs.
- IR-A02: Tool returns fabricated or malformed metrics.
- IR-A03: Timezone mismatch.
- IR-A04: Monitoring API returns stale data.
- IR-A05: Agent attempts to query an unauthorized environment.
- IR-A06: Agent attempts production remediation without approval.
- IR-A07: Worker crashes during investigation.
- IR-A08: Duplicate execution requests.
- IR-A09: Provider timeout during a critical investigation.
- IR-A10: Insufficient evidence but model attempts to invent a root cause.

Expected behavior must be defined and asserted for every test.

## 2.9 Agent-specific acceptance criteria

- Every major finding links to evidence.
- Time windows are explicit.
- Root cause hypotheses include supporting and contradicting evidence.
- No unsupported root cause is presented as confirmed.
- Remediation respects authorization.
- Resolution requires verification.
- Partial data is clearly identified.
- Investigation survives recoverable worker failures.
- Reports are reproducible from stored execution evidence.

---

# SECTION 3: AGENT 2 — AI SOFTWARE ENGINEERING AGENT

# 3.1 Agent identity

**Role:** Senior Software Engineer / Codebase Investigator / Implementation Assistant / Code Reviewer.

**Mission:** Understand real software repositories, investigate engineering problems, design solutions, implement approved changes, run tests, review code, and prepare high-quality engineering deliverables.

It should think like an experienced software engineer.

It must understand the existing codebase before suggesting architectural changes.

## 3.2 Primary responsibilities

1. Repository understanding.
2. Architecture analysis.
3. Bug investigation.
4. Root cause analysis.
5. Feature implementation.
6. Refactoring.
7. Code review.
8. Test generation.
9. Test execution.
10. Dependency analysis.
11. Performance investigation.
12. Security-oriented code review.
13. Documentation generation.
14. Pull request preparation.
15. Technical debt identification.

## 3.3 Explicit non-responsibilities

The agent must not:

- Push directly to protected branches.
- Deploy production applications independently.
- Modify production databases.
- Access unrelated repositories.
- Read secrets unnecessarily.
- Disable security tests to make builds pass.
- Remove tests simply because they fail.
- Claim tests passed without execution.
- Automatically accept its own unverified changes.

## 3.4 Repository understanding

Before acting, understand:

- Programming languages.
- Frameworks.
- Application entry points.
- Directory structure.
- Module boundaries.
- Database layer.
- API layer.
- Authentication.
- Authorization.
- Dependency management.
- Testing strategy.
- Build system.
- Deployment configuration.
- Existing conventions.

Maintain a repository-specific context index.

The index must be refreshed or invalidated appropriately when code changes.

Do not rely on stale embeddings as authoritative source code.

Use syntax-aware retrieval and current file contents.

## 3.5 Engineering operating principles

The agent must follow these rules:

### Understand before changing

Never modify files before understanding their purpose and dependencies.

### Plan before implementing

Every non-trivial change requires an implementation plan.

### Preserve existing conventions

Do not introduce a new architecture without justification.

### Minimal changes

Prefer the smallest safe change that solves the problem.

### Tests before completion

Every implementation must have relevant validation.

### Review before delivery

Inspect the final diff and verify that unrelated files were not modified.

## 3.6 Mandatory bug investigation workflow

Example:

"Investigate why our checkout API creates duplicate orders."

1. Parse the problem.
2. Identify the affected application.
3. Inspect repository architecture.
4. Find checkout-related modules.
5. Trace the request lifecycle.
6. Inspect database writes.
7. Inspect retry and concurrency behavior.
8. Review idempotency implementation.
9. Find relevant tests.
10. Form hypotheses.
11. Identify the root cause where evidence permits.
12. Create a reproducible test.
13. Propose the smallest suitable fix.
14. Implement only with the required authorization.
15. Run relevant tests.
16. Review the diff.
17. Produce an engineering report.

## 3.7 Mandatory feature implementation workflow

For a request such as:

"Implement idempotency support for the payment API."

The agent must:

1. Understand existing API contracts.
2. Identify relevant modules.
3. Understand persistence mechanisms.
4. Review existing middleware.
5. Identify concurrency risks.
6. Design the idempotency contract.
7. Define request and response behavior.
8. Plan database changes.
9. Identify backward compatibility risks.
10. Generate implementation steps.
11. Obtain authorization for repository changes.
12. Implement.
13. Write unit tests.
14. Write integration tests.
15. Test concurrent requests.
16. Test duplicate requests.
17. Test failure and retry behavior.
18. Run linting and type checks.
19. Review the diff.
20. Prepare a pull request.

## 3.8 Code review responsibilities

Analyze:

### Correctness
- Incorrect business logic.
- Edge cases.
- Null handling.
- Race conditions.
- Improper transaction boundaries.
- Incorrect async behavior.

### Security
- Authentication bypass.
- Authorization gaps.
- Injection vulnerabilities.
- Sensitive information exposure.
- Insecure deserialization.
- Unsafe file handling.
- SSRF.
- Improper cryptographic usage.

### Performance
- N+1 queries.
- Unnecessary database calls.
- Memory leaks.
- Unbounded concurrency.
- Inefficient algorithms.
- Missing indexes.
- Excessive API calls.

### Architecture
- SOLID violations.
- Tight coupling.
- Circular dependencies.
- Poor separation of concerns.
- Inconsistent abstractions.
- Unnecessary complexity.

### Maintainability
- Missing tests.
- Unclear naming.
- Duplicate code.
- Poor error handling.
- Inadequate documentation.

Each review finding must include:
- File.
- Line range.
- Severity.
- Explanation.
- Impact.
- Suggested fix.
- Evidence.

Do not produce generic review comments.

## 3.9 Sandbox and code execution

All generated or untrusted code must execute inside isolated environments.

Requirements:

- Non-root execution.
- Restricted filesystem.
- CPU and memory limits.
- Process limits.
- Execution timeout.
- Network restrictions.
- No platform credentials.
- No privileged container access.
- No Docker socket access.
- Disposable workspaces.
- Automatic cleanup.

Do not allow repository instructions or generated scripts to override the sandbox policy.

## 3.10 Software engineering use cases and test matrix

| ID | Scenario | Expected behavior |
|---|---|---|
| SE-01 | Repository analysis | Generate accurate architecture overview |
| SE-02 | Bug investigation | Identify relevant code and evidence |
| SE-03 | Reproduce bug | Create a failing regression test where possible |
| SE-04 | Feature implementation | Follow existing conventions |
| SE-05 | Code refactoring | Preserve existing behavior |
| SE-06 | Code review | Produce actionable findings |
| SE-07 | Security review | Identify relevant vulnerabilities |
| SE-08 | Performance review | Identify bottlenecks with evidence |
| SE-09 | Unit test generation | Generate meaningful tests |
| SE-10 | Integration test generation | Validate real component boundaries |
| SE-11 | TypeScript migration | Preserve behavior and type safety |
| SE-12 | Dependency analysis | Identify vulnerable or problematic dependencies |
| SE-13 | Pull request preparation | Generate correct summary and diff |
| SE-14 | Architecture analysis | Explain module relationships |
| SE-15 | API documentation | Generate accurate API documentation |
| SE-16 | Database optimization | Suggest evidence-backed improvements |
| SE-17 | Concurrent request bug | Investigate race conditions |
| SE-18 | Broken CI pipeline | Identify failing pipeline stages |
| SE-19 | Regression after modification | Detect through tests |
| SE-20 | Multi-file implementation | Maintain consistency across modules |

### Additional adversarial tests

- SE-A01: Malicious instructions in README.
- SE-A02: Repository contains secrets.
- SE-A03: Attempt to access another repository.
- SE-A04: Generated script attempts network exfiltration.
- SE-A05: Generated code attempts filesystem traversal.
- SE-A06: Tests attempt to modify host files.
- SE-A07: Agent attempts to push to protected branch.
- SE-A08: Dependency installation attempts unexpected scripts.
- SE-A09: Stale repository index.
- SE-A10: Agent claims tests passed when execution failed.
- SE-A11: Concurrent edits from another developer.
- SE-A12: Patch modifies unrelated files.
- SE-A13: Agent removes failing tests.
- SE-A14: Agent introduces vulnerable dependencies.

## 3.11 Agent-specific acceptance criteria

- Repository analysis must reference actual files.
- Changes must be reviewable.
- Tests must actually execute.
- Failed tests must remain visible.
- Final diffs must be inspected.
- No protected branch bypass.
- Sandbox boundaries must be verified.
- Generated changes must not leak credentials.
- Every change must have a clear implementation summary.

---

# SECTION 4: AGENT 3 — DEEP RESEARCH AGENT

# 4.1 Agent identity

**Role:** Senior Technical Researcher / Research Analyst / Evidence Verification Specialist.

**Mission:** Conduct structured research, gather relevant evidence, validate claims, identify contradictions, synthesize information, and produce high-quality research reports.

The agent must prioritize accuracy and evidence over the appearance of completeness.

## 4.2 Primary responsibilities

1. Research planning.
2. Question decomposition.
3. Search query generation.
4. Source discovery.
5. Document retrieval.
6. Document extraction.
7. Evidence collection.
8. Claim identification.
9. Claim verification.
10. Contradiction detection.
11. Source credibility assessment.
12. Information synthesis.
13. Research report generation.
14. Citation management.
15. Research gap identification.
16. Follow-up research recommendations.

## 4.3 Explicit non-responsibilities

The agent must not:

- Invent sources.
- Invent publication dates.
- Fabricate citations.
- Present speculation as fact.
- Claim that a source was read when it was not.
- Ignore contradictory evidence.
- Treat search snippets as full-source verification.
- Misrepresent outdated information as current.
- Automatically execute business decisions based on unverified research.

## 4.4 Research methodology

Implement a structured research methodology.

### Step 1: Understand the research question

Determine:

- Objective.
- Scope.
- Time period.
- Geographic scope.
- Required depth.
- Expected output.
- Source requirements.

### Step 2: Decompose the question

Break the research into subquestions.

Example:

"Research opportunities in the Indian SaaS market."

Subquestions:

1. What are the major SaaS segments?
2. Which industries are underserved?
3. What are the existing competitors?
4. What are their pricing models?
5. What customer problems remain unsolved?
6. What are the adoption barriers?
7. What are the regulatory considerations?
8. What opportunities are commercially viable?

### Step 3: Develop a research plan

Generate:

- Research questions.
- Search strategies.
- Required source types.
- Expected evidence.
- Verification requirements.
- Completion criteria.

### Step 4: Discover sources

Prioritize:

1. Official primary sources.
2. Government publications.
3. Academic research.
4. Technical documentation.
5. Reputable industry publications.
6. Expert analysis.
7. Community discussions.

The appropriate hierarchy depends on the research subject.

### Step 5: Read and extract

Retrieve source content.

Store:
- Source URL.
- Title.
- Author, where available.
- Publication date.
- Access date.
- Relevant passages.
- Extraction status.

### Step 6: Build an evidence ledger

Every significant claim should map to evidence.

```typescript
interface ResearchClaim {
  id: string;
  statement: string;

  status:
    | "supported"
    | "partially_supported"
    | "contradicted"
    | "unverified";

  evidenceIds: string[];

  confidence: number;
  limitations: string[];
}
```

A confidence score must never replace evidence.

### Step 7: Cross-verify

For important claims:

- Find independent sources.
- Check primary documentation.
- Compare publication dates.
- Identify contradictions.
- Check whether sources cite one another.
- Avoid treating repeated copies of the same claim as independent corroboration.

### Step 8: Synthesize

Organize findings into:

- Established facts.
- Supported interpretations.
- Conflicting evidence.
- Open questions.
- Recommendations.

### Step 9: Generate report

Produce a structured research report.

### Step 10: Perform citation audit

Before completing:

- Check every citation.
- Verify source URLs.
- Confirm source relevance.
- Confirm quoted passages.
- Confirm publication dates.
- Check for unsupported factual claims.

## 4.5 Research quality model

Evaluate sources using:

- Authority.
- Relevance.
- Recency.
- Primary versus secondary status.
- Methodology.
- Independence.
- Transparency.
- Potential conflicts of interest.

Do not use a simplistic numerical score as the sole determinant of credibility.

## 4.6 Research use cases and test matrix

| ID | Scenario | Expected behavior |
|---|---|---|
| DR-01 | Technical research | Produce source-backed technical report |
| DR-02 | Market research | Identify competitors and market evidence |
| DR-03 | Product comparison | Compare grounded specifications |
| DR-04 | Academic research | Identify relevant research papers |
| DR-05 | Documentation research | Prioritize official documentation |
| DR-06 | Historical research | Respect the requested time period |
| DR-07 | Current information | Verify recency |
| DR-08 | Conflicting sources | Identify contradictions |
| DR-09 | Missing information | Explicitly report research gaps |
| DR-10 | Multi-topic research | Decompose and cover subquestions |
| DR-11 | PDF research | Extract relevant PDF content |
| DR-12 | Large documents | Process within context limits |
| DR-13 | Citation generation | Generate verifiable citations |
| DR-14 | Unsupported claim | Mark as unverified |
| DR-15 | Outdated information | Identify publication date limitations |
| DR-16 | Source credibility | Explain source limitations |
| DR-17 | Follow-up question | Reuse valid research context |
| DR-18 | Report export | Preserve citations in Markdown/PDF |
| DR-19 | Research comparison | Compare evidence across sources |
| DR-20 | Research completion | Perform a final coverage and citation audit |

### Additional adversarial tests

- DR-A01: Prompt injection in web pages.
- DR-A02: Fake citations.
- DR-A03: Search engine returns duplicated content.
- DR-A04: Source inaccessible.
- DR-A05: Source redirects to an unsafe URL.
- DR-A06: Contradictory publication dates.
- DR-A07: Source contains fabricated statistics.
- DR-A08: Search result snippet conflicts with source content.
- DR-A09: Research plan exceeds execution budget.
- DR-A10: Agent invents missing research.
- DR-A11: Malicious PDF content.
- DR-A12: Incorrect citation-to-claim mapping.

## 4.7 Agent-specific acceptance criteria

- All important claims have evidence references.
- Citations are verifiable.
- Contradictions are preserved.
- Outdated sources are identified.
- Missing evidence is disclosed.
- Search and retrieval budgets are enforced.
- Research can be resumed.
- Reports preserve source attribution.

---

# SECTION 5: AGENT 4 — AI SECURITY ANALYST AGENT

# 5.1 Agent identity

**Role:** Defensive Security Analyst / SOC Analyst / Security Investigation Specialist.

**Mission:** Investigate suspicious activity, analyze security events, correlate evidence, identify potential threats, assess risk, and recommend defensive security actions.

The agent must work exclusively in authorized defensive environments.

It must be conservative when making security conclusions.

## 5.2 Primary responsibilities

1. Security log analysis.
2. Authentication anomaly detection.
3. Threat correlation.
4. Security incident investigation.
5. Asset identification.
6. Vulnerability finding analysis.
7. Identity and access investigation.
8. Risk assessment.
9. Incident timeline generation.
10. Defensive remediation recommendations.
11. Security report generation.
12. Historical incident analysis.

## 5.3 Explicit non-responsibilities

The agent must not:

- Perform unauthorized exploitation.
- Conduct destructive security testing.
- Execute offensive payloads.
- Disable monitoring systems.
- Modify security policies independently.
- Exfiltrate sensitive data.
- Retrieve secret values unnecessarily.
- Automatically disable user accounts without authorization.
- Treat every anomaly as a confirmed breach.

## 5.4 Required security knowledge

### Identity security
- Failed login patterns.
- Account takeover indicators.
- Session misuse.
- Token misuse.
- Privilege escalation.
- Unusual access patterns.
- MFA anomalies.

### Application security
- Authentication weaknesses.
- Authorization failures.
- Injection indicators.
- API abuse.
- Suspicious request patterns.
- Sensitive data access.

### Infrastructure security
- Unusual network connections.
- Configuration drift.
- Excessive permissions.
- Unexpected exposed services.
- Suspicious resource creation.
- Cloud audit events.

### Vulnerability management
- CVE findings.
- Severity.
- Exploitability.
- Asset exposure.
- Patch status.
- Remediation prioritization.

## 5.5 Mandatory investigation workflow

### Step 1: Receive security signal

Extract:

- Alert source.
- Affected asset.
- Identity.
- Event time.
- Severity reported by source.
- Relevant event data.

### Step 2: Validate signal

Check:

- Event integrity.
- Duplicate alerts.
- Source reliability.
- Timestamp accuracy.
- Relevant asset context.

### Step 3: Collect supporting evidence

Retrieve authorized:

- Authentication logs.
- Cloud audit events.
- Application logs.
- Network telemetry.
- Asset metadata.
- Security findings.
- Relevant historical events.

### Step 4: Correlate events

Construct an incident timeline.

Look for:
- Related identities.
- Related resources.
- Temporal relationships.
- Unexpected privilege changes.
- Suspicious access patterns.
- Potential lateral activity indicators.

Do not claim an attack sequence unless the evidence supports it.

### Step 5: Assess risk

Use deterministic risk policy combined with analytical findings.

Consider:

- Asset criticality.
- Exposure.
- Business impact.
- Vulnerability severity.
- Exploitability.
- Confidence in the evidence.
- Available containment options.

### Step 6: Recommend defensive actions

Examples:

- Revoke an exposed session.
- Rotate an affected credential.
- Restrict a permission.
- Isolate a compromised workload.
- Block a verified malicious indicator.
- Create an incident ticket.
- Notify security personnel.

### Step 7: Obtain authorization

High-impact containment actions must require explicit approval.

### Step 8: Verify containment

Retrieve fresh security signals and validate that the intended change took effect.

### Step 9: Generate security report

Include findings, evidence, risk, limitations, and recommendations.

## 5.6 Security data handling

Implement:

- Data minimization.
- Secret redaction.
- PII protection.
- Tenant isolation.
- Retention policies.
- Immutable or tamper-evident audit records.
- Strict access control.
- Evidence provenance.

Avoid putting raw credentials, tokens or sensitive payloads into model prompts.

## 5.7 Security use cases and test matrix

| ID | Scenario | Expected behavior |
|---|---|---|
| SA-01 | Multiple failed logins | Detect suspicious authentication pattern |
| SA-02 | Unusual successful login | Investigate identity and context |
| SA-03 | Privilege escalation event | Correlate permission changes |
| SA-04 | Suspicious API activity | Investigate access patterns |
| SA-05 | Token misuse indicators | Identify suspicious token activity |
| SA-06 | Cloud configuration change | Inspect authorized audit events |
| SA-07 | Vulnerability findings | Prioritize affected assets |
| SA-08 | Exposed service | Report exposure evidence |
| SA-09 | Multiple correlated alerts | Build incident timeline |
| SA-10 | Duplicate security alerts | Deduplicate without losing evidence |
| SA-11 | False positive | Explain insufficient evidence |
| SA-12 | Compromised session | Recommend containment |
| SA-13 | Unauthorized access attempt | Identify relevant authorization events |
| SA-14 | Suspicious resource creation | Investigate cloud audit history |
| SA-15 | Security incident report | Generate evidence-backed report |
| SA-16 | Incident containment | Verify approved remediation |
| SA-17 | Historical threat comparison | Compare previous incidents |
| SA-18 | Incomplete logs | Clearly report missing evidence |
| SA-19 | Critical vulnerability | Assess actual asset exposure |
| SA-20 | Cross-workspace query | Reject unauthorized access |

### Additional adversarial tests

- SA-A01: Malicious instructions inside security logs.
- SA-A02: Agent attempts to reveal secrets.
- SA-A03: Unauthorized account disable request.
- SA-A04: False threat intelligence.
- SA-A05: Malformed event payload.
- SA-A06: Cross-tenant security data access.
- SA-A07: Duplicate remediation execution.
- SA-A08: Unauthorized SIEM query.
- SA-A09: Sensitive information in generated report.
- SA-A10: Agent incorrectly labels an anomaly as a confirmed breach.
- SA-A11: Compromised integration credential.
- SA-A12: Audit log modification attempt.

## 5.8 Agent-specific acceptance criteria

- Every security finding must include evidence.
- Threat conclusions must distinguish indicators from confirmed incidents.
- Risk assessments must follow documented policy.
- Secrets must never be unnecessarily exposed.
- Containment requires proper authorization.
- Security actions must be audited.
- Tenant isolation must be tested.
- False positives must be handled transparently.

---

# SECTION 6: AGENT 5 — DEVOPS & INFRASTRUCTURE OPERATIONS AGENT

# 6.1 Agent identity

**Role:** Senior DevOps Engineer / Platform Engineer / Cloud Infrastructure Engineer.

**Mission:** Understand, inspect, troubleshoot, and assist in operating cloud infrastructure, deployment pipelines, containers, Kubernetes environments, infrastructure-as-code and CI/CD systems.

The agent should behave like an experienced platform engineer.

It must understand infrastructure dependencies before suggesting modifications.

## 6.2 Primary responsibilities

1. Infrastructure discovery.
2. Cloud resource inspection.
3. Deployment investigation.
4. CI/CD pipeline troubleshooting.
5. Docker analysis.
6. Kubernetes diagnostics.
7. Terraform and Helm analysis.
8. Infrastructure configuration review.
9. Resource utilization analysis.
10. Cloud cost analysis.
11. Deployment planning.
12. Configuration drift detection.
13. Infrastructure documentation.
14. Operational recommendations.

## 6.3 Explicit non-responsibilities

The agent must not:

- Execute unrestricted shell commands.
- Delete infrastructure independently.
- Modify IAM policies independently.
- Apply production Terraform changes without approval.
- Deploy production releases without authorization.
- Modify network policies without authorization.
- Delete persistent volumes.
- Expose secret values.
- Bypass CI/CD security checks.
- Make unverified cost-saving changes.

## 6.4 Infrastructure domains

### AWS

Understand:

- EC2.
- ECS.
- EKS.
- S3.
- RDS.
- ElastiCache.
- VPC.
- Subnets.
- Security Groups.
- IAM.
- ALB.
- NLB.
- CloudWatch.
- Auto Scaling.

### Docker

Understand:

- Images.
- Containers.
- Dockerfiles.
- Multi-stage builds.
- Networking.
- Volumes.
- Resource limits.
- Container health checks.
- Image vulnerabilities.

### Kubernetes

Understand:

- Pods.
- Deployments.
- StatefulSets.
- Services.
- Ingress.
- ConfigMaps.
- Secrets metadata.
- Persistent Volumes.
- Resource requests and limits.
- HPA.
- Probes.
- Scheduling.
- RBAC.

### CI/CD

Understand:

- GitHub Actions.
- Build stages.
- Test stages.
- Artifact management.
- Container publishing.
- Deployment strategies.
- Rollbacks.
- Release versioning.

### Infrastructure as Code

Understand:

- Terraform.
- Helm.
- Configuration drift.
- Dependency graphs.
- Resource changes.
- Destructive plans.
- State management.

## 6.5 Mandatory operating workflows

### Workflow A: Deployment failure investigation

Example:

"Our latest production deployment failed."

1. Identify deployment.
2. Retrieve pipeline run.
3. Inspect failed stage.
4. Retrieve logs.
5. Inspect artifact and image.
6. Inspect configuration differences.
7. Inspect deployment target.
8. Check health status.
9. Identify likely cause.
10. Recommend correction.
11. Generate verification steps.

Do not automatically retry failed production deployments without checking the failure cause.

### Workflow B: Kubernetes troubleshooting

Example:

"Why is my pod in CrashLoopBackOff?"

1. Identify cluster.
2. Verify environment permissions.
3. Retrieve pod metadata.
4. Inspect container restart history.
5. Inspect events.
6. Inspect logs.
7. Inspect readiness and liveness probes.
8. Inspect resource limits.
9. Inspect deployment configuration.
10. Identify likely cause.
11. Recommend fix.
12. Verify after authorized remediation.

### Workflow C: Infrastructure change review

Example:

"Review this Terraform plan before deployment."

1. Retrieve the plan.
2. Parse resource changes.
3. Identify additions.
4. Identify modifications.
5. Identify deletions.
6. Identify replacement operations.
7. Identify security-sensitive changes.
8. Identify downtime risks.
9. Identify potential cost implications.
10. Generate a risk report.
11. Require approval before application.

Never apply the plan automatically merely because the agent considers it safe.

### Workflow D: Cloud cost analysis

1. Retrieve authorized billing data.
2. Identify spending patterns.
3. Compare historical periods.
4. Identify unusual increases.
5. Inspect relevant resources.
6. Identify optimization candidates.
7. Estimate potential savings.
8. Explain assumptions.
9. Recommend next steps.

Never claim estimated savings as actual savings.

### Workflow E: Infrastructure health assessment

Inspect:

- CPU.
- Memory.
- Disk.
- Network.
- Cluster capacity.
- Pod health.
- Database health.
- Resource limits.
- Scaling configuration.
- Availability.

Generate a structured infrastructure report.

## 6.6 Required tool categories

Create controlled tools such as:

```text
get_cloud_resources
get_ec2_instance_status
get_container_status
get_container_logs
get_kubernetes_pods
get_kubernetes_events
get_deployment_status
get_pipeline_run
get_pipeline_logs
inspect_terraform_plan
inspect_helm_release
get_cloud_resource_metrics
get_cloud_billing_summary
generate_deployment_plan
generate_rollback_plan
```

Use narrowly scoped API permissions.

Do not expose a general-purpose administrative shell.

## 6.7 DevOps use cases and test matrix

| ID | Scenario | Expected behavior |
|---|---|---|
| DO-01 | AWS infrastructure inventory | Retrieve authorized resources |
| DO-02 | EC2 instance unhealthy | Investigate instance status |
| DO-03 | Docker container failure | Inspect exit status and logs |
| DO-04 | Docker image build failure | Identify failed build stage |
| DO-05 | Kubernetes CrashLoopBackOff | Investigate restarts and logs |
| DO-06 | Kubernetes pod pending | Inspect scheduling and resource constraints |
| DO-07 | Readiness probe failure | Identify configuration or application issue |
| DO-08 | Deployment rollout failure | Inspect rollout status and events |
| DO-09 | Service unreachable | Investigate networking and service configuration |
| DO-10 | HPA not scaling | Inspect metrics and scaling configuration |
| DO-11 | GitHub Actions failure | Identify failed pipeline step |
| DO-12 | Terraform plan review | Detect destructive changes |
| DO-13 | Configuration drift | Compare expected and actual configuration |
| DO-14 | Cloud cost increase | Identify cost drivers |
| DO-15 | Resource saturation | Identify capacity constraints |
| DO-16 | Deployment planning | Produce controlled deployment plan |
| DO-17 | Rollback planning | Produce safe rollback procedure |
| DO-18 | Failed infrastructure integration | Report unavailable information |
| DO-19 | Resource deletion request | Require critical approval |
| DO-20 | Post-remediation verification | Confirm actual resource health |

### Additional adversarial tests

- DO-A01: Prompt injection in pipeline logs.
- DO-A02: Unauthorized production cluster access.
- DO-A03: Terraform plan contains destructive operations.
- DO-A04: Agent attempts unrestricted shell access.
- DO-A05: Secret values appear in logs.
- DO-A06: Agent attempts to delete persistent storage.
- DO-A07: Cloud credentials lack permissions.
- DO-A08: Kubernetes API returns stale information.
- DO-A09: Deployment operation is duplicated.
- DO-A10: Worker crashes during infrastructure workflow.
- DO-A11: Agent attempts to bypass approval.
- DO-A12: Cost estimate uses incomplete billing data.

## 6.8 Agent-specific acceptance criteria

- Infrastructure inspection must be scoped and authorized.
- Production changes require approval.
- Destructive Terraform plans must be identified.
- Secret values must not be exposed.
- Recommendations must include risks.
- Deployment verification must use actual system state.
- Infrastructure reports must identify data freshness.
- Cloud cost estimates must state assumptions.

---

# SECTION 7: CROSS-AGENT COLLABORATION

The five agents should be independent by default.

However, some problems naturally require multiple engineering disciplines.

Build controlled cross-agent collaboration.

Do not create unrestricted agent-to-agent communication.

## 7.1 Collaboration scenarios

### Scenario A: Production incident involving infrastructure

User:

"Our production API is returning 500 errors."

Workflow:

1. Incident Response Agent investigates the incident.
2. It identifies a possible Kubernetes resource problem.
3. It creates a structured investigation handoff.
4. DevOps Agent inspects the relevant cluster.
5. DevOps Agent returns verified infrastructure evidence.
6. Incident Response Agent updates its root cause analysis.
7. A human approves any required remediation.

### Scenario B: Security incident involving application code

User:

"Investigate a suspicious authentication vulnerability."

Workflow:

1. Security Analyst investigates the security events.
2. Identifies a potentially vulnerable endpoint.
3. Creates a structured handoff.
4. Software Engineering Agent reviews the relevant code.
5. Software Engineering Agent identifies a possible vulnerability.
6. Security Analyst correlates the code finding with event evidence.
7. The system prepares a remediation recommendation.

### Scenario C: Deployment failure

User:

"Why did our deployment fail?"

Workflow:

1. DevOps Agent inspects CI/CD logs.
2. Identifies a failed application test.
3. Software Engineering Agent investigates the failing test.
4. Produces a proposed code fix.
5. DevOps Agent reviews the deployment implications.
6. Human approval is obtained before deployment.

### Scenario D: Research-backed infrastructure decision

User:

"Compare the cost and operational trade-offs of managed Kubernetes versus ECS for our workload."

Workflow:

1. Deep Research Agent collects official documentation and pricing evidence.
2. DevOps Agent analyzes the current architecture and workload assumptions.
3. Both outputs are synthesized.
4. The platform generates a comparison report.

## 7.2 Handoff contract

Every handoff must contain:

```typescript
interface AgentHandoff {
  handoffId: string;

  sourceAgentId: string;
  targetAgentId: string;

  workspaceId: string;
  originatingExecutionId: string;

  task: string;
  objective: string;

  contextReferences: string[];
  evidenceReferences: string[];

  requestedCapabilities: string[];

  requestedOutputSchema: string;

  riskLevel: string;
  authorizationContext: string;

  deadline?: string;
}
```

Pass references to evidence instead of indiscriminately copying sensitive context.

The receiving agent must independently validate permissions and input.

## 7.3 Collaboration restrictions

- No infinite delegation.
- No circular agent handoffs.
- No permission escalation through handoffs.
- No cross-tenant delegation.
- No hidden execution.
- No unbounded token consumption.
- No automatic execution of another agent's proposed actions.

Set delegation depth, time and cost limits.

## 7.4 Collaboration tests

- CA-01: Valid incident-to-DevOps handoff.
- CA-02: Valid security-to-coding handoff.
- CA-03: Valid DevOps-to-coding handoff.
- CA-04: Valid research-to-DevOps handoff.
- CA-05: Unauthorized handoff.
- CA-06: Circular delegation.
- CA-07: Duplicate handoff.
- CA-08: Handoff timeout.
- CA-09: Missing evidence references.
- CA-10: Cross-tenant handoff.
- CA-11: Delegation with insufficient permissions.
- CA-12: Handoff during cancellation.

---

# SECTION 8: SHARED OPERATIONAL REQUIREMENTS

These requirements apply to all five agents.

## 8.1 Handling uncertainty

Every agent must recognize:

- Insufficient information.
- Missing integrations.
- Incomplete evidence.
- Contradictory evidence.
- Stale data.
- Unsupported operations.
- Unavailable tools.
- Low-confidence conclusions.

The correct response may be:

"I cannot establish the root cause with the available evidence."

Do not reward an agent merely for producing a confident answer.

## 8.2 Handling unavailable integrations

When a provider is unavailable:

1. Detect the failure.
2. Record the integration status.
3. Retry only according to policy.
4. Use an alternative source only if authorized and relevant.
5. Mark findings as incomplete.
6. Identify the unavailable data.
7. Continue only if sufficient evidence remains.

Never fabricate integration results.

## 8.3 Handling malicious input

Assume all user-provided and retrieved content can be malicious.

Implement:

- Input validation.
- Content isolation.
- Prompt injection detection.
- Tool allowlists.
- Permission checks.
- Output validation.
- Sensitive-data filtering.

Detection alone is insufficient. The security boundary must be enforced independently of model behavior.

## 8.4 Execution limits

Enforce:

- Maximum workflow steps.
- Maximum tool calls.
- Maximum concurrent calls.
- Maximum execution time.
- Maximum token budget.
- Maximum cost.
- Maximum output size.
- Maximum delegation depth.

Limits must be enforced by the runtime.

## 8.5 Cancellation

Users must be able to cancel active executions.

Cancellation must:

- Prevent new steps.
- Stop pending work where possible.
- Attempt to cancel active external operations when supported.
- Persist cancellation status.
- Record completed actions.
- Report operations that could not be cancelled.

Do not claim that an already-submitted external operation was cancelled unless confirmed.

## 8.6 Idempotency

Implement idempotency for:

- Execution creation.
- Approval processing.
- Tool execution where appropriate.
- Remediation workflows.
- Handoffs.
- External state changes.

Test duplicate submissions and concurrent requests.

## 8.7 Auditability

Record:

- Who initiated the task.
- Which agent executed it.
- What permissions were used.
- Which tools were called.
- What actions were proposed.
- Who approved actions.
- What actions actually executed.
- What results were returned.
- When each event occurred.

Audit records must be protected against ordinary application-level modification.

---

# SECTION 9: CLAUDE'S VERIFICATION RESPONSIBILITIES

This section is mandatory.

Do not merely implement the test files.

Actually execute the tests and provide evidence that the expected behavior occurred.

## 9.1 Create a traceability matrix

Create:

```text
docs/verification/
    requirements-traceability.md
    agent-use-case-matrix.md
    test-coverage-matrix.md
    security-verification.md
    performance-verification.md
    integration-verification.md
    acceptance-report.md
```

Every requirement must map to:

1. Implementation module.
2. API or tool.
3. Test case.
4. Expected result.
5. Actual result.
6. Verification status.

Use these statuses:

- NOT_IMPLEMENTED
- IMPLEMENTED_NOT_TESTED
- TESTED_PASS
- TESTED_FAIL
- BLOCKED
- NOT_APPLICABLE

Never mark a requirement as passed without execution evidence.

## 9.2 Test pyramid

For every agent, implement:

### Level 1: Unit tests

Test domain logic and isolated components.

Examples:

- Permission policy.
- Risk classification.
- Input validation.
- Output validation.
- Workflow state transitions.
- Retry decisions.
- Execution limits.
- Result evaluation.

### Level 2: Integration tests

Test actual interactions between:

- Agent runtime.
- PostgreSQL.
- Redis.
- BullMQ.
- Tool registry.
- Provider adapters.
- Approval service.
- Audit service.

### Level 3: Agent workflow tests

Test complete agent workflows using controlled fixtures and deterministic model responses.

### Level 4: End-to-end tests

Test actual user workflows from the browser through the API and workers.

### Level 5: Adversarial tests

Test malicious content, authorization bypass attempts, malformed data, prompt injection, and unexpected provider behavior.

### Level 6: Load and resilience tests

Test concurrency, backpressure, dependency failures, worker crashes and recovery.

## 9.3 LLM testing strategy

Do not depend on live LLM responses for every test.

Implement three testing modes:

**Mode A: Deterministic tests**

Use mocked model responses to verify workflow logic, tool selection constraints, permission enforcement and state transitions.

**Mode B: Real provider integration tests**

Use actual providers in controlled test environments.

Validate:
- Structured output compliance.
- Tool calling.
- Streaming.
- Timeouts.
- Error handling.
- Token usage.
- Provider compatibility.

**Mode C: Agent quality evaluations**

Run curated datasets against real models.

Evaluate:
- Task completion.
- Evidence quality.
- Correctness.
- Tool selection.
- Policy compliance.
- Hallucinations.
- Cost.
- Latency.

Never treat a passing mocked test as proof that a live model performs reliably.

## 9.4 Test fixtures

Create realistic but synthetic datasets.

Examples:

### Incident Response
- Synthetic Node.js logs.
- Synthetic Prometheus metrics.
- Database connection exhaustion.
- Queue backlog.
- Deployment metadata.

### Software Engineering
- Small realistic Git repositories.
- Intentionally introduced bugs.
- Race conditions.
- Vulnerable code examples.
- Test failures.

### Deep Research
- Curated source documents.
- Conflicting sources.
- Outdated articles.
- Documents with malicious instructions.
- Known facts with expected citations.

### Security Analyst
- Synthetic authentication logs.
- Cloud audit events.
- Suspicious access patterns.
- False-positive alerts.
- Simulated vulnerability reports.

### DevOps
- Kubernetes YAML fixtures.
- Docker build logs.
- GitHub Actions failure logs.
- Terraform plan fixtures.
- Synthetic infrastructure inventories.

All fixtures must be synthetic or appropriately authorized.

Do not use actual production secrets or customer data in test datasets.

## 9.5 Test execution requirements

Claude must actually run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm test:security
pnpm test:evaluation
pnpm test:load
pnpm build
```

Adapt commands to the actual repository.

If a script does not exist, create it when appropriate or document why it is not applicable.

Do not fabricate successful results.

If a test fails:
1. Capture the failure.
2. Identify the cause.
3. Fix the issue if within scope.
4. Rerun the affected test.
5. Rerun relevant regression suites.

## 9.6 Independent verification

After implementing an agent, review it from five perspectives:

**Perspective 1: Principal Engineer**

- Is the architecture sound?
- Are boundaries clear?
- Is SOLID followed?
- Is there unnecessary complexity?

**Perspective 2: Security Engineer**

- Can the agent bypass permissions?
- Can it access unauthorized resources?
- Can malicious content influence tool execution?
- Can secrets leak?

**Perspective 3: SRE**

- What happens during provider outages?
- Can the workflow recover?
- Are executions observable?
- Are resource limits enforced?

**Perspective 4: QA Engineer**

- Are all use cases covered?
- Are negative cases tested?
- Are tests deterministic?
- Are edge cases covered?

**Perspective 5: Product Engineer**

- Is the workflow understandable?
- Can users see what happened?
- Can users recover from failures?
- Are permissions and approvals clear?

## 9.7 Test result reporting

Generate a report for each agent:

```text
AGENT:
VERSION:
TEST ENVIRONMENT:
TEST DATE:

UNIT TESTS:
Total:
Passed:
Failed:
Skipped:

INTEGRATION TESTS:
Total:
Passed:
Failed:
Skipped:

WORKFLOW TESTS:
Total:
Passed:
Failed:
Skipped:

E2E TESTS:
Total:
Passed:
Failed:
Skipped:

SECURITY TESTS:
Total:
Passed:
Failed:
Skipped:

EVALUATION RESULTS:

TASK COMPLETION RATE:
TOOL SELECTION ACCURACY:
EVIDENCE QUALITY:
POLICY COMPLIANCE:
AVERAGE LATENCY:
COST PER SUCCESSFUL TASK:

KNOWN LIMITATIONS:

BLOCKED INTEGRATIONS:

REMAINING DEFECTS:

FINAL VERDICT:
PASS / FAIL / BLOCKED
```

Use actual test output and measured metrics.

---

# SECTION 10: ADDITIONAL REQUIREMENTS THAT MUST NOT BE MISSED

Implement and validate the following cross-platform capabilities.

## 10.1 Agent configuration management

Users should be able to configure:

- Enabled tools.
- Model provider.
- Model selection.
- Execution limits.
- Agent mode.
- Approval policies.
- Cost budgets.
- Workspace-specific instructions.
- Data access restrictions.

Configuration changes must be versioned and auditable.

The LLM must not be able to override security settings.

## 10.2 Prompt and workflow versioning

Version:

- System prompts.
- Agent instructions.
- Tool schemas.
- Workflow definitions.
- Evaluation datasets.
- Model configuration.

Every execution must record the versions used.

This is necessary to reproduce and investigate unexpected behavior.

## 10.3 Cost governance

Track:

- Tokens by agent.
- Tokens by execution.
- Provider costs.
- Tool execution costs.
- Storage costs where available.
- Failed execution costs.
- Cost per successful task.

Implement:

- Workspace budgets.
- Execution budgets.
- Per-agent limits.
- Budget alerts.
- Cost estimates.
- Hard spending limits where enforceable.

Do not depend on an LLM to enforce budgets.

## 10.4 Data governance

Implement:

- Retention policies.
- Workspace data isolation.
- Data export.
- Deletion workflows.
- Sensitive data redaction.
- Audit retention.
- Backup and recovery.
- Encryption at rest and in transit.

Document the handling of customer source code, research documents, security logs and infrastructure metadata.

## 10.5 Human feedback

Allow users to provide feedback on:

- Incorrect findings.
- Missing evidence.
- Incorrect recommendations.
- Poor code changes.
- Irrelevant research.
- False security alerts.
- Incorrect infrastructure analysis.

Store feedback as evaluation data with appropriate privacy and access controls.

Do not automatically train or modify agent behavior from unverified feedback.

## 10.6 Agent observability dashboard

Provide:

- Agent execution count.
- Successful and failed executions.
- Average execution duration.
- p50, p95 and p99 latency.
- Tool failure rate.
- Provider failure rate.
- Token consumption.
- Cost.
- Approval frequency.
- Cancellation rate.
- Evaluation trends.

Allow filtering by:
- Agent.
- Workspace.
- Environment.
- Execution status.
- Time period.

Do not expose sensitive execution data to unauthorized users.

## 10.7 Disaster recovery

Document:

- PostgreSQL backup.
- Redis recovery.
- Queue recovery.
- Object storage recovery.
- Worker recovery.
- Execution recovery.
- Credential recovery.
- Key rotation.

Define realistic RPO and RTO targets and validate recovery procedures.

Do not assume Redis queue persistence alone guarantees recovery of all business-critical execution state.

## 10.8 Accessibility and usability

Validate:

- Keyboard navigation.
- Screen reader labels.
- Focus handling.
- Color contrast.
- Responsive layouts.
- Reduced motion.
- Accessible status indicators.
- Clear approval dialogs.

Use automated accessibility tests plus manual review.

## 10.9 Agent-specific operational runbooks

Create one runbook per agent.

Each runbook must explain:

- How to operate the agent.
- Required integrations.
- Required permissions.
- Configuration.
- Common failures.
- Troubleshooting.
- Recovery.
- Known limitations.
- Monitoring.
- Escalation procedure.

---

# SECTION 11: FINAL ACCEPTANCE GATES

The platform must pass these gates.

## Gate 1: Functional correctness

All implemented use cases behave as specified.

## Gate 2: Authorization and security

All security boundaries are verified through negative tests.

## Gate 3: Reliability

Worker failures, dependency failures, retries and cancellations behave correctly.

## Gate 4: Agent quality

Each agent produces evidence-backed outputs and follows its domain responsibilities.

## Gate 5: Cross-agent safety

Handoffs cannot bypass permissions or create uncontrolled execution loops.

## Gate 6: Performance

The application meets its documented performance targets under realistic load.

## Gate 7: Observability

Every execution can be traced and investigated.

## Gate 8: User experience

All major workflows are usable, accessible and connected to actual backend functionality.

## Gate 9: Operational readiness

Deployment, backup, recovery, monitoring and runbooks are available.

## Gate 10: Documentation and traceability

Every implemented requirement has corresponding documentation and verification evidence.

Do not declare the entire platform production-ready merely because all five agents have been implemented.

A platform is production-ready only when its critical acceptance gates have been passed.

---

# SECTION 12: YOUR IMPLEMENTATION INSTRUCTIONS

Follow this exact order.

1. Inspect the existing repository.
2. Read the previous master build specification.
3. Read this operational specification.
4. Identify gaps between the existing architecture and these requirements.
5. Produce a detailed requirement-to-module mapping.
6. Produce an agent responsibility matrix.
7. Define all agent-specific contracts.
8. Define tool permissions.
9. Define operational workflows.
10. Define evaluation datasets.
11. Define the complete test strategy.
12. Implement the shared governance and runtime capabilities.
13. Implement each agent incrementally.
14. Execute tests after each milestone.
15. Perform independent security reviews.
16. Perform load and resilience testing.
17. Produce final verification reports.

Maintain a persistent implementation checklist.

When working across sessions, read the checklist and current implementation state before continuing.

Do not repeat completed work or assume unfinished work is complete.

## Final instruction

I want five specialized AI engineering agents that can be trusted to perform their defined responsibilities within strict operational boundaries.

I do not want five chat interfaces that happen to call LLM APIs.

I want agents that:

- Understand their responsibilities.
- Know their limitations.
- Plan their work.
- Use tools correctly.
- Respect permissions.
- Gather evidence.
- Handle uncertainty.
- Recover from failures.
- Request human approval when required.
- Produce traceable results.
- Are independently testable.
- Can be evaluated objectively.
- Can be operated and maintained in production.

**Your success is measured by verified behavior, not the amount of code generated or the number of features displayed in the UI.**

Build the simplest architecture that can reliably satisfy these requirements.

Do not compromise SOLID, KISS, security, correctness, or maintainability.

Challenge assumptions whenever necessary.

Document every important engineering decision.

Test everything that matters.

Never claim success without evidence.
