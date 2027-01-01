'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Budget } from '../../../components/budget.tsx';
import { CellBar, Share } from '../../../components/charts/bars.tsx';
import { Panel } from '../../../components/charts/figure.tsx';
import { DayChart } from '../../../components/day-chart.tsx';
import { RunsTable } from '../../../components/runs-table.tsx';
import { RunField } from '../../../components/scenes/run-field.tsx';
import { Failure, LinkButton, Loading, PageHead, Table } from '../../../components/ui.tsx';
import { api, type Execution, type Page } from '../../../lib/api.ts';
import { counted, dollars, when } from '../../../lib/format.ts';
import {
  useAgents,
  useCan,
  useIntegrations,
  usePendingApprovals,
  useUsage,
  useWorkspaceId,
} from '../../../lib/queries.ts';

const DAYS = 30;
/** As many as the drawing can hold. The list below it shows the first few. */
const DRAWN = 60;
const LISTED = 5;

export default function Overview() {
  const id = useWorkspaceId();
  const canRun = useCan('execution:run');
  const usage = useUsage(DAYS);
  const { data: pending } = usePendingApprovals();
  const recent = useQuery({
    queryKey: ['executions', id, 'recent'],
    queryFn: () => api<Page<Execution>>('GET', `/workspaces/${id}/executions?limit=${DRAWN}`),
    staleTime: 0,
    refetchInterval: 10_000,
  });
  const runs = recent.data?.data ?? [];
  const { data } = usage;
  const states = data?.executions;
  const tokens = data?.agents.reduce((sum, agent) => sum + agent.tokens, 0) ?? 0;
  return (
    <>
      <PageHead
        title="Overview"
        action={
          canRun && (
            <LinkButton kind="primary" href={`/w/${id}/runs/new`}>
              Start a run
            </LinkButton>
          )
        }
      />
      <Failure error={usage.error ?? recent.error} />
      {!!pending?.length && (
        <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-wait-ground py-3 pr-5 pl-3 font-semibold text-wait">
          <span aria-hidden className="tape-wait h-8 w-1 rounded-full" />
          <p>{counted(pending.length, 'request waits', 'requests wait')} for a decision.</p>
          <Link
            href={`/w/${id}/approvals`}
            className="ml-auto py-1 underline underline-offset-4 hover:no-underline"
          >
            Decide now
          </Link>
        </div>
      )}
      {(usage.isPending || recent.isPending) && <Loading shape="charts" />}
      {recent.isSuccess && !runs.length && (
        <p className="max-w-prose text-soft">
          Nothing has run here yet.
          {canRun
            ? ' Start with the diagnostic agent: it checks the installation and changes nothing.'
            : ' Your role can watch runs but not start them.'}
        </p>
      )}
      <div className="space-y-12">
        {data && states && runs.length > 0 && (
          <>
            <div className="space-y-6">
              <RunField runs={runs} />
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
                <DayChart
                  title="Runs per day"
                  hasBad
                  days={data.days.map(({ day, runs: value, failed }) => ({
                    day,
                    value,
                    bad: failed,
                  }))}
                  format={({ value, bad }) =>
                    `${counted(value, 'run')}${bad ? `, ${bad} failed` : ''}`
                  }
                />
                <Panel
                  title="How runs ended"
                  note={`Last ${DAYS} days, ${counted(tokens, 'token')} used`}
                >
                  <Share
                    parts={[
                      { name: 'Finished', value: states.COMPLETED, tone: 'main' },
                      { name: 'Failed', value: states.FAILED + states.TIMED_OUT, tone: 'bad' },
                      { name: 'Cancelled', value: states.CANCELLED, tone: 'quiet' },
                      {
                        name: 'Working or queued',
                        value: states.QUEUED + states.RUNNING + states.WAITING_FOR_AGENT,
                        tone: 'light',
                      },
                      {
                        name: 'Waits for a person',
                        value: states.WAITING_FOR_APPROVAL,
                        tone: 'wait',
                      },
                    ]}
                  />
                </Panel>
              </div>
            </div>
            <section aria-labelledby="recent">
              <h2 id="recent" className="mb-2">
                Newest runs
              </h2>
              <RunsTable runs={runs.slice(0, LISTED)} label="Newest runs" />
            </section>
          </>
        )}
        {data && <AgentActivity usage={data.agents} />}
        <div className="grid gap-6 lg:grid-cols-2">
          {data && <Budget spent={data.spentThisMonthUsd} />}
          <Systems />
        </div>
      </div>
    </>
  );
}

function AgentActivity({
  usage,
}: {
  usage: {
    agentId: string | null;
    runs: number;
    failed: number;
    lastRunAt: string;
    estimatedCostUsd: number | null;
  }[];
}) {
  const id = useWorkspaceId();
  const { data: agents } = useAgents();
  const most = Math.max(0, ...usage.map(({ runs }) => runs));
  const hidden = usage.find(({ agentId }) => agentId === null);
  return (
    <section aria-labelledby="agents">
      <h2 id="agents" className="mb-2">
        Agents
      </h2>
      <Table label="Agents" headings={['Agent', 'Runs', 'Failed', 'Estimated cost', 'Last run']}>
        {agents?.map((agent) => {
          const own = usage.find(({ agentId }) => agentId === agent.id);
          return (
            <tr key={agent.id} className="border-b border-line hover:bg-panel">
              <td className="py-3 pr-4">
                <Link
                  href={`/w/${id}/agents/${agent.id}`}
                  className="font-semibold underline-offset-4 hover:underline"
                >
                  {agent.name}
                </Link>
              </td>
              <td className="py-3 pr-4 whitespace-nowrap">
                <CellBar value={own?.runs ?? 0} most={most} />
                {own?.runs ?? 0}
              </td>
              <td className="py-3 pr-4">{own?.failed ?? 0}</td>
              <td className="py-3 pr-4 whitespace-nowrap">
                {dollars(own ? own.estimatedCostUsd : 0)}
              </td>
              <td className="py-3 whitespace-nowrap">{own ? when(own.lastRunAt) : 'Never'}</td>
            </tr>
          );
        })}
      </Table>
      {hidden && (
        <p className="mt-3 text-sm text-soft">
          {counted(hidden.runs, 'more run')} of agents that your role may not see.
        </p>
      )}
    </section>
  );
}

function Systems() {
  const id = useWorkspaceId();
  const { data } = useIntegrations();
  if (!data) return null;
  return (
    <section aria-labelledby="systems" className="panel">
      <h2 id="systems" className="mb-3">
        Connected systems
      </h2>
      {data.length ? (
        <ul>
          {data.map(({ kind, url }) => (
            <li key={kind} className="break-words">
              <span className="font-semibold capitalize">{kind}</span> at {url}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-soft">None. Incident Response and DevOps need one to look into.</p>
      )}
      <p className="mt-4">
        <Link href={`/w/${id}/settings`}>Connect or check systems</Link>
      </p>
    </section>
  );
}
