'use client';
import Link from 'next/link';
import { CellBar } from '../../../../components/charts/bars.tsx';
import { AgentSign } from '../../../../components/icons.tsx';
import { Failure, Loading, PageHead } from '../../../../components/ui.tsx';
import { counted } from '../../../../lib/format.ts';
import { useAgents, useUsage, useWorkspaceId } from '../../../../lib/queries.ts';

const DAYS = 30;

export default function Agents() {
  const id = useWorkspaceId();
  const { data, error } = useAgents();
  const { data: usage } = useUsage(DAYS);
  const most = Math.max(0, ...(usage?.agents.map(({ runs }) => runs) ?? []));
  return (
    <>
      <PageHead title="Agents">
        Each one has its own tools, its own limits and its own report. Bars show runs in the last{' '}
        {DAYS} days.
      </PageHead>
      <Failure error={error} />
      {!data && !error && <Loading />}
      <ul className="border-t border-line">
        {data?.map((agent) => {
          const own = usage?.agents.find(({ agentId }) => agentId === agent.id);
          return (
            <li
              key={agent.id}
              className="relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-5 gap-y-3 border-b border-line py-6 lg:grid-cols-[auto_minmax(0,1fr)_16rem]"
            >
              <AgentSign agentId={agent.id} />
              <div>
                <h2>
                  <Link
                    href={`/w/${id}/agents/${agent.id}`}
                    className="underline-offset-4 after:absolute after:inset-0 hover:underline"
                  >
                    {agent.name}
                  </Link>
                </h2>
                <p className="mt-1 max-w-prose text-soft">{agent.description}</p>
              </div>
              {usage && (
                <p className="col-start-2 text-sm lg:col-start-3 lg:pt-1">
                  <CellBar value={own?.runs ?? 0} most={most} />
                  {counted(own?.runs ?? 0, 'run')}
                  {!!own?.failed && <span className="text-soft">, {own.failed} failed</span>}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
