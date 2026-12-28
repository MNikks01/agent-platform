'use client';
import type { FeedbackSummary } from '@platform/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Said } from '../../../../components/feedback.tsx';
import { Period } from '../../../../components/period.tsx';
import { Failure, Loading, Row, Table } from '../../../../components/ui.tsx';
import { api } from '../../../../lib/api.ts';
import { PROBLEM_LABEL, stars } from '../../../../lib/feedback.ts';
import { useAgentName, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Feedback() {
  const id = useWorkspaceId();
  const nameOf = useAgentName();
  const [days, setDays] = useState(90);
  const { data, error } = useQuery({
    queryKey: ['feedback', id, 'summary', days],
    queryFn: () => api<{ data: FeedbackSummary }>('GET', `/workspaces/${id}/feedback?days=${days}`),
    select: (body) => body.data,
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <h1 className="mb-3">Feedback</h1>
      <p className="mb-6 max-w-prose text-soft">
        What people here think of the reports of runs from this period. A person has to decide what
        follows from it: agents do not learn from it by themselves. How they do on invented cases is
        under <Link href={`/w/${id}/evaluations`}>Test results</Link>.
      </p>
      <Period days={days} onChange={setDays} />
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-14">
          <section aria-labelledby="versions">
            <h2 id="versions" className="mb-2">
              By agent and version
            </h2>
            {data.versions.length ? (
              <Table
                label="By agent and version"
                headings={[
                  'Agent',
                  'Version',
                  'Reports',
                  'Ratings',
                  'Helpful',
                  'Accuracy',
                  'Evidence',
                  'Most frequent problem',
                ]}
              >
                {data.versions.map((row) => (
                  <Row
                    key={`${row.agentId} ${row.agentVersion}`}
                    cells={[
                      nameOf(row.agentId),
                      row.agentVersion,
                      row.reports,
                      row.ratings,
                      row.ratings ? `${row.helpful} of ${row.ratings}` : 'Not rated',
                      stars(row.averageAccuracy),
                      stars(row.averageEvidence),
                      row.problems[0]
                        ? `${PROBLEM_LABEL[row.problems[0].problem]} (${row.problems[0].ratings})`
                        : 'None named',
                    ]}
                  />
                ))}
              </Table>
            ) : (
              <p className="text-soft">No run ended with a report in this period.</p>
            )}
          </section>
          <section aria-labelledby="newest">
            <h2 id="newest" className="mb-4">
              Newest feedback
            </h2>
            {data.newest.length ? (
              <ul className="max-w-prose space-y-6">
                {data.newest.map((item) => (
                  <li key={`${item.executionId} ${item.userId}`}>
                    <Link href={`/w/${id}/runs/${item.executionId}`}>
                      {nameOf(item.agentId)}, version {item.agentVersion}
                    </Link>
                    <Said item={item} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-soft">
                Nobody rated a report in this period. The form is under each finished report.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
