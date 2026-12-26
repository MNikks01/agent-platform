import { createRegistry, ToolError } from '@platform/agent-runtime';
import { diagnosticAgent } from './diagnostic.ts';
import { createResearchAgent, type ResearchAdapters } from './research.ts';

const notConfigured: ResearchAdapters = {
  search: () =>
    Promise.reject(new ToolError('NOT_CONFIGURED', 'No web search service is set up here')),
  readPage: () => Promise.reject(new ToolError('NOT_CONFIGURED', 'No page reader is set up here')),
};

/**
 * Every agent this installation offers. The API only lists them. The worker runs them and passes
 * the adapters it has credentials for; a tool without its adapter fails and says so.
 */
export const createAgents = (adapters: Partial<ResearchAdapters> = {}) =>
  createRegistry([diagnosticAgent, createResearchAgent({ ...notConfigured, ...adapters })]);

export { createResearchAgent, diagnosticAgent };
export type { Page, ResearchAdapters, SearchResult } from './research.ts';
