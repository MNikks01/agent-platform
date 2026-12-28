import type { CodeReview as Review, EngineeringReport as Report } from '@platform/contracts';
import { CodeReview } from './code-review.tsx';
import { EngineeringReport } from './engineering-report.tsx';

/** A review has findings, every other task a patch. */
export function Result({ value }: { value: unknown }) {
  const report = value as Report | Review;
  return 'findings' in report ? (
    <CodeReview report={report} />
  ) : (
    <EngineeringReport report={report} />
  );
}
