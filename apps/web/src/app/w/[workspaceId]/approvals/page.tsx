'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ApprovalCard } from '../../../../components/approval-card.tsx';
import { Failure, Loading, PageHead } from '../../../../components/ui.tsx';
import { api, type Approval, type Page } from '../../../../lib/api.ts';
import { when } from '../../../../lib/format.ts';
import { usePendingApprovals, useWorkspaceId } from '../../../../lib/queries.ts';

const OUTCOME = {
  PENDING: 'Waiting',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  CANCELLED: 'Withdrawn',
};

export default function Approvals() {
  const id = useWorkspaceId();
  const pending = usePendingApprovals();
  const all = useQuery({
    queryKey: ['approvals', id, 'all'],
    queryFn: () => api<Page<Approval>>('GET', `/workspaces/${id}/approvals?limit=50`),
  });
  const earlier = all.data?.data.filter((approval) => approval.status !== 'PENDING') ?? [];
  return (
    <>
      <PageHead title="Approvals">
        Agents prepare risky operations and stop. Nothing below runs until someone here decides.
      </PageHead>
      <Failure error={pending.error ?? all.error} />
      {pending.isPending && <Loading />}
      {pending.data?.length === 0 && <p className="text-soft">Nothing is waiting.</p>}
      <div className="space-y-6">
        {pending.data?.map((approval) => (
          <ApprovalCard key={approval.id} approval={approval} linkToRun />
        ))}
      </div>
      {!!earlier.length && (
        <section className="mt-14" aria-labelledby="earlier">
          <h2 id="earlier" className="mb-3">
            Earlier decisions
          </h2>
          <ul>
            {earlier.map((approval) => (
              <li
                key={approval.id}
                className="grid gap-x-6 border-b border-line py-3 sm:grid-cols-[7rem_1fr_auto]"
              >
                <span>{OUTCOME[approval.status]}</span>
                <Link href={`/w/${id}/runs/${approval.executionId}`}>
                  {approval.tool} on {approval.target}
                </Link>
                <span className="text-soft">{when(approval.decidedAt ?? approval.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
