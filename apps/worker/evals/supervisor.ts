import { createAgents } from '@platform/agents';
import { scoreSupervisor, supervisorCases, withReports } from '@platform/agents/evals/supervisor';
import type { SupervisorReport } from '@platform/contracts';
import { main } from './main.ts';

// Planning and joining are what is judged here. The other agents have evaluations of their own.
const supervisor = createAgents().get('supervisor')!;
await main(
  supervisorCases.map((test) => ({
    name: test.name,
    judge: async (run) =>
      scoreSupervisor(
        test,
        (await run(withReports(supervisor, test), { task: test.task })) as SupervisorReport,
      ),
  })),
);
