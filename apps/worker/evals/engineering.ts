import { createEngineeringAgent } from '@platform/agents/software-engineering';
import { createOsvAdvisories } from '../src/agents/software-engineering/advisories.ts';
import { createDockerSandbox } from '@platform/agents/evals/shared';
import {
  engineeringCases,
  scoreEngineering,
  seedRepositories,
} from '@platform/agents/evals/software-engineering';
import type { EngineeringReport } from '@platform/contracts';
import { main } from './main.ts';

// The repositories are our own and small, so they run in local containers, not in the paid sandbox.
const { adapter } = createDockerSandbox(seedRepositories);
await main(
  engineeringCases.map((test) => ({
    name: test.name,
    judge: async (run) => {
      const input = { repository: `https://github.com/${test.repository}`, task: test.task };
      const report = await run(
        createEngineeringAgent({ sandbox: adapter, advisories: createOsvAdvisories() }),
        input,
      );
      return scoreEngineering(test, report as EngineeringReport, adapter);
    },
  })),
  { parallel: true },
);
