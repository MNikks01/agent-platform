import type { IncidentReport as Report } from '@platform/contracts';
import { IncidentReport } from './incident-report.tsx';

export const Result = ({ value }: { value: unknown }) => (
  <IncidentReport report={value as Report} />
);
