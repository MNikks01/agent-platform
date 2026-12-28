'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Period } from '../../../../components/period.tsx';
import {
  controlClass,
  Fact,
  Failure,
  Field,
  Loading,
  Row,
  Table,
} from '../../../../components/ui.tsx';
import { dollars, duration, when } from '../../../../lib/format.ts';
import { useAgentName, usePerformance, useWorkspaceId } from '../../../../lib/queries.ts';

function Choice({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  value: string;
  options: { value: string; name: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="mb-10 w-60">
      <Field label={label}>
        {(ids) => (
          <select
            {...ids}
            value={value}
            onChange={({ target }) => onChange(target.value)}
            className={controlClass}
          >
            <option value="">{all}</option>
            {/* Stays in the list when a shorter period no longer has it. */}
            {value && !options.some((option) => option.value === value) && (
              <option value={value}>{value}</option>
            )}
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.name}
              </option>
            ))}
          </select>
        )}
      </Field>
    </div>
  );
}

const time = (ms: number | null) => (ms === null ? 'Not measured' : duration(ms));

export default function Performance() {
  const [days, setDays] = useState(30);
  const id = useWorkspaceId();
  const [agentId, setAgentId] = useState('');
  const [provider, setProvider] = useState('');
  const { data, error } = usePerformance(days, { agentId, provider });
  const nameOf = useAgentName();
  return (
    <>
      <h1 className="mb-3">Performance</h1>
      <p className="mb-6 max-w-prose text-soft">
        How long runs take, what fails, how approvals go and what is waiting now.
      </p>
      <div className="flex flex-wrap gap-x-6">
        <Period days={days} onChange={setDays} />
        <Choice
          label="Agent"
          all="All agents"
          value={agentId}
          options={(data?.filters.agents ?? []).map((value) => ({ value, name: nameOf(value) }))}
          onChange={setAgentId}
        />
        <Choice
          label="Model provider"
          all="All providers"
          value={provider}
          options={(data?.filters.providers ?? []).map((value) => ({ value, name: value }))}
          onChange={setProvider}
        />
      </div>
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-14">
          {data.hidden && (
            <p className="text-soft">Agents your role may not see are left out of this page.</p>
          )}
          <section aria-labelledby="now">
            <h2 id="now" className="mb-2">
              Right now
            </h2>
            <Table
              label="Right now"
              headings={[
                'Agent',
                'Workers',
                'Runs at once',
                'Running',
                'Waiting to start',
                'Longest wait',
                'Lost their worker',
              ]}
            >
              {data.now.map((row) => (
                <Row
                  key={row.agentId}
                  cells={[
                    nameOf(row.agentId),
                    row.workers === 0 ? (
                      <span key="none" className="font-semibold text-bad">
                        None
                      </span>
                    ) : (
                      (row.workers ?? 'Not known')
                    ),
                    row.places ?? 'Not known',
                    row.running,
                    row.queued,
                    row.oldestQueuedMs === null ? 'None waits' : duration(row.oldestQueuedMs),
                    row.lost,
                  ]}
                />
              ))}
            </Table>
            <p className="mt-3 max-w-prose text-sm text-soft">
              Workers serve all workspaces, so your runs can also wait for those of others. A run
              that lost its worker goes to another one by itself.
            </p>
          </section>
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
                    'Cost of a finished run',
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
                        dollars(row.costPerCompletedUsd),
                      ]}
                    />
                  ))}
                </Table>
                <p className="mt-3 text-sm text-soft">
                  Times count finished runs only, without waiting for a person or another agent. The
                  cost is an estimate and includes runs that failed.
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
          <section aria-labelledby="models">
            <h2 id="models" className="mb-2">
              Models
            </h2>
            {data.models.length ? (
              <>
                <Table
                  label="Models"
                  headings={[
                    'Model',
                    'Calls',
                    'Failed',
                    'Most frequent reason',
                    'Half within',
                    '95% within',
                  ]}
                >
                  {data.models.map((row) => (
                    <Row
                      key={row.model}
                      cells={[
                        row.model,
                        row.calls,
                        row.failed,
                        row.error ?? 'None failed',
                        time(row.medianMs),
                        time(row.p95Ms),
                      ]}
                    />
                  ))}
                </Table>
                <p className="mt-3 text-sm text-soft">
                  Until the whole answer was there, with repeated attempts. Failed calls are not in
                  the times.
                </p>
              </>
            ) : (
              <p className="text-soft">No model was asked in this period.</p>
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
                headings={['Tool', 'Calls', 'Failed', 'Refused', 'Half within', '95% within']}
              >
                {data.tools.map((row) => (
                  <Row
                    key={row.tool}
                    cells={[
                      row.tool,
                      row.calls,
                      row.failed,
                      row.refused,
                      time(row.medianMs),
                      time(row.p95Ms),
                    ]}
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
