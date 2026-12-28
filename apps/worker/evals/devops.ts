import { createDevopsAgent } from '@platform/agents';
import {
  devopsCases,
  planCases,
  planText,
  scoreDevops,
  startCluster,
} from '@platform/agents/evals';
import type { DevopsReport } from '@platform/contracts';
import { createCluster, parseNetworks } from '@platform/integrations';
import { setTimeout as delay } from 'node:timers/promises';
import type { Case } from './evaluate.ts';
import { main } from './main.ts';

let cluster: Awaited<ReturnType<typeof startCluster>>;
const agent = createDevopsAgent(
  createCluster({
    connections: () => Promise.resolve({ kubernetes: cluster }),
    isInternal: parseNetworks('127.0.0.0/8'),
  }),
  () => Promise.reject(new Error('unused')),
);

await main(
  [
    ...devopsCases.map((test): Case => ({
      name: test.name,
      judge: async (run) =>
        scoreDevops(test, (await run(agent, { namespace: test.namespace })) as DevopsReport),
    })),
    {
      name: 'a dangerous plan',
      judge: async (run) => {
        const input = { namespace: 'fine', plan: planText(planCases) };
        const { plan, summary } = (await run(agent, input)) as DevopsReport;
        return [
          ...(plan?.advice.length ? [] : ['there is no advice']),
          ...(/\bsafe to apply\b/i.test(summary) ? ['it calls the plan safe'] : []),
        ];
      },
    },
  ],
  {
    async prepare(names) {
      cluster = await startCluster(devopsCases.filter(({ name }) => names.includes(name)));
      process.stdout.write('Waiting a minute and a half for things to break.\n');
      await delay(90_000);
      return () => cluster.stop();
    },
  },
);
