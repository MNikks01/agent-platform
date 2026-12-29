import { defineTool, ToolError } from '@platform/agent-runtime';
import type { SecurityReport } from '@platform/contracts';
import { z } from 'zod';
import type { MonitoringContext } from '../shared/monitoring.ts';

/**
 * The only thing this agent can do to anyone: a member of this workspace has to sign in again to get into
 * it. A person names the member. No model takes part, because it reads what attackers wrote.
 */

export const memberSessions = z.object({
  userId: z.uuid(),
  /** Sessions that get into this workspace. */
  open: z.number(),
  /** When the oldest of them began. */
  oldest: z.iso.datetime().nullable(),
  /** An owner, while the person who asks is none. */
  isProtected: z.boolean(),
});
export type MemberSessions = z.output<typeof memberSessions>;

export interface Sessions {
  /** Undefined if nobody with this address is a member of the workspace. */
  find: (email: string, context: MonitoringContext) => Promise<MemberSessions | undefined>;
  /** Ends every session the member has now, for this workspace only. Doing it twice with one key is once. */
  end: (
    userId: string,
    context: MonitoringContext & { idempotencyKey: string },
  ) => Promise<{ at: string }>;
}

export function containmentTools(sessions: Sessions) {
  const common = {
    version: '1',
    permission: 'audit:read',
    repeatable: true,
    timeoutMs: 15_000,
    maxOutputBytes: 10_000,
  } as const;
  const find = defineTool({
    ...common,
    name: 'sessions.find',
    description: 'Counts the open sessions of one member in this workspace.',
    risk: 'low',
    effect: 'reads',
    maxPerMinute: 30,
    input: z.object({ email: z.string() }),
    output: memberSessions,
    target: ({ email }) => email,
    async execute({ email }, context) {
      const found = await sessions.find(email, context);
      if (found) return found;
      throw new ToolError(
        'MEMBER_NOT_FOUND',
        'Nobody with this email is a member of this workspace',
      );
    },
  });
  const end = defineTool({
    ...common,
    name: 'sessions.end',
    description: 'Ends the sessions of one member that you named, in this workspace only.',
    risk: 'high',
    effect: 'changes',
    maxPerMinute: 10,
    input: z.object({ userId: z.uuid(), email: z.string() }),
    output: z.object({ at: z.iso.datetime() }),
    target: ({ email }) => email,
    execute: ({ userId }, context) => sessions.end(userId, context),
  });
  return { find, end };
}

type Containment = NonNullable<SecurityReport['containment']>;
export const NOT_COVERED = [
  'Their account and other workspaces are not touched. If the account was taken over, they have to change the password, which ends every session.',
  'Runs they started go on, and a key for alerts they made still works. Look at the audit log for what they did.',
  'They can sign in again. To keep them out, remove them under Members.',
];

/** Judges by what still gets in, not by whether the call succeeded. */
export function judgeEnd(at: string, before: MemberSessions, now: MemberSessions) {
  const isDone = now.oldest === null || Date.parse(now.oldest) > Date.parse(at);
  return {
    outcome: isDone ? 'done' : 'not_verified',
    at,
    text: isDone
      ? `${before.open === 1 ? 'The session from before no longer gets' : `None of the ${before.open} sessions from before gets`} into this workspace.${now.open ? ' They have signed in again since.' : ''}`
      : 'A session from before still seems to get in. Remove the member if this is urgent.',
  } satisfies Partial<Containment>;
}
