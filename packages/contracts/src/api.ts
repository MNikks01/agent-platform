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
    monthlyBudgetUsd: z.number().int().min(0).max(100_000),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'Nothing to change');
export const workspace = z.object({
  id: z.uuid(),
  name: z.string(),
  role,
  /** Whether people may approve operations their own runs asked for. */
  allowSelfApproval: z.boolean(),
  monthlyBudgetUsd: z.number(),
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
