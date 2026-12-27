import type {
  EngineeringReport as Patch,
  IncidentReport as Incident,
  ResearchReport as Report,
} from '@platform/contracts';
import { EngineeringReport } from './engineering-report.tsx';
import { IncidentReport } from './incident-report.tsx';
import { ResearchReport } from './research-report.tsx';
import { Json } from './ui.tsx';

/** Each agent's result gets its own view when it has one. */
export function Output({ agentId, value }: { agentId: string; value: unknown }) {
  if (agentId === 'deep-research') return <ResearchReport report={value as Report} />;
  if (agentId === 'software-engineering') return <EngineeringReport report={value as Patch} />;
  if (agentId === 'incident-response') return <IncidentReport report={value as Incident} />;
  return <Json value={value} label="Output" />;
}
