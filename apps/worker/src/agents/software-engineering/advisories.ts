import { ToolError } from '@platform/agent-runtime';
import type { Advisories } from '@platform/agents/software-engineering';
import { z } from 'zod';

const answer = z.object({
  vulns: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        database_specific: z.object({ severity: z.string().optional() }).optional(),
      }),
    )
    .default([]),
});

const failed = (message: string, cause?: unknown) =>
  new ToolError('ADVISORIES_FAILED', message, { cause });

/** The public database at osv.dev, which needs no key. It learns the package's name and version. */
export function createOsvAdvisories(origin = 'https://api.osv.dev'): Advisories {
  return async ({ ecosystem, name, version }, { signal }) => {
    const response = await fetch(`${origin}/v1/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: { ecosystem, name }, version }),
      redirect: 'error',
      signal,
    }).catch((cause: unknown) => {
      signal.throwIfAborted();
      throw failed('The vulnerability database did not answer', cause);
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw failed(`The vulnerability database answered with status ${response.status}`);
    }
    const parsed = answer.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw failed('The vulnerability database answered in an unknown form');
    return parsed.data.vulns.map(({ id, summary, database_specific: details }) => ({
      id,
      summary: summary ?? '',
      severity: details?.severity?.toLowerCase() ?? 'unknown',
    }));
  };
}
