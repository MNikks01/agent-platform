import { createRegistry, ToolError } from '@platform/agent-runtime';
import { diagnosticAgent } from './diagnostic.ts';
import { createEngineeringAgent } from './engineering.ts';
import { createIncidentAgent, type Monitoring } from './incident.ts';
import { createSecurityAgent, type AuditSource } from './security.ts';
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

const noMonitoring = () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', 'No monitoring adapter is set up here'));
const monitoringNotConfigured: Monitoring = {
  connected: noMonitoring,
  metricNames: noMonitoring,
  series: noMonitoring,
  logLabels: noMonitoring,
  logLines: noMonitoring,
};

const auditNotConfigured: AuditSource = () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', 'No audit log is set up here'));

/**
 * Every agent this installation offers. The API only lists them. The worker runs them and passes
 * the adapters it has credentials for; a tool without its adapter fails and says so.
 */
export const createAgents = ({
  sandbox = sandboxNotConfigured,
  monitoring = monitoringNotConfigured,
  audit = auditNotConfigured,
  ...research
}: Partial<ResearchAdapters> & {
  sandbox?: SandboxAdapter;
  monitoring?: Monitoring;
  audit?: AuditSource;
} = {}) =>
  createRegistry([
    diagnosticAgent,
    createResearchAgent({ ...notConfigured, ...research }),
    createEngineeringAgent(sandbox),
    createIncidentAgent(monitoring),
    createSecurityAgent({ monitoring, audit }),
  ]);

export {
  createSecurityAgent,
  createIncidentAgent,
  createEngineeringAgent,
  createResearchAgent,
  diagnosticAgent,
};
export type { Page, ResearchAdapters, SearchResult } from './research.ts';
export type { SandboxAdapter } from './repository.ts';
export type { LogQuery, MetricQuery, Monitoring, MonitoringContext, Span } from './incident.ts';
export type { Point } from './signals.ts';
export type { AuditSource } from './security.ts';
export type { AuditRecord } from './security-events.ts';
