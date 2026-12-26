import type { ResearchReport as Report } from '@platform/contracts';
import { ResearchReport } from './research-report.tsx';
import { Json } from './ui.tsx';

/** Each agent's result gets its own view when it has one. */
export function Output({ agentId, value }: { agentId: string; value: unknown }) {
  if (agentId === 'deep-research') return <ResearchReport report={value as Report} />;
  return <Json value={value} label="Output" />;
}
