import { createIncidentAgent } from '@platform/agents/incident-response';
import { incidentCases, scoreIncident } from '@platform/agents/evals/incident-response';
import { startSystems } from '@platform/agents/evals/shared';
import type { IncidentReport } from '@platform/contracts';
import { createMonitoring, parseNetworks } from '@platform/integrations';
import { main } from './main.ts';

const connect = (url: string) => ({ url, credential: { type: 'none' as const } });

// Each case gets its own Prometheus and Loki in local containers.
await main(
  incidentCases.map((test) => ({
    name: test.name,
    // A cause that was not measured is a guess.
    ...(test.outcome.every((it) => it === 'likely_cause') && { needs: ['monitoring.metric'] }),
    judge: async (run) => {
      const systems = await startSystems(test);
      try {
        const monitoring = createMonitoring({
          connections: () =>
            Promise.resolve({
              prometheus: connect(systems.prometheus),
              ...(systems.loki && { loki: connect(systems.loki) }),
            }),
          isInternal: parseNetworks('127.0.0.0/8'),
        });
        const report = await run(
          createIncidentAgent({
            monitoring,
            reports: {
              read: () => Promise.reject(new Error('unused')),
              recent: () => Promise.resolve([]),
            },
          }),
          {
            description: test.description,
          },
        );
        return scoreIncident(test, report as IncidentReport);
      } finally {
        await systems.stop();
      }
    },
  })),
);
