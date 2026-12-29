import { createEngineeringAgent } from '@platform/agents/software-engineering';
import { createOsvAdvisories } from '../src/agents/software-engineering/advisories.ts';
import { createDockerSandbox } from '@platform/agents/evals/shared';
import {
  engineeringCases,
  reviewCases,
  reviewChanges,
  reviewInput,
  reviewRepositories,
  scoreEngineering,
  scoreReview,
  seedRepositories,
} from '@platform/agents/evals/software-engineering';
import type { CodeReview, EngineeringReport } from '@platform/contracts';
import type { Case } from './evaluate.ts';
import { main } from './main.ts';

type Run = Parameters<Case['judge']>[0];

// The repositories are our own and small, so they run in local containers, not in the paid sandbox.
const { adapter } = createDockerSandbox(
  { ...seedRepositories, ...reviewRepositories },
  reviewChanges,
);
const agent = () => createEngineeringAgent({ sandbox: adapter, advisories: createOsvAdvisories() });
const repairs = engineeringCases.map((test) => ({
  name: test.name,
  needs: ['repository.read'],
  judge: async (run: Run) => {
    const input = { repository: `https://github.com/${test.repository}`, task: test.task };
    const report = await run(agent(), input);
    return scoreEngineering(test, report as EngineeringReport, adapter);
  },
}));
const reviews = reviewCases.map((test) => ({
  name: `review: ${test.name}`,
  judge: async (run: Run) =>
    scoreReview(test, (await run(agent(), reviewInput(test))) as CodeReview),
}));
await main([...repairs, ...reviews], { parallel: true });
