import { sql } from 'drizzle-orm';
import { session, workspaceMember } from './schema.ts';

/**
 * Whether a session still gets into a workspace. It does not if it began before an administrator ended the
 * member's sessions there. The API refuses by this rule, and the Security Analyst verifies by it.
 */
export const sessionCounts = sql<boolean>`${session.createdAt} > coalesce(${workspaceMember.sessionsValidFrom}, '-infinity')`;
