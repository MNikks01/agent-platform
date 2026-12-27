import type {
  CodeReview as Findings,
  DevopsReport as Review,
  EngineeringReport as Patch,
  IncidentReport as Incident,
  ResearchReport as Report,
  SecurityReport as Security,
} from '@platform/contracts';
import { CodeReview } from './code-review.tsx';
import { DevopsReport } from './devops-report.tsx';
import { EngineeringReport } from './engineering-report.tsx';
import { IncidentReport } from './incident-report.tsx';
import { ResearchReport } from './research-report.tsx';
import { SecurityReport } from './security-report.tsx';
import { Json } from './ui.tsx';

/** Each agent's result gets its own view when it has one. */
export function Output({ agentId, value }: { agentId: string; value: unknown }) {
  if (agentId === 'deep-research') return <ResearchReport report={value as Report} />;
  if (agentId === 'software-engineering') {
    const report = value as Patch | Findings;
    return 'findings' in report ? (
      <CodeReview report={report} />
    ) : (
      <EngineeringReport report={report} />
    );
  }
  if (agentId === 'incident-response') return <IncidentReport report={value as Incident} />;
  if (agentId === 'security-analyst') return <SecurityReport report={value as Security} />;
  if (agentId === 'devops') return <DevopsReport report={value as Review} />;
  return <Json value={value} label="Output" />;
}
