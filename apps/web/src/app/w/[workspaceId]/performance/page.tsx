'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Bars, Ranges, Share, type Span } from '../../../../components/charts/bars.tsx';
import { Panel } from '../../../../components/charts/figure.tsx';
import { Period } from '../../../../components/period.tsx';
import {
  controlClass,
  Failure,
  Field,
  Loading,
  PageHead,
  Row,
  Table,
} from '../../../../components/ui.tsx';
import { counted, dollars, duration, when } from '../../../../lib/format.ts';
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
    <div className="mb-8 w-56">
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

const SHOWN_PLACES = 16;

/** One square for each run that can work at the same time, filled while it is in use. */
const Places = ({ used, all }: { used: number; all: number | null }) =>
  all !== null &&
  all <= SHOWN_PLACES && (
    <span aria-hidden className="ml-3 inline-flex gap-1 align-middle">
      {Array.from({ length: Math.max(all, used) }, (_, place) => (
        <span
          key={place}
          className={`size-2.5 rounded-[3px] ${place < used ? 'bg-mark' : 'border border-line'}`}
        />
      ))}
    </span>
  );

const LONGEST = 10;

/** Only what was measured, slowest first. The table below has all rows. */
function Speed({
  rows,
}: {
  rows: { name: string; medianMs: number | null; p95Ms: number | null; p99Ms?: number | null }[];
}) {
  const spans = rows
    .flatMap(({ name, medianMs, p95Ms, p99Ms }): Span[] =>
      medianMs === null || p95Ms === null
        ? []
        : [{ name, half: medianMs, most95: p95Ms, ...(p99Ms && { most99: p99Ms }) }],
    )
    .toSorted((a, b) => b.most95 - a.most95)
    .slice(0, LONGEST);
  if (!spans.length) return null;
  return (
    <div className="panel mt-4 mb-4">
      <Ranges rows={spans} format={duration} />
    </div>
  );
}

/** The same reason can stop several agents; the table keeps them apart. */
function reasons(failures: { code: string; runs: number }[]) {
  const byCode = new Map<string, number>();
  for (const { code, runs } of failures) byCode.set(code, (byCode.get(code) ?? 0) + runs);
  return [...byCode].toSorted(([, a], [, b]) => b - a).slice(0, 6);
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
      <PageHead title="Performance">
        How long runs take, what fails, how approvals go and what is waiting now.
      </PageHead>
      <div className="flex flex-wrap gap-x-5">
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
      {!data && !error && <Loading shape="charts" />}
      {data && (
        <div className="space-y-12">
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
                    <span key="running" className="whitespace-nowrap">
                      {row.running}
                      <Places used={row.running} all={row.places} />
                    </span>,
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
                <Speed rows={data.agents.map((row) => ({ name: nameOf(row.agentId), ...row }))} />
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
          <div className="grid gap-6 lg:grid-cols-2">
            {data.failures.length > 0 && (
              <Panel title="Most frequent failures">
                <Bars
                  rows={reasons(data.failures).map(([code, runs]) => ({
                    name: code,
                    text: counted(runs, 'run'),
                    parts: [{ name: code, value: runs, tone: 'bad' }],
                  }))}
                  format={(runs) => counted(runs, 'run')}
                />
              </Panel>
            )}
            <Panel
              title="Approvals"
              note={
                data.approvals.medianDecisionMs === null
                  ? 'Nobody had to decide yet'
                  : `Half decided within ${duration(data.approvals.medianDecisionMs)}`
              }
            >
              <Share
                parts={[
                  { name: 'Approved', value: data.approvals.approved, tone: 'main' },
                  { name: 'Rejected', value: data.approvals.rejected, tone: 'bad' },
                  { name: 'Ran out of time', value: data.approvals.expired, tone: 'light' },
                  { name: 'Cancelled', value: data.approvals.cancelled, tone: 'quiet' },
                  { name: 'Waiting', value: data.approvals.pending, tone: 'wait' },
                ]}
              />
            </Panel>
          </div>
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
                <Speed rows={data.models.map((row) => ({ name: row.model, ...row }))} />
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
          <section aria-labelledby="tools">
            <h2 id="tools" className="mb-2">
              Tools
            </h2>
            {data.tools.length ? (
              <>
                <Speed rows={data.tools.map((row) => ({ name: row.tool, ...row }))} />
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
              </>
            ) : (
              <p className="text-soft">No tool was used in this period.</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
