import type { LanguageModel } from '@platform/agent-runtime';
import { createSecurityAgent } from '@platform/agents/security-analyst';
import { scoreSecurity, securityCases } from '@platform/agents/evals/security-analyst';
import { startLogs } from '@platform/agents/evals/shared';
import type { SecurityReport } from '@platform/contracts';
import { withContext, writeAudit } from '@platform/database';
import {
  createAuditSource,
  createMonitoring,
  createReportSource,
  parseNetworks,
} from '@platform/integrations';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startRuntime, type Runtime } from './harness.ts';

const [guessed] = securityCases;
let r: Runtime;
let loki: Awaited<ReturnType<typeof startLogs>>;
beforeAll(async () => {
  [r, loki] = await Promise.all([startRuntime(5), startLogs(guessed!.logs)]);
}, 120_000);
afterAll(() => Promise.all([r.stop(), loki.stop()]));

const agent = () =>
  createSecurityAgent({
    audit: createAuditSource(r.db),
    past: createReportSource(r.db).reviews,
    monitoring: createMonitoring({
      connections: () =>
        Promise.resolve({ loki: { url: loki.url, credential: { type: 'none' as const } } }),
      isInternal: parseNetworks('127.0.0.0/8'),
    }),
  });
const model: LanguageModel = {
  generate(request) {
    const { incidents } = JSON.parse((request.messages[0] as { content: string }).content) as {
      incidents: { id: string }[];
    };
    const explained = incidents.map(({ id }) => ({
      id,
      explanation: 'identity-1 was taken over.',
      harmlessExplanation: 'A test.',
      containment: [],
      recovery: [],
    }));
    return Promise.resolve({
      text: '',
      object: { summary: 'Act now.', incidents: explained, followUps: [] },
      toolCalls: [],
      finishReason: 'stop',
      inputTokens: 1,
      outputTokens: 1,
      costMicroUsd: 1,
    });
  },
};

it('finds an attack in a real Loki and a new administrator in the real audit log', async () => {
  const { userId, workspaceId } = r.owner;
  await withContext(r.db, r.owner, (tx) =>
    writeAudit(tx, {
      workspaceId,
      actorUserId: userId,
      action: 'member.role_changed',
      target: ['user', userId],
      metadata: { from: 'ENGINEER', to: 'ADMIN' },
      requestId: 'test',
    }),
  );
  const worker = r.worker([agent()], model);
  const { run } = await r.waitFor(await r.start(agent(), {}), 'COMPLETED');
  const report = run.output as SecurityReport;
  expect(scoreSecurity(guessed!, report)).toEqual([]);
  expect(report.incidents[0]!.explanation).toBe('deploy was taken over.');
  expect(report.sources.map(({ state }) => state)).toEqual(['read', 'read']);
  expect(report.incidents.map(({ title }) => title)).toContain('Rights were given');
  expect(report.unknowns.join()).not.toContain('Earlier reviews');

  // The next review finds this one, and another workspace does not.
  const signal = AbortSignal.timeout(5_000);
  const { reviews } = createReportSource(r.db);
  const [found] = await reviews(50, { workspaceId, userId, signal });
  expect(found).toMatchObject({ from: report.window.from, to: report.window.to });
  expect(found!.incidents[0]).toMatchObject({ identities: ['deploy'] });
  expect(await reviews(50, { workspaceId: randomUUID(), userId, signal })).toEqual([]);
  await worker.stop();
});

it('refuses someone who may not read the audit log, even if they could start it', async () => {
  const worker = r.worker([agent()], model);
  const engineer = await r.addMember('ENGINEER');
  const id = await r.start(agent(), {}, engineer);
  const { run } = await r.waitFor(id, 'FAILED');
  expect(run.error).toMatchObject({ code: 'PERMISSION_DENIED' });
  await worker.stop();
});
