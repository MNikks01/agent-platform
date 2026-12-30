'use client';
import type { FeedbackSummary } from '@platform/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Said } from '../../../../components/feedback.tsx';
import { Period } from '../../../../components/period.tsx';
import { CellBar, Bars } from '../../../../components/charts/bars.tsx';
import { Panel } from '../../../../components/charts/figure.tsx';
import { Failure, Loading, PageHead, Row, Table } from '../../../../components/ui.tsx';
import { api } from '../../../../lib/api.ts';
import { PROBLEM_LABEL, stars } from '../../../../lib/feedback.ts';
import { counted } from '../../../../lib/format.ts';
import { useAgentName, useWorkspaceId } from '../../../../lib/queries.ts';

const Rated = ({ value }: { value: number | null }) => (
  <span className="whitespace-nowrap">
    {value !== null && <CellBar value={value} most={5} />}
    {stars(value)}
  </span>
);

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
  const rated = data?.versions.filter(({ ratings }) => ratings) ?? [];
  return (
    <>
      <PageHead title="Feedback">
        What people here think of the reports of runs from this period. A person has to decide what
        follows from it: agents do not learn from it by themselves. How they do on invented cases is
        under <Link href={`/w/${id}/evaluations`}>Test results</Link>.
      </PageHead>
      <Period days={days} onChange={setDays} />
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-12">
          {rated.length > 0 && (
            <Panel title="Did the reports help?" note="Ratings by agent and version">
              <Bars
                legend
                rows={rated.map((row) => ({
                  name: `${nameOf(row.agentId)}, version ${row.agentVersion}`,
                  text: counted(row.ratings, 'rating'),
                  parts: [
                    { name: 'Helpful', value: row.helpful, tone: 'main' },
                    { name: 'Not helpful', value: row.ratings - row.helpful, tone: 'bad' },
                  ],
                }))}
                format={(value) => counted(value, 'rating')}
              />
            </Panel>
          )}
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
                      <Rated key="accuracy" value={row.averageAccuracy} />,
                      <Rated key="evidence" value={row.averageEvidence} />,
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
              <ul className="grid gap-x-12 gap-y-7 lg:grid-cols-2">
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
