import type { AgentRegistry } from '@platform/agent-runtime';
import { evaluationResults } from '@platform/agents';
import { agentEvaluations, dataOf } from '@platform/contracts';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

/**
 * How the agents did on invented cases with a real model. It is the same for everyone and holds
 * nothing from any workspace. The diagnostic agent has no evaluation: its answers are fixed.
 */
export const evaluationRoutes =
  (agents: AgentRegistry): FastifyPluginAsyncZod =>
  async (app) => {
    const newestFirst = evaluationResults.toReversed();
    const data = [...agents.values()]
      .filter(({ id }) => id !== 'diagnostic')
      .map(({ id, name }) => ({
        agentId: id,
        name,
        runs: newestFirst.filter(({ agentId }) => agentId === id),
      }));

    app.get(
      '/evaluations',
      {
        config: { access: 'session' },
        schema: { tags: ['Agents'], response: { 200: dataOf(z.array(agentEvaluations)) } },
      },
      async () => ({ data }),
    );
  };
