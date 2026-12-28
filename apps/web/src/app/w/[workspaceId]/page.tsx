'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Budget } from '../../../components/budget.tsx';
import { DayChart } from '../../../components/day-chart.tsx';
import { RunsTable } from '../../../components/runs-table.tsx';
import { Fact, Failure, LinkButton, Loading, Table } from '../../../components/ui.tsx';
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

export default function Overview() {
  const id = useWorkspaceId();
  const canRun = useCan('execution:run');
  const usage = useUsage(DAYS);
  const { data: pending } = usePendingApprovals();
  const recent = useQuery({
    queryKey: ['executions', id, 'recent'],
    queryFn: () => api<Page<Execution>>('GET', `/workspaces/${id}/executions?limit=5`),
    staleTime: 0,
    refetchInterval: 10_000,
  });
  const runs = recent.data?.data ?? [];
  const { data } = usage;
  const states = data?.executions;
  return (
    <>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <h1>Overview</h1>
        {canRun && (
          <LinkButton kind="primary" href={`/w/${id}/runs/new`}>
            Start a run
          </LinkButton>
        )}
      </div>
      <Failure error={usage.error ?? recent.error} />
      {!!pending?.length && (
        <p className="mb-8 rounded-md bg-wait-ground px-4 py-3 font-semibold text-wait">
          {counted(pending.length, 'request waits', 'requests wait')} for a decision.{' '}
          <Link href={`/w/${id}/approvals`}>Decide now</Link>
        </p>
      )}
      {(usage.isPending || recent.isPending) && <Loading />}
      {recent.isSuccess && !runs.length && (
        <p className="max-w-prose text-soft">
          Nothing has run here yet.
          {canRun
            ? ' Start with the diagnostic agent: it checks the installation and changes nothing.'
            : ' Your role can watch runs but not start them.'}
        </p>
      )}
      <div className="mt-8 space-y-14">
        {data && states && runs.length > 0 && (
          <>
            <section aria-labelledby="numbers">
              <h2 id="numbers">Last {DAYS} days</h2>
              <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-4">
                <Fact name="Finished">{states.COMPLETED}</Fact>
                <Fact name="Failed">{states.FAILED + states.TIMED_OUT}</Fact>
                <Fact name="Cancelled">{states.CANCELLED}</Fact>
                <Fact name="Working or waiting">
                  {states.QUEUED +
                    states.RUNNING +
                    states.WAITING_FOR_APPROVAL +
                    states.WAITING_FOR_AGENT}
                </Fact>
                <Fact name="Tokens">
                  {data.agents.reduce((sum, { tokens }) => sum + tokens, 0).toLocaleString()}
                </Fact>
              </dl>
            </section>
            <div className="grid gap-12 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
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
              <Budget spent={data.spentThisMonthUsd} />
            </div>
            <section aria-labelledby="recent">
              <h2 id="recent" className="mb-2">
                Newest runs
              </h2>
              <RunsTable runs={runs} label="Newest runs" />
            </section>
          </>
        )}
        {data && <AgentActivity usage={data.agents} />}
        <Systems />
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
              <td className="py-3 pr-4">{own?.runs ?? 0}</td>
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
    <section aria-labelledby="systems" className="max-w-prose">
      <h2 id="systems" className="mb-2">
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
      <p className="mt-2">
        <Link href={`/w/${id}/settings`}>Connect or check systems</Link>
      </p>
    </section>
  );
}
