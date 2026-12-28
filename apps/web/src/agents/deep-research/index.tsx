import type { ResearchReport as Report } from '@platform/contracts';
import { ResearchReport } from './research-report.tsx';

export const Result = ({ value }: { value: unknown }) => (
  <ResearchReport report={value as Report} />
);
