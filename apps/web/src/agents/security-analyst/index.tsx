import type { SecurityReport as Report } from '@platform/contracts';
import { SecurityReport } from './security-report.tsx';

export const Result = ({ value }: { value: unknown }) => (
  <SecurityReport report={value as Report} />
);
