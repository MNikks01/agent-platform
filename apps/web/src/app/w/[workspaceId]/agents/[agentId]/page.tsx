'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AgentSettings } from '../../../../../components/agent-settings.tsx';
import { RunsTable } from '../../../../../components/runs-table.tsx';
import { Abilities, StartRun } from '../../../../../components/start-run.tsx';
import { AgentSign } from '../../../../../components/icons.tsx';
import { Bullets, Failure, Loading, PageHead } from '../../../../../components/ui.tsx';
import { api, type Execution, type Page } from '../../../../../lib/api.ts';
import { useAgents, useCan } from '../../../../../lib/queries.ts';

export default function AgentPage() {
  const { workspaceId, agentId } = useParams<{ workspaceId: string; agentId: string }>();
  const canRun = useCan('execution:run');
  const { data: agents, error } = useAgents();
  const runs = useQuery({
    queryKey: ['executions', workspaceId, 'of', agentId],
    queryFn: () =>
      api<Page<Execution>>(
        'GET',
        `/workspaces/${workspaceId}/executions?limit=5&agentId=${encodeURIComponent(agentId)}`,
      ),
    staleTime: 0,
  });
  if (!agents) return error ? <Failure error={error} /> : <Loading shape="page" />;
  const agent = agents.find(({ id }) => id === agentId);
  if (!agent) return <p>There is no such agent, or your role may not use it.</p>;
  const history = runs.data?.data ?? [];
  return (
    <>
      <div className="flex gap-5">
        <AgentSign agentId={agent.id} />
        <PageHead title={agent.name}>{agent.description}</PageHead>
      </div>
      <div className="mb-12 grid gap-8 md:grid-cols-2">
        <Bullets heading="h2" title="What it is for" items={agent.isFor} />
        <Bullets heading="h2" title="What it is not for" items={agent.isNotFor} />
      </div>
      <div className="grid items-start gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,38rem)_minmax(0,1fr)]">
        {canRun ? (
          <section aria-labelledby="start" className="panel">
            <h2 id="start" className="mb-4">
              Start a run
            </h2>
            <StartRun agent={agent} />
          </section>
        ) : (
          <p className="text-soft">Your role can watch runs but not start them.</p>
        )}
        <Abilities agent={agent} />
      </div>
      <section aria-labelledby="history" className="mt-14">
        <h2 id="history" className="mb-2">
          Its newest runs
        </h2>
        <Failure error={runs.error} />
        {runs.isPending && <Loading />}
        {runs.isSuccess && !history.length && <p className="text-soft">It has not run here yet.</p>}
        {history.length > 0 && (
          <>
            <RunsTable runs={history} label="Its newest runs" />
            <p className="mt-4">
              <Link href={`/w/${workspaceId}/runs?agent=${agentId}`}>All its runs</Link>
            </p>
          </>
        )}
      </section>
      <div className="mt-14">
        <AgentSettings agent={agent} />
      </div>
    </>
  );
}
