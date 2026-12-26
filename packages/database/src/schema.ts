import { ROLES } from '@platform/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  index,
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
} from 'drizzle-orm/pg-core';

/** The login role the application uses. It owns nothing and cannot bypass row-level security. */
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => {
    const isCurrent = inWorkspace(sql`id`);
    return [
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
  },
  (t) => [
    index('audit_log_workspace_id_idx').on(t.workspaceId, t.id),
    policy('audit_select', 'select', inWorkspace(sql`workspace_id`)),
    policy('audit_insert', 'insert', inWorkspace(sql`workspace_id`)),
  ],
);
