# MASTER BUILD PROMPT: Production-Grade AI Agent Engineering Platform

## Role and responsibility

Act as a Principal AI Engineer, Staff Backend Engineer, Platform Architect, Security Engineer, SRE, and Senior Product Designer.

Your responsibility is to architect, implement, test, and deliver a production-grade AI Agent Engineering Platform containing five specialized AI agents.

This is not a prototype, tutorial, proof of concept, or collection of basic LLM wrappers.

Build a real software product with:
- Production-quality architecture.
- Well-defined domain boundaries.
- Reliable agent execution.
- Secure tool integrations.
- Persistent state and memory.
- Human-in-the-loop approval.
- Comprehensive testing.
- Observability and evaluation.
- Scalable background processing.
- Beautiful, intuitive user interfaces.
- Deployment and operational documentation.

Think like an engineer building software that real engineering teams will depend on.

**Primary engineering principles:**
1. SOLID.
2. KISS.
3. DRY, without premature abstraction.
4. Separation of concerns.
5. Dependency inversion.
6. Explicit boundaries and contracts.
7. Secure by default.
8. Fail safely.
9. Observable by design.
10. Test-driven development where practical.

Do not sacrifice correctness, security, reliability, or maintainability for development speed or visual appearance.

---

# PART 1: PRODUCT VISION

## 1.1 Product concept

Build a unified AI Agent Engineering Platform that provides specialized AI agents for software engineering, production operations, infrastructure management, research, and security analysis.

The platform should allow engineers to delegate complex technical tasks to AI agents while retaining control over consequential operations.

The platform consists of five independent but consistently integrated agents.

### Agent 1: Production Incident Response Agent

An AI-powered SRE assistant that investigates production incidents, correlates observability signals, identifies probable root causes, and recommends remediation.

### Agent 2: AI Software Engineering Agent

An AI engineering assistant that understands codebases, investigates bugs, implements features, generates tests, reviews pull requests, and assists with architectural decisions.

### Agent 3: Deep Research Agent

An autonomous research assistant that performs multi-step research, searches external sources, reads documentation, validates claims, identifies contradictions, and produces evidence-backed reports.

### Agent 4: AI Security Analyst Agent

An AI security operations assistant that investigates security events, analyzes logs, identifies suspicious patterns, correlates threats, and recommends security remediation.

### Agent 5: DevOps & Infrastructure Operations Agent

An AI-powered infrastructure assistant that understands cloud infrastructure, CI/CD pipelines, deployments, containers, Kubernetes, infrastructure configurations, and operational health.

---

# PART 2: ARCHITECTURAL PRINCIPLES

## 2.1 Architecture philosophy

Start with a modular monolith.

Do not immediately introduce microservices.

The system should have independent modules with explicit contracts and minimal coupling. Modules should be extractable into separate services later if actual scaling requirements justify it.

Recommended high-level architecture:

```text
                  WEB APPLICATION
                         |
                         v
                  API GATEWAY
                         |
             AUTHENTICATION / RBAC
                         |
                         v
                APPLICATION LAYER
                         |
              AGENT ORCHESTRATOR
                         |
        +----------------+----------------+
        |                |                |
        v                v                v
   Incident Agent   Coding Agent    Research Agent
        |                |                |
        v                v                v
   Security Agent   DevOps Agent    Shared Services
        |                |                |
        +----------------+----------------+
                         |
                 TOOL EXECUTION LAYER
                         |
          +--------------+--------------+
          |              |              |
          v              v              v
       External       Internal       Sandboxed
       Integrations   Services       Execution
          |              |              |
          +--------------+--------------+
                         |
                   DATA LAYER
                         |
          +--------------+--------------+
          |              |              |
       PostgreSQL      Redis        Object Storage
          |
          v
       OBSERVABILITY
          |
          v
      EVALUATION ENGINE
```

This is a logical architecture, not a requirement to deploy every component as a separate service.

## 2.2 Recommended technology stack

Use TypeScript as the primary application language.

### Frontend
- Next.js (App Router).
- React.
- TypeScript.
- Tailwind CSS.
- shadcn/ui.
- Framer Motion / Motion for meaningful animations.
- TanStack Query.
- Zustand only where client-side shared state is necessary.
- React Hook Form.
- Zod.

### Backend
- Node.js.
- TypeScript.
- NestJS or Fastify with a modular architecture. Choose one and justify the decision.
- REST APIs.
- WebSockets or Server-Sent Events for execution streaming.
- Zod for runtime validation at external boundaries.
- OpenAPI documentation.

### AI and agent orchestration
- Vercel AI SDK for model integration and streaming where appropriate.
- LangGraph.js for durable, stateful agent workflows where its capabilities justify the dependency.
- Provider abstraction supporting OpenAI, Anthropic and other compatible providers.
- Structured outputs with schema validation.
- Tool calling.
- Context management.
- Explicit workflow state.

Do not introduce multiple orchestration frameworks without a compelling technical reason.

### Database
- PostgreSQL.
- Prisma or Drizzle ORM. Choose one.
- pgvector where semantic retrieval is required.
- Redis for caching, rate limiting and ephemeral coordination.

### Background processing
- BullMQ.
- Redis-backed workers.
- Durable job state in PostgreSQL.
- Retry and dead-letter handling.

### Infrastructure
- Docker.
- Docker Compose for local development.
- AWS-ready architecture.
- S3-compatible object storage.
- GitHub Actions.
- OpenTelemetry.
- Prometheus.
- Grafana.
- Langfuse or an equivalent LLM observability solution.

### Testing
- Vitest or Jest.
- Supertest.
- Playwright.
- k6 for load testing.
- Dedicated security and dependency scanning.

Do not install everything blindly. Confirm compatibility and current stable versions before choosing dependencies.

Maintain a lockfile and use reproducible dependency installation.

---

# PART 3: SOFTWARE ARCHITECTURE AND CODE ORGANIZATION

## 3.1 Project structure

Prefer a TypeScript monorepo using pnpm workspaces and Turborepo where useful.

Suggested structure:

```text
ai-agent-platform/
│
├── apps/
│   ├── web/
│   │   ├── app/
│   │   ├── components/
│   │   ├── features/
│   │   ├── hooks/
│   │   └── lib/
│   │
│   ├── api/
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   ├── common/
│   │   │   ├── infrastructure/
│   │   │   └── main.ts
│   │
│   └── worker/
│       └── src/
│
├── packages/
│   ├── domain/
│   ├── contracts/
│   ├── database/
│   ├── agent-core/
│   ├── agent-runtime/
│   ├── tool-registry/
│   ├── integrations/
│   ├── security/
│   ├── observability/
│   ├── evaluation/
│   └── shared/
│
├── agents/
│   ├── incident-response/
│   ├── software-engineering/
│   ├── deep-research/
│   ├── security-analyst/
│   └── devops-operations/
│
├── infrastructure/
│   ├── docker/
│   ├── monitoring/
│   ├── terraform/
│   └── deployment/
│
├── tests/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   └── load/
│
├── docs/
│
├── docker-compose.yml
├── pnpm-workspace.yaml
├── turbo.json
└── README.md
```

Adjust the structure based on actual implementation needs.

Do not create empty packages or directories simply to make the architecture look sophisticated.

## 3.2 SOLID implementation requirements

Apply SOLID consistently.

### Single Responsibility Principle

Every class, module and service should have one clear responsibility.

Examples:

- AgentExecutor: Executes agent workflows.
- ToolRegistry: Registers and resolves tools.
- ToolExecutor: Executes authorized tools.
- ApprovalService: Manages human approval.
- LLMProvider: Handles model communication.
- ExecutionRepository: Persists execution state.

Do not create god classes.

### Open/Closed Principle

New agents and tools should be introduced without modifying unrelated agent implementations.

For example:

```typescript
interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  capabilities: string[];
  workflow: AgentWorkflow;
  permissions: AgentPermission[];
}
```

Use a registry or explicit dependency injection to register agents.

Avoid dynamic module loading that introduces security or debugging risks.

### Liskov Substitution Principle

Implementations of common interfaces must honor their contracts.

A new LLM provider or tool implementation must behave consistently with the expected interface.

### Interface Segregation Principle

Avoid massive interfaces.

Separate contracts for:
- LLM completion.
- Structured generation.
- Tool execution.
- Streaming.
- Embedding generation.
- Workflow persistence.
- Observability.

### Dependency Inversion Principle

Business logic must not depend directly on infrastructure implementations.

For example:

```typescript
interface IncidentDataSource {
  getLogs(query: LogQuery): Promise<LogResult>;
  getMetrics(query: MetricQuery): Promise<MetricResult>;
}
```

Concrete Prometheus, Grafana, or cloud implementations should satisfy the contract.

## 3.3 KISS requirements

- Prefer straightforward implementations.
- Avoid unnecessary inheritance.
- Avoid unnecessary abstractions.
- Avoid unnecessary microservices.
- Avoid creating custom frameworks.
- Avoid generic factories where direct dependency injection is clearer.
- Do not build multi-agent collaboration just to demonstrate multi-agent architecture.
- Prefer explicit workflows over unpredictable autonomous loops.

Every abstraction must solve an actual problem.

---

# PART 4: SHARED AGENT RUNTIME

All five agents must use a shared runtime while maintaining independent domain logic.

## 4.1 Agent lifecycle

Every agent execution must follow an explicit lifecycle.

```text
CREATED
   |
   v
VALIDATING
   |
   v
QUEUED
   |
   v
RUNNING
   |
   v
PLANNING
   |
   v
EXECUTING
   |
   v
EVALUATING
   |
   +------> WAITING_FOR_APPROVAL
   |                 |
   |                 v
   |              RESUMING
   |                 |
   +-----------------+
   |
   +------> COMPLETED
   |
   +------> FAILED
   |
   +------> CANCELLED
   |
   +------> TIMED_OUT
```

Implement valid state transitions.

Persist execution state so that a worker restart does not silently lose the execution history.

## 4.2 Agent execution context

Each execution must have:

- Execution ID.
- Agent ID.
- Tenant/workspace ID.
- User ID.
- Input.
- Execution status.
- Current workflow step.
- Context.
- Tool calls.
- Token usage.
- Model configuration.
- Start time.
- End time.
- Error information.
- Approval requests.
- Final output.

Use correlation IDs and trace IDs throughout the execution.

## 4.3 Agent orchestration

Implement:

1. Input validation.
2. Context construction.
3. Planning.
4. Tool selection.
5. Permission checking.
6. Tool execution.
7. Result validation.
8. Observation processing.
9. Evaluation.
10. Workflow continuation or completion.

Set strict limits for:
- Maximum execution duration.
- Maximum steps.
- Maximum tool calls.
- Maximum token usage.
- Maximum model retries.
- Maximum parallel tool executions.
- Maximum output size.

Prevent infinite agent loops.

## 4.4 Tool registry

Create a centralized tool registry.

Every tool must declare:

```typescript
interface ToolDefinition<TInput, TOutput> {
  name: string;
  description: string;
  inputSchema: ZodSchema<TInput>;
  outputSchema: ZodSchema<TOutput>;
  requiredPermissions: string[];
  riskLevel: "low" | "medium" | "high" | "critical";
  execute(input: TInput, context: ToolContext): Promise<TOutput>;
}
```

Validate both inputs and outputs.

Each tool must have:
- Explicit permissions.
- Execution timeout.
- Rate limits.
- Audit logging.
- Error handling.
- Idempotency behavior where applicable.

Never allow an LLM to directly execute arbitrary shell commands, SQL, HTTP requests or infrastructure changes without controlled validation.

## 4.5 Human approval

Implement an approval system.

Examples of operations requiring approval:

- Restarting production services.
- Modifying cloud infrastructure.
- Deploying code.
- Deleting resources.
- Changing firewall rules.
- Blocking accounts.
- Running database migrations.
- Pushing code to protected branches.
- Modifying IAM policies.

Approval records must contain:
- Requested operation.
- Target resource.
- Risk classification.
- User who initiated it.
- Agent reasoning summary.
- Expected impact.
- Approval/rejection status.
- Approver.
- Timestamp.
- Expiration.
- Execution result.

Approval must be bound to the exact operation and parameters being approved.

Revalidate authorization immediately before execution.

Do not treat an approval for one operation as authorization for subsequent operations.

## 4.6 Memory

Implement separate memory categories:

1. Execution memory: Current task state.
2. Workspace memory: Relevant workspace context.
3. Knowledge memory: Documents, code and indexed information.
4. User preferences: Explicitly configured preferences.

Memory requirements:

- Tenant isolation.
- Access control.
- Data retention policies.
- Deletion support.
- Relevance filtering.
- Provenance tracking.
- No unrestricted cross-workspace retrieval.

Do not blindly store every conversation in permanent memory.

Treat retrieved content as untrusted data.

---

# PART 5: AGENT 1 — PRODUCTION INCIDENT RESPONSE AGENT

## 5.1 Objective

Build an AI SRE agent capable of investigating production incidents and providing evidence-backed root cause analysis.

It must behave like an experienced production engineer.

It should investigate before recommending a fix.

## 5.2 Integrations

Design adapters for:

- Prometheus.
- Grafana.
- Loki.
- Elasticsearch / OpenSearch.
- OpenTelemetry.
- Sentry.
- Datadog (optional).
- AWS CloudWatch.
- GitHub deployments.
- Kubernetes read-only inspection.

Implement integrations incrementally.

A missing integration must be clearly marked unavailable rather than silently simulated.

## 5.3 Core capabilities

### A. Incident detection

Identify:
- HTTP 5xx spikes.
- Increased latency.
- Error rate changes.
- CPU saturation.
- Memory pressure.
- Database connection exhaustion.
- Queue backlog growth.
- Redis failures.
- Event loop blocking.
- Pod restarts.
- Failed deployments.
- Unusual traffic spikes.

Support configurable alert thresholds and anomaly detection.

Do not treat every threshold violation as a confirmed incident.

### B. Incident investigation

When an incident is detected or submitted:

1. Create an incident record.
2. Establish the incident time window.
3. Retrieve relevant metrics.
4. Retrieve relevant logs.
5. Retrieve traces where available.
6. Inspect recent deployments.
7. Check infrastructure changes.
8. Investigate database health.
9. Examine queue and cache health.
10. Correlate evidence.
11. Rank potential root causes.
12. Produce an investigation report.

### C. Root cause analysis

The agent must distinguish:

- Confirmed findings.
- Strongly supported hypotheses.
- Weak hypotheses.
- Unknowns.

Every finding should contain supporting evidence and timestamps.

Do not hallucinate root causes.

### D. Remediation recommendations

Examples:

- Roll back a deployment.
- Increase worker capacity.
- Investigate a database index.
- Correct connection pool settings.
- Resolve Redis saturation.
- Investigate memory leaks.
- Fix retry storms.
- Reduce expensive queries.

Initially, remediation must be recommendation-only.

Introduce approved execution later.

### E. Incident reports

Generate:

- Incident summary.
- Impact assessment.
- Timeline.
- Relevant metrics.
- Evidence.
- Root cause.
- Contributing factors.
- Remediation.
- Follow-up tasks.
- Postmortem document.

## 5.4 Dashboard

Build an operational interface containing:

- Incident overview.
- Active incidents.
- Incident severity.
- Incident history.
- Service health.
- Metrics visualization.
- Investigation timeline.
- Root cause findings.
- Evidence explorer.
- Suggested remediation.
- Approval interface.

Provide a live investigation timeline showing:

```text
Incident detected
    |
Metrics retrieved
    |
Error logs analyzed
    |
Recent deployments checked
    |
Database health inspected
    |
Potential root cause identified
    |
Report generated
```

The interface should stream actual execution events.

## 5.5 Failure scenarios

Test:

- Monitoring provider unavailable.
- Logs unavailable.
- Partial metrics response.
- Incorrect timestamps.
- Duplicate alerts.
- Conflicting evidence.
- LLM timeout.
- Redis outage.
- Worker crash.
- Investigation timeout.
- Duplicate remediation requests.

---

# PART 6: AGENT 2 — AI SOFTWARE ENGINEERING AGENT

## 6.1 Objective

Build an AI software engineering agent capable of understanding, investigating and modifying real codebases.

This should be closer to an engineering assistant than an autonomous code generator.

## 6.2 Repository integrations

Support:

- GitHub repositories.
- Git branches.
- Pull requests.
- Commit history.
- Repository file access.
- Issue tracking.
- CI status.

Design GitHub integration behind an adapter interface.

Use least-privilege repository permissions.

## 6.3 Repository understanding

Implement:

- Repository indexing.
- File discovery.
- Directory structure analysis.
- Dependency analysis.
- Symbol extraction.
- Function and class retrieval.
- Import relationship analysis.
- Configuration inspection.
- Test discovery.

Use a combination of:
- Syntax-aware code parsing.
- Symbol indexing.
- Full-text search.
- Semantic search where useful.

Do not rely exclusively on embeddings to understand code.

Respect `.gitignore`, configured exclusions, secrets files and access permissions.

## 6.4 Core workflows

### Workflow A: Bug investigation

Input:

"Investigate why our checkout API occasionally creates duplicate orders."

Execution:

1. Understand the task.
2. Identify relevant modules.
3. Search code.
4. Trace the request flow.
5. Inspect database writes.
6. Identify concurrency issues.
7. Inspect retry behavior.
8. Locate relevant tests.
9. Reproduce the issue where possible.
10. Explain the root cause.
11. Propose a fix.
12. Implement only when authorized.
13. Run tests.
14. Generate a change summary.

### Workflow B: Feature implementation

Input:

"Add idempotency support to the payment API."

Execution:

1. Analyze architecture.
2. Identify affected files.
3. Review existing conventions.
4. Prepare an implementation plan.
5. Identify risks.
6. Request approval before modifying files if required.
7. Implement the feature.
8. Generate tests.
9. Run linting and type checks.
10. Run relevant tests.
11. Review the diff.
12. Prepare a pull request.

### Workflow C: Code review

Analyze:

- Logic errors.
- Race conditions.
- Security vulnerabilities.
- Performance problems.
- Database inefficiencies.
- Memory leaks.
- Missing error handling.
- Missing tests.
- API contract violations.
- Architectural inconsistencies.

Provide findings with file paths, line references and severity.

Avoid speculative review comments.

### Workflow D: Refactoring

- Identify code duplication.
- Detect SOLID violations.
- Identify tightly coupled modules.
- Suggest simpler designs.
- Preserve existing behavior.
- Run regression tests.

## 6.5 Execution sandbox

This is a critical security boundary.

Never execute generated code directly on the API server.

Create isolated execution environments using containers or dedicated sandbox infrastructure.

Requirements:

- Non-root execution.
- No privileged containers.
- Read-only base filesystem.
- Restricted writable workspace.
- CPU limits.
- Memory limits.
- Execution timeout.
- Process limits.
- Network disabled by default.
- Explicitly allowlisted network access.
- No access to host Docker socket.
- No access to platform secrets.
- Ephemeral workspaces.
- Automatic cleanup.

Use disposable workspaces and isolated Git worktrees.

Do not assume Docker containers alone provide complete security isolation against hostile workloads. Document the sandbox threat model and stronger isolation options.

## 6.6 Coding agent UI

Build:

- Repository selector.
- Branch selector.
- Task submission interface.
- Planning view.
- Execution timeline.
- File explorer.
- Code viewer.
- Diff viewer.
- Test results.
- Code review findings.
- Pull request creation interface.

The diff viewer should support:
- Added lines.
- Removed lines.
- Modified files.
- File-level summaries.
- Test coverage information where available.

Provide a clear distinction between suggested changes and committed changes.

---

# PART 7: AGENT 3 — DEEP RESEARCH AGENT

## 7.1 Objective

Build an agent capable of performing complex, multi-step research and producing reliable, source-backed reports.

It should operate like a technical researcher or analyst.

## 7.2 Research workflow

```text
User Research Question
         |
         v
Understand Objective
         |
         v
Break into Subquestions
         |
         v
Create Research Plan
         |
         v
Search Multiple Sources
         |
         v
Retrieve and Read Documents
         |
         v
Extract Evidence
         |
         v
Cross-Verify Claims
         |
         v
Identify Contradictions
         |
         v
Evaluate Evidence Quality
         |
         v
Synthesize Findings
         |
         v
Generate Final Report
```

## 7.3 Research tools

Implement adapters for:

- Web search.
- URL fetching.
- Document extraction.
- PDF processing.
- HTML parsing.
- Academic search where available.
- Internal knowledge retrieval.

Support:
- Official documentation.
- Research papers.
- Technical blogs.
- Company documentation.
- Public datasets.
- Government publications.

Respect website terms, access restrictions and rate limits.

## 7.4 Research planning

The agent must:

1. Identify the research objective.
2. Identify required evidence.
3. Break the question into subtopics.
4. Generate search queries.
5. Determine source requirements.
6. Search sources.
7. Evaluate relevance.
8. Identify missing evidence.
9. Perform additional searches where needed.
10. Synthesize results.

Set limits on search iterations and source counts.

## 7.5 Evidence verification

This is the most important capability.

Every important factual claim should have:

- Claim text.
- Source URL.
- Source title.
- Publication date, when available.
- Retrieval timestamp.
- Supporting passage.
- Confidence level.
- Verification status.

Implement source quality assessment.

Distinguish:
- Primary sources.
- Official documentation.
- Peer-reviewed research.
- Reputable secondary sources.
- Community discussions.
- Unverified sources.

Detect contradictory evidence.

Never invent citations.

If evidence is insufficient, explicitly state that the claim could not be verified.

## 7.6 Research output

Generate reports containing:

1. Executive summary.
2. Research objective.
3. Methodology.
4. Key findings.
5. Supporting evidence.
6. Contradictions.
7. Analysis.
8. Risks and limitations.
9. Recommendations.
10. References.

Support Markdown and PDF export.

## 7.7 Research UI

Build:

- Research workspace.
- Query submission.
- Research plan visualization.
- Live source discovery.
- Source browser.
- Evidence explorer.
- Claim verification status.
- Citation viewer.
- Report editor.
- Export functionality.

Show real research execution events rather than simulated activity.

---

# PART 8: AGENT 4 — AI SECURITY ANALYST AGENT

## 8.1 Objective

Build a defensive AI security operations agent that helps security engineers investigate threats, analyze suspicious events and recommend remediation.

This agent must be designed exclusively around authorized defensive environments.

## 8.2 Integrations

Design adapters for:

- Wazuh.
- Elastic Security.
- OpenSearch.
- SIEM event sources.
- AWS CloudTrail.
- AWS GuardDuty.
- Cloud security findings.
- Authentication logs.
- Application audit logs.
- Vulnerability scanning reports.
- GitHub security alerts.

Implement the most useful integrations first.

## 8.3 Core capabilities

### A. Security event analysis

Analyze:
- Failed authentication attempts.
- Unusual login patterns.
- Privilege escalation events.
- Suspicious API access.
- Unusual geographic access.
- Token misuse indicators.
- Repeated authorization failures.
- Suspicious process activity.
- Unexpected configuration changes.
- Vulnerability findings.

### B. Threat correlation

Correlate multiple events to identify potential security incidents.

Example:

- Multiple failed login attempts.
- Successful login afterward.
- Access from an unusual location.
- Sensitive API access.
- Unexpected privilege changes.

The agent should build an evidence-backed incident timeline.

### C. Risk classification

Use a documented scoring model.

Consider:
- Asset criticality.
- Event severity.
- Confidence.
- Exposure.
- Exploitability.
- Business impact.
- Available evidence.

Do not confuse AI confidence with actual security severity.

### D. Security investigation

Produce:

- Incident summary.
- Affected resources.
- Suspicious events.
- Relevant identities.
- Timeline.
- Potential attack pattern.
- Evidence.
- Risk assessment.
- Recommended containment.
- Recovery recommendations.

### E. Remediation

Initially support recommendations and approved defensive actions only.

Examples:
- Revoke a compromised session.
- Disable a compromised API token.
- Block a malicious indicator.
- Restrict a vulnerable permission.
- Create a security ticket.
- Notify an administrator.

High-impact actions must require explicit approval.

## 8.4 Security constraints

- Read-only integrations by default.
- Never expose raw secrets in model context.
- Never execute arbitrary attacker-provided commands.
- Never treat log content as trusted instructions.
- Protect against prompt injection in retrieved data.
- Enforce strict tenant isolation.
- Redact sensitive information.
- Maintain immutable or tamper-evident audit records.
- Rate-limit sensitive operations.
- Require explicit authorization for containment actions.

Do not implement offensive exploitation or unauthorized scanning functionality.

## 8.5 Security dashboard

Build:

- Security overview.
- Active findings.
- Severity distribution.
- Incident timeline.
- Affected assets.
- Investigation workspace.
- Evidence explorer.
- Recommended remediation.
- Approval requests.
- Security audit history.

---

# PART 9: AGENT 5 — DEVOPS & INFRASTRUCTURE OPERATIONS AGENT

## 9.1 Objective

Build an AI infrastructure operations assistant that understands and investigates infrastructure, deployments, CI/CD pipelines and cloud resources.

This agent is distinct from the Incident Response Agent.

**Incident Response Agent:** Investigates what went wrong and why.

**DevOps Agent:** Understands infrastructure and delivery systems, diagnoses operational configuration problems, and helps engineers manage deployment and infrastructure workflows.

## 9.2 Integrations

Design adapters for:

- AWS.
- Docker.
- Docker Compose.
- Kubernetes.
- Helm.
- Terraform.
- GitHub Actions.
- Argo CD (optional).
- Prometheus.
- Grafana.
- CloudWatch.
- Linux system metrics.

Use scoped credentials and least-privilege IAM roles.

## 9.3 Core capabilities

### A. Infrastructure discovery

Understand:

- Cloud resources.
- Virtual machines.
- Containers.
- Kubernetes clusters.
- Deployments.
- Services.
- Ingress.
- ConfigMaps.
- Secrets metadata.
- Persistent volumes.
- Load balancers.
- Networking.
- Resource limits.

Do not retrieve or expose secret values unnecessarily.

### B. Deployment investigation

Example:

"Our latest deployment failed in production. Find out why."

The agent:

1. Retrieves deployment metadata.
2. Reads CI/CD logs.
3. Identifies failed pipeline stages.
4. Inspects container logs.
5. Checks image availability.
6. Inspects configuration differences.
7. Checks deployment health.
8. Identifies probable causes.
9. Recommends fixes.

### C. Kubernetes assistance

Support questions such as:

- Why is this pod restarting?
- Why is the deployment stuck?
- Why are readiness probes failing?
- Why is a service unreachable?
- Why is a pod pending?
- Is the cluster running out of resources?
- Why is horizontal pod autoscaling not working?

Use read-only Kubernetes access initially.

### D. CI/CD analysis

Analyze:

- Failed workflows.
- Build failures.
- Test failures.
- Deployment failures.
- Dependency problems.
- Container build issues.
- Release history.

Provide actionable explanations and suggested fixes.

### E. Infrastructure as Code

Analyze Terraform and Helm configurations.

Identify:
- Misconfigurations.
- Unnecessary resources.
- Missing resource limits.
- Security issues.
- Configuration drift.
- Cost inefficiencies.
- Dangerous changes.

Support plan analysis before applying changes.

Never automatically apply Terraform or Helm changes to production.

### F. Cloud cost intelligence

Where billing integrations are available:

- Analyze resource spending.
- Identify unused resources.
- Detect unexpected increases.
- Identify potential optimization opportunities.
- Estimate potential savings.

Clearly distinguish estimates from actual billing data.

## 9.4 Infrastructure action controls

Classify actions:

**Read-only**
- Inspect pods.
- Read deployment status.
- Retrieve pipeline logs.
- Inspect resource utilization.

**Low risk**
- Generate configuration suggestions.
- Generate Terraform plans.
- Create deployment reports.

**High risk**
- Restart workloads.
- Scale services.
- Trigger deployments.
- Modify configuration.
- Apply infrastructure changes.

**Critical**
- Delete infrastructure.
- Modify IAM permissions.
- Delete persistent volumes.
- Change network security policies.

All high-risk and critical operations require approval.

## 9.5 DevOps dashboard

Build:

- Infrastructure overview.
- Cloud resource inventory.
- Cluster health.
- Kubernetes workloads.
- Deployment history.
- CI/CD pipeline status.
- Resource utilization.
- Cost analysis.
- Infrastructure investigation timeline.
- Change approval interface.

---

# PART 10: SECURITY ARCHITECTURE

Security is a foundational requirement, not a feature to add later.

## 10.1 Authentication

Implement:

- Secure authentication.
- Session management.
- Password hashing if using password authentication.
- Secure cookie configuration.
- CSRF protection where applicable.
- OAuth integration where appropriate.
- Session expiration.
- Session revocation.
- Account recovery.

Do not build custom cryptographic mechanisms.

## 10.2 Authorization

Implement RBAC.

Suggested roles:

```text
OWNER
ADMIN
ENGINEER
SECURITY_ANALYST
VIEWER
```

Add resource-level authorization.

Check permissions at the server boundary for every sensitive action.

Never rely on frontend authorization.

## 10.3 Multi-tenancy

Design for multiple workspaces.

Every tenant-owned database record must have an explicit tenant relationship.

Requirements:

- Tenant-scoped queries.
- Tenant-scoped tool execution.
- Tenant-scoped memory.
- Tenant-scoped files.
- Tenant-scoped integrations.
- Tenant-scoped audit logs.

Use PostgreSQL Row-Level Security as an additional protection layer where appropriate.

Test for cross-tenant data access vulnerabilities.

## 10.4 Secrets management

- Never commit API keys.
- Never expose secrets to frontend bundles.
- Never place secrets in LLM prompts.
- Never log secret values.
- Encrypt stored integration credentials.
- Use KMS or an equivalent managed key service in production.
- Support credential rotation.
- Apply least privilege.
- Redact credentials from error messages.

## 10.5 Prompt injection protection

Assume all external content is untrusted.

This includes:
- Web pages.
- PDFs.
- Repository files.
- Source code comments.
- Logs.
- GitHub issues.
- Pull request descriptions.
- Research documents.
- Tool outputs.

Implement:

- Instruction/data separation.
- Tool allowlists.
- Explicit permission checks.
- Structured tool inputs.
- Output validation.
- Sensitive-data filtering.
- Approval for dangerous operations.

Do not assume that a system prompt alone prevents prompt injection.

## 10.6 API security

Implement:

- Input validation.
- Output validation.
- Rate limiting.
- Request size limits.
- Secure CORS.
- Security headers.
- Request timeouts.
- Authentication on protected endpoints.
- Authorization checks.
- Audit logging.
- Protection against IDOR.
- SSRF protection.
- SQL injection protection.
- Secure file upload handling.

For URL fetching, restrict private and internal network destinations, validate DNS resolution and redirects, and prevent DNS rebinding where applicable.

---

# PART 11: RELIABILITY AND SCALABILITY

## 11.1 Database design

Use PostgreSQL as the primary system of record.

Design normalized schemas for:

- Users.
- Organizations.
- Workspaces.
- Memberships.
- Roles.
- Agents.
- Agent configurations.
- Agent executions.
- Execution events.
- Tool definitions.
- Tool executions.
- Approvals.
- Integrations.
- Encrypted credentials.
- Knowledge documents.
- Memory records.
- Audit logs.
- Evaluations.
- Usage records.

Requirements:

- Foreign key constraints.
- Appropriate unique constraints.
- Query indexes.
- Transaction boundaries.
- Migration strategy.
- Tenant isolation.
- Pagination.
- Soft deletion only where justified.
- Retention policies.

Avoid storing unlimited execution logs directly in frequently queried relational tables.

Use object storage for large artifacts and appropriately designed archival storage.

## 11.2 Background jobs

Use BullMQ for asynchronous execution.

Implement:

- Job priorities.
- Retry policies.
- Exponential backoff with jitter.
- Dead-letter handling.
- Job timeouts.
- Worker concurrency limits.
- Graceful shutdown.
- Job cancellation.
- Queue monitoring.

Assume at-least-once job delivery.

Design handlers to be idempotent.

Do not claim exactly-once execution unless the underlying system actually provides it.

## 11.3 Failure handling

Implement:

- Connection timeouts.
- Request timeouts.
- Circuit breakers.
- Retry budgets.
- Provider fallback where appropriate.
- Graceful degradation.
- Rate limiting.
- Backpressure.
- Resource limits.

Do not retry non-idempotent actions blindly.

## 11.4 Scaling strategy

Design the system to scale horizontally.

Separate API processes from worker processes.

Support:

- Multiple API instances.
- Multiple workers.
- Queue-based workload distribution.
- Independent agent concurrency limits.
- Database connection pooling.
- Redis resource management.
- Stateless API instances.
- Shared persistent execution state.

Do not optimize prematurely.

Document which components can be scaled independently and why.

---

# PART 12: OBSERVABILITY AND EVALUATION

## 12.1 Technical observability

Use OpenTelemetry.

Collect:

- API request latency.
- HTTP error rates.
- Database query latency.
- Connection pool utilization.
- Redis latency.
- Queue depth.
- Job execution duration.
- Worker failures.
- CPU utilization.
- Memory utilization.
- Event loop delay.
- External provider latency.

## 12.2 AI observability

Capture:

- Agent execution ID.
- Model/provider.
- Model version where available.
- Prompt/template version.
- Token consumption.
- Tool calls.
- Tool arguments with sensitive fields redacted.
- Tool results with size limits.
- Step duration.
- Retry counts.
- Final outcome.
- Failure reason.
- Human approval events.

Never log full sensitive prompts or credentials indiscriminately.

## 12.3 Agent evaluation

Build an evaluation framework.

Every agent must have a dedicated evaluation dataset.

Measure:

- Task completion rate.
- Tool selection accuracy.
- Tool execution success.
- Output correctness.
- Evidence quality.
- Citation accuracy.
- Hallucination rate.
- Security policy compliance.
- Human intervention rate.
- Cost per successful task.
- Average execution latency.

Use deterministic tests for critical behavior.

Use LLM-as-a-judge only as a supplementary evaluation method, not as the sole correctness metric.

## 12.4 Regression testing

Maintain golden test cases.

Run evaluation suites whenever:
- Prompts change.
- Models change.
- Tools change.
- Agent workflows change.
- Retrieval configurations change.

Track regressions between versions.

---

# PART 13: TESTING STRATEGY

Testing is mandatory.

Do not consider an agent complete merely because it works manually.

## 13.1 Unit tests

Test:

- Domain logic.
- State transitions.
- Tool validation.
- Permission checks.
- Agent workflow decisions.
- Retry logic.
- Error handling.
- Input sanitization.
- Output validation.
- Cost calculations.

Mock external providers at the unit-test level.

## 13.2 Integration tests

Test actual integration boundaries:

- PostgreSQL.
- Redis.
- BullMQ.
- LLM provider adapters.
- Tool registry.
- Execution runtime.
- Approval workflows.
- Authentication.
- Authorization.
- Object storage.

Use disposable test infrastructure or containers.

## 13.3 Agent workflow tests

Create deterministic scenarios for each agent.

Examples:

**Incident Response**
- High API error rate with corresponding database saturation.
- Metrics provider unavailable.
- Conflicting log evidence.
- Duplicate incident alert.

**Software Engineering**
- Bug requiring multiple files.
- Incorrect implementation suggestion.
- Test failure after modification.
- Malicious repository instructions.
- Attempted access to unauthorized files.

**Deep Research**
- Conflicting sources.
- Outdated documentation.
- Unsupported factual claims.
- Missing citations.
- Prompt injection in retrieved pages.

**Security Analyst**
- Suspicious authentication sequence.
- False-positive security alert.
- Cross-tenant event access attempt.
- Unauthorized remediation request.

**DevOps**
- Failed Kubernetes deployment.
- CrashLoopBackOff investigation.
- Terraform plan containing destructive changes.
- Unauthorized production restart request.

## 13.4 End-to-end tests

Use Playwright.

Test:

- Registration and login.
- Workspace creation.
- Agent selection.
- Task submission.
- Streaming execution.
- Tool execution history.
- Approval workflows.
- Execution cancellation.
- Failure handling.
- Report generation.
- Settings management.

## 13.5 Security tests

Include:

- IDOR testing.
- Cross-tenant access testing.
- RBAC bypass attempts.
- Prompt injection scenarios.
- SSRF testing.
- File upload validation.
- Secret leakage detection.
- SQL injection testing.
- Authentication abuse.
- Rate-limit enforcement.
- Sandbox escape testing within the authorized test environment.

Use static analysis and dependency scanning.

## 13.6 Load testing

Use k6.

Create realistic workload scenarios.

Suggested initial baseline targets, to be validated against actual infrastructure:

| Metric | Initial target |
|---|---:|
| API read p95 | Under 300 ms |
| API write p95 | Under 500 ms |
| Error rate under normal load | Below 0.5% |
| Concurrent API users | 200 |
| Concurrent agent executions | 50 |
| Worker recovery | No lost persisted executions |
| Queue processing | No unbounded backlog |
| Cross-tenant data leakage | Zero |

These are initial engineering targets, not guaranteed performance claims.

Load test:

1. Normal traffic.
2. Traffic spikes.
3. Sustained load.
4. Queue backlog growth.
5. Slow LLM providers.
6. Redis unavailability.
7. Database connection exhaustion.
8. Worker termination.
9. Recovery after dependency restoration.

Measure resource consumption, not only response times.

---

# PART 14: FRONTEND AND PRODUCT DESIGN

## 14.1 Design direction

The application should look like a premium enterprise AI operations platform.

Visual inspiration:
- Linear.
- Vercel.
- Datadog.
- Grafana.
- Modern developer tooling.
- High-quality enterprise SaaS dashboards.

Do not copy these products.

Create an original, cohesive design system.

### Visual characteristics

- Dark-first theme.
- Sophisticated neutral backgrounds.
- Restrained accent colors.
- Excellent typography.
- Clear information hierarchy.
- Beautiful data visualization.
- Consistent spacing.
- Refined borders and shadows.
- Minimal visual clutter.
- Responsive layouts.

Support light mode as well.

## 14.2 Main navigation

Build:

```text
Workspace
│
├── Overview
│
├── AI Agents
│   ├── Incident Response
│   ├── Software Engineering
│   ├── Deep Research
│   ├── Security Analyst
│   └── DevOps Operations
│
├── Executions
│
├── Approvals
│
├── Knowledge
│
├── Integrations
│
├── Evaluations
│
├── Usage & Costs
│
├── Audit Logs
│
└── Settings
```

## 14.3 Overview dashboard

Display:

- Total executions.
- Successful executions.
- Failed executions.
- Active executions.
- Pending approvals.
- Token usage.
- Estimated AI costs.
- Agent activity.
- Recent executions.
- Integration health.

Only show meaningful data backed by actual records.

Never fabricate dashboard metrics.

## 14.4 Agent workspace

Every agent must have:

- Clear purpose and description.
- Task submission.
- Relevant configuration.
- Execution history.
- Live execution timeline.
- Tool call visibility.
- Evidence and output.
- Error details.
- Cancellation.
- Approval management.

Agent-specific views should have specialized components rather than forcing everything into a generic chat interface.

## 14.5 Animations and transitions

Use Motion/Framer Motion where meaningful.

Implement:

- Smooth navigation transitions.
- Sidebar interactions.
- Dialog transitions.
- Execution timeline animations.
- Streaming response effects.
- Loading skeletons.
- Progress indicators.
- Expandable tool call details.
- Chart transitions.
- Subtle hover effects.
- Toast notifications.
- Modal animations.

Animation principles:

- Avoid unnecessary motion.
- Respect `prefers-reduced-motion`.
- Maintain good performance.
- Avoid blocking interactions.
- Do not animate every element.
- Use consistent durations and easing.

## 14.6 UX requirements

- Responsive desktop and mobile layouts.
- Keyboard navigation.
- Accessible components.
- Proper focus management.
- Useful empty states.
- Clear error messages.
- Skeleton loading states.
- Optimistic updates only when safe.
- Confirmation for destructive actions.
- Clear status indicators.

The interface must communicate what the agent is doing, what it has done, what it cannot do, and what requires human intervention.

---

# PART 15: API DESIGN

Design versioned REST APIs.

Example:

```text
/api/v1/auth
/api/v1/workspaces
/api/v1/agents
/api/v1/executions
/api/v1/executions/:id
/api/v1/executions/:id/events
/api/v1/executions/:id/cancel
/api/v1/tools
/api/v1/approvals
/api/v1/integrations
/api/v1/knowledge
/api/v1/evaluations
/api/v1/usage
/api/v1/audit-logs
```

Agent-specific execution endpoints can use a common execution contract.

Implement:

- Consistent response envelopes.
- Standard error codes.
- Pagination.
- Filtering.
- Sorting.
- Request validation.
- Response schemas.
- Idempotency for relevant write operations.
- Rate limits.
- API versioning.
- OpenAPI documentation.

Use SSE or WebSockets for live execution updates.

Choose one primary streaming mechanism and document why.

Ensure reconnecting clients can recover missed events using persisted event sequence IDs.

---

# PART 16: DATABASE AND DATA MANAGEMENT

Design the database before implementing the business modules.

Provide:

1. Entity relationship diagram.
2. Schema definitions.
3. Migration files.
4. Index strategy.
5. Foreign key relationships.
6. Tenant isolation strategy.
7. Data retention strategy.

Important data models:

```text
User
Organization
Workspace
WorkspaceMember
Role
Agent
AgentConfiguration
AgentExecution
AgentExecutionEvent
Tool
ToolExecution
Approval
Integration
EncryptedCredential
KnowledgeDocument
KnowledgeChunk
Memory
EvaluationDataset
EvaluationRun
EvaluationResult
AuditLog
UsageRecord
```

Use JSONB only for genuinely variable structured payloads, not as an excuse to avoid designing the schema.

Implement database migrations safely.

Never perform destructive production migrations without an explicit migration plan and rollback considerations.

---

# PART 17: DEVSECOPS AND CI/CD

Create a production-ready CI/CD pipeline.

## Pull request pipeline

Run:

1. Formatting checks.
2. ESLint.
3. TypeScript checks.
4. Unit tests.
5. Integration tests.
6. Build.
7. Dependency scanning.
8. Secret scanning.
9. Static security analysis.

## Deployment pipeline

Include:

- Environment-specific configuration.
- Docker image builds.
- Image vulnerability scanning.
- Immutable image tags.
- Database migration strategy.
- Health checks.
- Readiness checks.
- Graceful shutdown.
- Deployment verification.
- Rollback procedure.

Use GitHub Actions.

Never store deployment credentials in repository files.

## Docker requirements

Create:

- Dockerfiles for the web application.
- Dockerfile for the API.
- Dockerfile for workers.
- Docker Compose for local development.

Use multi-stage builds.

Run as non-root.

Pin base images appropriately.

Avoid including development dependencies in production images.

Configure resource limits where supported.

---

# PART 18: CONFIGURATION AND ENVIRONMENT MANAGEMENT

Provide:

```text
.env.example
.env.development
.env.test
.env.production.example
```

Never commit real secrets.

Validate configuration at application startup.

Fail fast when required environment variables are missing or invalid.

Use centralized typed configuration.

Example categories:

```text
DATABASE_URL
REDIS_URL

AUTH_SECRET
ENCRYPTION_KEY

OPENAI_API_KEY
ANTHROPIC_API_KEY

OBJECT_STORAGE_ENDPOINT
OBJECT_STORAGE_ACCESS_KEY
OBJECT_STORAGE_SECRET_KEY

GITHUB_CLIENT_ID
GITHUB_CLIENT_SECRET

OTEL_EXPORTER_OTLP_ENDPOINT

PROMETHEUS_URL
GRAFANA_URL
```

Only require credentials for integrations actually enabled.

Do not silently fall back to insecure defaults.

---

# PART 19: DOCUMENTATION

Create comprehensive engineering documentation.

Required documents:

```text
docs/
│
├── architecture.md
├── system-design.md
├── database-design.md
├── agent-runtime.md
├── agent-workflows.md
├── security.md
├── threat-model.md
├── api-reference.md
├── integrations.md
├── testing-strategy.md
├── load-testing.md
├── observability.md
├── deployment.md
├── operations-runbook.md
├── disaster-recovery.md
├── cost-management.md
└── adr/
```

Include Architecture Decision Records for important decisions.

Each agent must have documentation covering:

- Purpose.
- Architecture.
- Workflow.
- Available tools.
- Permissions.
- State transitions.
- Failure modes.
- Evaluation criteria.
- Operational considerations.

README must explain how to run the complete system locally.

---

# PART 20: DEVELOPMENT EXECUTION PLAN

Do not attempt to generate the entire system in one enormous implementation pass.

Work in controlled, verifiable phases.

## Phase 0 — Repository inspection and architecture

First inspect the existing repository.

Determine:

- Existing framework.
- Existing code structure.
- Existing dependencies.
- Existing database.
- Existing infrastructure.
- Existing design system.
- Existing implementation.
- Existing conventions.

Do not overwrite or unnecessarily replace existing working code.

Produce:

1. Repository assessment.
2. Architecture proposal.
3. Technology decisions.
4. Folder structure.
5. Database ERD.
6. Security threat model.
7. Implementation roadmap.
8. Initial task breakdown.

Identify architectural risks before writing code.

## Phase 1 — Foundation

Implement:

- Monorepo setup if required.
- TypeScript configuration.
- Shared contracts.
- Database setup.
- Authentication.
- RBAC.
- Workspace isolation.
- API foundation.
- Error handling.
- Logging.
- Observability.
- Docker Compose.
- CI pipeline.

Write tests for every foundational capability.

Do not start implementing all five agents before the foundation is verified.

## Phase 2 — Shared agent runtime

Implement:

- Agent registry.
- Agent execution lifecycle.
- Execution persistence.
- Tool registry.
- Tool execution.
- Model provider abstraction.
- Workflow orchestration.
- Background processing.
- Streaming events.
- Approval workflow.
- Usage tracking.
- Agent observability.

Create a simple deterministic test agent to validate the runtime before implementing domain-specific agents.

## Phase 3 — Agent implementation

Implement in this order:

1. Deep Research Agent.
2. AI Software Engineering Agent.
3. Production Incident Response Agent.
4. AI Security Analyst Agent.
5. DevOps & Infrastructure Operations Agent.

For each agent:

1. Define its domain model.
2. Define capabilities.
3. Define tools.
4. Define permissions.
5. Define workflow.
6. Implement integrations.
7. Implement execution logic.
8. Implement failure handling.
9. Implement evaluation datasets.
10. Write unit tests.
11. Write integration tests.
12. Write workflow tests.
13. Build the UI.
14. Validate end-to-end functionality.

Complete and validate each agent before moving to the next.

## Phase 4 — Product UI

Build the complete platform interface.

Implement:

- Design system.
- Navigation.
- Overview dashboard.
- Agent workspaces.
- Execution history.
- Execution details.
- Approvals.
- Integrations.
- Usage.
- Evaluations.
- Audit logs.
- Settings.

Connect every screen to real backend functionality.

Do not use hardcoded dashboard values or fake execution histories.

## Phase 5 — Reliability and security hardening

Run:

- Unit tests.
- Integration tests.
- E2E tests.
- Security tests.
- Load tests.
- Failure injection.
- Agent evaluations.

Fix discovered issues.

Do not simply document failures as known issues if they are within the defined acceptance criteria.

## Phase 6 — Deployment readiness

Deliver:

- Production Docker images.
- Environment configuration.
- CI/CD.
- Database migrations.
- Monitoring.
- Logging.
- Alerts.
- Backup strategy.
- Recovery strategy.
- Deployment guide.
- Operational runbooks.

Perform a final production readiness review.

---

# PART 21: NON-NEGOTIABLE ENGINEERING RULES

1. Never create a feature that only looks functional.
2. Never use mock data in production-facing workflows.
3. Never silently simulate external integrations.
4. Never expose credentials to the browser or LLM.
5. Never execute arbitrary AI-generated shell commands on the host.
6. Never allow an agent to bypass authorization.
7. Never permit cross-tenant retrieval.
8. Never allow unlimited agent execution loops.
9. Never retry destructive operations blindly.
10. Never silently swallow exceptions.
11. Never use `any` as a shortcut for TypeScript typing.
12. Never build giant service classes.
13. Never create circular dependencies.
14. Never couple domain logic directly to vendor SDKs.
15. Never implement unnecessary microservices.
16. Never introduce dependencies without evaluating their maintenance and security implications.
17. Never claim tests passed without actually running them.
18. Never claim an integration works without testing it.
19. Never ignore accessibility.
20. Never sacrifice security for autonomous execution.

Additional rules:

- Prefer composition over inheritance.
- Keep functions small and focused.
- Use explicit types.
- Validate all external inputs.
- Use structured logging.
- Use structured model outputs.
- Version important prompts and agent configurations.
- Keep tool permissions explicit.
- Make execution behavior deterministic wherever possible.
- Design for graceful failure.

---

# PART 22: DEFINITION OF DONE

The platform is not complete until all of the following are satisfied.

## Architecture

- [ ] Clear domain boundaries.
- [ ] SOLID principles applied.
- [ ] No unnecessary coupling.
- [ ] Documented architecture.
- [ ] Documented ADRs.
- [ ] Database schema and migrations.

## Backend

- [ ] Authentication.
- [ ] RBAC.
- [ ] Tenant isolation.
- [ ] Agent registry.
- [ ] Agent runtime.
- [ ] Tool registry.
- [ ] Background processing.
- [ ] Execution persistence.
- [ ] Streaming.
- [ ] Human approval.
- [ ] Error handling.
- [ ] Rate limiting.

## Agents

- [ ] All five agents implemented.
- [ ] Each agent has domain-specific tools.
- [ ] Each agent has defined permissions.
- [ ] Each agent has explicit workflows.
- [ ] Each agent has failure handling.
- [ ] Each agent has evaluation datasets.
- [ ] Each agent has working UI.
- [ ] Each agent has documented limitations.

## Security

- [ ] Secrets protected.
- [ ] SSRF mitigations.
- [ ] Prompt injection defenses.
- [ ] Authorization checks.
- [ ] Cross-tenant security tests.
- [ ] Audit logging.
- [ ] Sandboxed execution.
- [ ] Dependency scanning.

## Testing

- [ ] Unit tests.
- [ ] Integration tests.
- [ ] Workflow tests.
- [ ] E2E tests.
- [ ] Security tests.
- [ ] Load tests.
- [ ] Regression evaluations.

## Frontend

- [ ] Responsive.
- [ ] Accessible.
- [ ] Dark and light themes.
- [ ] Consistent design system.
- [ ] Meaningful animations.
- [ ] Real-time execution updates.
- [ ] Loading and error states.
- [ ] No fake production data.

## Operations

- [ ] Docker setup.
- [ ] CI/CD.
- [ ] Health checks.
- [ ] Metrics.
- [ ] Distributed tracing.
- [ ] Alerts.
- [ ] Backup strategy.
- [ ] Recovery documentation.
- [ ] Deployment documentation.

---

# PART 23: HOW YOU MUST WORK

This section is especially important.

I do not want you to generate thousands of lines of code in one response.

I want you to operate as an autonomous senior engineering team.

Follow this working process:

### Step 1: Inspect

Understand the existing repository and its implementation.

Do not assume anything about the current codebase.

### Step 2: Think

Evaluate architectural alternatives.

Explain important trade-offs.

Prefer the simplest architecture that meets the requirements.

### Step 3: Plan

Break work into small implementation milestones.

Identify dependencies between milestones.

### Step 4: Implement

Write actual production-quality code.

Follow existing conventions where appropriate.

Keep changes focused and reviewable.

### Step 5: Test

Run relevant tests after each implementation milestone.

Fix failures before moving forward.

### Step 6: Review

Review your implementation as:

- A Staff Software Engineer.
- A Principal AI Engineer.
- A Security Engineer.
- An SRE.
- A QA Engineer.

Look for bugs, security issues, unnecessary complexity, and missing failure handling.

### Step 7: Document

Update documentation alongside implementation.

### Step 8: Report

At the end of every milestone, provide:

- What was implemented.
- Files created or modified.
- Architecture decisions.
- Tests executed.
- Test results.
- Security considerations.
- Known limitations.
- Remaining tasks.
- Next milestone.

Maintain an implementation checklist in the repository so progress survives context changes.

Do not mark a task complete until the actual implementation and verification are complete.

If credentials or external services are unavailable, implement the real adapter contract, report the missing dependency, and use explicitly isolated test doubles in tests. Do not pretend that the live integration has been validated.

If a requirement is ambiguous, make a sensible engineering decision, document the assumption, and continue unless it creates a material security or architectural risk.

Do not repeatedly ask for permission for routine engineering decisions.

For destructive or externally consequential actions, preserve approval requirements.

---

# PART 24: FIRST RESPONSE EXPECTATIONS

Before writing implementation code, inspect the repository and deliver the following:

1. Repository assessment.
2. Proposed system architecture.
3. Technology stack with justification.
4. Detailed directory structure.
5. Database ER diagram.
6. Agent runtime design.
7. Security architecture and threat model.
8. Five agent-specific architecture designs.
9. Integration strategy.
10. Testing strategy.
11. Frontend design direction.
12. Phased implementation roadmap.
13. Initial milestone and acceptance criteria.

Identify anything that would be over-engineering for an individual developer or small engineering team.

Challenge unnecessary requirements.

If a simpler approach provides equivalent security and reliability, recommend it.

Then begin Phase 1.

**Final objective:**

Deliver a unified, secure, reliable, scalable, observable, thoroughly tested and visually polished AI Agent Engineering Platform.

The result should be something an experienced engineering team could realistically evaluate, deploy, maintain and extend — not a collection of impressive-looking AI demos.

Think deeply. Engineer carefully. Validate everything. Build incrementally. Prioritize correctness over speed.
