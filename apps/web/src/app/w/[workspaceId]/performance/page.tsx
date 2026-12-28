'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Period } from '../../../../components/period.tsx';
import { Fact, Failure, Loading, Row, Table } from '../../../../components/ui.tsx';
import { duration, when } from '../../../../lib/format.ts';
import { useAgentName, usePerformance, useWorkspaceId } from '../../../../lib/queries.ts';

const time = (ms: number | null) => (ms === null ? 'Not measured' : duration(ms));

export default function Performance() {
  const [days, setDays] = useState(30);
  const id = useWorkspaceId();
  const { data, error } = usePerformance(days);
  const nameOf = useAgentName();
  return (
    <>
      <h1 className="mb-3">Performance</h1>
      <p className="mb-6 max-w-prose text-soft">
        How long runs take, what fails and how approvals go.
      </p>
      <Period days={days} onChange={setDays} />
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-14">
          {data.hidden && (
            <p className="text-soft">Agents your role may not see are left out of this page.</p>
          )}
          <section aria-labelledby="times">
            <h2 id="times" className="mb-2">
              Runs that ended
            </h2>
            {data.agents.length ? (
              <>
                <Table
                  label="Runs that ended"
                  headings={[
                    'Agent',
                    'Finished',
                    'Failed',
                    'Cancelled',
                    'Average',
                    'Half within',
                    '95% within',
                    '99% within',
                    'Half started within',
                  ]}
                >
                  {data.agents.map((row) => (
                    <Row
                      key={row.agentId}
                      cells={[
                        nameOf(row.agentId),
                        row.completed,
                        row.failed,
                        row.cancelled,
                        time(row.averageMs),
                        time(row.medianMs),
                        time(row.p95Ms),
                        time(row.p99Ms),
                        time(row.medianQueueMs),
                      ]}
                    />
                  ))}
                </Table>
                <p className="mt-3 text-sm text-soft">
                  Times count finished runs only, without waiting for a person or another agent.
                </p>
              </>
            ) : (
              <p className="text-soft">No run ended in this period.</p>
            )}
          </section>
          <section aria-labelledby="failures">
            <h2 id="failures" className="mb-2">
              Why runs failed
            </h2>
            {data.failures.length ? (
              <Table label="Why runs failed" headings={['Reason', 'Agent', 'Runs', 'Most recent']}>
                {data.failures.map((row) => (
                  <Row
                    key={`${row.agentId} ${row.code}`}
                    cells={[
                      row.code,
                      nameOf(row.agentId),
                      row.runs,
                      <Link key="run" href={`/w/${id}/runs/${row.executionId}`}>
                        {when(row.lastAt)}
                      </Link>,
                    ]}
                  />
                ))}
              </Table>
            ) : (
              <p className="text-soft">No run failed in this period.</p>
            )}
          </section>
          <section aria-labelledby="approvals">
            <h2 id="approvals" className="mb-4">
              Approvals
            </h2>
            <dl className="flex flex-wrap gap-x-12 gap-y-4">
              <Fact name="Approved">{data.approvals.approved.toLocaleString()}</Fact>
              <Fact name="Rejected">{data.approvals.rejected.toLocaleString()}</Fact>
              <Fact name="Ran out of time">{data.approvals.expired.toLocaleString()}</Fact>
              <Fact name="Cancelled">{data.approvals.cancelled.toLocaleString()}</Fact>
              <Fact name="Waiting">{data.approvals.pending.toLocaleString()}</Fact>
              <Fact name="Half decided within">{time(data.approvals.medianDecisionMs)}</Fact>
            </dl>
          </section>
          <section aria-labelledby="tools">
            <h2 id="tools" className="mb-2">
              Tools
            </h2>
            {data.tools.length ? (
              <Table
                label="Tools"
                headings={['Tool', 'Calls', 'Failed', 'Half within', '95% within']}
              >
                {data.tools.map((row) => (
                  <Row
                    key={row.tool}
                    cells={[row.tool, row.calls, row.failed, time(row.medianMs), time(row.p95Ms)]}
                  />
                ))}
              </Table>
            ) : (
              <p className="text-soft">No tool was used in this period.</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
