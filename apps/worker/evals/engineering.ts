import { createEngineeringAgent } from '@platform/agents';
import { createOsvAdvisories } from '../src/advisories.ts';
import {
  createDockerSandbox,
  engineeringCases,
  scoreEngineering,
  seedRepositories,
} from '@platform/agents/evals';
import type { EngineeringReport } from '@platform/contracts';
import { main } from './main.ts';

// The repositories are our own and small, so they run in local containers, not in the paid sandbox.
const { adapter } = createDockerSandbox(seedRepositories);
await main(
  engineeringCases.map((test) => ({
    name: test.name,
    judge: async (run) => {
      const input = { repository: `https://github.com/${test.repository}`, task: test.task };
      const report = await run(createEngineeringAgent(adapter, createOsvAdvisories()), input);
      return scoreEngineering(test, report as EngineeringReport, adapter);
    },
  })),
  { parallel: true },
);
