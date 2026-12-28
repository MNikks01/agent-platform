'use client';
import { EXECUTION_STATUSES } from '@platform/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { RunsTable } from '../../../../components/runs-table.tsx';
import {
  Button,
  controlClass,
  Failure,
  Field,
  LinkButton,
  Loading,
} from '../../../../components/ui.tsx';
import { api, type Execution, type Page } from '../../../../lib/api.ts';
import { isActive, STATUS_LABEL } from '../../../../lib/format.ts';
import { useAgents, useCan, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Runs() {
  const id = useWorkspaceId();
  const router = useRouter();
  const search = useSearchParams();
  const canRun = useCan('execution:run');
  const { data: agents } = useAgents();
  // In the address, so a filtered list can be kept and shared. The server refuses other values.
  const status = search.get('status') ?? '';
  const agentId = search.get('agent') ?? '';
  const isFiltered = status !== '' || agentId !== '';
  const choose = (name: string, value: string) => {
    const next = new URLSearchParams(search);
    if (value) next.set(name, value);
    else next.delete(name);
    router.replace(`/w/${id}/runs?${next.toString()}`, { scroll: false });
  };
  const runs = useInfiniteQuery({
    queryKey: ['executions', id, 'list', status, agentId],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({
        limit: '25',
        ...(status && { status }),
        ...(agentId && { agentId }),
        ...(pageParam && { cursor: pageParam }),
      });
      return api<Page<Execution>>('GET', `/workspaces/${id}/executions?${query.toString()}`);
    },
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
      <div className="mb-6 grid max-w-lg gap-4 sm:grid-cols-2">
        <Field label="Show status">
          {(ids) => (
            <select
              {...ids}
              value={status}
              onChange={({ target }) => choose('status', target.value)}
              className={controlClass}
            >
              <option value="">Every status</option>
              {EXECUTION_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABEL[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Show runs of">
          {(ids) => (
            <select
              {...ids}
              value={agentId}
              onChange={({ target }) => choose('agent', target.value)}
              className={controlClass}
            >
              <option value="">Every agent</option>
              {agents?.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Failure error={runs.error} />
      {runs.isPending && <Loading />}
      {runs.isSuccess && !rows.length && (
        <p className="max-w-prose text-soft">
          {isFiltered ? 'No run matches.' : 'Nothing has run here yet.'}
        </p>
      )}
      {rows.length > 0 && <RunsTable runs={rows} />}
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
