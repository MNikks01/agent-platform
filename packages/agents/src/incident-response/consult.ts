import { defineHandoff, type HandoffResult } from '@platform/agent-runtime';
import { devopsReport, type IncidentEvidence, type IncidentReport } from '@platform/contracts';
import { z } from 'zod';
import type { Span } from '../shared/monitoring.ts';

/** When Incident Response asks DevOps to look at the cluster, and what it takes from the answer. */

/** A cluster shows its present state. Asked about an older time, the answer would mislead. */
const RECENT_MS = 30 * 60_000;

export const askDevops = defineHandoff({
  to: 'devops',
  description:
    'Asks DevOps to look at the Kubernetes cluster, when what changed belongs to it. DevOps only reads.',
  maxMinutes: 10,
  maxTokens: 100_000,
});

type Consulted = NonNullable<IncidentReport['consulted']>;

/** The parts of a kept query that name what it was about. A query for logs has no metric. */
const keptQuery = z.object({
  metric: z.string().default(''),
  where: z.array(z.object({ label: z.string(), op: z.string(), value: z.string() })).default([]),
});
const queryOf = ({ repeat }: IncidentEvidence) => keptQuery.parse(repeat?.query ?? {});
const labelsOf = (item: IncidentEvidence): Record<string, string> => ({
  ...Object.fromEntries(
    queryOf(item)
      .where.filter(({ op }) => op === '=')
      .map(({ label, value }) => [label, value]),
  ),
  ...item.repeat?.labels,
});
const isAboutCluster = (item: IncidentEvidence) =>
  'pod' in labelsOf(item) || queryOf(item).metric.startsWith('kube_');

/** Undefined when nothing that changed belongs to Kubernetes, or it is too long ago. */
export function clusterQuestion(
  state: {
    input: { description: string; model: string };
    window: Span;
    evidence: IncidentEvidence[];
  },
  now: number,
) {
  if (now - state.window.to * 1000 > RECENT_MS) return undefined;
  const found = state.evidence
    .filter((item) => item.state !== 'normal' && isAboutCluster(item))
    .slice(0, 10);
  if (!found.length) return undefined;
  const namespaces = new Set(found.map((item) => labelsOf(item).namespace));
  const [only = ''] = namespaces;
  const namespace =
    namespaces.size === 1 && /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/.test(only) ? only : '';
  const changed = found.map(({ title }) => title.slice(0, 120)).join('; ');
  return {
    task: 'Find out whether something in the cluster explains this incident.',
    reason: 'What changed during the incident belongs to Kubernetes.',
    evidence: found.map(({ id }) => id),
    input: {
      request: `Does something in the cluster explain this incident? ${state.input.description.slice(0, 500)}\nWhat changed: ${changed}`,
      namespace,
      model: state.input.model,
    },
  };
}

export function answerOf(
  result: HandoffResult,
  because: string[],
): { consulted: Consulted; gaps: string[] } {
  const { executionId, agentId } = result;
  const base = { executionId, agentId, because, checkedAt: null, summary: '', problems: [] };
  const report = devopsReport.safeParse(result.report);
  if (result.status !== 'completed' || !report.success || !report.data.cluster) {
    const failure =
      result.error?.message ??
      (result.status === 'timed_out' ? 'It took too long' : `It ended as ${result.status}`);
    return {
      consulted: { ...base, failure },
      gaps: [`DevOps was asked about the cluster and had no answer: ${failure}.`],
    };
  }
  const { summary, cluster, unknowns } = report.data;
  const problems = cluster.problems
    .filter(({ level }) => level !== 'advice')
    .slice(0, 10)
    .map(({ title, resource, level, facts, likelyCause }) => ({
      title,
      resource,
      level,
      facts,
      likelyCause,
    }));
  // The two agents disagree. That is said, not settled.
  const nothing = `The measurements point to the cluster, but DevOps found nothing broken there at ${cluster.checkedAt}. The trouble may have been over by then, or the cause lies elsewhere.`;
  return {
    consulted: { ...base, checkedAt: cluster.checkedAt, summary, problems, failure: null },
    gaps: [...(problems.length ? [] : [nothing]), ...unknowns.map((note) => `DevOps: ${note}`)],
  };
}
