'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Button, Failure, LinkButton, Loading, Status } from '../../../../components/ui.tsx';
import { api, type Execution, type Page } from '../../../../lib/api.ts';
import { dollars, duration, isActive, when } from '../../../../lib/format.ts';
import { useAgents, useCan, useWorkspaceId } from '../../../../lib/queries.ts';
import { describeInput } from '../../../../lib/describe.ts';

export default function Runs() {
  const id = useWorkspaceId();
  const canRun = useCan('execution:run');
  const { data: agents } = useAgents();
  const runs = useInfiniteQuery({
    queryKey: ['executions', id],
    queryFn: ({ pageParam }) =>
      api<Page<Execution>>(
        'GET',
        `/workspaces/${id}/executions?limit=25${pageParam && `&cursor=${pageParam}`}`,
      ),
    // Always asked again on arrival, or a run started a moment ago would be missing.
    staleTime: 0,
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: ({ state }) =>
      state.data?.pages.some((page) => page.data.some((run) => isActive(run.status)))
        ? 3_000
        : 30_000,
  });
  const rows = runs.data?.pages.flatMap((page) => page.data) ?? [];
  const nameOf = (agentId: string) => agents?.find((a) => a.id === agentId)?.name ?? agentId;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1>Runs</h1>
        {canRun && (
          <LinkButton kind="primary" href={`/w/${id}/runs/new`}>
            Start a run
          </LinkButton>
        )}
      </div>
      <Failure error={runs.error} />
      {runs.isPending && <Loading />}
      {runs.isSuccess && !rows.length && (
        <p className="max-w-prose text-soft">
          Nothing has run here yet.
          {canRun
            ? ' Start with the diagnostic agent: it checks the installation and changes nothing.'
            : ' Your role can watch runs but not start them.'}
        </p>
      )}
      {!!rows.length && (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Runs">
          <table className="w-full min-w-3xl text-left">
            <thead className="text-sm text-soft">
              <tr className="border-b border-line">
                {['Run', 'Status', 'Started', 'Working time', 'Estimated cost'].map((heading) => (
                  <th key={heading} scope="col" className="py-2 pr-4 font-normal">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((run) => (
                <tr key={run.id} className="border-b border-line align-top hover:bg-panel">
                  <td className="max-w-md py-3 pr-4">
                    <Link
                      href={`/w/${id}/runs/${run.id}`}
                      className="block truncate font-semibold underline-offset-4 hover:underline"
                    >
                      {describeInput(run.input)}
                    </Link>
                    <span className="text-sm text-soft">{nameOf(run.agentId)}</span>
                  </td>
                  <td className="py-3 pr-4">
                    <Status status={run.status} />
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">{when(run.createdAt)}</td>
                  <td className="py-3 pr-4 whitespace-nowrap">{duration(run.usage.activeMs)}</td>
                  <td className="py-3 whitespace-nowrap">{dollars(run.usage.estimatedCostUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {runs.hasNextPage && (
        <Button
          className="mt-6"
          disabled={runs.isFetchingNextPage}
          onClick={() => void runs.fetchNextPage()}
        >
          Show older runs
        </Button>
      )}
    </>
  );
}
