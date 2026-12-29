import type { ReactNode } from 'react';
import { Json } from '../components/ui.tsx';
import { Result as ArchitectureReview } from './architecture-review/index.tsx';
import { Result as DeepResearch } from './deep-research/index.tsx';
import { Result as Devops } from './devops/index.tsx';
import { Result as IncidentResponse } from './incident-response/index.tsx';
import { Result as SecurityAnalyst } from './security-analyst/index.tsx';
import { Result as SoftwareEngineering } from './software-engineering/index.tsx';
import { Result as Supervisor } from './supervisor/index.tsx';

/** How each agent shows what it found. The only file of the web app that knows them all. */
const RESULTS = new Map<string, (value: unknown) => ReactNode>([
  ['deep-research', (value) => <DeepResearch value={value} />],
  ['software-engineering', (value) => <SoftwareEngineering value={value} />],
  ['incident-response', (value) => <IncidentResponse value={value} />],
  ['security-analyst', (value) => <SecurityAnalyst value={value} />],
  ['architecture-review', (value) => <ArchitectureReview value={value} />],
  ['supervisor', (value) => <Supervisor value={value} />],
  ['devops', (value) => <Devops value={value} />],
]);

export function Output({ agentId, value }: { agentId: string; value: unknown }) {
  return RESULTS.get(agentId)?.(value) ?? <Json value={value} label="Output" />;
}
