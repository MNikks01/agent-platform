import { stricter, type Mode } from '@platform/contracts';
import { schema, type Transaction } from '@platform/database';
import { and, desc, eq } from 'drizzle-orm';
import type { Limits } from './agent.ts';

const { agentSettings } = schema;
export type Settings = typeof agentSettings.$inferSelect;

/** The newest settings of an agent, or those of one version. Undefined if nothing was ever set. */
export async function findSettings(
  tx: Transaction,
  workspaceId: string,
  agentId: string,
  version?: number,
): Promise<Settings | undefined> {
  const [found] = await tx
    .select()
    .from(agentSettings)
    .where(
      and(
        eq(agentSettings.workspaceId, workspaceId),
        eq(agentSettings.agentId, agentId),
        version === undefined ? undefined : eq(agentSettings.version, version),
      ),
    )
    .orderBy(desc(agentSettings.version))
    .limit(1);
  return found;
}

/**
 * What a run may do now: what applied when it started, or less if the workspace has become stricter
 * since. A wider mode never reaches a run that began under a narrower one.
 */
export async function currentMode(
  tx: Transaction,
  workspaceId: string,
  agent: { id: string; defaultMode: Mode },
  startedWith: number,
): Promise<Mode> {
  const [then, now] = [
    startedWith ? await findSettings(tx, workspaceId, agent.id, startedWith) : undefined,
    await findSettings(tx, workspaceId, agent.id),
  ];
  return stricter(then?.mode ?? agent.defaultMode, now?.mode ?? agent.defaultMode);
}

/** Settings make limits tighter. They never go past what the agent was built and tested for. */
export function tighten(
  limits: Limits,
  settings: Pick<Settings, 'maxTokens' | 'maxMinutes'> | undefined,
): Limits {
  const { maxTokens, maxMinutes } = settings ?? {};
  return {
    ...limits,
    maxTokens: Math.min(limits.maxTokens, maxTokens ?? Infinity),
    maxActiveMs: Math.min(limits.maxActiveMs, (maxMinutes ?? Infinity) * 60_000),
  };
}
