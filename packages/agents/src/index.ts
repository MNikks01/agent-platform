import { createRegistry, type AgentRegistry } from '@platform/agent-runtime';
import { z } from 'zod';
import { createArchitectureAgent, type ArchitectureAdapters } from './architecture-review/index.ts';
import { createResearchAgent, type ResearchAdapters } from './deep-research/index.ts';
import { createDevopsAgent, type DevopsAdapters } from './devops/index.ts';
import { diagnosticAgent } from './diagnostic/index.ts';
import { createIncidentAgent, type IncidentAdapters } from './incident-response/index.ts';
import { createSecurityAgent, type SecuritySources } from './security-analyst/index.ts';
import { createEngineeringAgent, type EngineeringAdapters } from './software-engineering/index.ts';
import { createSupervisor } from './supervisor/index.ts';

/** What each agent needs from outside, by the agent's id. */
export interface AgentAdapters {
  'deep-research'?: Partial<ResearchAdapters>;
  'software-engineering'?: Partial<EngineeringAdapters>;
  'incident-response'?: Partial<IncidentAdapters>;
  'security-analyst'?: Partial<SecuritySources>;
  devops?: Partial<DevopsAdapters>;
  'architecture-review'?: Partial<ArchitectureAdapters>;
}

/**
 * Every agent this installation offers, and the only file that knows them all. The API only lists
 * them. The worker runs them and passes the adapters it has credentials for; a tool without its
 * adapter fails and says so.
 */
export function createAgents(adapters: AgentAdapters = {}) {
  const research = createResearchAgent(adapters['deep-research']);
  const engineering = createEngineeringAgent(adapters['software-engineering']);
  const incident = createIncidentAgent(adapters['incident-response']);
  const devops = createDevopsAgent(adapters.devops);
  const architecture = createArchitectureAgent(adapters['architecture-review']);
  return createRegistry([
    diagnosticAgent,
    research,
    engineering,
    incident,
    createSecurityAgent(adapters['security-analyst']),
    devops,
    architecture,
    // Not the Security Analyst: whoever may read a run of the supervisor could read its results there.
    createSupervisor([
      { agent: research, textField: 'question' },
      { agent: engineering, textField: 'task' },
      { agent: incident, textField: 'description' },
      { agent: devops, textField: 'request' },
      { agent: architecture, textField: 'focus' },
    ]),
  ]);
}

/** The same agents, with the model that this installation suggests when nobody names one. */
export const withDefaultModel = (agents: AgentRegistry, model: string) =>
  createRegistry(
    [...agents.values()].map((agent) => {
      if (!(agent.input instanceof z.ZodObject) || !('model' in agent.input.shape)) return agent;
      const field = agent.input.shape.model as z.ZodDefault<z.ZodString>;
      // A copy from the field, so that its title and limits stay as the agent wrote them.
      const suggested = field.unwrap().default(model).meta(field.meta()!);
      return { ...agent, input: agent.input.safeExtend({ model: suggested }) };
    }),
  );

export { evaluationResults } from './evaluation-results.ts';
