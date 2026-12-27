import { createRegistry, ToolError } from '@platform/agent-runtime';
import { diagnosticAgent } from './diagnostic.ts';
import { createDevopsAgent, type Cluster } from './devops.ts';
import type { Advisories } from './advisories.ts';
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

const advisoriesNotConfigured: Advisories = () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', 'No vulnerability database is set up here'));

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

const noCluster = () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', 'No cluster adapter is set up here'));
const clusterNotConfigured: Cluster = { connected: noCluster, list: noCluster, log: noCluster };

/**
 * Every agent this installation offers. The API only lists them. The worker runs them and passes
 * the adapters it has credentials for; a tool without its adapter fails and says so.
 */
export const createAgents = ({
  sandbox = sandboxNotConfigured,
  advisories = advisoriesNotConfigured,
  monitoring = monitoringNotConfigured,
  audit = auditNotConfigured,
  cluster = clusterNotConfigured,
  ...research
}: Partial<ResearchAdapters> & {
  sandbox?: SandboxAdapter;
  advisories?: Advisories;
  monitoring?: Monitoring;
  audit?: AuditSource;
  cluster?: Cluster;
} = {}) =>
  createRegistry([
    diagnosticAgent,
    createResearchAgent({ ...notConfigured, ...research }),
    createEngineeringAgent(sandbox, advisories),
    createIncidentAgent(monitoring),
    createSecurityAgent({ monitoring, audit }),
    createDevopsAgent(cluster),
  ]);

export {
  createDevopsAgent,
  createSecurityAgent,
  createIncidentAgent,
  createEngineeringAgent,
  createResearchAgent,
  diagnosticAgent,
};
export { evaluationResults } from './evaluation-results.ts';
export type { Page, ResearchAdapters, SearchResult } from './research.ts';
export type { Advisories } from './advisories.ts';
export type { SandboxAdapter } from './repository.ts';
export type { LogQuery, MetricQuery, Monitoring, MonitoringContext, Span } from './incident.ts';
export type { Cluster } from './devops.ts';
export type { ClusterKind } from './cluster.ts';
export type { Point } from './signals.ts';
export type { AuditSource } from './security.ts';
export type { AuditRecord } from './security-events.ts';
