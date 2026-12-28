'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AuditCheckForm } from '../../../../components/audit-check.tsx';
import { Button, Failure, Loading, Table } from '../../../../components/ui.tsx';
import { api, type AuditEntry, type Page } from '../../../../lib/api.ts';
import { describeAudit } from '../../../../lib/describe.ts';
import { when } from '../../../../lib/format.ts';
import { useCan, useWorkspaceId } from '../../../../lib/queries.ts';

export default function Audit() {
  const id = useWorkspaceId();
  const canRead = useCan('audit:read');
  const log = useInfiniteQuery({
    queryKey: ['audit', id],
    enabled: canRead,
    queryFn: ({ pageParam }) =>
      api<Page<AuditEntry>>(
        'GET',
        `/workspaces/${id}/audit-logs?limit=50${pageParam && `&cursor=${pageParam}`}`,
      ),
    staleTime: 0,
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor,
  });
  const entries = log.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <>
      <h1 className="mb-3">Audit log</h1>
      {!canRead ? (
        <p className="text-soft">Only owners, admins and security analysts can read it.</p>
      ) : (
        <>
          <p className="mb-10 max-w-prose text-soft">
            Who did what in this workspace. Entries cannot be changed or deleted here.
          </p>
          <AuditCheckForm />
        </>
      )}
      <Failure error={log.error} />
      {canRead && log.isPending && <Loading />}
      {entries.length > 0 && (
        <Table label="Audit log" headings={['When', 'Who', 'What', 'Details']}>
          {entries.map((entry) => (
            <tr key={entry.id} className="border-b border-line align-top">
              <td className="py-3 pr-4 whitespace-nowrap">{when(entry.createdAt)}</td>
              <td className="py-3 pr-4">{entry.actorName}</td>
              <td className="py-3 pr-4">
                {entry.targetType === 'execution' ? (
                  <Link href={`/w/${id}/runs/${entry.targetId}`}>
                    {describeAudit(entry.action)}
                  </Link>
                ) : (
                  describeAudit(entry.action)
                )}
              </td>
              <td className="max-w-md py-3 text-sm break-words text-soft">
                {Object.entries(entry.metadata)
                  .map(
                    ([name, value]) =>
                      `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
                  )
                  .join(', ')}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {log.hasNextPage && (
        <Button
          className="mt-6"
          disabled={log.isFetchingNextPage}
          onClick={() => void log.fetchNextPage()}
        >
          Show older entries
        </Button>
      )}
    </>
  );
}
