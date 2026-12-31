import {
  APPROVAL_STATUSES,
  EVENT_TYPES,
  EXECUTION_STATUSES,
  FEEDBACK_PROBLEMS,
  INTEGRATION_KINDS,
  MODES,
  RISK_LEVELS,
  ROLES,
  TOOL_STATUSES,
  type IncidentAlert,
  type IntegrationCredential,
  type Permission,
} from '@platform/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/** The login role the application uses. It owns nothing and cannot bypass row-level security. */
/** Reads the audit logs of all workspaces, and nothing else. It may sign in once it has a password. */
export const AUDITOR_ROLE = 'platform_auditor';
export const APP_ROLE = 'platform_app';
const appRole = pgRole(APP_ROLE).existing();

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time('created_at').notNull().defaultNow();
const updatedAt = () =>
  time('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---- Identity. Owned by Better Auth, global by nature: a user can belong to many workspaces.

export const user = pgTable('user', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable(
  'session',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: time('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('account_user_id_idx').on(t.userId),
    uniqueIndex('account_provider_account_uq').on(t.providerId, t.accountId),
  ],
);

export const verification = pgTable(
  'verification',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

/** The secret and the recovery codes are encrypted by Better Auth. */
export const twoFactor = pgTable(
  'two_factor',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: boolean('verified').notNull().default(false),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: time('locked_until'),
  },
  (t) => [uniqueIndex('two_factor_user_id_uq').on(t.userId)],
);

// ---- Tenancy. Every table below carries row-level security keyed on the transaction's context,
// which `withContext` sets. Without a context the settings are null and no row matches.

export const workspaceRole = pgEnum('workspace_role', ROLES);

const currentWorkspace = sql`nullif(current_setting('app.workspace_id', true), '')::uuid`;
const currentUser = sql`nullif(current_setting('app.user_id', true), '')::uuid`;
const inWorkspace = (column: SQL) => sql`${column} = ${currentWorkspace}`;

const policy = (
  name: string,
  command: 'select' | 'insert' | 'update' | 'delete' | 'all',
  rule: SQL,
) =>
  pgPolicy(name, {
    for: command,
    to: appRole,
    ...(command === 'insert' ? { withCheck: rule } : { using: rule }),
  });

export const workspace = pgTable(
  'workspace',
  {
    id: id(),
    name: text('name').notNull(),
    allowSelfApproval: boolean('allow_self_approval').notNull().default(true),
    /** Only people whose account has a second factor may approve. */
    approvalNeedsSecondFactor: boolean('approval_needs_second_factor').notNull().default(false),
    /** Whole US dollars of estimated model cost per calendar month, UTC. */
    monthlyBudgetUsd: integer('monthly_budget_usd').notNull().default(50),
    /** Finished runs are erased this many days after their end. Null: never. */
    runRetentionDays: integer('run_retention_days'),
    /** The month (UTC) whose budget owners were warned about, such as 2026-12. */
    budgetWarnedFor: text('budget_warned_for'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => {
    const isCurrent = inWorkspace(sql`id`);
    return [
      check('workspace_retention_covers_a_month', sql`run_retention_days >= 31`),
      policy(
        'workspace_select',
        'select',
        sql`${isCurrent} or exists (select 1 from workspace_member m where m.workspace_id = workspace.id and m.user_id = ${currentUser})`,
      ),
      policy('workspace_insert', 'insert', isCurrent),
      policy('workspace_update', 'update', isCurrent),
    ];
  },
);

const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspace.id);

export const workspaceMember = pgTable(
  'workspace_member',
  {
    workspaceId: workspaceId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id),
    role: workspaceRole('role').notNull(),
    /** Sessions that began before do not get into this workspace. Other workspaces are not affected. */
    sessionsValidFrom: time('sessions_valid_from'),
    /** The call that set it, so that repeating it after a crash ends nothing twice. */
    sessionsEndedBy: text('sessions_ended_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => {
    const isCurrent = inWorkspace(sql`workspace_id`);
    return [
      primaryKey({ columns: [t.workspaceId, t.userId] }),
      index('workspace_member_user_id_idx').on(t.userId),
      policy('member_select', 'select', sql`${isCurrent} or user_id = ${currentUser}`),
      policy('member_insert', 'insert', isCurrent),
      policy('member_update', 'update', isCurrent),
      policy('member_delete', 'delete', isCurrent),
    ];
  },
);

export const workspaceInvitation = pgTable(
  'workspace_invitation',
  {
    id: id(),
    workspaceId: workspaceId(),
    email: text('email').notNull(),
    role: workspaceRole('role').notNull(),
    /** SHA-256 of the emailed token. The token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => user.id),
    expiresAt: time('expires_at').notNull(),
    acceptedAt: time('accepted_at'),
    revokedAt: time('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('workspace_invitation_pending_uq')
      .on(t.workspaceId, t.email)
      .where(sql`accepted_at is null and revoked_at is null`),
    policy('invitation_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

/**
 * Every few seconds a worker seals the new entries of a workspace. The hash covers them and the seal
 * before, so a change to anything sealed no longer fits (docs/adr/0012). The application only reads this.
 */
export const auditSeal = pgTable(
  'audit_seal',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** 1, 2, 3 and so on for each workspace. */
    number: integer('number').notNull(),
    entries: integer('entries').notNull(),
    hash: text('hash').notNull(),
    sealedAt: time('sealed_at').notNull().defaultNow(),
    /** Made by a worker with a key that the database never sees. */
    signature: text('signature'),
    /** When a copy was written to storage that nobody can overwrite. */
    archivedAt: time('archived_at'),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.number] }),
    policy('audit_seal_select', 'select', inWorkspace(sql`workspace_id`)),
    index('audit_seal_unsigned_idx')
      .on(t.workspaceId, t.number)
      .where(sql`signature is null`),
    index('audit_seal_uncopied_idx')
      .on(t.workspaceId, t.number)
      .where(sql`archived_at is null`),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    workspaceId: workspaceId(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => user.id),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    requestId: text('request_id').notNull(),
    createdAt: createdAt(),
    /** The seal that covers it. Null for the first seconds. */
    seal: integer('seal'),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.seal],
      foreignColumns: [auditSeal.workspaceId, auditSeal.number],
    }),
    index('audit_log_unsealed_idx')
      .on(t.workspaceId, t.id)
      .where(sql`seal is null`),
    index('audit_log_workspace_id_idx').on(t.workspaceId, t.id),
    policy('audit_select', 'select', inWorkspace(sql`workspace_id`)),
    policy('audit_insert', 'insert', inWorkspace(sql`workspace_id`)),
  ],
);

// ---- Agent runtime. A trigger (migration 0003) rejects status changes the lifecycle forbids.

export const executionStatus = pgEnum('execution_status', EXECUTION_STATUSES);
export const toolStatus = pgEnum('tool_status', TOOL_STATUSES);
export const approvalStatus = pgEnum('approval_status', APPROVAL_STATUSES);
export const riskLevel = pgEnum('risk_level', RISK_LEVELS);
export const agentMode = pgEnum('agent_mode', MODES);

export interface Failure {
  code: string;
  message: string;
}

export const agentExecution = pgTable(
  'agent_execution',
  {
    id: id(),
    workspaceId: workspaceId(),
    initiatedBy: uuid('initiated_by')
      .notNull()
      .references(() => user.id),
    agentId: text('agent_id').notNull(),
    agentVersion: text('agent_version').notNull(),
    /** The version of the workspace's settings it runs under. 0 if nothing was set. */
    settingsVersion: integer('settings_version').notNull().default(0),
    /** Set when an agent asked for this run. The next five columns belong to that. */
    parentExecutionId: uuid('parent_execution_id').references((): AnyPgColumn => agentExecution.id),
    /** The call that asked. Unique, so that a repeated call finds its run instead of a second one. */
    handoffCallId: uuid('handoff_call_id').unique(),
    handoffDeadline: time('handoff_deadline'),
    /** What was left of the asking run's own limits, and its mode. `maxTokens` also falls in the asking
     * run by what others used for it. */
    maxTokens: integer('max_tokens'),
    maxCostUsd: doublePrecision('max_cost_usd'),
    maxMode: agentMode('max_mode'),
    status: executionStatus('status').notNull().default('QUEUED'),
    input: jsonb('input').$type<unknown>().notNull(),
    currentStep: text('current_step').notNull(),
    state: jsonb('state').$type<unknown>().notNull(),
    output: jsonb('output').$type<unknown>(),
    error: jsonb('error').$type<Failure>(),
    stepsUsed: integer('steps_used').notNull().default(0),
    toolCallsUsed: integer('tool_calls_used').notNull().default(0),
    tokensUsed: integer('tokens_used').notNull().default(0),
    /** Time spent running. Waiting for a person or a worker does not count. */
    activeMs: integer('active_ms').notNull().default(0),
    lastSequence: integer('last_sequence').notNull().default(0),
    /** Grows each time the run is queued, so each queueing has its own job id. */
    queueGeneration: integer('queue_generation').notNull().default(1),
    /** Workers lost since the last completed step. */
    crashCount: integer('crash_count').notNull().default(0),
    leaseOwner: uuid('lease_owner'),
    leaseExpiresAt: time('lease_expires_at'),
    cancelRequestedAt: time('cancel_requested_at'),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash').notNull(),
    createdAt: createdAt(),
    queuedAt: time('queued_at').notNull().defaultNow(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
  },
  (t) => [
    index('agent_execution_workspace_idx').on(t.workspaceId, t.id),
    index('agent_execution_active_idx')
      .on(t.status)
      .where(sql`status in ('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL')`),
    index('agent_execution_parent_idx')
      .on(t.parentExecutionId)
      .where(sql`parent_execution_id is not null`),
    // A run has one helper at a time, so what is left of its limits is never given out twice.
    uniqueIndex('agent_execution_open_child_uq')
      .on(t.parentExecutionId)
      .where(sql`parent_execution_id is not null and finished_at is null`),
    uniqueIndex('agent_execution_idempotency_uq').on(
      t.workspaceId,
      t.initiatedBy,
      t.idempotencyKey,
    ),
    policy('execution_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

const executionId = () =>
  uuid('execution_id')
    .notNull()
    .references(() => agentExecution.id);

export const eventType = pgEnum('execution_event_type', EVENT_TYPES);

export const executionEvent = pgTable(
  'execution_event',
  {
    executionId: executionId(),
    sequence: integer('sequence').notNull(),
    workspaceId: workspaceId(),
    type: eventType('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.executionId, t.sequence] }),
    policy('event_select', 'select', inWorkspace(sql`workspace_id`)),
    policy('event_insert', 'insert', inWorkspace(sql`workspace_id`)),
  ],
);

export const toolExecution = pgTable(
  'tool_execution',
  {
    id: id(),
    workspaceId: workspaceId(),
    executionId: executionId(),
    /** Position in the run: step number, then call number. Repeating a step finds its calls by it. */
    callKey: text('call_key').notNull(),
    tool: text('tool').notNull(),
    toolVersion: text('tool_version').notNull(),
    target: text('target').notNull(),
    status: toolStatus('status').notNull(),
    operationHash: text('operation_hash').notNull(),
    input: jsonb('input').$type<unknown>().notNull(),
    output: jsonb('output').$type<unknown>(),
    error: jsonb('error').$type<Failure>(),
    createdAt: createdAt(),
    startedAt: time('started_at'),
    finishedAt: time('finished_at'),
  },
  (t) => [
    uniqueIndex('tool_execution_call_uq').on(t.executionId, t.callKey),
    index('tool_execution_rate_idx').on(t.workspaceId, t.tool, t.startedAt),
    policy('tool_execution_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

export const approval = pgTable(
  'approval',
  {
    id: id(),
    workspaceId: workspaceId(),
    executionId: executionId(),
    toolExecutionId: uuid('tool_execution_id')
      .notNull()
      .unique()
      .references(() => toolExecution.id),
    tool: text('tool').notNull(),
    requiredPermission: text('required_permission').$type<Permission>().notNull(),
    risk: riskLevel('risk').notNull(),
    target: text('target').notNull(),
    parameters: jsonb('parameters').$type<unknown>().notNull(),
    /** Tool, version and exact parameters. Execution recomputes it and must match. */
    operationHash: text('operation_hash').notNull(),
    agentReason: text('agent_reason').notNull(),
    expectedImpact: text('expected_impact').notNull(),
    status: approvalStatus('status').notNull().default('PENDING'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => user.id),
    decidedBy: uuid('decided_by').references(() => user.id),
    comment: text('comment'),
    createdAt: createdAt(),
    expiresAt: time('expires_at').notNull(),
    decidedAt: time('decided_at'),
    /** Set once, in the transaction that starts the call. */
    consumedAt: time('consumed_at'),
  },
  (t) => [
    index('approval_workspace_idx').on(t.workspaceId, t.id),
    index('approval_execution_idx').on(t.executionId),
    policy('approval_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

export const usageRecord = pgTable(
  'usage_record',
  {
    id: id(),
    workspaceId: workspaceId(),
    executionId: executionId(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    /** Millionths of a US dollar. Null when the model's price is not known. */
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }),
    /** Until the answer, tries of the client library included. Null for calls from before it was measured. */
    durationMs: integer('duration_ms'),
    /** Why there was no answer. */
    error: text('error'),
    /** Written before the call, with the most it can cost. It stays when nobody learns the real cost. */
    isEstimate: boolean('is_estimate').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('usage_record_workspace_idx').on(t.workspaceId, t.createdAt),
    index('usage_record_execution_idx').on(t.executionId),
    policy('usage_select', 'select', inWorkspace(sql`workspace_id`)),
    policy('usage_insert', 'insert', inWorkspace(sql`workspace_id`)),
    // The real figures replace an estimate once. After that nobody changes them.
    pgPolicy('usage_settle', {
      for: 'update',
      to: appRole,
      using: sql`is_estimate and ${inWorkspace(sql`workspace_id`)}`,
      withCheck: inWorkspace(sql`workspace_id`),
    }),
  ],
);

/** One row for each change, never updated, so a run can always say what applied to it. */
export const feedbackProblem = pgEnum('feedback_problem', FEEDBACK_PROBLEMS);

/** What a person thinks of a report, once for each person and run. It goes when the run goes. */
export const feedback = pgTable(
  'feedback',
  {
    workspaceId: workspaceId(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => agentExecution.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id),
    agentId: text('agent_id').notNull(),
    agentVersion: text('agent_version').notNull(),
    helpful: boolean('helpful').notNull(),
    /** From 1 to 5. */
    accuracy: integer('accuracy'),
    evidence: integer('evidence'),
    problems: feedbackProblem('problems').array().notNull(),
    comment: text('comment').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => {
    const isOwn = sql`workspace_id = ${currentWorkspace} and user_id = ${currentUser}`;
    return [
      primaryKey({ columns: [t.executionId, t.userId] }),
      index('feedback_workspace_idx').on(t.workspaceId, t.updatedAt),
      check('feedback_ratings', sql`accuracy between 1 and 5 and evidence between 1 and 5`),
      policy('feedback_select', 'select', inWorkspace(sql`workspace_id`)),
      policy('feedback_insert', 'insert', isOwn),
      policy('feedback_update', 'update', isOwn),
    ];
  },
);

export const agentSettings = pgTable(
  'agent_settings',
  {
    workspaceId: workspaceId(),
    agentId: text('agent_id').notNull(),
    version: integer('version').notNull(),
    enabled: boolean('enabled').notNull(),
    /** Null in settings from before there were modes: the agent's own default applies. */
    mode: agentMode('mode'),
    model: text('model'),
    maxTokens: integer('max_tokens'),
    maxMinutes: integer('max_minutes'),
    maxCostUsd: doublePrecision('max_cost_usd'),
    changedBy: uuid('changed_by')
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.agentId, t.version] }),
    policy('agent_settings_select', 'select', inWorkspace(sql`workspace_id`)),
    policy('agent_settings_insert', 'insert', inWorkspace(sql`workspace_id`)),
  ],
);

// ---- Connections to a workspace's own systems.

export const integrationKind = pgEnum('integration_kind', INTEGRATION_KINDS);

export const integration = pgTable(
  'integration',
  {
    workspaceId: workspaceId(),
    kind: integrationKind('kind').notNull(),
    url: text('url').notNull(),
    credentialType: text('credential_type').$type<IntegrationCredential['type']>().notNull(),
    /** Encrypted, and bound to this workspace, kind and address. */
    sealedCredential: text('sealed_credential').notNull(),
    /** When a worker checks next whether it works. */
    nextCheckAt: time('next_check_at').notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.kind] }),
    policy('integration_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

/** A period in which a connection worked, or did not. It goes when the connection goes. */
export const integrationState = pgTable(
  'integration_state',
  {
    id: id(),
    workspaceId: workspaceId(),
    kind: integrationKind('kind').notNull(),
    ok: boolean('ok').notNull(),
    problem: text('problem'),
    since: time('since').notNull().defaultNow(),
    checkedAt: time('checked_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'integration_state_integration_fk',
      columns: [t.workspaceId, t.kind],
      foreignColumns: [integration.workspaceId, integration.kind],
    }).onDelete('cascade'),
    index('integration_state_idx').on(t.workspaceId, t.kind, t.id),
    policy('integration_state_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

// ---- Alerts that start Incident Response.

/** The key with which a workspace's Alertmanager reports. One for each workspace. */
export const alertSource = pgTable(
  'alert_source',
  {
    workspaceId: uuid('workspace_id')
      .primaryKey()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** SHA-256 of a random key, so the database cannot give it away. */
    keyHash: text('key_hash').notNull().unique(),
    /** Runs start in this person's name. Their role is checked each time. */
    createdBy: uuid('created_by')
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  () => [policy('alert_source_all', 'all', inWorkspace(sql`workspace_id`))],
);

/** One group of alerts from its first message until it is resolved. It starts at most one run. */
export const alertIncident = pgTable(
  'alert_incident',
  {
    id: id(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    /** SHA-256 of Alertmanager's key of the group, which can be long. */
    groupHash: text('group_hash').notNull(),
    title: text('title').notNull(),
    alerts: jsonb('alerts').$type<IncidentAlert[]>().notNull(),
    notifications: integer('notifications').notNull().default(1),
    /** Erased with its run. */
    executionId: uuid('execution_id').references(() => agentExecution.id, { onDelete: 'cascade' }),
    /** Why no run was started. */
    problem: text('problem'),
    firstAt: time('first_at').notNull().defaultNow(),
    lastAt: time('last_at').notNull().defaultNow(),
    resolvedAt: time('resolved_at'),
  },
  (t) => [
    index('alert_incident_workspace_idx').on(t.workspaceId, t.id),
    index('alert_incident_execution_idx').on(t.executionId),
    uniqueIndex('alert_incident_open_uq')
      .on(t.workspaceId, t.groupHash)
      .where(sql`resolved_at is null`),
    policy('alert_incident_all', 'all', inWorkspace(sql`workspace_id`)),
  ],
);

// ---- Mail waiting to be sent. Written in the transaction that causes it; the worker sends it.

export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: id(),
    recipient: text('recipient').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** Also the lease: a worker moves it forward before it tries. */
    nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
    lastError: text('last_error'),
    /** Set when the worker gives up. */
    failedAt: time('failed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('email_outbox_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`failed_at is null`),
  ],
);
