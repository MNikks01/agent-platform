import type { LanguageModel } from '@platform/agent-runtime';
import { createAgents } from '@platform/agents';
import { createIncidentAgent } from '@platform/agents/incident-response';
import { incidentCases } from '@platform/agents/evals/incident-response';
import { startSystems } from '@platform/agents/evals/shared';
import type { IncidentEvidence, IncidentReport } from '@platform/contracts';
import { withContext } from '@platform/database';
import {
  createMonitoring,
  createReportSource,
  createSecretBox,
  loadConnections,
  parseNetworks,
  saveConnection,
} from '@platform/integrations';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

const test = incidentCases.find(({ name }) => name.includes('payment provider'))!;
const box = createSecretBox(randomBytes(32).toString('base64'));
let r: Runtime;
let systems: Awaited<ReturnType<typeof startSystems>>;
beforeAll(async () => {
  [r, systems] = await Promise.all([startRuntime(6), startSystems(test)]);
  await withContext(r.db, r.owner, async (tx) => {
    const { workspaceId } = r.owner;
    const credential = { type: 'none' as const };
    await saveConnection(tx, box, workspaceId, 'prometheus', {
      url: systems.prometheus,
      credential,
    });
    await saveConnection(tx, box, workspaceId, 'loki', { url: systems.loki!, credential });
  });
}, 120_000);
afterAll(() => Promise.all([r.stop(), systems.stop()]));

const agent = () =>
  createIncidentAgent({
    monitoring: createMonitoring({
      connections: (context) =>
        withContext(r.db, context, (tx) => loadConnections(tx, box, context.workspaceId)),
      isInternal: parseNetworks('127.0.0.0/8'),
    }),
    reports: createReportSource(r.db),
  });
/** On the list of Incident Response, though nothing here belongs to a cluster. */
const devops = createAgents().get('devops')!;
const metric = (name: string, measure: string, by: string[]) => ({
  metric: name,
  measure,
  combine: 'sum',
  where: [],
  by,
});

it('finds planted changes in real systems, and does not blame a release that came later', async () => {
  type Seen = { id: string; what: string }[];
  const model: LanguageModel = {
    generate(request) {
      const { evidence } = JSON.parse((request.messages[0] as { content: string }).content) as {
        evidence?: Seen;
      };
      const ids = (pattern: RegExp) =>
        (evidence ?? []).filter(({ what }) => pattern.test(what)).map(({ id }) => id);
      const isPlan = 'metrics' in (request.schema as unknown as { shape: object }).shape;
      const plan = evidence
        ? { metrics: [], logs: [] }
        : {
            metrics: [
              metric('http_requests_total', 'rate', ['status']),
              metric('http_request_duration_seconds', 'p95', []),
              metric('payment_provider_requests_total', 'rate', ['outcome']),
            ],
            logs: [{ where: [{ label: 'app', op: '=', value: 'shop' }], contains: '' }],
          };
      const conclusion = {
        summary: 'Payments fail.',
        impact: '',
        symptom: ids(/status=500/)[0] ?? '',
        causes: [
          {
            statement: 'Release 4.11.1',
            supports: ids(/4\.11\.1|Restart/),
            contradicts: [],
            recommendation: 'Roll back',
          },
          {
            statement: 'Paywell times out',
            supports: ids(/paywell|outcome=timeout/),
            contradicts: [],
            recommendation: 'Ask Paywell',
          },
        ],
        unknowns: [],
        followUps: [],
      };
      return Promise.resolve({
        text: '',
        object: isPlan ? plan : conclusion,
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1,
      });
    },
  };
  const worker = r.worker([agent(), devops], model);
  const id = await r.start(agent(), { description: test.description });
  const { run, calls } = await r.waitFor(id, 'COMPLETED');
  const report = run.output as IncidentReport;

  const minuteOf = (pattern: RegExp) => {
    const found = report.evidence.find((item: IncidentEvidence) => pattern.test(item.title));
    return (Date.parse(found!.at!) / 1000 - systems.end) / 60 + 60;
  };
  // Planted at 14, 15 and 35. Metrics are read every half minute.
  expect(minuteOf(/outcome=timeout/)).toBeCloseTo(14.5, -0.5);
  expect(minuteOf(/^payment <n> failed/)).toBeCloseTo(14, 0);
  expect(minuteOf(/status=500/)).toBeCloseTo(15.5, -0.5);
  expect(minuteOf(/4\.11\.1/)).toBeCloseTo(35.5, -0.5);

  expect(report.outcome).toBe('likely_cause');
  expect(report.causes.map(({ statement, strength }) => [statement, strength])).toEqual([
    ['Paywell times out', 'strong'],
    ['Release 4.11.1', 'weak'],
  ]);
  expect(report.causes[1]!.doubts).toContain('It began after the symptom did.');
  expect(calls.every(({ status }) => status === 'SUCCEEDED')).toBe(true);
  // What is stored and shown never holds the address or sign-in details of the systems.
  expect(JSON.stringify([calls, run])).not.toContain(new URL(systems.prometheus).host);

  // The trouble was never fixed in these systems, so checking again must not call it over.
  const again = await r.start(agent(), { description: 'Is it over?', earlierRun: id });
  const second = await r.waitFor(again, 'COMPLETED');
  const checked = second.run.output as IncidentReport;
  expect(second.run.tokensUsed).toBe(0);
  expect(checked.outcome).toBe('not_recovered');
  const failing = checked.check!.signals.find(({ title }) => title.includes('status=500'));
  expect(failing).toMatchObject({ verdict: 'still' });

  // Another workspace learns nothing about this run, not even that it exists.
  const context = { workspaceId: randomUUID(), userId: r.owner.userId };
  const signal = AbortSignal.timeout(5_000);
  const source = createReportSource(r.db);
  await expect(source.read(id, { ...context, signal })).rejects.toThrow('no finished');
  expect(await source.recent(50, { ...context, signal })).toEqual([]);

  // Its own workspace finds it again, without the check that followed it.
  const own = { workspaceId: r.owner.workspaceId, userId: r.owner.userId, signal };
  const past = await source.recent(50, own);
  expect(past.map(({ executionId }) => executionId)).toEqual([id]);
  expect(past[0]).toMatchObject({ cause: 'Paywell times out', to: report.window.to });
  expect(past[0]!.signals.some((title) => title.includes('status=500'))).toBe(true);
  expect(past[0]!.signals.join()).not.toContain('4.11.1');
  await worker.stop();
});

it('stops with a clear reason when the workspace has connected nothing', async () => {
  const unconnected = createIncidentAgent({
    monitoring: createMonitoring({
      connections: () => Promise.resolve({}),
      isInternal: parseNetworks(''),
    }),
    reports: createReportSource(r.db),
  });
  const worker = r.worker([unconnected, devops]);
  const id = await r.start(unconnected, { description: 'Something is broken' });
  const { run } = await r.waitFor(id, 'FAILED');
  expect(run.error).toMatchObject({ code: 'NOT_CONNECTED' });
  await worker.stop();
});

it('is not available where no adapter is set up', async () => {
  const bare = createAgents().get('incident-response')!;
  const worker = r.worker([bare, devops]);
  const { run } = await r.waitFor(
    await r.start(bare, { description: 'Something is broken' }),
    'FAILED',
  );
  expect(run.error).toMatchObject({ code: 'NOT_CONFIGURED' });
  await worker.stop();
});
