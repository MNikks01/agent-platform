import { createRegistry, ToolError } from '@platform/agent-runtime';
import { diagnosticAgent } from './diagnostic.ts';
import { createEngineeringAgent } from './engineering.ts';
import type { SandboxAdapter } from './repository.ts';
import { createResearchAgent, type ResearchAdapters } from './research.ts';

const notConfigured: ResearchAdapters = {
  search: () =>
    Promise.reject(new ToolError('NOT_CONFIGURED', 'No web search service is set up here')),
  readPage: () => Promise.reject(new ToolError('NOT_CONFIGURED', 'No page reader is set up here')),
};

const noSandbox = () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', 'No sandbox service is set up here'));
const sandboxNotConfigured: SandboxAdapter = {
  create: noSandbox,
  disconnect: noSandbox,
  exec: noSandbox,
  write: noSandbox,
  destroy: noSandbox,
};

/**
 * Every agent this installation offers. The API only lists them. The worker runs them and passes
 * the adapters it has credentials for; a tool without its adapter fails and says so.
 */
export const createAgents = ({
  sandbox = sandboxNotConfigured,
  ...research
}: Partial<ResearchAdapters> & { sandbox?: SandboxAdapter } = {}) =>
  createRegistry([
    diagnosticAgent,
    createResearchAgent({ ...notConfigured, ...research }),
    createEngineeringAgent(sandbox),
  ]);

export { createEngineeringAgent, createResearchAgent, diagnosticAgent };
export type { Page, ResearchAdapters, SearchResult } from './research.ts';
export type { SandboxAdapter } from './repository.ts';
