import { createArchitectureAgent } from '@platform/agents/architecture-review';
import {
  architectureCases,
  architectureRepositories,
  scoreArchitecture,
} from '@platform/agents/evals/architecture-review';
import { createDockerSandbox } from '@platform/agents/evals/shared';
import type { ArchitectureReport } from '@platform/contracts';
import { main } from './main.ts';

// The repositories are our own and small, so they run in local containers, not in the paid sandbox.
const { adapter } = createDockerSandbox(architectureRepositories);
await main(
  architectureCases.map((test) => ({
    name: test.name,
    needs: ['repository.read'],
    judge: async (run) => {
      const agent = createArchitectureAgent({ sandbox: adapter });
      const input = { repository: `https://github.com/${test.repository}` };
      return scoreArchitecture(test, (await run(agent, input)) as ArchitectureReport);
    },
  })),
  { parallel: true },
);
