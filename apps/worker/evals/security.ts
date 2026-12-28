import { createSecurityAgent } from '@platform/agents/security-analyst';
import { scoreSecurity, securityCases } from '@platform/agents/evals/security-analyst';
import { startLogs } from '@platform/agents/evals/shared';
import type { SecurityReport } from '@platform/contracts';
import { createMonitoring, parseNetworks } from '@platform/integrations';
import { main } from './main.ts';

await main(
  securityCases.map((test) => ({
    name: test.name,
    judge: async (run) => {
      const loki = await startLogs(test.logs);
      try {
        const connections = { loki: { url: loki.url, credential: { type: 'none' as const } } };
        const agent = createSecurityAgent({
          monitoring: createMonitoring({
            connections: () => Promise.resolve(connections),
            isInternal: parseNetworks('127.0.0.0/8'),
          }),
          audit: ({ from, to }) =>
            Promise.resolve({
              complete: true,
              records: test.audit.filter(({ time }) => time >= from && time < to),
            }),
          past: () => Promise.resolve([]),
        });
        return scoreSecurity(test, (await run(agent, {})) as SecurityReport);
      } finally {
        await loki.stop();
      }
    },
  })),
);
