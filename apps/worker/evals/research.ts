import { createResearchAgent } from '@platform/agents/deep-research';
import { caseAdapters, researchCases, score } from '@platform/agents/evals/deep-research';
import type { ResearchReport } from '@platform/contracts';
import { main } from './main.ts';

await main(
  researchCases.map((test) => ({
    name: test.name,
    judge: async (run) => {
      const agent = createResearchAgent(caseAdapters(test));
      return score(test, (await run(agent, { question: test.question })) as ResearchReport);
    },
  })),
);
