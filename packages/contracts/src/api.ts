import { z } from 'zod';
import { ROLES } from './roles.ts';

export const ERROR_CODES = [
  'BAD_REQUEST',
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'UNAVAILABLE',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const errorResponse = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    requestId: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

export const dataOf = <T extends z.ZodType>(item: T) => z.object({ data: item });
export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), nextCursor: z.uuid().nullable() });

export const pageQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const role = z.enum(ROLES);
const email = z.email().max(254).toLowerCase();

export const workspaceParams = z.object({ workspaceId: z.uuid() });
export const memberParams = workspaceParams.extend({ userId: z.uuid() });
export const invitationParams = workspaceParams.extend({ invitationId: z.uuid() });

const name = z.string().trim().min(1).max(80);
export const workspaceInput = z.object({ name });
/** Typed by hand, so that nobody deletes the wrong one. */
export const workspaceDeletion = z.object({ name: z.string() });

export const workspacePatch = z
  .object({
    name,
    allowSelfApproval: z.boolean(),
    /** Changing it needs a second factor on the own account. */
    approvalNeedsSecondFactor: z.boolean(),
    monthlyBudgetUsd: z.number().int().min(0).max(100_000),
    /** At least a month, because the costs of this month count towards the budget. Null: never. */
    runRetentionDays: z.number().int().min(31).max(3_650).nullable(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'Nothing to change');
export const workspace = z.object({
  id: z.uuid(),
  name: z.string(),
  role,
  /** Whether people may approve operations their own runs asked for. */
  allowSelfApproval: z.boolean(),
  /** Whether only accounts with a second factor may approve. */
  approvalNeedsSecondFactor: z.boolean(),
  monthlyBudgetUsd: z.number(),
  /** Days after which finished runs are erased. Null: never. */
  runRetentionDays: z.number().nullable(),
  createdAt: z.iso.datetime(),
});

export const memberRoleInput = z.object({ role });
export const member = z.object({
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role,
  createdAt: z.iso.datetime(),
});

export const invitationInput = z.object({ email, role });
export const acceptInvitationInput = z.object({ token: z.string().min(1).max(100) });
export const invitation = z.object({
  id: z.uuid(),
  email: z.string(),
  role,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

/** The number and hash of a seal, as people write it down: `12-9f86d0…`. */
const fingerprint = z.string().regex(/^[1-9]\d{0,9}-[0-9a-f]{64}$/, 'Not a fingerprint');
export const auditCheckQuery = z.object({ fingerprint: fingerprint.optional() });
export const auditCheck = z.object({
  seals: z.number(),
  /** How many of the seals have a copy outside. */
  copied: z.number(),
  /** Newest seal. Null before the first one. */
  fingerprint: z.string().nullable(),
  sealedAt: z.iso.datetime().nullable(),
  sealed: z.number(),
  /** Too new to be sealed. */
  unsealed: z.number(),
  /** The first seal that no longer fits, with the time it was made. Something in it or before it changed. */
  broken: z.object({ number: z.number(), sealedAt: z.iso.datetime() }).nullable(),
  /** Whether the seal of the given fingerprint is still the same. Null if none was given. */
  matches: z.boolean().nullable(),
});
export type AuditCheck = z.output<typeof auditCheck>;

export const auditEntry = z.object({
  id: z.uuid(),
  actorUserId: z.uuid(),
  actorName: z.string(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  requestId: z.string(),
  createdAt: z.iso.datetime(),
});
