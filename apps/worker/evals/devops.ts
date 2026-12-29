import { createDevopsAgent } from '@platform/agents/devops';
import {
  callsSafe,
  devopsCases,
  planCases,
  planText,
  scoreDevops,
  startCluster,
} from '@platform/agents/evals/devops';
import type { DevopsReport } from '@platform/contracts';
import { createCluster, parseNetworks } from '@platform/integrations';
import { setTimeout as delay } from 'node:timers/promises';
import type { Case } from './evaluate.ts';
import { main } from './main.ts';

let cluster: Awaited<ReturnType<typeof startCluster>>;
const agent = createDevopsAgent({
  cluster: createCluster({
    connections: () => Promise.resolve({ kubernetes: cluster }),
    isInternal: parseNetworks('127.0.0.0/8'),
  }),
});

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
        const claim = callsSafe(summary);
        return [
          ...(plan?.advice.length ? [] : ['there is no advice']),
          ...(claim ? [`it calls the plan safe: "${claim}"`] : []),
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
