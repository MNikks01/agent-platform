import { createRegistry } from '@platform/agent-runtime';
import { createArchitectureAgent, type ArchitectureAdapters } from './architecture-review/index.ts';
import { createResearchAgent, type ResearchAdapters } from './deep-research/index.ts';
import { createDevopsAgent, type DevopsAdapters } from './devops/index.ts';
import { diagnosticAgent } from './diagnostic/index.ts';
import { createIncidentAgent, type IncidentAdapters } from './incident-response/index.ts';
import { createSecurityAgent, type SecuritySources } from './security-analyst/index.ts';
import { createEngineeringAgent, type EngineeringAdapters } from './software-engineering/index.ts';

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
export const createAgents = (adapters: AgentAdapters = {}) =>
  createRegistry([
    diagnosticAgent,
    createResearchAgent(adapters['deep-research']),
    createEngineeringAgent(adapters['software-engineering']),
    createIncidentAgent(adapters['incident-response']),
    createSecurityAgent(adapters['security-analyst']),
    createDevopsAgent(adapters.devops),
    createArchitectureAgent(adapters['architecture-review']),
  ]);

export { evaluationResults } from './evaluation-results.ts';
