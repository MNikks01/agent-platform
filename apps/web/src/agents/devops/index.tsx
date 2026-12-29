import type { DevopsReport as Report } from '@platform/contracts';
import { DevopsReport } from './devops-report.tsx';

export const Result = ({ value }: { value: unknown }) => <DevopsReport report={value as Report} />;
